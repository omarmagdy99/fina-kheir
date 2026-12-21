// كل التكليفات — لصاحب p_view_all_assignments
//
// **نداء واحد بس** (`listAssignments`) وبعده كل حاجة محلية: التصفية والبحث
// والتجميع والنسخ. مفيش أي طلب للسيرفر مع أي حركة في الفلاتر — الاستثناء
// الوحيد هو «تعديل التكليف» اللي محتاج بنود اجتماعه.
//
// السبب مش السرعة بس: Apps Script عنده حد تشغيل يومي، وطلب لكل نقرة فلتر
// كان هياكله. الرد أصلًا بييجي فيه `meeting_title` و`meeting_date` و
// `item_title` جاهزين، فمفيش حاجة ناقصة نروح نجيبها.

import { el, $, esc, emptyState, toast, toastError, confirmDialog, copyText, fmtDate, searchPicker,
         contactButtons } from '../ui.js';
import { api } from '../api.js';
import { can } from '../store.js';
import { setTitle } from '../shell.js';
import { compareText, normText } from '../normalize.js';
import { ASTATUS, assignmentCard, openAssignmentDetail, isOverdue,
         dueInfo, openAssignmentSheet, promptStatusSheet, promptDeadlineSheet,
         runSequential, renderSelectionBar, todayYmd } from '../assignments-ui.js';
import { MSTATUS, sectorLabel } from '../domain.js';

const NO_ASSIGNEE = '(من غير مكلَّف)';
const DATE_FILTERS = {
  deadline: { label: 'موعد التسليم', period: 'التسليم', field: 'deadline' },
  meeting: { label: 'تاريخ الاجتماع', period: 'الاجتماع', field: 'meeting_date' },
  done: { label: 'تاريخ التنفيذ', period: 'التنفيذ', field: 'done_at' },
};
const DATE_OPTIONS = Object.entries(DATE_FILTERS).map(([value, { label }]) => ({ value, label }));
const DATE_OR = new Intl.ListFormat('ar', { type: 'disjunction' });

