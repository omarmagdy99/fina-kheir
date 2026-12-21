// المحضر — البنود والنقاش والحضور ومؤشرا الاجتماع
//
// كل الشاشة بتيجي من نداء واحد (`getMeeting`)، وبعدين كل تعديل بيحدّث
// الحالة المحلية ويعيد الرسم من غير ما يسأل السيرفر تاني. السبب: حد
// التشغيل اليومي في Apps Script، والشبكة على الموبايل.

import { el, $, esc, setBusy, toast, toastError, confirmDialog,
         openSheet, closeSheet, fmtDate, copyText } from '../ui.js';
import { api } from '../api.js';
import { can, getUser } from '../store.js';
import { setTitle, setActions } from '../shell.js';
import { go } from '../router.js';
import { MSTATUS, meetingStatusBadge as statusBadge, archiveBadge, indicator, meetingDate,
         calcCoverage, calcExecution, sectorLabel } from '../domain.js';
import { ASTATUS, assignmentCard, openAssignmentSheet,
         openAssignmentDetail, promptStatusSheet, promptDeadlineSheet,
         runSequential, renderSelectionBar } from '../assignments-ui.js';
import { normText } from '../normalize.js';
import { attachEnhance } from '../ai-enhance.js';

export async function meetingView(container, params, opts = {}) {
  const id = params.id;
  const embedded = opts.embedded || false;
  /* الجزء المدمج في شاشة المقارنة مايلمسش الشريط العلوي — ده ملك الشاشة الأم */
  if (!embedded) setTitle('محتوى الاجتماع');

  const [data, sectorsData] = await Promise.all([
    api.getMeeting(id),
    api.listSectors().catch(() => ({ sectors: [] })),
  ]);
  const state = {
    m: data.meeting,
    items: data.items,
    assignments: data.assignments,
    comments: data.comments,
    teachers: data.teachers || [],
    sectors: sectorsData?.sectors || [],
  };
  if (opts.onTitle) opts.onTitle(state.m.title);

  let selectionMode = null; // null | 'items' | 'assignments'
  const selectedItemIds = new Set();
  const selectedAsgIds = new Set();
  let isOperating = false;
  let opProgress = '';

  const editor = can('p_edit_minutes');
  const asgEditor = can('p_edit_assignments');
  const isClosed = () => state.m.status === MSTATUS.closed;
  const canEdit = () => editor && !isClosed();
  const canEditAssignments = () => asgEditor && !state.m.archived;

  function draw() {
    if (!embedded) {
      setTitle(state.m.title || 'المحضر');

      const actions = [];
      const picker = el('button', 'topbar-btn');
      picker.type = 'button';
      picker.setAttribute('aria-label', 'افتح اجتماع تاني جنبه');
      picker.innerHTML = '<i class="bi bi-plus-lg"></i>';
      picker.addEventListener('click', openCompareSheet);
      actions.push(picker);

      if (editor) {
        const edit = el('button', 'topbar-btn');
        edit.type = 'button';
        edit.setAttribute('aria-label', 'تعديل بيانات الاجتماع');
        edit.innerHTML = '<i class="bi bi-pencil"></i>';
        edit.addEventListener('click', () => openMeetingSheet({
          state,
          isClosed: isClosed(),
          onSaved: (m) => {
            state.m = { ...m, attendees: state.m.attendees };
            draw();
          },
          onDeleted: () => go('/meetings'),
        }));
        actions.push(edit);
      }
      setActions(actions);
    }

    const page = el('div');
    /* العنوان ظاهر مرتين في وضع المقارنة — في ترويسة النص وفي كارت الاجتماع،
       فمافيش داعي لعنوان تالت هنا */
    page.append(header(), stats());
    if (isClosed()) page.append(closedNote());
    page.append(attendanceCard(), itemsSection(), assignmentsSection());

    /* شريط إجراءات التحديد للبنود */
    if (selectionMode === 'items' && selectedItemIds.size > 0) {
      const selectedList = state.items.filter((it) => selectedItemIds.has(it.id));
      const allSelected = state.items.length > 0 && state.items.every((it) => selectedItemIds.has(it.id));

      const barNode = renderSelectionBar({
        count: selectedItemIds.size,
        allSelected,
        onToggleSelectAll: () => {
          if (allSelected) {
            selectedItemIds.clear();
          } else {
            for (const it of state.items) selectedItemIds.add(it.id);
          }
          draw();
        },
        onClose: () => {
          selectionMode = null;
          selectedItemIds.clear();
          draw();
        },
        actions: [
          {
            id: 'delete',
            label: 'حذف',
            icon: 'bi-trash',
            cls: 'btn-outline-danger',
            hidden: !canEdit(),
            onClick: () => doBulkDeleteItems(selectedList),
          },
        ],
        isOperating,
        opProgress,
      });

      page.append(barNode, el('div', 'selection-spacer'));
    } else if (selectionMode === 'assignments' && selectedAsgIds.size > 0) {
      /* شريط إجراءات التحديد للتكليفات */
      const selectedList = state.assignments.filter((a) => selectedAsgIds.has(a.id));
      const allSelected = state.assignments.length > 0 && state.assignments.every((a) => selectedAsgIds.has(a.id));

      const actions = [
        {
          id: 'status',
          label: 'تغيير الحالة',
          icon: 'bi-arrow-repeat',
          cls: 'btn-outline-primary',
          onClick: () => doBulkAsgStatus(selectedList),
        },
        {
          id: 'deadline',
          label: 'موعد التسليم',
          icon: 'bi-calendar-event',
          cls: 'btn-outline-secondary',
          hidden: !canEditAssignments(),
          onClick: () => doBulkAsgDeadline(selectedList),
        },
        {
          id: 'delete',
          label: 'حذف',
          icon: 'bi-trash',
          cls: 'btn-outline-danger',
          hidden: !asgEditor || isClosed(),
          onClick: () => doBulkDeleteAsgs(selectedList),
        },
      ];

      const barNode = renderSelectionBar({
        count: selectedAsgIds.size,
        allSelected,
        onToggleSelectAll: () => {
          if (allSelected) {
            selectedAsgIds.clear();
          } else {
            for (const a of state.assignments) selectedAsgIds.add(a.id);
          }
          draw();
        },
        onClose: () => {
          selectionMode = null;
          selectedAsgIds.clear();
          draw();
        },
        actions,
        isOperating,
        opProgress,
      });

      page.append(barNode, el('div', 'selection-spacer'));
    }

    container.replaceChildren(page);
  }

  async function openCompareSheet() {
    const { meetings } = await api.listMeetings();
    const others = meetings.filter((m) => m.id !== state.m.id);
    
    // Sort newest date first
    others.sort((a, b) => b.date.localeCompare(a.date));
    
    const body = el('div');
    const search = el('input', 'form-control mb-3');
    search.type = 'search';
    search.placeholder = 'بحث...';
    search.style.fontSize = '16px'; // Ensures >= 16px as required
    
    const list = el('div');
    
    const renderList = (q) => {
      list.innerHTML = '';
      const term = normText(q);
      const filtered = others.filter(m => {
        const title = normText(m.title);
        return !term || title.includes(term);
      });
      
      if (!filtered.length) {
        const empty = el('div', 'text-secondary small text-center mt-3');
        empty.textContent = 'مفيش اجتماعات تانية.';
        list.append(empty);
        return;
      }
      
      for (const m of filtered) {
        const row = el('button', 'row-tap border-0 text-start d-flex align-items-center justify-content-between');
        row.style.minHeight = '44px';
        row.style.width = '100%';
        row.style.background = 'transparent';
        
        const info = el('div', 'min-w-0 flex-grow-1');
        info.innerHTML = `
          <div class="fw-bold">${esc(m.title)}</div>
          <div class="small text-secondary">${esc(meetingDate(m.date))}</div>
        `;
        row.append(info, statusBadge(m.status));
        
        row.addEventListener('click', async () => {
          const ok = await confirmDialog({
            title: 'مقارنة',
            body: `تفتح «${m.title}» جنب الاجتماع المفتوح؟`,
            confirmText: 'افتح',
            danger: false
          });
          if (ok) {
            closeSheet();
            go(`/meetings/${encodeURIComponent(state.m.id)}/compare/${encodeURIComponent(m.id)}`);
          }
        });
        list.append(row);
      }
    };
    
    search.addEventListener('input', (e) => renderList(e.target.value));
    renderList('');
    
    body.append(search, list);
    
    openSheet({
      title: 'افتح اجتماع تاني جنبه',
      body
    });
  }

  /* ═══ الترويسة ═══ */

  function header() {
    const card = el('div', 'card-soft');

    const top = el('div', 'd-flex justify-content-between align-items-start gap-2');
    const info = el('div', 'min-w-0');
    info.innerHTML = `
      <div class="fw-bold fs-5">${esc(state.m.title)}</div>
      <div class="small text-secondary">
        <i class="bi bi-calendar3"></i> ${esc(meetingDate(state.m.date))}
        ${state.m.location ? '· <i class="bi bi-geo-alt"></i> ' + esc(state.m.location) : ''}
      </div>
    `;
    const badges = el('div', 'd-flex flex-column align-items-end gap-1');
    badges.append(statusBadge(state.m.status));
    if (state.m.archived) badges.append(archiveBadge());
    top.append(info, badges);
    card.append(top);

    if (state.m.archived) {
      card.append(el('p', 'small text-secondary mt-2 mb-0',
        'محضر قديم من قبل التطبيق — اتنقل للرجوع والبحث، ومالوش نقط حضور ولا تنفيذ.'));
    }

    if (editor) {
      const actions = el('div', 'd-grid gap-2 mt-3');

      if (state.m.status === MSTATUS.draft) {
        actions.append(bigBtn('btn-primary', 'bi-play-fill', 'ابدأ الاجتماع',
          () => setStatus(MSTATUS.held, 'الاجتماع بدأ — سجّل الحضور والنقاش')));
      } else if (state.m.status === MSTATUS.held) {
        actions.append(bigBtn('btn-success', 'bi-lock-fill', 'إقفال المحضر', closeMeeting));
      } else {
        actions.append(bigBtn('btn-outline-secondary', 'bi-unlock-fill', 'إعادة فتح المحضر',
          () => setStatus(MSTATUS.held, 'المحضر اتفتح تاني')));
      }

      card.append(actions);
    }

    if (can('p_export')) {
      const exp = el('div', 'd-grid mt-2');
      exp.append(bigBtn('btn-outline-secondary', 'bi-file-earmark-pdf', 'تصدير PDF',
        (e) => exportPdf(e.currentTarget, state.m.id)));
      card.append(exp);
    }

    /* النسخ بدل الإرسال: المحضر بيتلزق في أي مكان — واتساب، مجموعة، إيميل */
    const copyBtn = el('div', 'd-grid mt-2');
    copyBtn.append(bigBtn('btn-outline-secondary', 'bi-copy', 'نسخ ملخص الاجتماع',
      () => copyText(buildSummaryText(state), 'تم نسخ ملخص الاجتماع — الزقه في أي مكان 📋')));
    card.append(copyBtn);

    return card;
  }

  function closedNote() {
    const n = el('div', 'alert alert-success mt-3 mb-0 py-2 small');
    n.innerHTML = '<i class="bi bi-lock-fill"></i> المحضر مغلق والتعديل عليه مقفول.';
    if (!state.m.archived) n.append(' إضافة وتعديل التكليفات متاحين للي عنده الصلاحية.');
    return n;
  }

  function stats() {
    const card = el('div', 'card-soft mt-3');
    const bars = el('div', 'd-flex gap-3');
    bars.append(
      indicator('إنجاز البنود', calcCoverage(state.items), {
        hint: `${state.items.filter((i) => i.discussed).length} من ${state.items.length} بند`,
      }),
      indicator('تسليم التكليفات', calcExecution(state.assignments), {
        color: 'bg-success',
        hint: `${state.assignments.filter((a) => a.status === 'منفذ').length} من ` +
              `${state.assignments.filter((a) => a.status !== 'ملغي').length} تطبيق`,
      }),
    );
    card.append(bars);
    return card;
  }

  /* ═══ الحضور والمشاركون ═══ */

  function attendanceCard() {
    const wrap = el('div');
    wrap.append(el('p', 'section-title', 'الحضور'));

    const card = el('div', 'card-soft');
    const att = state.m.attendees || [];
    /* حضور من غير حساب في التطبيق — بالاسم بس ومالوش نقط */
    const guests = state.m.guests || [];

    if (!att.length && !guests.length) {
      card.append(el('p', 'text-secondary small mb-0', 'مفيش حضور مسجّل لسه.'));
    } else {
      const chips = el('div', 'd-flex flex-wrap gap-2');
      for (const a of att) {
        const chip = el('span', 'badge text-bg-light border d-inline-flex align-items-center gap-1');
        chip.innerHTML = a.r
          ? `<span class="fw-bold text-primary">${a.r}</span> ${esc(a.name)}`
          : esc(a.name);
        chips.append(chip);
      }
      for (const g of guests) {
        const chip = el('span', 'badge text-bg-light border border-dashed text-secondary d-inline-flex align-items-center gap-1');
        chip.title = 'حضر — ومالوش حساب في التطبيق';
        chip.innerHTML = `<i class="bi bi-person-dash"></i> ${esc(g)}`;
        chips.append(chip);
      }
      card.append(
        el('p', 'small text-secondary mb-2', `${att.length + guests.length} مشارك`),
        chips,
      );
    }

    if (canEdit()) {
      const btn = el('button', 'btn btn-outline-primary w-100 mt-3');
      btn.type = 'button';
      btn.innerHTML = '<i class="bi bi-person-check"></i> تسجيل الحضور';
      btn.addEventListener('click', () => go(`/meetings/${encodeURIComponent(state.m.id)}/attendance`));
      card.append(btn);
    }

    wrap.append(card);
    return wrap;
  }

  /* ═══ البنود ═══ */

  function itemsSection() {
    const wrap = el('div');

    const head = el('div', 'd-flex align-items-center justify-content-between');
    head.append(el('p', 'section-title mb-0', `البنود (${state.items.length})`));

    const tools = el('div', 'd-flex align-items-center gap-2');
    if (canEdit() && state.items.length > 0 && selectionMode !== 'assignments') {
      const selBtn = el('button', `btn btn-sm ${selectionMode === 'items' ? 'btn-secondary' : 'btn-outline-secondary'}`);
      selBtn.type = 'button';
      selBtn.innerHTML = selectionMode === 'items'
        ? '<i class="bi bi-x-lg"></i> إلغاء'
        : '<i class="bi bi-check2-square"></i> تحديد';
      selBtn.addEventListener('click', () => {
        if (selectionMode === 'items') {
          selectionMode = null;
          selectedItemIds.clear();
        } else {
          selectionMode = 'items';
          selectedItemIds.clear();
          selectedAsgIds.clear();
        }
        draw();
      });
      tools.append(selBtn);
    }

    if (canEdit() && selectionMode !== 'items') {
      const add = el('button', 'btn btn-sm btn-primary');
      add.type = 'button';
      add.innerHTML = '<i class="bi bi-plus-lg"></i> بند جديد';
      add.addEventListener('click', () => openItemSheet({
        meetingId: state.m.id,
        item: null,
        onSaved: (item) => {
          state.items = state.items.concat([item]);
          draw();
        },
      }));
      tools.append(add);
    }
    head.append(tools);
    wrap.append(head);

    if (!state.items.length) {
      const empty = el('div', 'card-soft text-center');
      empty.innerHTML = `
        <div class="text-secondary small">
          مفيش بنود لسه.${canEdit() ? ' ضيف البنود قبل بدء الاجتماع.' : ''}
        </div>
      `;
      wrap.append(empty);
      return wrap;
    }

    state.items.forEach((it, idx) => wrap.append(itemCard(it, idx)));
    return wrap;
  }

  function itemCard(it, idx) {
    const isItemSelectable = selectionMode === 'items';
    const isSelected = selectedItemIds.has(it.id);

    const card = el('div', 'card-soft mb-2' + (isSelected ? ' card-selected' : ''));

    if (isItemSelectable) {
      card.setAttribute('role', 'checkbox');
      card.setAttribute('aria-checked', String(isSelected));
      card.setAttribute('tabindex', '0');
      card.style.cursor = 'pointer';

      card.addEventListener('click', (e) => {
        if (e.target.closest('.item-asg-box')) return;
        e.preventDefault();
        if (selectedItemIds.has(it.id)) selectedItemIds.delete(it.id);
        else selectedItemIds.add(it.id);
        draw();
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          if (selectedItemIds.has(it.id)) selectedItemIds.delete(it.id);
          else selectedItemIds.add(it.id);
          draw();
        }
      });
    }

    const top = el('div', 'd-flex align-items-start gap-2');

    if (isItemSelectable) {
      const chkWrap = el('div', 'd-flex align-items-center justify-content-center flex-shrink-0 mt-1');
      chkWrap.style.minWidth = '44px';
      chkWrap.style.minHeight = '44px';
      const chk = el('input', 'form-check-input m-0');
      chk.type = 'checkbox';
      chk.checked = isSelected;
      chk.setAttribute('aria-label', `تحديد: ${it.title}`);
      chk.style.pointerEvents = 'none';
      chkWrap.append(chk);
      top.append(chkWrap);
    }

    /* الرقم زرار لما يكون في أكتر من بند ومسموح بالتعديل — دوسة عليه
       بتفتح درج النقل. في وضع التحديد بيرجع مجرد رقم، عشان الدوسة على
       الكارت تفضل معناها «حدّد» مش حاجة تانية. */
    const canReorder = canEdit() && state.items.length > 1 && selectionMode !== 'items';
    const num = el(canReorder ? 'button' : 'span',
      'badge text-bg-light border flex-shrink-0 mt-1 d-inline-flex align-items-center justify-content-center');
    num.textContent = String(idx + 1);
    if (canReorder) {
      num.type = 'button';
      num.style.minWidth = '44px';
      num.style.minHeight = '44px';
      num.title = 'انقل البند لموضع تاني';
      num.setAttribute('aria-label', `البند رقم ${idx + 1} — انقله لموضع تاني`);
      num.addEventListener('click', (e) => {
        e.stopPropagation();
        openReorderSheet(idx);
      });
    }

    const body = el('div', 'flex-grow-1 min-w-0');
    const title = el('div', 'fw-semibold');
    title.textContent = it.title;
    body.append(title);

    if (it.discussion) {
      const d = el('div', 'small text-secondary mt-1');
      d.style.whiteSpace = 'pre-wrap';
      d.textContent = it.discussion;
      body.append(d);
    }
    top.append(num, body);

    if (isItemSelectable) {
      card.append(top, itemAssignments(it));
      return card;
    }

    if (!canEdit()) {
      const tag = el('span', `badge flex-shrink-0 ${it.discussed ? 'text-bg-success' : 'text-bg-light border'}`);
      tag.textContent = it.discussed ? 'نوقش' : 'ما اتناقشش';
      top.append(tag);
      card.append(top, itemAssignments(it));
      return card;
    }

    /* مفتاح «نوقش» — بيحرّك مؤشر التغطية على طول */
    const sw = el('div', 'form-check form-switch flex-shrink-0 m-0');
    const input = el('input', 'form-check-input');
    input.type = 'checkbox';
    input.id = 'disc-' + it.id;
    input.checked = it.discussed;
    const lbl = el('label', 'form-check-label small');
    lbl.htmlFor = input.id;
    lbl.textContent = 'نوقش';
    input.addEventListener('change', async () => {
      input.disabled = true;
      try {
        await api.setItemDiscussed(it.id, input.checked);
        it.discussed = input.checked;
        draw();
      } catch (err) {
        toastError(err);
        input.checked = it.discussed;
        input.disabled = false;
      }
    });
    sw.append(input, lbl);
    top.append(sw);
    card.append(top);

    /* الترتيب بالأسهم — مفيش drag & drop في التطبيق ده خالص */
    const bar = el('div', 'd-flex gap-2 mt-2');
    bar.append(
      iconBtn('bi-pencil', 'تعديل', () => openItemSheet({
        meetingId: state.m.id,
        item: it,
        onSaved: (saved) => {
          state.items = state.items.map((x) => (x.id === saved.id ? saved : x));
          draw();
        },
      })),
      iconBtn('bi-arrow-up', 'فوق', () => move(idx, -1), idx === 0),
      iconBtn('bi-arrow-down', 'تحت', () => move(idx, +1), idx === state.items.length - 1),
      iconBtn('bi-trash', 'حذف', () => removeItem(it), false, 'text-danger'),
    );
    card.append(bar, itemAssignments(it));

    return card;
  }

  /** تكليفات البند جوه كارت البند نفسه — المحضر بيتقرا كوحدة واحدة */
  function itemAssignments(it) {
    const mine = state.assignments.filter((a) => a.item_id === it.id);
    const box = el('div', 'mt-2 item-asg-box');

    if (mine.length) {
      const head = el('div', 'd-flex align-items-center justify-content-between small text-secondary mb-1');
      head.innerHTML = `<span><i class="bi bi-check2-square"></i> تكليفات البند (${mine.length})</span>`;
      if (selectionMode !== 'assignments' && selectionMode !== 'items') {
        const quickSel = el('button', 'btn btn-link btn-sm text-decoration-none p-0 small text-secondary');
        quickSel.type = 'button';
        quickSel.textContent = 'تحديد';
        quickSel.addEventListener('click', (e) => {
          e.stopPropagation();
          selectionMode = 'assignments';
          selectedAsgIds.clear();
          selectedItemIds.clear();
          draw();
        });
        head.append(quickSel);
      }
      box.append(head);
      for (const a of mine) box.append(asgCard(a, { showItem: false }));
    }

    if (canEditAssignments() && selectionMode !== 'assignments' && selectionMode !== 'items') {
      const add = el('button', 'btn btn-sm btn-outline-primary w-100');
      add.type = 'button';
      add.innerHTML = '<i class="bi bi-plus-lg"></i> تكليف من البند ده';
      add.addEventListener('click', () => newAssignment(it.id));
      box.append(add);
    }

    return box;
  }

  function move(idx, delta) {
    return moveTo(idx, idx + delta);
  }

  /**
   * نقل بند لموضع محدد.
   * الموضع المطلوب = مكانه في القايمة **بعد** النقل، عشان كده الشيل بيحصل
   * قبل الحطّ — لو عملنا العكس الأرقام بتزحلق والبند بينزل موضع زيادة.
   */
  async function moveTo(idx, to) {
    if (to < 0 || to >= state.items.length || to === idx) return;

    const next = state.items.slice();
    const [moved] = next.splice(idx, 1);
    next.splice(to, 0, moved);

    const before = state.items;
    state.items = next;
    draw();

    try {
      await api.reorderItems(state.m.id, next.map((i) => i.id));
    } catch (err) {
      state.items = before;
      draw();
      toastError(err);
    }
  }

  /**
   * درج «انقل البند» — بديل أسرع من الأسهم لما البنود تبقى كتير.
   *
   * ليه درج مش dropdown؟ dropdown بتاع بوتستراب بيقفل عند النقر جواه
   * (نفس السبب اللي خلّى `searchPicker` مكتوب بالإيد في `assignments-ui.js`)،
   * والدرج السفلي أقرب للإبهام على الموبايل.
   */
  function openReorderSheet(idx) {
    const total = state.items.length;
    const body = el('div', 'py-1');

    const shortcut = (label, icon, to, disabled) => {
      const b = el('button', 'btn btn-outline-secondary flex-fill d-flex align-items-center justify-content-center gap-2');
      b.type = 'button';
      b.style.minHeight = '44px';
      b.innerHTML = `<i class="bi ${icon}"></i> <span class="fw-semibold">${label}</span>`;
      b.disabled = disabled;
      b.addEventListener('click', () => { closeSheet(); moveTo(idx, to); });
      return b;
    };

    const quick = el('div', 'd-flex gap-2 mb-3');
    quick.append(
      shortcut('أول البنود', 'bi-chevron-double-up', 0, idx === 0),
      shortcut('آخر البنود', 'bi-chevron-double-down', total - 1, idx === total - 1),
    );

    const hint = el('div', 'form-text mb-1', 'أو اختار الموضع اللي عايزه ينقل له:');
    const list = el('div', 'picker-list');

    state.items.forEach((other, i) => {
      const row = el('button', 'btn btn-light border-0 border-bottom w-100 text-start d-flex align-items-center gap-2');
      row.type = 'button';
      row.style.minHeight = '44px';
      row.disabled = i === idx;
      row.innerHTML =
        `<span class="badge text-bg-light border flex-shrink-0">${i + 1}</span>` +
        `<span class="flex-grow-1 text-truncate">${esc(other.title)}</span>` +
        (i === idx ? '<span class="small text-secondary flex-shrink-0">موضعه الحالي</span>' : '');
      row.addEventListener('click', () => { closeSheet(); moveTo(idx, i); });
      list.append(row);
    });

    body.append(quick, hint, list);
    openSheet({ title: `نقل البند «${state.items[idx].title}»`, body });
  }

  async function removeItem(it) {
    const ok = await confirmDialog({
      title: 'حذف البند',
      body: `«${it.title}» هيتشال من المحضر. التكليفات اللي تحته هتفضل موجودة كتكليفات عامة على الاجتماع.`,
      confirmText: 'حذف',
    });
    if (!ok) return;

    try {
      await api.deleteItem(it.id);
      state.items = state.items.filter((x) => x.id !== it.id);
      draw();
      toast('البند اتشال', { type: 'success' });
    } catch (err) { toastError(err); }
  }

  /* ═══ التكليفات ═══ */

  /** التكليفات العامة = اللي مش تحت بند. تكليفات البنود بتظهر تحت بندها. */
  function assignmentsSection() {
    const general = state.assignments.filter((a) => !a.item_id);

    const wrap = el('div');
    const head = el('div', 'd-flex align-items-center justify-content-between');
    head.append(el('p', 'section-title mb-0',
      `تكليفات عامة (${general.length}) · إجمالي ${state.assignments.length}`));

    const tools = el('div', 'd-flex align-items-center gap-2');
    if (state.assignments.length > 0 && selectionMode !== 'items') {
      const selBtn = el('button', `btn btn-sm ${selectionMode === 'assignments' ? 'btn-secondary' : 'btn-outline-secondary'}`);
      selBtn.type = 'button';
      selBtn.innerHTML = selectionMode === 'assignments'
        ? '<i class="bi bi-x-lg"></i> إلغاء'
        : '<i class="bi bi-check2-square"></i> تحديد';
      selBtn.addEventListener('click', () => {
        if (selectionMode === 'assignments') {
          selectionMode = null;
          selectedAsgIds.clear();
        } else {
          selectionMode = 'assignments';
          selectedAsgIds.clear();
          selectedItemIds.clear();
        }
        draw();
      });
      tools.append(selBtn);
    }

    if (canEditAssignments() && selectionMode !== 'assignments' && selectionMode !== 'items') {
      const add = el('button', 'btn btn-sm btn-primary');
      add.type = 'button';
      add.innerHTML = '<i class="bi bi-plus-lg"></i> تكليف';
      add.addEventListener('click', () => newAssignment(''));
      tools.append(add);
    }
    head.append(tools);
    wrap.append(head);

    if (!general.length) {
      const empty = el('div', 'card-soft text-center text-secondary small');
      empty.textContent = 'مفيش تكليفات عامة — التكليفات الطالعة من بند بتظهر تحته.';
      wrap.append(empty);
      return wrap;
    }

    for (const a of general) wrap.append(asgCard(a));
    return wrap;
  }

  /** جوه كارت البند عنوان البند مكرر — فبيتشال */
  function asgCard(a, { showItem = true } = {}) {
    return assignmentCard(a, {
      showAssignee: true,
      showMeeting: false,
      showItem,
      comments: state.comments.filter((c) => c.assignment_id === a.id).length,
      onTap: openAsg,
      selectable: selectionMode === 'assignments',
      selected: selectedAsgIds.has(a.id),
      onSelect: (asg, isSelected) => {
        if (isSelected) selectedAsgIds.add(asg.id);
        else selectedAsgIds.delete(asg.id);
        draw();
      },
    });
  }

  function openAsg(a) {
    openAssignmentDetail({
      assignment: { ...a, meeting_title: state.m.title,
        item_title: state.items.find((i) => i.id === a.item_id)?.title || '' },
      comments: state.comments.filter((c) => c.assignment_id === a.id),
      onChanged: (u) => {
        state.assignments = state.assignments.map((x) => (x.id === u.id ? { ...x, ...u } : x));
        draw();
      },
      onEdit: canEditAssignments() ? editAssignment : null,
      onDuplicate: canEditAssignments() ? (_a, defaults) => newAssignment('', defaults) : null,
      onDeleted: asgEditor && !isClosed() ? (d) => {
        state.assignments = state.assignments.filter((x) => x.id !== d.id);
        state.comments = state.comments.filter((c) => c.assignment_id !== d.id);
        draw();
      } : null,
    });
  }

  function newAssignment(itemId, defaults = null) {
    openAssignmentSheet({
      meetingId: state.m.id,
      teachers: state.teachers,
      sectors: state.sectors,
      items: state.items,
      itemId,
      defaults,
      onSaved: (list) => {
        state.assignments = state.assignments.concat(list);
        draw();
      },
    });
  }

  function editAssignment(a) {
    openAssignmentSheet({
      meetingId: state.m.id,
      teachers: state.teachers,
      sectors: state.sectors,
      items: state.items,
      assignment: a,
      onSaved: ([saved, ...added]) => {
        state.assignments = state.assignments.map((x) => (x.id === saved.id ? saved : x))
          .concat(added);
        draw();
      },
    });
  }

  /* ═══ الحالة ═══ */

  async function setStatus(status, msg) {
    try {
      const r = await api.updateMeeting({
        id: state.m.id, status, expected_updated_at: state.m.updated_at,
      });
      state.m = { ...r.meeting, attendees: state.m.attendees };
      draw();
      toast(msg, { type: 'success' });
    } catch (err) { toastError(err); }
  }

  async function closeMeeting() {
    const ok = await confirmDialog({
      title: 'إقفال المحضر',
      body: 'بعد الإقفال مايتعدّلش أي بند ولا حضور إلا لو فتحته تاني. تكمّل؟',
      confirmText: 'إقفال',
      danger: false,
    });
    if (!ok) return;

    try {
      const r = await api.closeMeeting(state.m.id, state.m.updated_at);
      state.m = { ...r.meeting, attendees: state.m.attendees };
      draw();
      toast('المحضر اتقفل', { type: 'success' });
    } catch (err) { toastError(err); }
  }

  /* ═══ العمليات الجماعية والتحديث ═══ */

  async function reloadMeetingData() {
    try {
      const [fresh, sec] = await Promise.all([
        api.getMeeting(state.m.id),
        api.listSectors().catch(() => ({ sectors: [] })),
      ]);
      state.m = fresh.meeting;
      state.items = fresh.items;
      state.assignments = fresh.assignments;
      state.comments = fresh.comments;
      state.teachers = fresh.teachers || [];
      state.sectors = sec?.sectors || [];
    } catch (err) {
      toastError(err);
    }
  }

  async function doBulkDeleteItems(selectedList) {
    if (isOperating) return;
    const ok = await confirmDialog({
      title: 'حذف البنود',
      body: `«${selectedList.length} بنود» هيتشالوا من المحضر. التكليفات اللي تحتهم مابتتحذفش — هتفضل موجودة كتكليفات عامة على الاجتماع.`,
      confirmText: 'حذف',
      danger: true,
    });
    if (!ok) return;

    isOperating = true;
    opProgress = `جاري حذف 1 من ${selectedList.length}...`;
    draw();

    const { successes, failures } = await runSequential(
      selectedList,
      async (it) => {
        await api.deleteItem(it.id);
        selectedItemIds.delete(it.id);
      },
      (cur, total) => {
        opProgress = `جاري حذف ${cur} من ${total}...`;
        draw();
      }
    );

    await reloadMeetingData();
    isOperating = false;
    opProgress = '';

    if (failures.length === 0) {
      toast(successes.length > 1 ? `اتمسح ${successes.length} بنود` : 'البند اتمسح', { type: 'success' });
      selectionMode = null;
    } else {
      toast(`نجح حذف ${successes.length} وفشل ${failures.length}`, { type: 'warn' });
    }
    draw();
  }

  async function doBulkDeleteAsgs(selectedList) {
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
        selectedAsgIds.delete(a.id);
      },
      (cur, total) => {
        opProgress = `جاري حذف ${cur} من ${total}...`;
        draw();
      }
    );

    await reloadMeetingData();
    isOperating = false;
    opProgress = '';

    if (failures.length === 0) {
      toast(successes.length > 1 ? `اتمسح ${successes.length} تكليف` : 'اتمسح التكليف', { type: 'success' });
      selectionMode = null;
    } else {
      toast(`نجح حذف ${successes.length} وفشل ${failures.length}`, { type: 'warn' });
    }
    draw();
  }

  async function doBulkAsgStatus(selectedList) {
    if (isOperating) return;
    promptStatusSheet({
      canCancel: asgEditor,
      onPick: async (status) => {
        isOperating = true;
        opProgress = `جاري تحديث 1 من ${selectedList.length}...`;
        draw();

        const { successes, failures } = await runSequential(
          selectedList,
          async (a) => {
            await api.setAssignmentStatus(a.id, status);
            selectedAsgIds.delete(a.id);
          },
          (cur, total) => {
            opProgress = `جاري تحديث ${cur} من ${total}...`;
            draw();
          }
        );

        await reloadMeetingData();
        isOperating = false;
        opProgress = '';

        if (failures.length === 0) {
          toast(status === ASTATUS.done ? 'تمام — اتسجل منفذ' : 'الحالة اتغيّرت', { type: 'success' });
          selectionMode = null;
        } else {
          toast(`نجح ${successes.length} وفشل ${failures.length}`, { type: 'warn' });
        }
        draw();
      },
    });
  }

  async function doBulkAsgDeadline(selectedList) {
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
            selectedAsgIds.delete(a.id);
          },
          (cur, total) => {
            opProgress = `جاري تحديث ${cur} من ${total}...`;
            draw();
          }
        );

        await reloadMeetingData();
        isOperating = false;
        opProgress = '';

        if (failures.length === 0) {
          toast(dateVal ? `اتحدّث موعد ${successes.length} تكليف` : `اتمسح موعد ${successes.length} تكليف`, { type: 'success' });
          selectionMode = null;
        } else {
          toast(`نجح ${successes.length} وفشل ${failures.length}`, { type: 'warn' });
        }
        draw();
      },
    });
  }

  draw();

  return () => {
    selectionMode = null;
    selectedItemIds.clear();
    selectedAsgIds.clear();
  };
}


