// تسجيل الحضور بالترتيب — أكتر شاشة معرّضة إنها تبوظ على تليفون
//
// القواعد من الخطة (9-هـ) وملزمة:
//   • نقرة على الاسم = «وصل» وياخد المركز التالي
//   • «مع اللي قبله» = تعادل، والترتيب تنافسي (1، 2، 2، 4)
//   • سهمين فوق/تحت للتصحيح — **مفيش drag & drop**
//   • «الكل حضر» = الكل حاضر من غير ترتيب (r:0) للاجتماع المستعجل

import { el, esc, setBusy, toast, toastError, emptyState, confirmDialog } from '../ui.js';
import { api } from '../api.js';
import { can } from '../store.js';
import { setTitle } from '../shell.js';
import { go } from '../router.js';
import { MSTATUS, meetingDate } from '../domain.js';
import { compareText } from '../normalize.js';

/** الترتيب التنافسي: اللي بعد المتعادلين بيقفز، فمايستفيدش من تعادل غيره */
function ranksOf(arrivals, ranked) {
  const out = [];
  arrivals.forEach((a, i) => {
    if (!ranked) { out.push(0); return; }
    out.push(i === 0 ? 1 : (a.tie ? out[i - 1] : i + 1));
  });
  return out;
}

export async function attendanceView(container, params) {
  setTitle('تسجيل الحضور');

  if (!can('p_edit_minutes')) {
    container.replaceChildren(emptyState({
      icon: 'bi-shield-lock-fill',
      title: 'مالكش صلاحية',
      text: 'تسجيل الحضور للي عنده صلاحية تحرير المحاضر.',
    }));
    return;
  }

  const data = await api.getMeeting(params.id);
  const meeting = data.meeting;
  const teachers = (data.teachers || []).slice()
    .sort((a, b) => compareText(a.name, b.name));

  if (meeting.status === MSTATUS.closed) {
    container.replaceChildren(emptyState({
      icon: 'bi-lock-fill',
      title: 'المحضر مغلق',
      text: 'افتح المحضر تاني قبل ما تعدّل الحضور.',
      actionLabel: 'رجوع للمحضر',
      onAction: () => go('/meetings/' + encodeURIComponent(meeting.id)),
    }));
    return;
  }

  const nameOf = Object.fromEntries(teachers.map((t) => [t.id, t.name]));

  /* ---------- الحالة الأولية من المحفوظ ---------- */
  const saved = (meeting.attendees || []).filter((a) => nameOf[a.u]);
  let ranked = saved.some((a) => a.r > 0) || saved.length === 0;
  let arrivals = saved.map((a, i, arr) => ({
    u: a.u,
    tie: i > 0 && a.r !== 0 && a.r === arr[i - 1].r,
  }));

  const page = el('div');
  const list = el('div');
  const spacer = el('div', 'savebar-space');

  /* ---------- شريط الحفظ الثابت ---------- */
  const savebar = el('div', 'savebar');
  const save = el('button', 'btn btn-primary w-100', 'حفظ الحضور');
  save.type = 'button';
  savebar.append(save);

  save.addEventListener('click', async () => {
    const rs = ranksOf(arrivals, ranked);
    const attendees = arrivals.map((a, i) => ({ u: a.u, r: rs[i] }));

    setBusy(save, true, 'جاري الحفظ...');
    try {
      await api.setAttendance(meeting.id, attendees, meeting.updated_at);
      toast(`اتسجّل حضور ${attendees.length}`, { type: 'success' });
      go('/meetings/' + encodeURIComponent(meeting.id));
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  /* ═══ الرسم ═══ */

  function draw() {
    const rs = ranksOf(arrivals, ranked);
    const present = new Set(arrivals.map((a) => a.u));
    const absent = teachers.filter((t) => !present.has(t.id));

    list.replaceChildren();

    /* ---------- الحاضرون ---------- */
    list.append(el('p', 'section-title',
      `الحاضرون (${arrivals.length} من ${teachers.length})`));

    if (!arrivals.length) {
      const hint = el('div', 'card-soft text-center text-secondary small');
      hint.textContent = 'دوس على اسم الفرد تحت أول ما يدخل.';
      list.append(hint);
    }

    arrivals.forEach((a, i) => {
      const card = el('div', 'card-soft mb-2');

      const top = el('div', 'd-flex align-items-center gap-2');
      const badge = el('span', 'rank-badge' + (ranked ? '' : ' plain'));
      badge.textContent = ranked ? String(rs[i]) : '✓';

      const name = el('div', 'flex-grow-1 min-w-0 fw-semibold');
      name.textContent = nameOf[a.u] || '(محذوف)';

      const out = el('button', 'btn btn-light border text-danger flex-shrink-0');
      out.type = 'button';
      out.setAttribute('aria-label', 'شيله من الحاضرين');
      out.innerHTML = '<i class="bi bi-x-lg"></i>';
      out.addEventListener('click', () => {
        arrivals = arrivals.filter((x) => x.u !== a.u);
        draw();
      });

      top.append(badge, name, out);
      card.append(top);

      if (ranked) {
        const bar = el('div', 'd-flex gap-2 mt-2');

        const tie = el('button',
          'btn btn-sm flex-fill ' + (a.tie ? 'btn-primary' : 'btn-outline-secondary'));
        tie.type = 'button';
        tie.innerHTML = '<i class="bi bi-link-45deg"></i> مع اللي قبله';
        tie.disabled = i === 0;
        tie.addEventListener('click', () => { a.tie = !a.tie; draw(); });

        bar.append(
          tie,
          arrowBtn('bi-arrow-up', 'فوق', i === 0, () => swap(i, i - 1)),
          arrowBtn('bi-arrow-down', 'تحت', i === arrivals.length - 1, () => swap(i, i + 1)),
        );
        card.append(bar);
      }

      list.append(card);
    });

    /* ---------- اللي لسه ما حضروش ---------- */
    list.append(el('p', 'section-title', `لسه ما حضروش (${absent.length})`));

    if (!absent.length) {
      const done = el('div', 'card-soft text-center text-secondary small');
      done.textContent = 'الكل حاضر.';
      list.append(done);
    }

    for (const t of absent) {
      const row = el('button', 'row-tap');
      row.type = 'button';
      row.innerHTML = `
        <i class="bi bi-plus-circle row-icon"></i>
        <span class="row-main"><span class="row-title">${esc(t.name)}</span></span>
        <span class="badge text-bg-light border flex-shrink-0">وصل</span>
      `;
      row.addEventListener('click', () => {
        arrivals = arrivals.concat([{ u: t.id, tie: false }]);
        draw();
      });
      list.append(row);
    }
  }

  function swap(i, j) {
    if (j < 0 || j >= arrivals.length) return;
    const next = arrivals.slice();
    [next[i], next[j]] = [next[j], next[i]];
    arrivals = next;
    draw();
  }

  /* ═══ الترويسة وأدوات سريعة ═══ */

  const head = el('div', 'card-soft');
  head.innerHTML = `
    <div class="fw-bold">${esc(meeting.title)}</div>
    <div class="small text-secondary">${esc(meetingDate(meeting.date))}</div>
  `;

  const tools = el('div', 'card-soft mt-3');

  const modeBox = el('div', 'form-check form-switch m-0');
  const mode = el('input', 'form-check-input');
  mode.type = 'checkbox';
  mode.id = 'att-ranked';
  mode.checked = ranked;
  const modeLbl = el('label', 'form-check-label');
  modeLbl.htmlFor = 'att-ranked';
  modeLbl.innerHTML = `
    <span class="fw-semibold">سجّل ترتيب الوصول</span>
    <span class="d-block small text-secondary">
      اقفلها لو مش فارقة — الكل هيتحسب «حاضر» من غير مراكز.
    </span>
  `;
  mode.addEventListener('change', () => { ranked = mode.checked; draw(); });
  modeBox.append(mode, modeLbl);

  const quick = el('div', 'd-flex gap-2 mt-3');

  const all = el('button', 'btn btn-outline-primary flex-fill');
  all.type = 'button';
  all.innerHTML = '<i class="bi bi-people-fill"></i> الكل حضر';
  all.addEventListener('click', () => {
    ranked = false;
    mode.checked = false;
    arrivals = teachers.map((t) => ({ u: t.id, tie: false }));
    draw();
    toast('الكل اتسجّل حاضر من غير ترتيب', { type: 'info' });
  });

  const clear = el('button', 'btn btn-outline-secondary flex-fill');
  clear.type = 'button';
  clear.innerHTML = '<i class="bi bi-eraser"></i> مسح الكل';
  clear.addEventListener('click', async () => {
    if (!arrivals.length) return;
    const ok = await confirmDialog({
      title: 'مسح الحضور',
      body: 'هتبدأ التسجيل من الأول. ده مش بيحفظ لوحده — لازم تدوس «حفظ الحضور» بعده.',
      confirmText: 'مسح',
    });
    if (!ok) return;
    arrivals = [];
    draw();
  });

  quick.append(all, clear);
  tools.append(modeBox, quick);

  page.append(head, tools, list, spacer);
  draw();
  container.replaceChildren(page, savebar);
}

function arrowBtn(icon, label, disabled, onClick) {
  const b = el('button', 'btn btn-sm btn-light border flex-fill');
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.innerHTML = `<i class="bi ${icon}"></i>`;
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
}