export async function assignmentsView(container) {
  setTitle('كل التكليفات');

  if (!can('p_view_all_assignments')) {
    container.replaceChildren(emptyState({
      icon: 'bi-shield-lock-fill',
      title: 'مالكش صلاحية',
      text: 'الشاشة دي للي عنده صلاحية رؤية كل التكليفات. تكليفاتك إنت في «تكليفاتي».',
    }));
    return;
  }

  /* القطاعات معاها عشان «الدمج» يعرف مسؤول كل قطاع. فشلها مايوقّفش الشاشة —
     الدمج بس هو اللي بيتعطل وتكليفات القطاع بتفضل تحت اسم القطاع. */
  /* أرقام التليفونات لأزرار الاتصال والواتساب — من `listUsers` اللي للمدير
     بس، فغير المدير مابيشوفش الأزرار أصلًا. فشلها بيشيل الأزرار وبس. */
  const [data, sectorsData, usersData] = await Promise.all([
    api.listAssignments(),
    api.listSectors().catch(() => ({ sectors: [] })),
    can('p_manage_users') ? api.listUsers().catch(() => ({ users: [] })) : { users: [] },
  ]);
  const phoneOf = new Map((usersData?.users || [])
    .filter((u) => u.phone).map((u) => [String(u.id), String(u.phone)]));
  let all = data.assignments;
  /** sector_id → اسم المسؤول (القطاع اللي من غير مسؤول مش في الخريطة) */
  const leaderOf = new Map((sectorsData?.sectors || [])
    .filter((s) => s.leader_id && s.leader_name)
    .map((s) => [String(s.id), s.leader_name]));
  const leaderIdOf = new Map((sectorsData?.sectors || [])
    .filter((s) => s.leader_id).map((s) => [String(s.id), String(s.leader_id)]));
  let comments = data.comments;

  if (!all.length) {
    container.replaceChildren(emptyState({
      icon: 'bi-check2-square',
      title: 'مفيش تكليفات لسه',
      text: 'التكليفات بتتسند من داخل محضر الاجتماع.',
    }));
    return;
  }

  const filters = { q: '', who: [], meeting: [], status: [], late: false, group: false, merge: loadMerge(),
    from: '', to: '', dateBy: ['deadline'], ...loadFilters() };
  if (filters.merge) filters.group = true;
  const collapsed = new Set();          // أسماء المجموعات المطويّة
  const teardown = [];                  // مستمعو `document` — بيتشالوا مع الشاشة

  let selectionMode = false;
  const selectedIds = new Set();
  let isOperating = false;
  let opProgress = '';

  /* ─────────── القوائم المشتقة من الداتا نفسها ─────────── */

  /* القائمة مش من التكليفات بس — كل الأفراد المفعّلين (للمدير) وكل القطاعات
     تظهر حتى لو مالهمش تكليفات. الأفراد الأول بالأبجدية، وبعدهم القطاعات
     بترتيبها في شاشة القطاعات. */
  const asgIsSector = (a) => a.assignee_kind === 'قطاع' || !!a.sector_id;
  const people = [...new Set([
    ...(usersData?.users || []).filter((u) => u.active !== false && u.name).map((u) => u.name),
    ...all.filter((a) => !asgIsSector(a)).map((a) => a.assignee_name || NO_ASSIGNEE),
  ])].sort(compareText);
  const sectorNames = [...new Set([
    ...(sectorsData?.sectors || []).filter((x) => x.active !== false && x.name).map((x) => x.name),
    ...all.filter(asgIsSector).map((a) => a.assignee_name).filter(Boolean),
  ])];
  const leaderBySectorName = new Map();
  for (const s of (sectorsData?.sectors || [])) {
    if (s.name) leaderBySectorName.set(s.name, s.leader_name || null);
  }
  for (const a of all) {
    if (asgIsSector(a) && a.assignee_name && a.sector_leader_name) {
      leaderBySectorName.set(a.assignee_name, a.sector_leader_name);
    }
  }

  /** الاجتماعات الموجودة فعلًا في التكليفات — الأحدث الأول */
  const meetings = (() => {
    const m = new Map();
    for (const a of all) {
      const id = a.meeting_id || '';
      if (!m.has(id)) {
        m.set(id, { id, title: a.meeting_title || '(اجتماع محذوف)', date: a.meeting_date || '', n: 0 });
      }
      m.get(id).n++;
    }
    return [...m.values()].sort((x, y) =>
      String(y.date).localeCompare(String(x.date)) || compareText(x.title, y.title));
  })();

  /* ─────────── شريط التصفية ─────────── */

  const bar = el('div', 'card-soft mb-3');

  const searchLabel = el('label', 'form-label fw-semibold small mb-1', 'اسم التكليف');
  searchLabel.htmlFor = 'f-query';
  const query = el('input', 'form-control mb-3');
  query.id = 'f-query';
  query.type = 'search';
  query.placeholder = 'دوّر باسم التكليف...';
  query.value = filters.q;
  query.addEventListener('input', () => { filters.q = query.value; draw(); });
  bar.append(searchLabel, query);

  function addPicker(key, title, allLabel, searchPlaceholder, options) {
    const label = el('label', 'form-label fw-semibold small mb-1');
    label.textContent = title;
    label.htmlFor = 'f-' + key;
    const picker = searchPicker({
      allLabel, searchPlaceholder, options, multiple: true, teardown,
      onPick: (values) => { filters[key] = values; draw(); },
    });
    picker.node.querySelector('button').id = label.htmlFor;
    picker.node.classList.add('mb-3');
    filters[key] = picker.set(filters[key]);
    bar.append(label, picker.node);
    return picker;
  }

  const whoPicker = addPicker('who', 'المكلَّف', 'كل المكلَّفين', 'دوّر باسم المكلَّف...', [
    ...people.map((p) => ({ value: p, label: p, hint: 'فرد' })),
    ...sectorNames.map((p) => ({ value: p, label: sectorLabel(p, leaderBySectorName.get(p)), hint: 'قطاع' })),
  ]);
  const meetingPicker = addPicker('meeting', 'الاجتماع', 'كل الاجتماعات', 'دوّر باسم الاجتماع...',
    meetings.map((m) => ({ value: m.id || '__deleted__', label: m.title, hint: m.date ? fmtDate(m.date) : '', count: m.n })));
  const statusPicker = addPicker('status', 'الحالة', 'كل الحالات', 'دوّر بالحالة...', [
    ...[ASTATUS.open, ASTATUS.done, ASTATUS.cancelled].map((value) => ({ value, label: value })),
    { value: 'claim', label: 'مستني اعتماد تاريخ التنفيذ' },
  ]);
  const rangeBox = el('fieldset', 'mb-2');
  rangeBox.innerHTML = `
    <legend class="form-label fw-semibold small mb-1" id="f-range-label"></legend>
    <div class="row g-2">
      <div class="col-6">
        <label class="form-label small mb-1" for="f-from">من</label>
        <input type="date" class="form-control" id="f-from">
      </div>
      <div class="col-6">
        <label class="form-label small mb-1" for="f-to">إلى</label>
        <input type="date" class="form-control" id="f-to">
      </div>
    </div>
  `;
  const rangeLabel = $('#f-range-label', rangeBox);
  bar.append(rangeBox);
  const datePicker = addPicker('dateBy', 'نوع التاريخ', 'كل أنواع التاريخ', 'دوّر بنوع التاريخ...', DATE_OPTIONS);

  /* المفتاحان جنب بعض — بياخدوا سطر واحد على الموبايل وسطرين لو ضاق */
  const switches = el('div', 'd-flex flex-wrap gap-3 mt-3');

  const lateSw = toggle('f-late', 'المتأخر بس', () => { filters.late = lateSw.input.checked; draw(); });
  const groupSw = toggle('f-group', 'تجميع حسب المكلَّف', () => {
    filters.group = groupSw.input.checked;
    collapsed.clear();
    draw();
  });
  /* الدمج = كل فرد وتحته تكليفاته **وتكليفات القطاع اللي هو مسؤوله**.
     بيفرض التجميع، لأن الدمج من غير مجموعات مالوش معنى. */
  const mergeSw = toggle('f-merge', 'دمج', () => {
    filters.merge = mergeSw.input.checked;
    saveMerge(filters.merge);
    if (filters.merge) filters.group = true;
    collapsed.clear();
    draw();
  });
  lateSw.input.checked = filters.late;
  groupSw.input.checked = filters.group;
  mergeSw.input.checked = filters.merge;
  switches.append(lateSw.node, groupSw.node, mergeSw.node);
  bar.append(switches);

  /* أزرار النسخ والتحديد ومسح التصفية */
  const tools = el('div', 'd-flex gap-2 mt-3');

  const copyBtn = el('button', 'btn btn-outline-primary flex-fill');
  copyBtn.type = 'button';
  copyBtn.innerHTML = '<i class="bi bi-copy"></i> نسخ';
  copyBtn.addEventListener('click', doCopy);

  const selectBtn = el('button', 'btn btn-outline-secondary flex-fill');
  selectBtn.type = 'button';
  selectBtn.innerHTML = '<i class="bi bi-check2-square"></i> تحديد';
  selectBtn.addEventListener('click', () => {
    selectionMode = !selectionMode;
    selectedIds.clear();
    draw();
  });

  const clearBtn = el('button', 'btn btn-light border flex-shrink-0');
  clearBtn.type = 'button';
  clearBtn.setAttribute('aria-label', 'مسح التصفية');
  clearBtn.innerHTML = '<i class="bi bi-x-circle"></i> مسح التصفية';
  clearBtn.addEventListener('click', () => {
    filters.q = ''; filters.who = []; filters.meeting = []; filters.status = []; filters.late = false;
    filters.from = ''; filters.to = ''; filters.dateBy = ['deadline'];
    query.value = '';
    $('#f-from', bar).value = '';
    $('#f-to', bar).value = '';
    lateSw.input.checked = false;
    whoPicker.reset(); meetingPicker.reset(); statusPicker.reset();
    datePicker.set(filters.dateBy);
    draw();
  });

  tools.append(copyBtn, selectBtn, clearBtn);
  bar.append(tools);

  for (const [id, key] of [['#f-from', 'from'], ['#f-to', 'to']]) {
    $(id, bar).addEventListener('change', (e) => { filters[key] = e.target.value; draw(); });
  }

  $('#f-from', bar).value = filters.from || '';
  $('#f-to', bar).value = filters.to || '';

  const summary = el('p', 'text-secondary small mb-2');
  const list = el('div');
  const page = el('div');
  page.append(bar, summary, list);

  /* ─────────── التصفية والترتيب ─────────── */

  const isSector = (a) => a.assignee_kind === 'قطاع' || !!a.sector_id;

  /** صاحب التكليف في المجموعات: مع الدمج تكليف القطاع بيروح لمسؤوله */
  function ownerOf(a) {
    if (filters.merge && isSector(a)) {
      const leader = leaderOf.get(String(a.sector_id || ''));
      if (leader) return leader;
    }
    return a.assignee_name || NO_ASSIGNEE;
  }

  /** حساب صاحب المجموعة — للاتصال. القطاع من غير دمج بيوصل لمسؤوله برضه */
  function ownerIdOf(a) {
    if (isSector(a)) return leaderIdOf.get(String(a.sector_id || '')) || '';
    return String(a.assignee_id || '');
  }

  /** تكليف قطاع اتنقل تحت اسم مسؤوله */
  const mergedIn = (a) => ownerOf(a) !== (a.assignee_name || NO_ASSIGNEE);

  function dateTypes() {
    return filters.dateBy.length ? filters.dateBy : Object.keys(DATE_FILTERS);
  }

  function inDateRange(a) {
    if (!filters.from && !filters.to) return true;
    /* لو المستخدم قلب المدى (من بعد إلى) بنعامله كأنه معدول بدل ما نرجّع فاضي */
    const [lo, hi] = filters.from && filters.to && filters.from > filters.to
      ? [filters.to, filters.from] : [filters.from, filters.to];
    return dateTypes().some((type) => {
      if (type === 'done' && a.status !== ASTATUS.done) return false;
      const day = String(a[DATE_FILTERS[type].field] || '').slice(0, 10);
      return !!day && (!lo || day >= lo) && (!hi || day <= hi);
    });
  }

  function shown() {
    const q = normText(filters.q);
    return all
      .filter((a) => !q || normText(a.text).includes(q))
      .filter((a) => !filters.who.length || filters.who.includes(ownerOf(a)) ||
        filters.who.includes(a.assignee_name || NO_ASSIGNEE))
      .filter((a) => !filters.meeting.length || filters.meeting.includes(a.meeting_id || '__deleted__'))
      .filter((a) => !filters.status.length || filters.status.some((status) =>
        status === 'claim' ? !!a.done_claim : a.status === status))
      .filter((a) => !filters.late || isOverdue(a))
      .filter(inDateRange)
      .sort((x, y) => (x.deadline || '9999').localeCompare(y.deadline || '9999'));
  }

  /** [{ name, items }] مرتبة بالاسم — المكلَّف اللي مالوش حساب بيتجمّع باسمه الحر */
  function grouped(rows) {
    const m = new Map();
    for (const a of rows) {
      const k = ownerOf(a);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(a);
    }
    return [...m.entries()]
      /* المجموعة «قطاع» لو كل اللي فيها تكليفات قطاع ومالهاش مسؤول اتدمجت فيه */
      .map(([name, items]) => ({ name, items, isSec: items.every((a) => isSector(a) && !mergedIn(a)) }))
      .sort((x, y) => compareText(x.name, y.name));
  }

  /* ─────────── الرسم ─────────── */

  function draw() {
    saveFilters(filters);
    rangeLabel.textContent = 'فترة ' + DATE_OR.format(dateTypes().map((type) => DATE_FILTERS[type].period));
    const rows = shown();
    const late = rows.filter(isOverdue).length;

    const bits = [`${rows.length} من ${all.length} تكليف`];
    if (filters.group) bits.push(`${grouped(rows).length} مكلَّف`);
    summary.innerHTML = bits.join(' · ') +
      (late ? ` · <span class="text-danger fw-bold">${late} متأخر</span>` : '');

    copyBtn.disabled = !rows.length;
    copyBtn.innerHTML = copyingPicked()
      ? `<i class="bi bi-copy"></i> نسخ المحدد (${selectedIds.size})`
      : '<i class="bi bi-copy"></i> نسخ';
    groupSw.input.checked = filters.group;
    groupSw.input.disabled = filters.merge;
    selectBtn.className = `btn ${selectionMode ? 'btn-secondary' : 'btn-outline-secondary'} flex-fill`;
    selectBtn.innerHTML = selectionMode
      ? '<i class="bi bi-x-lg"></i> إلغاء التحديد'
      : '<i class="bi bi-check2-square"></i> تحديد';

    list.replaceChildren();

    if (!rows.length) {
      list.append(el('p', 'text-secondary text-center py-4 mb-0', 'مفيش تكليفات بالتصفية دي'));
    } else if (!filters.group) {
      for (const a of rows) list.append(card(a, true));
    } else {
      for (const g of grouped(rows)) list.append(groupBlock(g));
    }

    /* شريط إجراءات التحديد */
    const oldBar = $('.selection-bar', page);
    if (oldBar) oldBar.remove();
    const oldSpacer = $('.selection-spacer', page);
    if (oldSpacer) oldSpacer.remove();

    if (selectionMode && selectedIds.size > 0) {
      const selectedList = all.filter((a) => selectedIds.has(a.id));
      const shownRows = shown();
      const allSelected = shownRows.length > 0 && shownRows.every((a) => selectedIds.has(a.id));

      const actions = [
        {
          id: 'copy',
          label: 'نسخ',
          icon: 'bi-copy',
          cls: 'btn-outline-primary',
          onClick: doCopy,
        },
        {
          id: 'status',
          label: 'تغيير الحالة',
          icon: 'bi-arrow-repeat',
          cls: 'btn-outline-primary',
          onClick: () => doBulkStatus(selectedList),
        },
        {
          id: 'deadline',
          label: 'موعد التسليم',
          icon: 'bi-calendar-event',
          cls: 'btn-outline-secondary',
          hidden: !can('p_edit_assignments') || selectedList.some((a) => a.meeting_archived),
          onClick: () => doBulkDeadline(selectedList),
        },
        {
          id: 'delete',
          label: 'حذف',
          icon: 'bi-trash',
          cls: 'btn-outline-danger',
          hidden: !can('p_edit_assignments') || selectedList.some((a) => a.meeting_status === MSTATUS.closed),
          onClick: () => doBulkDelete(selectedList),
        },
      ];

      const barNode = renderSelectionBar({
        count: selectedIds.size,
        allSelected,
        onToggleSelectAll: () => {
          if (allSelected) {
            for (const r of shownRows) selectedIds.delete(r.id);
          } else {
            for (const r of shownRows) selectedIds.add(r.id);
          }
          draw();
        },
        onClose: () => {
          selectionMode = false;
          selectedIds.clear();
          draw();
        },
        actions,
        isOperating,
        opProgress,
      });

      page.append(barNode, el('div', 'selection-spacer'));
    }
  }

  /* الكارت زرار، فأزرار التواصل بتتحط جنبه مش جواه. في وضع التحديد بتختفي
     عشان النقرة الغلط ماتفتحش واتساب وإنت بتحدد. */
  function card(a, showAssignee) {
    const node = baseCard(a, showAssignee);
    const ownerId = ownerIdOf(a);
    const phone = !selectionMode && ownerId && phoneOf.get(ownerId);
    if (!phone || a.status !== ASTATUS.open) return node;
    const row = el('div', 'contact-row');
    const col = el('div', 'contact-col');
    col.append(...contactButtons(phone, a.assignee_name || '', singleReminder(a)));
    row.append(node, col);
    return row;
  }

  function baseCard(a, showAssignee) {
    return assignmentCard(a, {
      showAssignee,
      showDoneDate: true,
      comments: comments.filter((c) => c.assignment_id === a.id).length,
      onTap: openDetail,
      selectable: selectionMode,
      selected: selectedIds.has(a.id),
      onSelect: (asg, isSelected) => {
        if (isSelected) selectedIds.add(asg.id);
        else selectedIds.delete(asg.id);
        draw();
      },
    });
  }

  /** مجموعة مكلَّف واحد — العنوان بيتطوى بالضغط عشان 30 فرد مايبقوش سكرول لا ينتهي */
  function groupBlock(g) {
    const wrap = el('div', 'mb-3');
    const isOpen = !collapsed.has(g.name);

    const done = g.items.filter((a) => a.status === ASTATUS.done).length;
    const overdue = g.items.filter(isOverdue).length;
    /* عدد المنفذ مالوش لازمة لو الفلتر على حالة غير «منفذ» */
    const showDone = !filters.status.length || filters.status.includes(ASTATUS.done);

    const isSec = g.isSec;
    const gLeader = isSec
      ? (g.items.map((a) => a.sector_leader_name).find(Boolean) || leaderOf.get(String(g.items[0]?.sector_id || '')) || leaderBySectorName.get(g.name))
      : null;
    const gDisplayName = isSec ? sectorLabel(g.name, gLeader) : g.name;
    const head = el('button', 'group-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(isOpen));
    head.innerHTML = `
      <i class="bi ${isOpen ? 'bi-chevron-down' : 'bi-chevron-left'} group-caret"></i>
      <span class="group-main">
        <span class="group-name">${isSec ? '<i class="bi bi-diagram-3 text-info"></i> ' : ''}${esc(gDisplayName)}</span>
        <span class="group-sub">
          ${g.items.length} تكليف${showDone ? ` · ${done} منفذ` : ''}${
            overdue ? ` · <span class="text-danger fw-bold">${overdue} متأخر</span>` : ''}
        </span>
      </span>
      <span class="badge text-bg-light border flex-shrink-0">${g.items.length}</span>
    `;
    head.addEventListener('click', () => {
      if (collapsed.has(g.name)) collapsed.delete(g.name);
      else collapsed.add(g.name);
      draw();
    });

    /* الأزرار برّه زرار العنوان — لينك جوه زرار HTML غلط والنقرة بتطوي المجموعة */
    const row = el('div', 'group-row');
    row.append(head);
    const ownerId = g.items.map(ownerIdOf).find(Boolean);
    const phone = ownerId && phoneOf.get(ownerId);
    if (phone) row.append(...contactLinks(phone, g));
    wrap.append(row);

    if (isOpen) {
      const box = el('div', 'group-body');
      /* الاسم مكرر في العنوان — مافيش لزوم يتكرر في كل كارت. الاستثناء
         تكليف القطاع اللي اتدمج تحت مسؤوله: الكارت لازم يقول «قطاع: …» */
      for (const a of g.items) box.append(card(a, mergedIn(a)));
      wrap.append(box);
    }

    return wrap;
  }

  /* ─────────── التواصل ─────────── */

  function contactLinks(phone, g) {
    return contactButtons(phone, g.name, reminderText(g));
  }

  /** تذكير بتكليف واحد — لصاحبه أو لمسؤول القطاع */
  function singleReminder(a) {
    let t = a.text || '';
    if (isSector(a)) {
      const lName = a.sector_leader_name || leaderOf.get(String(a.sector_id || '')) || leaderBySectorName.get(a.assignee_name);
      t += `\n(${sectorLabel(a.assignee_name, lName)})`;
    }
    if (a.deadline) t += `\nالموعد: ${fmtDate(a.deadline)}`;
    return ['السلام عليكم', 'بذكر حضرتك يا شيخ بالتكليف:', '', t].join('\n');
  }

  /** رسالة التذكير — المعلّق بس، لأن المنفذ والملغي مالهمش تذكير */
  function reminderText(g) {
    const open = g.items.filter((a) => a.status === ASTATUS.open);
    /* مفيش معلّق = مفيش تذكير — الواتساب بيفتح المحادثة فاضية */
    if (!open.length) return '';
    const lines = open.map((a, i) => {
      let t = `${i + 1}. ${a.text || ''}`;
      if (mergedIn(a)) {
        const lName = a.sector_leader_name || leaderOf.get(String(a.sector_id || '')) || leaderBySectorName.get(a.assignee_name);
        t += ` (${sectorLabel(a.assignee_name, lName)})`;
      }
      if (a.deadline) t += ` — الموعد: ${fmtDate(a.deadline)}`;
      return t;
    });
    /* ملخص سريع قبل القائمة — على المعلّق بس، والمقارنة باليوم */
    const today = todayYmd();
    const dueToday = open.filter((a) => a.deadline === today).length;
    const late = open.filter((a) => a.deadline && a.deadline < today).length;
    return [
      'السلام عليكم',
      'إزي حضرتك يا شيخ',
      'بذكر حضرتك بالتكليفات اللي عليك',
      `المطلوب النهارده: ${dueToday} · المتأخر: ${late}`,
      'التكاليف',
      '',
      ...lines,
    ].join('\n');
  }

  /* ─────────── النسخ ─────────── */

  /**
   * النص بيتبني على قد اللي على الشاشة بالظبط: نفس التصفية، ونفس التجميع.
   * مجمَّع = كل مكلَّف وتحته تكليفاته. مش مجمَّع = قائمة واحدة فيها اسم
   * المكلَّف في كل سطر. ومع التحديد: المحدد بس، بنفس الترتيب والتجميع.
   */
  function buildText(rows = shown(), picked = false) {
    const lines = [picked ? '*التكليفات المحددة*' : '*كل التكليفات*'];

    const active = [];
    if (filters.q.trim()) active.push('اسم التكليف: ' + filters.q.trim());
    if (filters.who.length) {
      active.push('المكلَّف: ' + filters.who.map((who) => leaderBySectorName.has(who)
        ? sectorLabel(who, leaderBySectorName.get(who)) : who).join('، '));
    }
    if (filters.meeting.length) active.push('الاجتماع: ' + filters.meeting.map((id) =>
      meetings.find((m) => (m.id || '__deleted__') === id)?.title || '').join('، '));
    if (filters.status.length) active.push('الحالة: ' + filters.status.map((status) =>
      status === 'claim' ? 'مستني اعتماد' : status).join('، '));
    if (filters.late) active.push('المتأخر بس');
    if (filters.from || filters.to) {
      active.push(DATE_OR.format(dateTypes().map((type) => DATE_FILTERS[type].label)) + ': ' +
        (filters.from ? 'من ' + fmtDate(filters.from) : '') +
        (filters.from && filters.to ? ' ' : '') +
        (filters.to ? 'إلى ' + fmtDate(filters.to) : ''));
    }
    if (filters.merge) active.push('مدمج');
    if (active.length) lines.push('_التصفية: ' + active.join(' · ') + '_');

    lines.push(`_${rows.length} تكليف_`);
    lines.push('────────────────────────');

    if (!filters.group) {
      for (const a of rows) lines.push(...asgLines(a, { withAssignee: true }));
      return lines.join('\n').trim();
    }

    /* عدد المنفذ مالوش لازمة (هيبقى صفر) لو الفلتر على حالة غير «منفذ» */
    const showDone = !filters.status.length || filters.status.includes(ASTATUS.done);
    for (const g of grouped(rows)) {
      const done = g.items.filter((x) => x.status === ASTATUS.done).length;
      const overdue = g.items.filter(isOverdue).length;
      const gLeader = g.isSec
        ? (g.items.map((x) => x.sector_leader_name).find(Boolean) || leaderOf.get(String(g.items[0]?.sector_id || '')) || leaderBySectorName.get(g.name))
        : null;
      const gTitle = g.isSec ? sectorLabel(g.name, gLeader) : g.name;
      const icon = g.isSec ? '🏢' : '👤';
      lines.push('');
      lines.push(`${icon} *${gTitle}* — ${g.items.length} تكليف${showDone ? ` · ${done} منفذ` : ''}${
        overdue ? ` · ${overdue} متأخر` : ''}`);
      for (const a of g.items) {
        lines.push(...asgLines(a, { withAssignee: mergedIn(a) }));
      }
    }

    return lines.join('\n').trim();
  }

  /** سطور تكليف واحد — كل التفاصيل اللي في الكارت والدرج */
  function asgLines(a, { withAssignee }) {
    const out = [''];
    out.push(`• ${a.text || ''}`);

    const meta = [];
    if (withAssignee) {
      const isSec = a.assignee_kind === 'قطاع' || !!a.sector_id;
      const lName = a.sector_leader_name || leaderOf.get(String(a.sector_id || '')) || leaderBySectorName.get(a.assignee_name);
      const whoText = isSec ? sectorLabel(a.assignee_name, lName) : (a.assignee_name || NO_ASSIGNEE);
      meta.push(`${isSec ? '🏢' : '👤'} ${whoText}`);
    }
    meta.push(`🏷 ${a.status}`);
    out.push('   ' + meta.join('  |  '));

    const due = dueInfo(a);
    out.push(`   ⏰ ${due.text}${a.deadline ? ` (${fmtDate(a.deadline)})` : ''}`);

    if (a.meeting_title) {
      out.push(`   🗓 ${a.meeting_title}${a.meeting_date ? ` — ${fmtDate(a.meeting_date)}` : ''}`);
    }
    if (a.item_title) out.push(`   📌 البند: ${a.item_title}`);

    if (a.status === ASTATUS.done && a.done_at) {
      out.push(`   ✓ تاريخ التنفيذ: ${fmtDate(a.done_at.slice(0, 10))}`);
    }

    const cmts = comments.filter((c) => c.assignment_id === a.id);
    if (cmts.length) {
      out.push(`   💬 ${cmts.length} تعليق`);
      const sortedCmts = cmts.slice().sort((x, y) => (x.created_at || '').localeCompare(y.created_at || ''));
      sortedCmts.forEach(c => {
        out.push(`      💬 _${c.author_name || 'مجهول'} · ${fmtDate(c.created_at)}:_ ${c.body || ''}`);
      });
    }

    return out;
  }

  /** وضع التحديد وفيه حاجة متحددة = النسخ على المحدد بس */
  const copyingPicked = () => selectionMode && selectedIds.size > 0;

  function doCopy() {
    const picked = copyingPicked();
    const rows = picked ? shown().filter((a) => selectedIds.has(a.id)) : shown();
    if (!rows.length) {
      toast(picked ? 'المحدد مش ظاهر بالتصفية دي' : 'مفيش حاجة تتنسخ بالتصفية دي', { type: 'warn' });
      return;
    }
    copyText(buildText(rows, picked),
      picked ? `اتنسخ ${rows.length} تكليف محدد 📋`
        : filters.group ? 'اتنسخ مجمَّع حسب المكلَّف 📋' : `اتنسخ ${rows.length} تكليف 📋`);
  }

  /* ─────────── الدرج ─────────── */

  function openDetail(a) {
    const editor = can('p_edit_assignments');
    const canEdit = editor && !a.meeting_archived;
    openAssignmentDetail({
      assignment: a,
      comments: comments.filter((c) => c.assignment_id === a.id),
      onChanged: (u) => { all = all.map((x) => (x.id === u.id ? { ...x, ...u } : x)); draw(); },
      onEdit: canEdit ? openAssignmentForm : null,
      onDuplicate: canEdit ? openAssignmentForm : null,
      onDeleted: editor && a.meeting_status !== MSTATUS.closed ? (d) => {
        all = all.filter((x) => x.id !== d.id);
        comments = comments.filter((c) => c.assignment_id !== d.id);
        draw();
      } : null,
    });
  }

  /**
   * اللي يقدر يفتح المحضر بيشوف كل بنوده. محرّر التكليفات من غير الصلاحية
   * دي يقدر يحتفظ بالبند المرتبط بالتكليف وبيستخدم كشف الأفراد من القائمة.
   */
  async function openAssignmentForm(a, defaults = null) {
    let ctx, formSectors;
    try {
      [ctx, formSectors] = await Promise.all([
        can('p_view_minutes') || can('p_edit_minutes') ? api.getMeeting(a.meeting_id) : {
          teachers: data.teachers,
          items: a.item_id ? [{ id: a.item_id, title: a.item_title }] : [],
        },
        api.listSectors().catch(() => sectorsData),
      ]);
    } catch {
      toast('مش قادر أفتح اجتماع التكليف ده', { type: 'error' });
      return;
    }
    if (ctx.meeting?.archived) {
      toast('ده محضر من الأرشيف — مايتعدّلش', { type: 'error' });
      return;
    }

    openAssignmentSheet({
      meetingId: a.meeting_id,
      teachers: ctx.teachers,
      sectors: formSectors?.sectors || [],
      items: ctx.items,
      assignment: defaults ? null : a,
      defaults,
      onSaved: async ([saved, ...added]) => {
        if (defaults || added.length) {
          await reloadData();
          draw();
          return;
        }
        /* السيرفر بيرجّع التكليف الخام — عنوان البند بيتحسب هنا */
        const item_title = ctx.items.find((i) => i.id === saved.item_id)?.title || '';
        all = all.map((x) => (x.id === saved.id ? { ...x, ...saved, item_title } : x));
        draw();
      },
    });
  }

  /* ─────────── العمليات الجماعية ─────────── */

  async function reloadData() {
    try {
      const fresh = await api.listAssignments();
      all = fresh.assignments;
      comments = fresh.comments;
    } catch (err) {
      toastError(err);
    }
  }

  async function doBulkDelete(selectedList) {
    if (isOperating) return;
    const ok = await confirmDialog({
      title: 'حذف التكليفات',
      body: `هتمسح ${selectedList.length} تكليف بكل تعليقاتهم. مفيش رجوع.`,
      confirmText: 'حذف',
      danger: true,
    });
    if (!ok) return;

    isOperating = true;
    opProgress = `جاري حذف 1 من ${selectedList.length}...`;
    draw();

    const { successes, failures } = await runSequential(
      selectedList,
      async (a) => {
        await api.deleteAssignment(a.id);
        selectedIds.delete(a.id);
      },
      (cur, total) => {
        opProgress = `جاري حذف ${cur} من ${total}...`;
        draw();
      }
    );

    await reloadData();
    isOperating = false;
    opProgress = '';

    if (failures.length === 0) {
      toast(successes.length > 1 ? `اتمسح ${successes.length} تكليف` : 'اتمسح التكليف', { type: 'success' });
      selectionMode = false;
    } else {
      toast(`نجح حذف ${successes.length} وفشل ${failures.length}`, { type: 'warn' });
    }
    draw();
  }

  async function doBulkStatus(selectedList) {
    if (isOperating) return;
    promptStatusSheet({
      canCancel: can('p_edit_assignments'),
      onPick: async (status) => {
        isOperating = true;
        opProgress = `جاري تحديث 1 من ${selectedList.length}...`;
        draw();

        const { successes, failures } = await runSequential(
          selectedList,
          async (a) => {
            await api.setAssignmentStatus(a.id, status);
            selectedIds.delete(a.id);
          },
          (cur, total) => {
            opProgress = `جاري تحديث ${cur} من ${total}...`;
            draw();
          }
        );

        await reloadData();
        isOperating = false;
        opProgress = '';

        if (failures.length === 0) {
          toast(status === ASTATUS.done ? 'تمام — اتسجل منفذ' : 'الحالة اتغيّرت', { type: 'success' });
          selectionMode = false;
        } else {
          toast(`نجح ${successes.length} وفشل ${failures.length}`, { type: 'warn' });
        }
        draw();
      },
    });
  }

  async function doBulkDeadline(selectedList) {
    if (isOperating) return;
    promptDeadlineSheet({
      onSave: async (dateVal) => {
        isOperating = true;
        opProgress = `جاري تحديث 1 من ${selectedList.length}...`;
        draw();

        const { successes, failures } = await runSequential(
          selectedList,
          async (a) => {
            await api.updateAssignment({
              id: a.id,
              deadline: dateVal,
              expected_updated_at: a.updated_at,
            });
            selectedIds.delete(a.id);
          },
          (cur, total) => {
            opProgress = `جاري تحديث ${cur} من ${total}...`;
            draw();
          }
        );

        await reloadData();
        isOperating = false;
        opProgress = '';

        if (failures.length === 0) {
          toast(dateVal ? `اتحدّث موعد ${successes.length} تكليف` : `اتمسح موعد ${successes.length} تكليف`, { type: 'success' });
          selectionMode = false;
        } else {
          toast(`نجح ${successes.length} وفشل ${failures.length}`, { type: 'warn' });
        }
        draw();
      },
    });
  }

  draw();
  container.replaceChildren(page);

  /* الموجّه بينده الدالة دي قبل ما الشاشة تتبدل — من غيرها مستمع الـ
     document بتاع الدروب داون بيفضل شغال بعد ما الشاشة تروح */
  return () => {
    selectionMode = false;
    selectedIds.clear();
    for (const fn of teardown) fn();
  };
}


/* الفلاتر بتتفتكر طول الجلسة (التبويب) — تروح شاشة تانية وترجع تلاقيها.
   `merge` ليه مفتاحه الدائم تحت، فمش بيتحفظ هنا. */
const FILTERS_KEY = 'tl_asg_filters';
const FILTER_FIELDS = ['q', 'who', 'meeting', 'status', 'late', 'group', 'from', 'to', 'dateBy'];
function loadFilters() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(FILTERS_KEY) || '{}');
    const out = {};
    for (const k of FILTER_FIELDS) if (k in raw) out[k] = raw[k];
    for (const key of ['who', 'meeting', 'status', 'dateBy']) {
      if (key in out) out[key] = (Array.isArray(out[key]) ? out[key] : out[key] ? [out[key]] : [])
        .filter((v) => typeof v === 'string');
    }
    if (typeof out.q !== 'string') out.q = '';
    return out;
  } catch { return {}; }
}
function saveFilters(f) {
  try {
    sessionStorage.setItem(FILTERS_KEY,
      JSON.stringify(Object.fromEntries(FILTER_FIELDS.map((k) => [k, f[k]]))));
  } catch { /* مش مهم */ }
}

/* حالة «دمج» بتتفتكر على الجهاز — راحة شخصية، فلو التخزين مقفول بترجع مطفية */
const MERGE_KEY = 'tl_asg_merge';
function loadMerge() {
  try { return localStorage.getItem(MERGE_KEY) === '1'; } catch { return false; }
}
function saveMerge(on) {
  try { localStorage.setItem(MERGE_KEY, on ? '1' : '0'); } catch { /* مش مهم */ }
}

/* ═══════════════════════════════════════════════════════════════════════════
   مفتاح تبديل صغير
   ═══════════════════════════════════════════════════════════════════════════ */

function toggle(id, label, onChange) {
  const node = el('div', 'form-check form-switch');
  const input = el('input', 'form-check-input');
  input.type = 'checkbox';
  input.id = id;
  const lbl = el('label', 'form-check-label');
  lbl.htmlFor = id;
  lbl.textContent = label;
  input.addEventListener('change', onChange);
  node.append(input, lbl);
  return { node, input };
}


