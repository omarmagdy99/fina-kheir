// الترتيب والمكافآت — لصاحب p_view_leaderboard
//
// التفصيل تحت كل اسم **مش رفاهية**: رقم مجرّد من غير تفسير بيخلق شكاوى.
// لما الفرد يشوف «غاب 3 مرات، اتأخر في تكليفين» الرقم بيبقى مفهوم.

import { el, esc, emptyState, toast, toastError, loadingState, fmtDate, copyText } from '../ui.js';
import { api } from '../api.js';
import { can, getUser } from '../store.js';
import { setTitle, setActions } from '../shell.js';
import { PERIODS, rangeOf, todayYmd } from '../periods.js';
import { sectorLabel } from '../domain.js';
import { compareText } from '../normalize.js';

const MERGE_KEY = 'tl_lb_merge';
function loadMerge() {
  try {
    const val = localStorage.getItem(MERGE_KEY);
    return val === null ? true : val === '1';
  } catch {
    return true;
  }
}
function saveMerge(on) {
  try {
    localStorage.setItem(MERGE_KEY, on ? '1' : '0');
  } catch { /* ignore */ }
}

const MODES = [
  { key: 'الاتنين', label: 'الاتنين' },
  { key: 'حضور',   label: 'الحضور' },
  { key: 'تنفيذ',  label: 'التنفيذ' },
];

