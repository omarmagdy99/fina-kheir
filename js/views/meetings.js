// الاجتماعات — القائمة وإنشاء اجتماع جديد
//
// الكروت مقصودة: تحت 768px مفيش جداول في التطبيق ده خالص.

import { el, $, esc, setBusy, toast, toastError, emptyState,
         openSheet, closeSheet, fmtDate } from '../ui.js';
import { api } from '../api.js';
import { can } from '../store.js';
import { setTitle, setActions } from '../shell.js';
import { go } from '../router.js';

import { MSTATUS, meetingStatusBadge as statusBadge, archiveBadge, indicator, meetingDate } from '../domain.js';


/* ═══════════════════════════════════════════════════════════════════════════ */

export async function meetingsView(container) {
  setTitle('الاجتماعات التدريبية');

  const editor = can('p_edit_minutes');

  if (editor) {
    const add = el('button', 'topbar-btn');
    add.type = 'button';
    add.setAttribute('aria-label', 'اجتماع جديد');
    add.innerHTML = '<i class="bi bi-plus-lg"></i>';
    add.addEventListener('click', openCreateSheet);
    setActions([add]);
  }

  const { meetings } = await api.listMeetings();

  if (!meetings.length) {
    container.replaceChildren(emptyState({
      icon: 'bi-journal-text',
      title: 'مفيش اجتماعات لسه',
      text: editor
        ? 'ابدأ باجتماع جديد: عنوان وتاريخ، وبعدين البنود.'
        : 'أول ما يتسجّل اجتماع هيظهر هنا.',
      actionLabel: editor ? 'اجتماع جديد' : null,
      onAction: editor ? openCreateSheet : null,
    }));
    return;
  }

  /* الفلتر والفرز محليين على الداتا اللي في الذاكرة — صفر طلبات مع أي ضغطة */
  const PREF_KEY = 'tl_meetings_view';
  let pref = { status: '', sort: 'desc' };
  try { pref = { ...pref, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; } catch { /* اختياري */ }
  if (![MSTATUS.draft, MSTATUS.held, MSTATUS.closed].includes(pref.status)) pref.status = '';
  if (pref.sort !== 'asc') pref.sort = 'desc';

  const chips = el('div', 'd-flex flex-wrap gap-2 mb-2');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'فلتر الحالة');
  const sortBtn = el('button', 'btn btn-outline-secondary btn-sm ms-auto');
  sortBtn.type = 'button';
  const summary = el('p', 'small text-secondary mb-2');
  summary.setAttribute('aria-live', 'polite');
  const list = el('div');

  const FILTERS = [
    ['', 'الكل'], [MSTATUS.draft, 'مسودة'], [MSTATUS.held, 'منعقد'], [MSTATUS.closed, 'مغلق'],
  ];
  const chipBtns = FILTERS.map(([value, label]) => {
    const b = el('button', 'btn btn-sm');
    b.type = 'button';
    b.addEventListener('click', () => { pref.status = value; draw(); });
    chips.append(b);
    return [value, label, b];
  });
  sortBtn.addEventListener('click', () => { pref.sort = pref.sort === 'desc' ? 'asc' : 'desc'; draw(); });
  chips.append(sortBtn);

  function draw() {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch { /* اختياري */ }
    for (const [value, label, b] of chipBtns) {
      const n = value ? meetings.filter((m) => m.status === value).length : meetings.length;
      const on = pref.status === value;
      b.className = 'btn btn-sm ' + (on ? 'btn-primary' : 'btn-outline-primary');
      b.setAttribute('aria-pressed', String(on));
      b.textContent = `${label} (${n})`;
    }
    sortBtn.innerHTML = pref.sort === 'desc'
      ? '<i class="bi bi-sort-down"></i> الأحدث أولًا'
      : '<i class="bi bi-sort-up"></i> الأقدم أولًا';

    const dir = pref.sort === 'desc' ? -1 : 1;
    const shown = meetings
      .filter((m) => !pref.status || m.status === pref.status)
      .sort((a, b) => dir * (String(a.date).localeCompare(String(b.date)) ||
                             String(a.created_at || '').localeCompare(String(b.created_at || ''))));
    summary.textContent = `${shown.length} من ${meetings.length} اجتماع`;
    list.replaceChildren();
    if (!shown.length) {
      list.append(emptyState({ icon: 'bi-funnel', title: 'مفيش اجتماعات بالحالة دي',
        text: 'جرّب حالة تانية أو «الكل».' }));
      return;
    }
    for (const m of shown) list.append(meetingCard(m));
  }

  container.replaceChildren(chips, summary, list);
  draw();
}