/* ═══════════════════════════════════════════════════════════════════════════
   ملخص الاجتماع والتصدير (دوال منفصلة خارج نطاق meetingView)
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * ملخص الاجتماع كنص عادي بتنسيق خفيف (*عريض* و _مايل_) —
 * بيتلزق زي ما هو في واتساب أو أي تطبيق رسائل.
 */
export function buildSummaryText(state) {
  const m = state.m || {};
  const items = state.items || [];
  const assignments = state.assignments || [];
  const attendees = m.attendees || [];
  const guests = m.guests || [];
  const me = getUser();

  const cov = calcCoverage(items);
  const exe = calcExecution(assignments);

  const lines = [];

  /* 1. الترويسة والمؤشرات */
  lines.push(`📋 *ملخص الاجتماع: ${m.title || ''}*`);
  lines.push(`🗓 *التاريخ:* ${meetingDate(m.date)}${m.location ? '  |  📍 *المكان / المنصة:* ' + m.location : ''}`);
  lines.push(`🏷 *الحالة:* ${m.status || ''}`);
  lines.push(`📊 *المؤشرات:* إنجاز البنود ${cov === null ? '—' : cov + '%'}  |  تسليم التكليفات ${exe === null ? '—' : exe + '%'}`);
  lines.push('────────────────────────');

  /* 2. الحضور والمشاركون */
  lines.push(`👥 *كشف الحضور (${attendees.length + guests.length} مشارك):*`);
  if (!attendees.length && !guests.length) {
    lines.push('_لم يُسجَّل حضور بعد._');
  } else {
    attendees.forEach((at) => {
      const rankStr = at.r ? `🏆 المركز ${at.r} — ` : '• ';
      lines.push(`${rankStr}${at.name}`);
    });
    guests.forEach((g) => lines.push(`• ${g}`));
  }
  lines.push('────────────────────────');

  /* 3. البنود والتكليفات */
  lines.push(`📝 *بنود الاجتماع (${items.length}):*`);
  if (!items.length) {
    lines.push('_مفيش بنود في الاجتماع ده._');
  } else {
    const byItem = {};
    const general = [];
    assignments.forEach((a) => {
      if (a.item_id) {
        if (!byItem[a.item_id]) byItem[a.item_id] = [];
        byItem[a.item_id].push(a);
      } else {
        general.push(a);
      }
    });

    items.forEach((item, n) => {
      const mark = item.discussed ? '✅' : '▫️';
      lines.push('');
      lines.push(`${mark} *${n + 1}. ${item.title || ''}*`);
      if (item.discussion) {
        lines.push(`💬 _${item.discussion}_`);
      }

      const sub = byItem[item.id];
      if (sub && sub.length) {
        sub.forEach((sa) => {
          const sAssignee = sa.assignee_name || '';
          const sIsSec = sa.assignee_kind === 'قطاع' || !!sa.sector_id;
          const sWho = sIsSec ? sectorLabel(sAssignee, sa.sector_leader_name) : sAssignee;
          const sPrefix = sIsSec ? '🏢 ' : '👤 ';
          const sDue = sa.deadline ? ` (الموعد: ${fmtDate(sa.deadline)})` : '';
          lines.push(`   📌 *تكليف:* ${sa.text || ''}${sWho ? ' ' + sPrefix + '_' + sWho + '_' : ''}${sDue}`);
          
          const cmts = (state.comments || []).filter(c => c.assignment_id === sa.id);
          cmts.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
          cmts.forEach(c => {
            lines.push(`      💬 _${c.author_name || 'مجهول'} · ${fmtDate(c.created_at)}:_ ${c.body || ''}`);
          });
        });
      }
    });

    /* 4. التكليفات العامة */
    if (general.length) {
      lines.push('');
      lines.push('────────────────────────');
      lines.push(`📌 *تكليفات عامة على الاجتماع (${general.length}):*`);
      general.forEach((ga) => {
        const gAssignee = ga.assignee_name || '';
        const gIsSec = ga.assignee_kind === 'قطاع' || !!ga.sector_id;
        const gWho = gIsSec ? sectorLabel(gAssignee, ga.sector_leader_name) : gAssignee;
        const gPrefix = gIsSec ? '🏢 ' : '👤 ';
        const gDue = ga.deadline ? ` (الموعد: ${fmtDate(ga.deadline)})` : '';
        lines.push(`• ${ga.text || ''}${gWho ? ' ' + gPrefix + '_' + gWho + '_' : ''}${gDue}`);
        
        const cmts = (state.comments || []).filter(c => c.assignment_id === ga.id);
        cmts.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
        cmts.forEach(c => {
          lines.push(`   💬 _${c.author_name || 'مجهول'} · ${fmtDate(c.created_at)}:_ ${c.body || ''}`);
        });
      });
    }
  }

  lines.push('────────────────────────');
  if (me && me.name) {
    lines.push(`👤 _أُرسل بواسطة: ${me.name}_`);
  }
  lines.push('📱 _فينا خير_');

  return lines.join('\n');
}