export async function leaderboardView(container) {
  setTitle('الترتيب والمكافآت');

  if (!can('p_view_leaderboard')) {
    container.replaceChildren(emptyState({
      icon: 'bi-shield-lock-fill',
      title: 'مالكش صلاحية',
      text: 'الترتيب الكامل للي عنده صلاحية رؤيته. نقطك إنت في «تكليفاتي».',
    }));
    return;
  }

  const me = getUser();
  const state = { period: 'all', mode: 'الاتنين', scope: 'users', merge: loadMerge(), from: '', to: '', data: null };

  const page = el('div');
  const controls = el('div', 'card-soft');
  const custom = el('div', 'row g-2 mt-2 d-none');
  const scopeBar = el('ul', 'nav nav-pills gap-2 flex-nowrap mt-3');
  const modeBar = el('ul', 'nav nav-pills gap-2 flex-nowrap mt-2');
  const board = el('div');

  /* ---------- منتقي المدة ---------- */
  const sel = el('select', 'form-select');
  sel.id = 'lb-period';
  sel.innerHTML = PERIODS.map((p) => `<option value="${p.key}">${esc(p.label)}</option>`).join('');
  sel.addEventListener('change', () => {
    state.period = sel.value;
    custom.classList.toggle('d-none', state.period !== 'custom');

    if (state.period === 'custom') {
      /* البداية جاهزة بأول الشهر عشان المستخدم مايبصّش على حقلين فاضيين */
      if (!fromIn.value) fromIn.value = rangeOf('month').from;
      if (!toIn.value) toIn.value = todayYmd();
      fromIn.focus();
      return;
    }

    const r = rangeOf(state.period);
    state.from = r.from; state.to = r.to;
    load();
  });

  const lbl = el('label', 'form-label fw-semibold small mb-1', 'المدة');
  lbl.htmlFor = 'lb-period';
  controls.append(lbl, sel);

  const fromIn = el('input', 'form-control');
  fromIn.type = 'date';
  const toIn = el('input', 'form-control');
  toIn.type = 'date';
  toIn.value = todayYmd();

  const c1 = el('div', 'col-6');
  c1.append(el('label', 'form-label small mb-1', 'من'), fromIn);
  const c2 = el('div', 'col-6');
  c2.append(el('label', 'form-label small mb-1', 'إلى'), toIn);
  custom.append(c1, c2);

  const apply = el('button', 'btn btn-outline-primary w-100 mt-2', 'طبّق المدة');
  apply.type = 'button';
  apply.addEventListener('click', () => {
    if (fromIn.value && toIn.value && fromIn.value > toIn.value) {
      toast('تاريخ البداية بعد النهاية', { type: 'warn' });
      return;
    }
    state.from = fromIn.value;
    state.to = toIn.value;
    load();
  });
  const c3 = el('div', 'col-12');
  c3.append(apply);
  custom.append(c3);
  controls.append(custom);

  /* ---------- مفتاح الدمج (دمج القطاعات في مسؤوليها) ---------- */
  const mergeBox = el('div', 'form-check form-switch mt-3');
  const mergeIn = el('input', 'form-check-input');
  mergeIn.type = 'checkbox';
  mergeIn.id = 'lb-merge';
  mergeIn.checked = state.merge;
  const mergeLbl = el('label', 'form-check-label');
  mergeLbl.htmlFor = 'lb-merge';
  mergeLbl.innerHTML = `
    <span class="fw-semibold small d-block">دمج القطاعات في مسؤوليها</span>
    <span class="text-secondary small d-block" style="font-size: 0.78rem;">
      تضاف نقاط كل قطاع لمسؤوله وتظهر في قائمة واحدة
    </span>
  `;
  mergeIn.addEventListener('change', () => {
    state.merge = mergeIn.checked;
    saveMerge(state.merge);
    syncScopeBar();
    load();
  });
  mergeBox.append(mergeIn, mergeLbl);
  controls.append(mergeBox);

  /* ---------- النطاق (أفراد / قطاعات) ---------- */
  const SCOPES = [
    { key: 'users',   label: 'الأفراد' },
    { key: 'sectors', label: 'القطاعات' },
  ];
  for (const s of SCOPES) {
    const li = el('li', 'nav-item flex-fill');
    const b = el('button', 'nav-link w-100 ' + (state.scope === s.key ? 'active' : ''));
    b.type = 'button';
    b.textContent = s.label;
    b.addEventListener('click', () => {
      state.scope = s.key;
      [...scopeBar.querySelectorAll('.nav-link')].forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      load();
    });
    li.append(b);
    scopeBar.append(li);
  }
  controls.append(scopeBar);
  syncScopeBar();

  function syncScopeBar() {
    scopeBar.classList.toggle('d-none', state.merge);
    [...scopeBar.querySelectorAll('.nav-link')].forEach((x) => {
      x.disabled = state.merge;
    });
  }

  /* ---------- نوع النقط ---------- */
  for (const m of MODES) {
    const li = el('li', 'nav-item flex-fill');
    const b = el('button', 'nav-link w-100 ' + (state.mode === m.key ? 'active' : ''));
    b.type = 'button';
    b.textContent = m.label;
    b.addEventListener('click', () => {
      state.mode = m.key;
      [...modeBar.querySelectorAll('.nav-link')].forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      load();
    });
    li.append(b);
    modeBar.append(li);
  }
  controls.append(modeBar);

  page.append(controls, board);
  container.replaceChildren(page);

  async function load() {
    setActions([]);
    board.replaceChildren(loadingState('جاري الحساب...'));
    try {
      if (state.merge) {
        const [usersData, sectorsData, secListRes] = await Promise.all([
          api.leaderboard({
            from: state.from, to: state.to, mode: state.mode, scope: 'users',
          }),
          api.leaderboard({
            from: state.from, to: state.to, mode: state.mode, scope: 'sectors',
          }),
          api.listSectors().catch(() => ({ sectors: [] })),
        ]);
        state.data = mergeLeaderboardData(usersData, sectorsData, secListRes?.sectors || [], state.mode);
      } else {
        state.data = await api.leaderboard({
          from: state.from, to: state.to, mode: state.mode, scope: state.scope,
        });
      }
      draw();
    } catch (err) {
      toastError(err);
      board.replaceChildren();
    }
  }

  function copyLeaderboard() {
    const text = buildLeaderboardSummaryText(state);
    if (!text) {
      toast('مفيش بيانات في المدة دي لنسخها', { type: 'warn' });
      return;
    }
    copyText(text, 'تم نسخ الترتيب للواتساب 📋');
  }

  function draw() {
    const { rows, settings } = state.data;
    board.replaceChildren();

    if (!state.merge && state.scope === 'sectors' && state.mode === 'حضور') {
      setActions([]);
      board.append(emptyState({
        icon: 'bi-info-circle',
        title: 'القطاعات مالهاش حضور',
        text: 'القطاعات بتتنافس على تنفيذ التكليفات فقط. اختار «التنفيذ» أو «الاتنين».',
      }));
      return;
    }

    const active = rows.filter((r) => r.meetings || r.ontime || r.late || r.missed || r.shown_total > 0);
    if (!active.length) {
      setActions([]);
      board.append(emptyState({
        icon: 'bi-bar-chart',
        title: 'مفيش نقط في المدة دي',
        text: (!state.merge && state.scope === 'sectors')
          ? 'نقط القطاعات بتيجي من تنفيذ التكليفات المسندة للقطاع وليها موعد تسليم.'
          : 'النقط بتيجي من اجتماعات منعقدة ومن تكليفات ليها موعد تسليم.',
      }));
      return;
    }

    /* زرار في الشريط العلوي */
    const topCopy = el('button', 'topbar-btn');
    topCopy.type = 'button';
    topCopy.setAttribute('aria-label', 'نسخ الترتيب للواتساب');
    topCopy.innerHTML = '<i class="bi bi-whatsapp"></i>';
    topCopy.addEventListener('click', copyLeaderboard);
    setActions([topCopy]);

    /* شريط الترويسة وزرار النسخ أعلى القائمة */
    const headBar = el('div', 'd-flex justify-content-between align-items-center mt-3 mb-2');

    const note = el('div', 'text-secondary small');
    note.textContent = state.from || state.to
      ? `من ${state.from ? fmtDate(state.from) : 'البداية'} لـ ${state.to ? fmtDate(state.to) : 'النهارده'}`
      : 'كل المدة';

    const copyBtn = el('button', 'btn btn-sm btn-outline-success d-inline-flex align-items-center gap-1 flex-shrink-0');
    copyBtn.type = 'button';
    copyBtn.innerHTML = '<i class="bi bi-whatsapp"></i> نسخ للواتساب';
    copyBtn.addEventListener('click', copyLeaderboard);

    headBar.append(note, copyBtn);
    board.append(headBar);

    for (const r of rows) board.append(rowCard(r, settings));

    const legend = el('p', 'text-secondary small text-center mt-3 mb-0');
    if (!state.merge && state.scope === 'sectors') {
      const ontime = settings.sector_ontime !== undefined ? settings.sector_ontime : settings.ontime;
      const late = settings.sector_late !== undefined ? settings.sector_late : settings.late;
      const missed = settings.sector_missed !== undefined ? settings.sector_missed : settings.missed;
      legend.textContent = `تكليفات القطاعات: في الميعاد ${ontime} · متأخر ${late} · ما اتنفذش ${missed}`;
    } else {
      legend.textContent =
        `الأول ${settings.first} · متقدم ${settings.top} (لحد المركز ${settings.topSize}) · ` +
        `حاضر ${settings.present} · غايب ${settings.absent} | ` +
        `في الميعاد ${settings.ontime} · متأخر ${settings.late} · ما اتنفذش ${settings.missed}`;
    }
    board.append(legend);
  }

  function rowCard(r, settings) {
    const isSector = (!state.merge && state.scope === 'sectors') || (state.merge && (r.isSector || !!r.sector_id));
    const isMe = !isSector && r.user_id === me?.id;
    const card = el('div', 'card-soft mb-2' + (isMe ? ' border-primary' : ''));

    const top = el('div', 'd-flex align-items-center gap-2');
    const rank = el('span', 'rank-badge' + (r.rank > 3 ? ' plain' : ''));
    rank.textContent = String(r.rank);

    const name = el('div', 'flex-grow-1 min-w-0');
    const namePrefix = isSector ? '<i class="bi bi-diagram-3 text-info"></i> ' : '';
    const displayName = isSector ? sectorLabel(r.name, r.leader_name) : r.name;
    const subText = isSector
      ? `تنفيذ ${r.task_points} نقطة`
      : `حضور ${r.attend_points} · تنفيذ ${r.task_points}${state.merge && r.sectorBreakdownText ? ` (${esc(r.sectorBreakdownText)})` : ''}`;
    name.innerHTML = `
      <div class="fw-semibold">${namePrefix}${esc(displayName)}${isMe ? ' <span class="badge text-bg-light border">أنت</span>' : ''}</div>
      <div class="small text-secondary">${subText}</div>
    `;

    const total = el('div', 'text-end flex-shrink-0');
    total.innerHTML = `
      <div class="fs-5 fw-bold">${r.shown_total}</div>
      <div class="small text-secondary">نقطة</div>
    `;

    top.append(rank, name, total);
    card.append(top);

    /* ---------- التفصيل ---------- */
    const chips = el('div', 'd-flex flex-wrap gap-2 mt-2 small');
    const add = (text, cls) => {
      const c = el('span', `badge ${cls}`);
      c.textContent = text;
      chips.append(c);
    };

    if (!isSector && state.mode !== 'تنفيذ') {
      if (r.firsts) add(`أول ${r.firsts}`, 'text-bg-primary');
      if (r.top) add(`متقدم ${r.top}`, 'text-bg-info');
      if (r.present) add(`حاضر ${r.present}`, 'text-bg-light border');
      if (r.absent) add(`غايب ${r.absent}`, 'text-bg-danger');
    }
    if (state.mode !== 'حضور') {
      if (r.ontime) add(`في الميعاد ${r.ontime}`, 'text-bg-success');
      if (r.late) add(`متأخر ${r.late}`, 'text-bg-warning');
      if (r.missed) add(`ما اتنفذش ${r.missed}`, 'text-bg-danger');
    }
    if (!chips.children.length) add('مفيش نشاط في المدة دي', 'text-bg-light border');

    card.append(chips);
    return card;
  }

  await load();
}

