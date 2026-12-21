// البحث — شاشة واحدة بتدوّر في الاجتماعات والبنود والتكليفات مرة واحدة
//
// كل بحث بيقرا التلات تبويبات كاملة على السيرفر، فالطلب بيتأخّر 400ms بعد
// آخر حرف. الموبايل بيكتب ببطء، ونداء لكل حرف بياكل كوتا اليوم على الفاضي.
//
// التصفية بالصلاحيات بتحصل على السيرفر — الواجهة بتخفي التبويب اللي مالوش
// نتايج أصلًا، وده تحسين شكلي مش أمان.

import { el, $, esc, emptyState, toastError, loadingState, fmtDate } from '../ui.js';
import { api } from '../api.js';
import { can } from '../store.js';
import { setTitle } from '../shell.js';
import { PERIODS, rangeOf, todayYmd } from '../periods.js';
import { ASTATUS, statusBadge, dueInfo } from '../assignments-ui.js';
import { sectorLabel } from '../domain.js';

const DEBOUNCE = 400;
const MIN_CHARS = 2;
const SORT_KEY = 'tl_search_sort';

const GROUPS = [
  { key: 'meetings',    label: 'اجتماعات' },
  { key: 'items',       label: 'بنود' },
  { key: 'assignments', label: 'تكليفات' },
];