function meetingCard(m) {
  const card = el('a', 'card-soft d-block mb-2 text-decoration-none');
  card.href = '#/meetings/' + encodeURIComponent(m.id);

  const head = el('div', 'd-flex justify-content-between align-items-start gap-2');
  const info = el('div', 'min-w-0 flex-grow-1');
  info.innerHTML = `
    <div class="fw-bold">${esc(m.title)}</div>
    <div class="small text-secondary">
      ${esc(meetingDate(m.date))}${m.location ? ' · ' + esc(m.location) : ''}
    </div>
  `;
  const badges = el('div', 'd-flex flex-column align-items-end gap-1');
  badges.append(statusBadge(m.status));
  if (m.archived) badges.append(archiveBadge());
  head.append(info, badges);

  const counts = el('div', 'd-flex flex-wrap gap-3 small text-secondary mt-2');
  counts.innerHTML = `
    <span><i class="bi bi-list-ul"></i> ${m.items_count} بند</span>
    <span><i class="bi bi-people"></i> ${m.attendees_count} مشارك</span>
    <span><i class="bi bi-check2-square"></i> ${m.assignments_count} تطبيق</span>
  `;

  const bars = el('div', 'd-flex gap-3 mt-3');
  bars.append(
    indicator('إنجاز البنود', m.coverage),
    indicator('تسليم التكليفات', m.execution, { color: 'bg-success' }),
  );

  card.append(head, counts, bars);
  return card;
}


/* ═══════════════════════════════════════════════════════════════════════════
   اجتماع جديد
   ═══════════════════════════════════════════════════════════════════════════ */

function openCreateSheet() {
  const today = new Date().toISOString().slice(0, 10);

  const form = el('form');
  form.innerHTML = `
    <label class="form-label fw-semibold" for="m-title">عنوان الاجتماع</label>
    <input class="form-control mb-3" id="m-title" type="text" autocomplete="off"
           placeholder="اجتماع المحافظة الشهري" required>

    <label class="form-label fw-semibold" for="m-date">التاريخ</label>
    <input class="form-control mb-3" id="m-date" type="date" value="${today}" required>

    <label class="form-label fw-semibold" for="m-loc">المكان / المنصة <span class="text-secondary fw-normal">(اختياري)</span></label>
    <input class="form-control" id="m-loc" type="text" autocomplete="off" placeholder="قاعة التدريب / أونلاين">
    <div class="form-text">
      الاجتماع بيتعمل <span class="fw-bold">مسودة</span> — جهّز البنود، وابدأه لما يبدأ.
    </div>
  `;

  const save = el('button', 'btn btn-primary w-100', 'إنشاء الاجتماع');
  save.type = 'button';

  save.addEventListener('click', async () => {
    const title = $('#m-title', form).value.trim();
    const date = $('#m-date', form).value;
    const location = $('#m-loc', form).value.trim();

    if (!title) { toast('اكتب عنوان الاجتماع', { type: 'warn' }); return; }
    if (!date) { toast('اختار تاريخ الاجتماع', { type: 'warn' }); return; }

    setBusy(save, true, 'جاري الإنشاء...');
    try {
      const r = await api.createMeeting({ title, date, location });
      closeSheet();
      toast('اتعمل المحضر — ضيف بنوده', { type: 'success' });
      go('/meetings/' + encodeURIComponent(r.meeting.id));
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  openSheet({ title: 'اجتماع جديد', body: form, footer: save });
}