/* ═══════════════════════════════════════════════════════════════════════════
   دمج بيانات الترتيب (الأفراد والقطاعات)
   ═══════════════════════════════════════════════════════════════════════════ */

export function mergeLeaderboardData(usersData, sectorsData, sectorsList = [], mode = 'الاتنين') {
  const usersRows = usersData?.rows || [];
  const sectorsRows = sectorsData?.rows || [];
  const settings = { ...(sectorsData?.settings || {}), ...(usersData?.settings || {}) };

  // sector_id -> leader_id (authoritative from tl_sectors via api.listSectors)
  const leaderIdBySecId = new Map();
  for (const s of sectorsList) {
    if (s && s.id) {
      leaderIdBySecId.set(String(s.id), s.leader_id ? String(s.leader_id) : null);
    }
  }

  // Clone user rows
  const mergedUsers = usersRows.map((u) => ({
    ...u,
    user_id: String(u.user_id),
    sector_points: 0,
    sector_contributions: [],
    sectorBreakdownText: '',
  }));
  const userById = new Map(mergedUsers.map((u) => [String(u.user_id), u]));

  const standaloneSectors = [];

  for (const sec of sectorsRows) {
    const sid = String(sec.sector_id || sec.id || '');
    const leaderId = leaderIdBySecId.has(sid)
      ? leaderIdBySecId.get(sid)
      : (sec.leader_id ? String(sec.leader_id) : null);

    const leader = leaderId ? userById.get(String(leaderId)) : null;

    if (leader) {
      if (mode !== 'حضور') {
        const pts = Number(sec.task_points || 0);
        leader.task_points += pts;
        leader.ontime = (leader.ontime || 0) + Number(sec.ontime || 0);
        leader.late = (leader.late || 0) + Number(sec.late || 0);
        leader.missed = (leader.missed || 0) + Number(sec.missed || 0);
        leader.total = leader.attend_points + leader.task_points;
        leader.sector_points += pts;
        if (pts !== 0 || sec.ontime || sec.late || sec.missed) {
          leader.sector_contributions.push({
            sector_id: sid,
            name: sec.name,
            points: pts,
          });
        }
      }
    } else {
      standaloneSectors.push({
        ...sec,
        sector_id: sid,
        id: sid,
        name: sec.name,
        leader_id: null,
        leader_name: null,
        isSector: true,
        attend_points: 0,
        task_points: Number(sec.task_points || 0),
        total: Number(sec.task_points || 0),
        ontime: Number(sec.ontime || 0),
        late: Number(sec.late || 0),
        missed: Number(sec.missed || 0),
        meetings: 0,
      });
    }
  }

  // Build breakdown text e.g. "منها X من قطاع Y"
  for (const u of mergedUsers) {
    if (u.sector_contributions && u.sector_contributions.length > 0) {
      const nonZero = u.sector_contributions.filter((c) => c.points !== 0);
      if (nonZero.length > 0) {
        const parts = nonZero.map((c) => {
          const raw = String(c.name || '').trim();
          const sName = raw.startsWith('قطاع ') ? raw : `قطاع ${raw}`;
          return `${c.points} من ${sName}`;
        });
        u.sectorBreakdownText = `منها ${parts.join(' و ')}`;
      }
    }
  }

  const allRows = [...mergedUsers, ...standaloneSectors];
  rankRows(allRows, mode);

  return {
    rows: allRows,
    settings,
    from: usersData?.from || sectorsData?.from || '',
    to: usersData?.to || sectorsData?.to || '',
    mode,
    scope: 'users',
  };
}