export function searchView(container) {
  setTitle('بحث');

  const state = {
    q: '', from: '', to: '', status: '', period: 'all',
    active: 'meetings', data: null, seq: 0,
    sort: localStorage.getItem(SORT_KEY) === 'asc' ? 'asc' : 'desc',
  };
  let timer = null;

  /* ---------- حقل البحث ---------- */
  const box = el('div', 'card-soft');
  const input = el('input', 'form-control');
  input.type = 'search';
  input.placeholder = 'دوّر في المحاضر والبنود والتكليفات';
  input.autocomplete = 'off';

  const hint = el('div', 'form-text mb-0', 'حرفين على الأقل. البحث بيتجاهل التشكيل والهمزات.');
  box.append(input, hint);

  /* ---------- التصفية ---------- */
  const toggle = el('button', 'btn btn-sm btn-light border w-100 mt-3');
  toggle.type = 'button';
  toggle.innerHTML = '<i class="bi bi-sliders"></i> تصفية';

  const filters = el('div', 'mt-3 d-none');

  const period = el('select', 'form-select');
  period.id = 's-period';
  period.innerHTML = PERIODS.map((p) => `<option value="${p.key}">${esc(p.label)}</option>`).join('');

  const custom = el('div', 'row g-2 mt-1 d-none');
  const fromIn = el('input', 'form-control');
  fromIn.type = 'date';
  const toIn = el('input', 'form-control');
  toIn.type = 'date';
  const cf = el('div', 'col-6');
  cf.append(el('label', 'form-label small mb-1', 'من'), fromIn);
  const ct = el('div', 'col-6');
  ct.append(el('label', 'form-label small mb-1', 'إلى'), toIn);
  custom.append(cf, ct);

  const statusSel = el('select', 'form-select mt-2');
  statusSel.innerHTML = `
    <option value="">كل حالات التكليفات</option>
    <option value="${ASTATUS.open}">معلق</option>
    <option value="${ASTATUS.done}">منفذ</option>
    <option value="${ASTATUS.cancelled}">ملغي</option>
  `;

  const pLbl = el('label', 'form-label fw-semibold small mb-1', 'المدة');
  pLbl.htmlFor = 's-period';
  filters.append(pLbl, period, custom, statusSel);
  box.append(toggle, filters);

  toggle.addEventListener('click', () => filters.classList.toggle('d-none'));

  period.addEventListener('change', () => {
    state.period = period.value;
    custom.classList.toggle('d-none', state.period !== 'custom');
    if (state.period === 'custom') {
      if (!fromIn.value) fromIn.value = rangeOf('month').from;
      if (!toIn.value) toIn.value = todayYmd();
      return;                       // بينتظر المستخدم يظبط التاريخين
    }
    const r = rangeOf(state.period);
    state.from = r.from; state.to = r.to;
    run();
  });

  const onCustom = () => {
    state.from = fromIn.value;
    state.to = toIn.value;
    run();
  };
  fromIn.addEventListener('change', onCustom);
  toIn.addEventListener('change', onCustom);
  statusSel.addEventListener('change', () => { state.status = statusSel.value; run(); });

  /* ---------- التبويبات والنتايج ---------- */
  const tabsBar = el('ul', 'nav nav-pills gap-2 flex-nowrap my-3 d-none');
  const results = el('div');

  /* ترتيب بتاريخ الاجتماع */
  const sortBtn = el('button', 'btn btn-outline-secondary btn-sm d-none mb-2');
  sortBtn.type = 'button';
  sortBtn.addEventListener('click', () => {
    state.sort = state.sort === 'desc' ? 'asc' : 'desc';
    try { localStorage.setItem(SORT_KEY, state.sort); } catch { /* اختياري */ }
    const d = state.data;
    if (!d) return;
    /* لو فيه مجموعة مقصوصة عند السقف، الترتيب العكسي ليه نتايج تانية — من السيرفر */
    if (GROUPS.some((g) => d.more[g.key])) { run(); return; }
    draw();
  });

  const page = el('div');
  page.append(box, tabsBar, sortBtn, results);
  container.replaceChildren(page);
  input.focus();

  /* ═══ التشغيل ═══ */

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const v = input.value.trim();

    if (v.length < MIN_CHARS) {
      state.q = v;
      state.data = null;
      tabsBar.classList.add('d-none');
      sortBtn.classList.add('d-none');
      results.replaceChildren(v ? el('p', 'text-secondary small text-center py-4 mb-0',
        'اكتب حرفين على الأقل') : el('div'));
      return;
    }

    state.q = v;
    timer = setTimeout(run, DEBOUNCE);
  });

  async function run() {
    if (state.q.trim().length < MIN_CHARS) return;

    const seq = ++state.seq;
    results.replaceChildren(loadingState('بندوّر...'));

    try {
      const data = await api.search({
        q: state.q, from: state.from, to: state.to, status: state.status, sort: state.sort,
      });
      if (seq !== state.seq) return;      // رد قديم وصل متأخر — يتجاهل
      state.data = data;

      /* أول تبويب فيه نتايج */
      const first = GROUPS.find((g) => (data[g.key] || []).length);
      if (!data[state.active] || !data[state.active].length) {
        state.active = first ? first.key : 'meetings';
      }
      draw();
    } catch (err) {
      if (seq !== state.seq) return;
      results.replaceChildren();
      toastError(err);
    }
  }

  function draw() {
    const d = state.data;
    if (!d) return;

    /* ---------- التبويبات ---------- */
    tabsBar.replaceChildren();
    const visible = GROUPS.filter((g) =>
      g.key === 'assignments' ? true : d.scope.minutes);

    for (const g of visible) {
      const n = (d[g.key] || []).length;
      const li = el('li', 'nav-item flex-fill');
      const b = el('button', 'nav-link w-100 ' + (state.active === g.key ? 'active' : ''));
      b.type = 'button';
      b.innerHTML = `${esc(g.label)} <span class="badge text-bg-light border">${n}${d.more[g.key] ? '+' : ''}</span>`;
      b.addEventListener('click', () => { state.active = g.key; draw(); });
      li.append(b);
      tabsBar.append(li);
    }
    tabsBar.classList.remove('d-none');

    /* ---------- النتايج ---------- */
    results.replaceChildren();
    const dir = state.sort === 'asc' ? 1 : -1;
    const dateOf = (r) => String((state.active === 'meetings' ? r.date : r.meeting_date) || '');
    const rows = [...(d[state.active] || [])].sort((a, b) =>
      dir * dateOf(a).localeCompare(dateOf(b)) || (a.order || 0) - (b.order || 0));

    sortBtn.classList.toggle('d-none', !rows.length);
    sortBtn.innerHTML = state.sort === 'desc'
      ? '<i class="bi bi-sort-down"></i> الأحدث أولًا'
      : '<i class="bi bi-sort-up"></i> الأقدم أولًا';

    if (!rows.length) {
      const total = GROUPS.reduce((s, g) => s + (d[g.key] || []).length, 0);
      results.append(emptyState({
        icon: 'bi-search',
        title: total ? 'مفيش نتايج في التبويب ده' : 'مفيش نتايج',
        text: total
          ? 'شوف التبويبات التانية.'
          : 'جرّب كلمة أقصر، أو شيل التصفية بالمدة.',
      }));
      return;
    }

    for (const r of rows) results.append(card(r));

    if (d.more[state.active]) {
      results.append(el('p', 'text-secondary small text-center mt-2 mb-0',
        'فيه أكتر من كده — ضيّق البحث.'));
    }
  }

  function card(r) {
    if (state.active === 'meetings') return meetingCard(r);
    if (state.active === 'items') return itemCard(r);
    return asgCard(r);
  }

  function meetingCard(r) {
    const c = tapCard('/meetings/' + encodeURIComponent(r.id));
    const head = el('div', 'd-flex justify-content-between gap-2');
    const t = el('div', 'fw-semibold min-w-0');
    t.append(highlight(r.snippet));
    head.append(t, el('span', 'badge text-bg-light border flex-shrink-0', esc(r.status)));
    c.append(head, el('div', 'small text-secondary mt-1',
      `<i class="bi bi-calendar3"></i> ${esc(fmtDate(r.date))}`));
    return c;
  }

  function itemCard(r) {
    const c = tapCard('/meetings/' + encodeURIComponent(r.meeting_id));
    const t = el('div', 'fw-semibold');
    t.textContent = r.title;
    const s = el('div', 'small text-secondary mt-1');
    s.style.whiteSpace = 'pre-wrap';
    s.append(highlight(r.snippet));
    c.append(t, s, el('div', 'small text-secondary mt-2',
      `<i class="bi bi-journal-text"></i> ${esc(r.meeting_title)} · ${esc(fmtDate(r.meeting_date))}`));
    return c;
  }

  function asgCard(r) {
    /* التكليف بيتفتح في محضره لصاحب صلاحية المحاضر، وإلا في «تكليفاتي» */
    const target = can('p_view_minutes') || can('p_edit_minutes')
      ? '/meetings/' + encodeURIComponent(r.meeting_id)
      : '/';
    const c = tapCard(target);

    const head = el('div', 'd-flex justify-content-between gap-2');
    const t = el('div', 'fw-semibold min-w-0');
    const isSec = r.assignee_kind === 'قطاع' || !!r.sector_id;
    if (isSec) {
      const secBadge = el('span', 'badge text-bg-info me-1');
      secBadge.innerHTML = '<i class="bi bi-diagram-3"></i> قطاع';
      t.append(secBadge, ' ');
    }
    t.append(highlight(r.snippet));
    head.append(t, statusBadge(r.status));

    const due = dueInfo(r);
    const foot = el('div', `small mt-2 ${due.cls}`);
    foot.innerHTML = `<i class="bi bi-clock"></i> ${esc(due.text)}`;

    const who = isSec
      ? `<i class="bi bi-diagram-3"></i> <strong>${esc(sectorLabel(r.assignee_name, r.sector_leader_name))}</strong>`
      : (r.assignee_name ? `<i class="bi bi-person"></i> ${esc(r.assignee_name)}` : '');
    const meetingMeta = `<i class="bi bi-journal-text"></i> ${esc(r.meeting_title)}` +
      (r.meeting_date ? ` · ${esc(fmtDate(r.meeting_date))}` : '');

    c.append(head, el('div', 'small text-secondary mt-1',
      `${who ? who + ' · ' : ''}${meetingMeta}`), foot);
    return c;
  }

  return () => clearTimeout(timer);
}


/* ═══════════════════════════════════════════════════════════════════════════
   عناصر
   ═══════════════════════════════════════════════════════════════════════════ */

/* لينك حقيقي بيفتح في تبويب جديد — البحث ونتايجه بيفضلوا زي ما هم */
function tapCard(path) {
  const c = el('a', 'card-soft d-block mb-2 w-100 text-start text-reset text-decoration-none');
  c.href = '#' + path;
  c.target = '_blank';
  c.rel = 'noopener';
  return c;
}

/**
 * المقتطف جاي من السيرفر بنصه الأصلي + الجزء اللي طابق.
 * التلوين بيتعمل بـ textContent — مفيش أي HTML جاي من الداتا.
 */
function highlight({ text, mark }) {
  const wrap = el('span');
  const at = mark ? text.indexOf(mark) : -1;

  if (at < 0) { wrap.textContent = text; return wrap; }

  const before = document.createTextNode(text.slice(0, at));
  const hit = el('mark', 'p-0');
  hit.textContent = mark;
  const after = document.createTextNode(text.slice(at + mark.length));

  wrap.append(before, hit, after);
  return wrap;
}