/**
 * التصدير بياخد شوية ثواني (السيرفر بيبني مستند Google Docs ويحوّله).
 * النتيجة base64 → Blob محلي، وبنعرض الملف في درج بزرارين بدل ما ننزّله
 * برمجيًا: iOS بيمنع التنزيل التلقائي بعد await، والدرج بيشتغل في كل مكان.
 */
export async function exportPdf(btn, meetingId) {
  setBusy(btn, true, 'بنجهّز الملف...');
  try {
    const r = await api.exportPdf(meetingId);

    const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: r.mime || 'application/pdf' }));

    const body = el('div');
    const size = Math.max(1, Math.round(bytes.length / 1024));
    body.innerHTML = `
      <div class="text-center">
        <div class="empty-icon"><i class="bi bi-file-earmark-pdf"></i></div>
        <div class="fw-semibold">${esc(r.filename)}</div>
        <div class="small text-secondary">${size} كيلوبايت</div>
      </div>
    `;

    const dl = el('a', 'btn btn-primary w-100 mt-3');
    dl.href = url;
    dl.download = r.filename;
    dl.innerHTML = '<i class="bi bi-download"></i> تنزيل';

    const open = el('a', 'btn btn-light border w-100 mt-2');
    open.href = url;
    open.target = '_blank';
    open.rel = 'noopener';
    open.innerHTML = '<i class="bi bi-box-arrow-up-right"></i> فتح في تبويب جديد';

    body.append(dl, open);
    openSheet({
      title: 'محضر PDF',
      body,
      /* الرابط المؤقت بيتلغي بعد ما الدرج يتقفل عشان الذاكرة */
      onClose: () => setTimeout(() => URL.revokeObjectURL(url), 60000),
    });
  } catch (err) {
    toastError(err);
  } finally {
    setBusy(btn, false);
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   أدراج البنود وبيانات الاجتماع (خارج meetingView)
   ═══════════════════════════════════════════════════════════════════════════ */

export function openItemSheet({ meetingId, item, onSaved }) {
  const form = el('form');
  form.innerHTML = `
    <label class="form-label fw-semibold" for="i-title">عنوان البند</label>
    <input class="form-control mb-3" id="i-title" type="text" autocomplete="off"
           value="${esc(item?.title || '')}" required>

    <label class="form-label fw-semibold" for="i-disc">النقاش</label>
    <textarea class="form-control" id="i-disc" rows="5"
              placeholder="اللي اتقال تحت البند ده">${esc(item?.discussion || '')}</textarea>
    <div class="form-text">النقاش بيدخل في البحث بعدين.</div>
  `;

  const box = el('div', 'form-check form-switch mt-3');
  const sw = el('input', 'form-check-input');
  sw.type = 'checkbox';
  sw.id = 'i-done';
  sw.checked = !!item?.discussed;
  const lbl = el('label', 'form-check-label');
  lbl.htmlFor = 'i-done';
  lbl.textContent = 'اتناقش في الاجتماع';
  box.append(sw, lbl);
  form.append(box);

  const save = el('button', 'btn btn-primary w-100', item ? 'حفظ' : 'إضافة');
  save.type = 'button';

  attachEnhance($('#i-disc', form), { style: 'short' });

  save.addEventListener('click', async () => {
    const title = $('#i-title', form).value.trim();
    const discussion = $('#i-disc', form).value;
    if (!title) { toast('اكتب عنوان البند', { type: 'warn' }); return; }

    setBusy(save, true, 'جاري الحفظ...');
    try {
      const payload = item
        ? { id: item.id, title, discussion, discussed: sw.checked,
            expected_updated_at: item.updated_at }
        : { meeting_id: meetingId, title, discussion, discussed: sw.checked };

      const r = await api.upsertItem(payload);
      closeSheet();
      if (onSaved) onSaved(r.item);
      toast(item ? 'اتحفظ' : 'اتضاف البند', { type: 'success' });
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  openSheet({ title: item ? 'تعديل البند' : 'بند جديد', body: form, footer: save });
}

export function openMeetingSheet({ state, isClosed, onSaved, onDeleted }) {
  const form = el('form');
  form.innerHTML = `
    <label class="form-label fw-semibold" for="e-title">العنوان</label>
    <input class="form-control mb-3" id="e-title" type="text" value="${esc(state.m.title)}">

    <label class="form-label fw-semibold" for="e-date">التاريخ</label>
    <input class="form-control mb-3" id="e-date" type="date" value="${esc(state.m.date)}">

    <label class="form-label fw-semibold" for="e-loc">المكان</label>
    <input class="form-control" id="e-loc" type="text" value="${esc(state.m.location || '')}">
  `;

  if (isClosed) {
    const note = el('div', 'alert alert-warning mt-3 mb-0 py-2 small');
    note.textContent = 'المحضر مغلق — افتحه تاني قبل أي تعديل.';
    form.append(note);
  } else {
    const del = el('button', 'row-tap text-danger mt-4');
    del.type = 'button';
    del.innerHTML = `
      <i class="bi bi-trash row-icon text-danger"></i>
      <span class="row-main">
        <span class="row-title">حذف الاجتماع</span>
        <span class="row-sub">بكل بنوده وتكليفاته — مفيش رجوع</span>
      </span>
    `;
    del.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'حذف الاجتماع',
        body: `«${state.m.title}» هيتمسح هو و${state.items?.length || 0} بند وكل تكليفاته وتعليقاتها. مفيش رجوع.`,
        confirmText: 'حذف',
      });
      if (!ok) return;

      try {
        await api.deleteMeeting(state.m.id);
        closeSheet();
        toast('الاجتماع اتمسح', { type: 'success' });
        if (onDeleted) onDeleted();
        else go('/meetings');
      } catch (err) { toastError(err); }
    });
    form.append(del);
  }

  const save = el('button', 'btn btn-primary w-100', 'حفظ');
  save.type = 'button';
  save.disabled = isClosed;

  save.addEventListener('click', async () => {
    const title = $('#e-title', form).value.trim();
    const date = $('#e-date', form).value;
    const location = $('#e-loc', form).value.trim();
    if (!title) { toast('العنوان مايصحّش يفضل فاضي', { type: 'warn' }); return; }

    setBusy(save, true, 'جاري الحفظ...');
    try {
      const r = await api.updateMeeting({
        id: state.m.id, title, date, location,
        expected_updated_at: state.m.updated_at,
      });
      closeSheet();
      if (onSaved) onSaved(r.meeting);
      toast('اتحفظ', { type: 'success' });
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  openSheet({ title: 'بيانات الاجتماع', body: form, footer: save });
}

/* ═══════════════════════════════════════════════════════════════════════════
   عناصر مساعدة صغيرة
   ═══════════════════════════════════════════════════════════════════════════ */

function bigBtn(cls, icon, label, onClick) {
  const b = el('button', `btn ${cls}`);
  b.type = 'button';
  b.innerHTML = `<i class="bi ${icon}"></i> ${esc(label)}`;
  b.addEventListener('click', onClick);
  return b;
}

/** زرار أيقونة بهدف لمس كامل — 44px مش اقتراح */
function iconBtn(icon, label, onClick, disabled = false, extra = '') {
  const b = el('button', `btn btn-light border flex-fill ${extra}`);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.innerHTML = `<i class="bi ${icon}"></i>`;
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
}