export function rankRows(rows, mode = 'الاتنين') {
  const modeTotal = (row) => {
    if (mode === 'حضور') return Number(row.attend_points || 0);
    if (mode === 'تنفيذ') return Number(row.task_points || 0);
    return Number(row.total || 0);
  };

  rows.sort((a, b) => {
    const av = modeTotal(a), bv = modeTotal(b);
    if (av !== bv) return bv - av;
    return compareText(a.name || '', b.name || '');
  });

  for (let i = 0; i < rows.length; i++) {
    rows[i].shown_total = modeTotal(rows[i]);
    rows[i].rank = (i > 0 && rows[i].shown_total === rows[i - 1].shown_total)
      ? rows[i - 1].rank
      : i + 1;
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   بناء نص ملخص الترتيب المناسب للواتساب
   ═══════════════════════════════════════════════════════════════════════════ */

export function buildLeaderboardSummaryText(state) {
  if (!state || !state.data || !state.data.rows) return '';
  const { rows, settings } = state.data;
  const isSector = !state.merge && state.scope === 'sectors';
  const active = rows.filter((r) => r.meetings || r.ontime || r.late || r.missed || r.shown_total > 0);
  if (!active.length) return '';

  const lines = [];

  /* 1. الترويسة */
  lines.push(isSector ? '🏢 *ترتيب وتنافس القطاعات*' : '🏆 *ترتيب ومكافآت المشاركين*');

  let periodText = 'كل المدة';
  if (state.from && state.to) {
    periodText = `من ${fmtDate(state.from)} إلى ${fmtDate(state.to)}`;
  } else if (state.from) {
    periodText = `من ${fmtDate(state.from)} إلى اليوم`;
  } else if (state.to) {
    periodText = `حتى ${fmtDate(state.to)}`;
  }
  lines.push(`🗓 *الفترة:* ${periodText}`);

  if (isSector) {
    lines.push(`📊 *نوع الترتيب:* نقاط تنفيذ تكليفات القطاعات`);
    lines.push(`🏢 *عدد القطاعات:* ${active.length}`);
  } else {
    const modeLabel = state.mode === 'حضور'
      ? 'نقاط الحضور فقط'
      : state.mode === 'تنفيذ'
        ? 'نقاط تنفيذ التكليفات فقط'
        : 'الإجمالي (حضور وتنفيذ)';
    lines.push(`📊 *نوع الترتيب:* ${modeLabel}${state.merge ? ' (مدمج مع القطاعات)' : ''}`);
    lines.push(`👥 *عدد المشاركين:* ${active.length}`);
  }
  lines.push('────────────────────────');

  /* 2. أيقونة المركز */
  const getMedal = (rank) => {
    if (rank === 1) return '🥇';
    if (rank === 2) return '🥈';
    if (rank === 3) return '🥉';
    return '🎖️';
  };

  /* 3. قائمة المشاركين أو القطاعات مع أسباب الترتيب */
  active.forEach((r) => {
    const medal = getMedal(r.rank);
    const rowIsSector = isSector || (state.merge && (r.isSector || !!r.sector_id));
    const itemTitle = rowIsSector ? sectorLabel(r.name, r.leader_name) : r.name;
    lines.push('');
    lines.push(`${medal} *المركز ${r.rank}: ${itemTitle}* — *${r.shown_total} نقطة*`);

    const taskParts = [];
    if (r.ontime) taskParts.push(`في الميعاد ${r.ontime}`);
    if (r.late) taskParts.push(`متأخر ${r.late}`);
    if (r.missed) taskParts.push(`ما اتنفذش ${r.missed}`);
    const taskStr = taskParts.length ? taskParts.join(' · ') : 'لا يوجد تكليفات';

    if (rowIsSector) {
      lines.push(`   • *التنفيذ (${r.task_points} نقطة):* ${taskStr}`);
    } else {
      const attParts = [];
      if (r.firsts) attParts.push(`أول ${r.firsts}`);
      if (r.top) attParts.push(`متقدم ${r.top}`);
      if (r.present) attParts.push(`حاضر ${r.present}`);
      if (r.absent) attParts.push(`غايب ${r.absent}`);

      const sectorNote = (state.merge && r.sectorBreakdownText) ? ` (${r.sectorBreakdownText})` : '';

      if (state.mode === 'الاتنين') {
        const attStr = attParts.length ? attParts.join(' · ') : 'لا يوجد حضور';
        lines.push(`   • *الحضور (${r.attend_points} نقطة):* ${attStr}`);
        lines.push(`   • *التنفيذ (${r.task_points} نقطة):* ${taskStr}${sectorNote}`);
      } else if (state.mode === 'حضور') {
        const attStr = attParts.length ? attParts.join(' · ') : 'لا يوجد حضور مسجل';
        lines.push(`   • *أسباب الحضور:* ${attStr}`);
      } else { // تنفيذ
        lines.push(`   • *أسباب التنفيذ:* ${taskStr}${sectorNote}`);
      }
    }
  });

  /* 4. نظام النقاط والخاتمة */
  lines.push('');
  lines.push('────────────────────────');
  if (settings) {
    lines.push(isSector ? '💡 *نظام احتساب نقاط القطاعات:*' : '💡 *نظام احتساب النقاط:*');
    if (isSector) {
      const ontime = settings.sector_ontime !== undefined ? settings.sector_ontime : settings.ontime;
      const late = settings.sector_late !== undefined ? settings.sector_late : settings.late;
      const missed = settings.sector_missed !== undefined ? settings.sector_missed : settings.missed;
      lines.push(`• التكليفات: في الميعاد (${ontime}) · متأخر (${late}) · ما اتنفذش (${missed})`);
    } else {
      if (state.mode !== 'تنفيذ') {
        lines.push(`• الحضور: أول (${settings.first}) · متقدم (${settings.top}) · حاضر (${settings.present}) · غايب (${settings.absent})`);
      }
      if (state.mode !== 'حضور') {
        lines.push(`• التكليفات: في الميعاد (${settings.ontime}) · متأخر (${settings.late}) · ما اتنفذش (${settings.missed})`);
      }
    }
    lines.push('────────────────────────');
  }
  lines.push('📱 _فينا خير_');

  return lines.join('\n');
}
