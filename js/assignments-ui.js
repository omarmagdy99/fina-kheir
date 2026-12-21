// التكليفات — الأجزاء المشتركة بين «تكليفاتي» و«كل التكليفات» والمحضر
//
// كارت واحد ودرج تفاصيل واحد ودرج تحرير واحد. الثلاث شاشات بتستعملهم زي
// ما هم، فالسلوك (والأخطاء) بيفضلوا واحد في كل حتة.

import { el, $, $$, esc, setBusy, toast, toastError, confirmDialog,
         openSheet, closeSheet, fmtDate } from './ui.js';
import { api } from './api.js';
import { getUser, can } from './store.js';
import { compareText, normText } from './normalize.js';
import { attachEnhance } from './ai-enhance.js';

export {
  ASTATUS, daysUntil, isOverdue, dueInfo, assignmentStatusBadge,
  assignmentStatusBadge as statusBadge, sectorLabel,
} from './domain.js';
export { todayYmd } from './periods.js';

import {
  ASTATUS, daysUntil, isOverdue, dueInfo, assignmentStatusBadge as statusBadge,
  sectorLabel,
} from './domain.js';
import { todayYmd } from './periods.js';


/* ═══════════════════════════════════════════════════════════════════════════
   الكارت
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @param {object} a التكليف
 * @param {{ showAssignee?:boolean, showMeeting?:boolean, showItem?:boolean, showDoneDate?:boolean, comments?:number, onTap?:Function, selectable?:boolean, selected?:boolean, onSelect?:Function }} opts
 */
export function assignmentCard(a, { showAssignee = false, showMeeting = true,
                                    showItem = true, showDoneDate = false, comments = 0, onTap = null,
                                    selectable = false, selected = false, onSelect = null } = {}) {
  let card;
  if (selectable) {
    card = el('div', 'card-soft mb-2 w-100 text-start position-relative');
    card.setAttribute('role', 'checkbox');
    card.setAttribute('aria-checked', String(!!selected));
    card.setAttribute('tabindex', '0');
    if (selected) card.classList.add('card-selected');
    card.style.cursor = 'pointer';

    card.addEventListener('click', (e) => {
      e.preventDefault();
      onSelect?.(a, !selected);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        onSelect?.(a, !selected);
      }
    });
  } else {
    card = el(onTap ? 'button' : 'div', 'card-soft mb-2 w-100 text-start');
    if (onTap) { card.type = 'button'; card.addEventListener('click', () => onTap(a)); }
  }

  const isSec = a && (a.assignee_kind === 'قطاع' || !!a.sector_id);
  const isFree = a && (a.assignee_kind === 'اسم حر' || a.assignee_type === 'اسم حر');

  const top = el('div', 'd-flex justify-content-between align-items-start gap-2');
  const text = el('div', 'fw-semibold min-w-0');
  text.textContent = a.text;

  const badgesWrap = el('div', 'd-flex align-items-center gap-1 flex-shrink-0');
  if (isSec) {
    const secBadge = el('span', 'badge text-bg-info');
    secBadge.innerHTML = '<i class="bi bi-diagram-3"></i> قطاع';
    badgesWrap.append(secBadge);
  }
  badgesWrap.append(statusBadge(a.status));
  if (a.done_claim) {
    const cl = el('span', 'badge text-bg-warning');
    cl.title = 'اتنفذ في تاريخ سابق — مستني اعتماد المدير';
    cl.innerHTML = '<i class="bi bi-hourglass-split"></i> اعتماد';
    badgesWrap.append(cl);
  }
  top.append(text, badgesWrap);

  const meta = el('div', 'small text-secondary mt-1');
  const bits = [];
  if (isSec) {
    bits.push(`<i class="bi bi-diagram-3"></i> <strong>${esc(sectorLabel(a.assignee_name, a.sector_leader_name))}</strong>`);
  } else if (showAssignee) {
    bits.push(isFree ? `${esc(a.assignee_name)} (اسم حر)` : esc(a.assignee_name));
  }
  if (showMeeting && a.meeting_title) {
    bits.push(`<i class="bi bi-journal-text"></i> ${esc(a.meeting_title)}`);
  }
  if (showItem && a.item_title) bits.push(esc(a.item_title));
  meta.innerHTML = bits.join(' · ');

  const foot = el('div', 'd-flex justify-content-between align-items-center gap-2 mt-2 small');
  const due = dueInfo(a);
  const left = el('span', due.cls);
  left.innerHTML = `<i class="bi bi-clock"></i> ${esc(due.text)}` +
    (a.deadline ? ` <span class="text-secondary">(${esc(fmtDate(a.deadline))})</span>` : '');
  foot.append(left);

  if (showDoneDate && a.status === ASTATUS.done && a.done_at) {
    left.append(el('span', 'd-block text-secondary mt-1', 'تاريخ التنفيذ: ' + fmtDate(a.done_at.slice(0, 10))));
  }

  if (comments) {
    const c = el('span', 'text-secondary');
    c.innerHTML = `<i class="bi bi-chat-left-text"></i> ${comments}`;
    foot.append(c);
  }

  if (selectable) {
    const row = el('div', 'd-flex align-items-start gap-2');
    const chkWrap = el('div', 'd-flex align-items-center justify-content-center flex-shrink-0 mt-1');
    chkWrap.style.minWidth = '44px';
    chkWrap.style.minHeight = '44px';
    const chk = el('input', 'form-check-input m-0');
    chk.type = 'checkbox';
    chk.checked = !!selected;
    chk.setAttribute('aria-label', `تحديد: ${a.text}`);
    chk.style.pointerEvents = 'none';
    chkWrap.append(chk);

    const content = el('div', 'flex-grow-1 min-w-0');
    content.append(top);
    if (bits.length) content.append(meta);
    content.append(foot);

    row.append(chkWrap, content);
    card.append(row);
  } else {
    card.append(top);
    if (bits.length) card.append(meta);
    card.append(foot);
  }

  return card;
}


/* ═══════════════════════════════════════════════════════════════════════════
   أدوات التحديد المتعدد والإجراءات الجماعية
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * تنفيذ متتابع للعمليات — واحدة ورا التانية مش بالتوازي (Promise.all مرفوض).
 * @param {Array} items العناصر
 * @param {Function} fn دالة ترجع Promise
 * @param {Function} [onProgress] دالة متابعة التقدم (current, total, item)
 */
export async function runSequential(items, fn, onProgress) {
  const successes = [];
  const failures = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    onProgress?.(i + 1, items.length, item);
    try {
      const res = await fn(item);
      successes.push({ item, res });
    } catch (err) {
      failures.push({ item, err });
    }
  }
  return { successes, failures };
}

/**
 * درج اختيار الحالة للتكليفات المحددة
 */
export function promptStatusSheet({ canCancel = false, onPick }) {
  const body = el('div', 'd-grid gap-2 py-2');

  const btnDone = el('button', 'btn btn-outline-success py-2 text-start d-flex align-items-center gap-2');
  btnDone.type = 'button';
  btnDone.innerHTML = '<i class="bi bi-check2-circle fs-5"></i> <span class="fw-semibold">تم التنفيذ (منفذ)</span>';
  btnDone.addEventListener('click', () => { closeSheet(); onPick(ASTATUS.done); });

  const btnOpen = el('button', 'btn btn-outline-secondary py-2 text-start d-flex align-items-center gap-2');
  btnOpen.type = 'button';
  btnOpen.innerHTML = '<i class="bi bi-arrow-counterclockwise fs-5"></i> <span class="fw-semibold">معلق</span>';
  btnOpen.addEventListener('click', () => { closeSheet(); onPick(ASTATUS.open); });

  body.append(btnDone, btnOpen);

  if (canCancel) {
    const btnCancel = el('button', 'btn btn-outline-danger py-2 text-start d-flex align-items-center gap-2');
    btnCancel.type = 'button';
    btnCancel.innerHTML = '<i class="bi bi-x-circle fs-5"></i> <span class="fw-semibold">ملغي</span>';
    btnCancel.addEventListener('click', () => { closeSheet(); onPick(ASTATUS.cancelled); });
    body.append(btnCancel);
  }

  openSheet({
    title: 'تغيير حالة التكليفات المحددة',
    body,
  });
}

/**
 * درج تغيير موعد التسليم للتكليفات المحددة
 */
export function promptDeadlineSheet({ onSave }) {
  const body = el('div', 'py-1');
  body.innerHTML = `
    <div class="d-flex align-items-center justify-content-between mb-1">
      <label class="form-label fw-semibold mb-0" for="bulk-deadline">موعد التسليم الجديد</label>
      <span class="small text-secondary">لكل التكليفات المحددة</span>
    </div>
    <div class="d-flex gap-1 mb-2 overflow-x-auto pb-1">
      <button type="button" class="btn btn-sm btn-light border date-shortcut flex-shrink-0" data-days="0">النهارده</button>
      <button type="button" class="btn btn-sm btn-light border date-shortcut flex-shrink-0" data-days="1">بكرة</button>
      <button type="button" class="btn btn-sm btn-light border date-shortcut flex-shrink-0" data-days="3">بعد 3 أيام</button>
      <button type="button" class="btn btn-sm btn-light border date-shortcut flex-shrink-0" data-days="7">بعد أسبوع</button>
      <button type="button" class="btn btn-sm btn-light border text-danger date-shortcut flex-shrink-0" data-days="-1">مسح</button>
    </div>
    <input class="form-control mb-2" id="bulk-deadline" type="date" style="font-size: 16px !important; min-height: 44px;">
    <div class="form-text mb-3">
      سيب التاريخ فاضي أو دوس «مسح» لإزالة موعد التسليم من التكليفات المحددة.
    </div>
  `;

  const input = $('#bulk-deadline', body);
  $$('.date-shortcut', body).forEach((btnNode) => {
    btnNode.addEventListener('click', () => {
      const days = parseInt(btnNode.dataset.days, 10);
      input.value = days === -1 ? '' : todayYmd(days);
    });
  });

  const save = el('button', 'btn btn-primary w-100', 'حفظ الموعد');
  save.type = 'button';
  save.addEventListener('click', () => {
    const val = input.value;
    closeSheet();
    onSave(val);
  });

  openSheet({
    title: 'تغيير موعد التسليم',
    body,
    footer: save,
  });
}

/**
 * بناء شريط الإجراءات السفلي للتحديد
 */
export function renderSelectionBar({
  count,
  allSelected = false,
  onToggleSelectAll = null,
  onClose,
  actions = [],
  isOperating = false,
  opProgress = '',
}) {
  const bar = el('div', 'selection-bar');

  const top = el('div', 'd-flex align-items-center justify-content-between gap-2 mb-2');

  const left = el('div', 'd-flex align-items-center gap-2 min-w-0');
  const countBadge = el('span', 'badge text-bg-primary fs-6 px-2 py-1', `${count} محدد`);
  left.append(countBadge);

  if (onToggleSelectAll && !isOperating) {
    const allBtn = el('button', 'btn btn-sm btn-light border py-1 px-2 flex-shrink-0');
    allBtn.type = 'button';
    allBtn.textContent = allSelected ? 'إلغاء تحديد الكل' : 'تحديد الكل';
    allBtn.addEventListener('click', onToggleSelectAll);
    left.append(allBtn);
  }
  top.append(left);

  if (!isOperating && onClose) {
    const closeBtn = el('button', 'btn btn-sm btn-light border text-secondary flex-shrink-0');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'إلغاء التحديد');
    closeBtn.innerHTML = '<i class="bi bi-x-lg"></i> إلغاء';
    closeBtn.addEventListener('click', onClose);
    top.append(closeBtn);
  }
  bar.append(top);

  if (isOperating) {
    const prog = el('div', 'd-flex align-items-center justify-content-center gap-2 py-2 text-primary fw-semibold');
    prog.innerHTML = `<span class="spinner-border spinner-border-sm"></span> <span>${esc(opProgress || 'جاري التنفيذ...')}</span>`;
    bar.append(prog);
  } else {
    const acts = el('div', 'd-flex gap-2 flex-wrap');
    for (const act of actions) {
      if (act.hidden) continue;
      const b = el('button', `btn ${act.cls || 'btn-outline-primary'} flex-fill d-flex align-items-center justify-content-center gap-1`);
      b.type = 'button';
      b.disabled = !!act.disabled;
      b.innerHTML = `<i class="bi ${act.icon}"></i> <span>${esc(act.label)}</span>`;
      b.addEventListener('click', act.onClick);
      acts.append(b);
    }
    bar.append(acts);
  }

  return bar;
}


/* ═══════════════════════════════════════════════════════════════════════════
   درج التفاصيل — الحالة والتعليقات
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @param {object} o
 * @param {object} o.assignment
 * @param {Array}  o.comments تعليقات التكليف ده بس
 * @param {Function} o.onChanged بيتنده بالتكليف بعد أي تغيير
 * @param {Function} [o.onEdit] لو موجودة بيظهر زرار تعديل
 * @param {Function} [o.onDuplicate] بيفتح تكليف جديد بنفس التفاصيل الأساسية
 * @param {Function} [o.onDeleted]
 */
export function openAssignmentDetail({ assignment, comments = [], onChanged,
                                       onEdit = null, onDuplicate = null, onDeleted = null }) {
  let a = assignment;
  let list = comments.slice()
    .sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)));

  const me = getUser();
  const boss = can('p_edit_assignments');
  const isSec = a && (a.assignee_kind === 'قطاع' || !!a.sector_id);
  const isFree = a && (a.assignee_kind === 'اسم حر' || a.assignee_type === 'اسم حر');
  const mine = a.assignee_id === me?.id;
  const canChangeStatus = mine || boss || isSec;

  const body = el('div');

  const draw = () => {
    body.replaceChildren();

    /* ---------- النص والتفاصيل ---------- */
    const head = el('div', 'card-soft');
    const t = el('div', 'fw-bold');
    t.textContent = a.text;
    head.append(t);

    const meta = el('div', 'small text-secondary mt-2 d-flex flex-column gap-1');
    const assigneeLabel = isSec
      ? sectorLabel(a.assignee_name, a.sector_leader_name)
      : a.assignee_name + (isFree ? ' (اسم حر)' : '');
    const assigneeIcon = isSec ? 'bi-diagram-3' : 'bi-person';
    const rows = [
      [assigneeIcon, assigneeLabel],
      a.meeting_title ? ['bi-journal-text', a.meeting_title] : null,
      a.item_title ? ['bi-list-ul', a.item_title] : null,
      ['bi-calendar-event', a.deadline ? fmtDate(a.deadline) : 'من غير موعد تسليم'],
      a.status === ASTATUS.done && a.done_at ? ['bi-check2-all', 'اتنفذ: ' + fmtDate(a.done_at.slice(0, 10))] : null,
    ].filter(Boolean);
    for (const [icon, txt] of rows) {
      const r = el('div');
      r.innerHTML = `<i class="bi ${icon}"></i> ${esc(txt)}`;
      meta.append(r);
    }
    head.append(meta);

    const due = dueInfo(a);
    const badge = el('div', 'd-flex align-items-center gap-2 mt-2 flex-wrap');
    badge.append(statusBadge(a.status));
    if (isSec) {
      const secB = el('span', 'badge text-bg-info');
      secB.innerHTML = '<i class="bi bi-diagram-3"></i> قطاع';
      badge.append(secB);
    }
    const dueEl = el('span', 'small ' + due.cls);
    dueEl.textContent = due.text;
    badge.append(dueEl);
    head.append(badge);
    body.append(head);

    /* ---------- طلب «اتنفذ يوم كذا» مستني الاعتماد ---------- */
    if (a.done_claim) {
      const box = el('div', 'alert alert-warning mt-3 mb-0 small');
      box.innerHTML = `<i class="bi bi-hourglass-split"></i>
        مستني اعتماد المدير: التنفيذ كان يوم <strong>${esc(fmtDate(a.done_claim))}</strong>.
        لحد الاعتماد بيتحسب بتاريخ التسجيل.`;
      if (boss) {
        const row = el('div', 'd-flex gap-2 mt-2');
        row.append(
          btn('btn-success flex-fill', 'bi-check2', 'اعتماد', () => review(true)),
          btn('btn-outline-danger flex-fill', 'bi-x', 'رفض', () => review(false)),
        );
        box.append(row);
      }
      body.append(box);
    }

    /* ---------- الحالة ---------- */
    if (canChangeStatus) {
      const acts = el('div', 'd-grid gap-2 mt-3');

      if (a.status !== ASTATUS.done) {
        acts.append(btn('btn-success', 'bi-check2-circle', 'تم التنفيذ',
          () => setStatus(ASTATUS.done)));
      }
      /* الموعد فات أو التنفيذ اتسجّل بعده: «اتعمل في ميعاده بس اتسجّل متأخر» */
      const lateNow = a.status !== ASTATUS.done && a.deadline && a.deadline < todayYmd();
      const lateDone = a.status === ASTATUS.done && a.deadline && a.done_at &&
        a.done_at.slice(0, 10) > a.deadline;
      if (a.status !== ASTATUS.cancelled && !a.done_claim && (lateNow || lateDone)) {
        acts.append(btn('btn-outline-success', 'bi-calendar-check',
          lateDone ? 'اتنفذ في الميعاد؟ صحّح تاريخ التنفيذ' : 'اتنفذ بتاريخ سابق',
          pickDoneDate));
      }
      if (a.status !== ASTATUS.open) {
        acts.append(btn('btn-outline-secondary', 'bi-arrow-counterclockwise',
          'رجّعه معلق', () => setStatus(ASTATUS.open)));
      }
      if (boss && a.status !== ASTATUS.cancelled) {
        acts.append(btn('btn-outline-danger', 'bi-x-circle', 'إلغاء التكليف',
          () => setStatus(ASTATUS.cancelled)));
      }
      body.append(acts);
    }

    /* ---------- التعليقات ---------- */
    body.append(el('p', 'section-title', `التعليقات (${list.length})`));

    if (!list.length) {
      body.append(el('p', 'text-secondary small', 'مفيش تعليقات لسه.'));
    }

    for (const c of list) {
      const box = el('div', 'card-soft mb-2');
      const h = el('div', 'd-flex justify-content-between align-items-start gap-2');
      h.innerHTML = `
        <div class="small">
          <span class="fw-semibold">${esc(c.author_name)}</span>
          <span class="text-secondary">· ${esc(fmtDate(c.created_at))}</span>
        </div>
      `;
      if (c.author_id === me?.id || boss) {
        const x = el('button', 'btn btn-sm btn-light text-danger flex-shrink-0');
        x.type = 'button';
        x.setAttribute('aria-label', 'حذف التعليق');
        x.innerHTML = '<i class="bi bi-trash"></i>';
        x.addEventListener('click', () => removeComment(c));
        h.append(x);
      }
      const p = el('div', 'small mt-1');
      p.style.whiteSpace = 'pre-wrap';
      p.textContent = c.body;
      box.append(h, p);
      body.append(box);
    }

    const form = el('div', 'mt-2');
    const ta = el('textarea', 'form-control');
    ta.rows = 2;
    ta.placeholder = 'اكتب تعليق...';
    const send = el('button', 'btn btn-primary w-100 mt-2', 'إضافة تعليق');
    send.type = 'button';
    send.addEventListener('click', async () => {
      const txt = ta.value.trim();
      if (!txt) { toast('اكتب التعليق الأول', { type: 'warn' }); return; }
      setBusy(send, true, 'جاري الإرسال...');
      try {
        const r = await api.addComment(a.id, txt);
        list = list.concat([r.comment]);
        ta.value = '';
        draw();
        toast('اتضاف التعليق', { type: 'success' });
      } catch (err) {
        toastError(err);
        setBusy(send, false);
      }
    });
    
    attachEnhance(ta, { style: 'short' });
    form.append(ta, send);
    body.append(form);

    /* ---------- إجراءات التكليف ---------- */
    if (boss && (onEdit || onDuplicate || onDeleted)) {
      const extra = el('div', 'mt-4');
      extra.append(el('p', 'section-title mt-0', 'إجراءات'));

      if (onEdit) {
        extra.append(rowBtn('bi-pencil', 'تعديل التكليف', '', false, () => {
          closeSheet();
          onEdit(a);
        }));
      }
      if (onDuplicate) {
        extra.append(rowBtn('bi-copy', 'تكرار التكليف', 'نفس التكليف لحد تاني', false, () => {
          const { text, item_id, deadline, remind_every_days } = a;
          closeSheet();
          onDuplicate(a, { text, item_id, deadline, remind_every_days });
        }));
      }
      if (onDeleted) {
        extra.append(rowBtn('bi-trash', 'حذف التكليف',
          'بكل تعليقاته — مفيش رجوع', true, remove));
      }
      body.append(extra);
    }
  };

  function pickDoneDate() {
    const wrap = el('div', 'py-2');
    const today = todayYmd();
    wrap.innerHTML = `
      <label class="form-label fw-semibold" for="done-on">التنفيذ كان يوم</label>
      <input type="date" class="form-control" id="done-on" max="${today}"
             value="${a.deadline && a.deadline <= today ? a.deadline : today}">
      <p class="small text-secondary mt-2 mb-0">${boss
        ? 'التاريخ ده هيتسجل على طول، والنقط هتتحسب عليه.'
        : 'التكليف هيتسجل منفذ دلوقتي، والتاريخ ده هيروح للمدير يعتمده. لحد الاعتماد بيتحسب متأخر.'}</p>`;
    const save = el('button', 'btn btn-success w-100 mt-3',
      boss ? 'سجّل التاريخ' : 'ابعت للاعتماد');
    save.type = 'button';
    save.addEventListener('click', async () => {
      const day = $('#done-on', wrap).value;
      if (!day) { toast('اختار التاريخ', { type: 'warn' }); return; }
      if (day > today) { toast('التاريخ مايبقاش في المستقبل', { type: 'warn' }); return; }
      setBusy(save, true, 'جاري الحفظ...');
      try {
        const r = await api.setAssignmentStatus(a.id, ASTATUS.done, day);
        a = { ...a, ...r.assignment };
        if (r.comment) list = list.concat([r.comment]);
        onChanged?.(a);
        toast(boss ? 'اتسجّل تاريخ التنفيذ' : 'اتبعت للمدير يعتمده', { type: 'success' });
        reopen();
      } catch (err) { toastError(err); setBusy(save, false); }
    });
    wrap.append(save);
    openSheet({ title: 'تنفيذ بتاريخ سابق', body: wrap, onClose: null });
  }

  async function review(approve) {
    try {
      const r = await api.reviewDoneClaim(a.id, approve);
      a = { ...a, ...r.assignment };
      if (r.comment) list = list.concat([r.comment]);
      draw();
      onChanged?.(a);
      toast(approve ? 'اتعمد تاريخ التنفيذ' : 'اترفض الطلب', { type: 'success' });
    } catch (err) { toastError(err); }
  }

  async function setStatus(status) {
    try {
      const r = await api.setAssignmentStatus(a.id, status);
      a = { ...a, ...r.assignment };
      draw();
      onChanged?.(a);
      toast(status === ASTATUS.done ? 'تمام — اتسجّل منفذ' : 'الحالة اتغيّرت',
        { type: 'success' });
    } catch (err) { toastError(err); }
  }

  async function removeComment(c) {
    const ok = await confirmDialog({
      title: 'حذف التعليق', body: 'التعليق هيتشال نهائي.', confirmText: 'حذف',
    });
    if (!ok) return;
    try {
      await api.deleteComment(c.id);
      list = list.filter((x) => x.id !== c.id);
      draw();
    } catch (err) { toastError(err); }
  }

  async function remove() {
    const ok = await confirmDialog({
      title: 'حذف التكليف',
      body: `«${a.text}» هيتمسح هو وتعليقاته. مفيش رجوع.`,
      confirmText: 'حذف',
    });
    if (!ok) return;
    try {
      await api.deleteAssignment(a.id);
      closeSheet();
      toast('التكليف اتمسح', { type: 'success' });
      onDeleted?.(a);
    } catch (err) { toastError(err); }
  }

  draw();
  /* درج التاريخ بيتفتح مكان التفاصيل — بنرجعلها بعد الحفظ بالحالة الجديدة */
  function reopen() {
    draw();
    openSheet({ title: 'تفاصيل التكليف', body });
  }

  openSheet({ title: 'تفاصيل التكليف', body });
}


/* ═══════════════════════════════════════════════════════════════════════════
   درج التحرير — إنشاء وتعديل
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @param {object} o
 * @param {string} o.meetingId
 * @param {Array}  o.teachers  [{id,name}] من getMeeting
 * @param {Array}  [o.items]   بنود الاجتماع — للاختيار بين بند وتكليف عام
 * @param {object} [o.assignment] موجود = تعديل (مكلَّف واحد)
 * @param {string} [o.itemId]  البند المبدئي للتكليف الجديد
 * @param {Function} o.onSaved بتاخد **مصفوفة** تكليفات في الحالتين
 *
 * الإنشاء بيسمح باختيار **أكتر من فرد**، والسيرفر بيكتب تكليف مستقل لكل
 * واحد: الحالة والتعليقات والنقط لكل فرد لوحده. التعديل بيغيّر الصف ده بس،
 * ومعاه قسم «ضيف حد معاه» بيكتب **صفوف جديدة** بنفس النص والبند والموعد
 * (عن طريق createAssignment) — فـ onSaved بتاخد [المعدَّل، ...الجداد].
 */
export function openAssignmentSheet({ meetingId, teachers = [], sectors = [], items = [],
                                      assignment = null, defaults = null, itemId = '', onSaved }) {
  const a = assignment;
  const initial = a ?? defaults;
  const initialDeadline = initial?.deadline || '';
  /* التكرار مابينقلش موعد فات — النسخة الجديدة كانت هتتحسب متأخرة على طول */
  const pastDropped = !!(defaults && !a && initialDeadline && initialDeadline < todayYmd());
  const deadlineValue = pastDropped ? '' : initialDeadline;
  /* غير الأكتيف (`active: false` = «مش أكتيف» في المستخدمين) مايتعرضش للاختيار،
     إلا لو هو المكلَّف الحالي في التعديل عشان اختياره مايضيعش. */
  const sorted = teachers
    .filter((t) => t.active !== false || (a && String(a.assignee_id) === String(t.id)))
    .sort((x, y) => compareText(x.name, y.name));
  const isFree = a && (a.assignee_kind === 'اسم حر' || a.assignee_type === 'اسم حر');

  const form = el('form');

  /* ---------- النص ---------- */
  form.innerHTML = `
    <label class="form-label fw-semibold" for="a-text">نص التطبيق العملي</label>
    <textarea class="form-control mb-3" id="a-text" rows="3"
              placeholder="المطلوب تنفيذه في التطبيق العملي">${esc(initial?.text || '')}</textarea>
  `;
  attachEnhance($('#a-text', form), { style: 'short' });

  /* ---------- المكلَّفون ---------- */
  const picker = a ? singlePicker(sorted, sectors, a) : multiPicker(sorted, sectors);
  form.append(picker.node);

  /* في التعديل: تكليف ناس زيادة مع المكلَّف الحالي — مقفول لحد ما يتطلب */
  let extraPicker = null;
  if (a) {
    const wrap = el('div', 'mb-3');
    const toggle = el('button', 'btn btn-sm btn-outline-primary w-100');
    toggle.type = 'button';
    toggle.innerHTML = '<i class="bi bi-person-plus"></i> ضيف حد معاه';
    extraPicker = multiPicker(sorted, sectors, {
      label: 'مكلَّفين زيادة', optional: true, idPrefix: 'extra-',
    });
    extraPicker.node.classList.add('d-none', 'mt-2');
    toggle.addEventListener('click', () => {
      toggle.classList.add('d-none');
      extraPicker.node.classList.remove('d-none');
    });
    wrap.append(toggle, extraPicker.node);
    form.append(wrap);
  }

  /* ---------- البند والموعد ---------- */
  const curItemId = initial?.item_id ?? itemId;
  const selectedItemObj = items.find((i) => i.id === curItemId);
  const defaultLabel = selectedItemObj
    ? `${items.indexOf(selectedItemObj) + 1}. ${selectedItemObj.title}`
    : 'تكليف عام على الاجتماع';

  const rest = el('div');
  rest.innerHTML = `
    <!-- منتقي البنود المخصص -->
    <label class="form-label fw-semibold">البند المقترن</label>
    <input type="hidden" id="a-item" value="${esc(curItemId || '')}">
    <div class="dropdown w-100 mb-3" id="item-dropdown-wrap">
      <button id="btn-item-picker" class="btn btn-outline-secondary w-100 text-start d-flex align-items-center justify-content-between py-2 px-3"
              type="button" data-bs-toggle="dropdown" aria-expanded="false" style="min-height: 46px; border-radius: 12px; background: #fff;">
        <span id="btn-item-label" class="text-truncate fw-normal text-dark">${esc(defaultLabel)}</span>
        <i class="bi bi-chevron-down ms-2 text-secondary flex-shrink-0"></i>
      </button>
      <ul class="dropdown-menu w-100 shadow-sm p-1" style="max-height: 220px; overflow-y: auto;">
        <li>
          <button class="dropdown-item py-2 px-3 text-truncate border-bottom item-opt-btn ${!curItemId ? 'active' : ''}"
                  type="button" data-val="" data-label="تكليف عام على الاجتماع">
            <i class="bi bi-journal-text me-1 text-primary"></i> تكليف عام على الاجتماع
          </button>
        </li>
        ${items.map((i, n) => {
          const label = `${n + 1}. ${i.title}`;
          const isActive = i.id === curItemId;
          return `
            <li>
              <button class="dropdown-item py-2 px-3 text-truncate border-bottom item-opt-btn ${isActive ? 'active' : ''}"
                      type="button" data-val="${esc(i.id)}" data-label="${esc(label)}">
                ${esc(label)}
              </button>
            </li>
          `;
        }).join('')}
      </ul>
    </div>

    <!-- موعد التسليم واختصارات التواريخ -->
    <div class="d-flex align-items-center justify-content-between mb-1">
      <label class="form-label fw-semibold mb-0" for="a-due">موعد التسليم</label>
      <span class="small text-secondary">اختياري</span>
    </div>
    <div class="d-flex gap-1 mb-2 overflow-x-auto pb-1">
      <button type="button" class="btn btn-sm btn-light border date-shortcut flex-shrink-0" data-days="0">النهارده</button>
      <button type="button" class="btn btn-sm btn-light border date-shortcut flex-shrink-0" data-days="1">بكرة</button>
      <button type="button" class="btn btn-sm btn-light border date-shortcut flex-shrink-0" data-days="3">بعد 3 أيام</button>
      <button type="button" class="btn btn-sm btn-light border date-shortcut flex-shrink-0" data-days="7">بعد أسبوع</button>
      <button type="button" class="btn btn-sm btn-light border text-danger date-shortcut flex-shrink-0" data-days="-1">مسح</button>
    </div>
    <input class="form-control mb-1" id="a-due" type="date" value="${esc(deadlineValue)}">
    ${pastDropped ? `<div class="form-text text-warning-emphasis mb-1">
      <i class="bi bi-exclamation-circle"></i> الموعد القديم فات، حط موعد جديد.
    </div>` : ''}
    <div class="form-text mb-4">
      من غير موعد التسليم <span class="fw-bold">مايدخلش في حساب النقط</span>.
    </div>

    <!-- إيقاع التذكير — استثناء للتكليف ده وحده -->
    <div class="d-flex align-items-center justify-content-between mb-1">
      <label class="form-label fw-semibold mb-0" for="a-remind">تذكير المكلَّف</label>
      <span class="small text-secondary">اختياري</span>
    </div>
    <select class="form-select mb-1" id="a-remind">
      <option value="">زي الإعداد العام</option>
      <option value="0">من غير تذكير للتكليف ده</option>
      <option value="1">كل يوم</option>
      <option value="2">كل يومين</option>
      <option value="3">كل 3 أيام</option>
      <option value="7">كل أسبوع</option>
      <option value="14">كل أسبوعين</option>
      <option value="30">كل شهر</option>
    </select>
    <div class="form-text mb-4">
      إشعار على موبايل المكلَّف لحد ما ينفّذ. الإعداد العام بيتظبط من
      «المزيد ← الإشعارات».
    </div>
  `;
  form.append(rest);

  /* أحداث منتقي البنود */
  $$('.item-opt-btn', rest).forEach((btnNode) => {
    btnNode.addEventListener('click', (e) => {
      e.preventDefault();
      const val = btnNode.dataset.val;
      const label = btnNode.dataset.label;
      $('#a-item', rest).value = val;
      $('#btn-item-label', rest).textContent = label;
      $$('.item-opt-btn', rest).forEach((b) => b.classList.remove('active'));
      btnNode.classList.add('active');
    });
  });

  /* إيقاع التذكير — '' معناها «امشي على العام»، وهي الافتراضي لأي تكليف
     ماتحددش له حاجة. القيمة الرقمية 0 مختلفة تمامًا: سكوت مقصود. */
  const remindSel = $('#a-remind', rest);
  const remindValue = String(initial?.remind_every_days ?? '');
  if (![...remindSel.options].some((option) => option.value === remindValue)) {
    const option = el('option', '', `كل ${remindValue} أيام`);
    option.value = remindValue;
    remindSel.append(option);
  }
  remindSel.value = remindValue;

  /* أحداث اختصارات التواريخ وضبط التمرير */
  const dueInput = $('#a-due', rest);
  $$('.date-shortcut', rest).forEach((btnNode) => {
    btnNode.addEventListener('click', () => {
      const days = parseInt(btnNode.dataset.days, 10);
      if (days === -1) {
        dueInput.value = '';
      } else {
        dueInput.value = todayYmd(days);
      }
    });
  });

  const scrollUpForDate = () => {
    setTimeout(() => {
      const sheetBody = $('#sheet-body');
      if (sheetBody) {
        dueInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 180);
  };
  dueInput.addEventListener('focus', scrollUpForDate);
  dueInput.addEventListener('click', scrollUpForDate);

  const save = el('button', 'btn btn-primary w-100', a ? 'حفظ' : 'إضافة');
  save.type = 'button';

  save.addEventListener('click', async () => {
    const text = $('#a-text', form).value.trim();
    const deadline = $('#a-due', form).value;
    const itemSel = $('#a-item', form).value;

    if (!text) { toast('اكتب نص التطبيق العملي', { type: 'warn' }); return; }

    const who = picker.value();
    if (!who) return;                       // المنتقي عرض التنبيه بنفسه

    /* الزيادة من غير المكلَّف الحالي — وإلا هيبقى ليه صفين لنفس الشغل */
    let extra = extraPicker ? extraPicker.value() : null;
    if (extra && (extra.assignee_ids || extra.sector_ids)) {
      extra.assignee_ids = (extra.assignee_ids || []).filter((id) => id !== who.assignee_id);
      extra.sector_ids = (extra.sector_ids || []).filter((id) => id !== who.sector_id);
      if (!extra.assignee_ids.length && !extra.sector_ids.length) extra = null;
    }

    const base = {
      text, deadline, item_id: itemSel,
      remind_every_days: $('#a-remind', form).value,
    };
    const payload = { ...base, ...who };

    setBusy(save, true, 'جاري الحفظ...');
    try {
      if (a) {
        const r = await api.updateAssignment({
          ...payload, id: a.id, expected_updated_at: a.updated_at,
        });
        let added = [];
        if (extra) {
          try {
            const c = await api.createAssignment({ ...base, ...extra, meeting_id: meetingId });
            added = c.assignments || [c.assignment];
          } catch (err) {
            /* التعديل نفسه اتحفظ — منرجعش عنه، بس نقول إن الزيادة ماتضافتش */
            closeSheet();
            toastError(err);
            onSaved?.([r.assignment]);
            return;
          }
        }
        closeSheet();
        toast(added.length ? `اتحفظ واتضاف لـ ${added.length} كمان` : 'اتحفظ', { type: 'success' });
        onSaved?.([r.assignment, ...added]);
      } else {
        const r = await api.createAssignment({ ...payload, meeting_id: meetingId });
        const list = r.assignments || [r.assignment];
        closeSheet();
        toast(list.length > 1 ? `اتضاف التكليف لـ ${list.length} مكلَّفين` : 'اتضاف التكليف',
          { type: 'success' });
        onSaved?.(list);
      }
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  const title = a ? 'تعديل التكليف' : (defaults ? 'تكرار التكليف' : 'تكليف جديد');
  openSheet({ title, body: form, footer: save });

  if (isFree) picker.focusFree?.();
}


/* ═══════════════════════════════════════════════════════════════════════════
   منتقي المكلَّفين
   ═══════════════════════════════════════════════════════════════════════════ */

/** الإنشاء: مربعات اختيار — أفراد وقطاعات، أو اسم حر واحد */
function multiPicker(teachers, sectors = [],
                     { label: labelText = 'المكلَّفون', optional = false, idPrefix = '' } = {}) {
  const node = el('div', 'mb-3');
  const activeSectors = (sectors || []).filter((s) => s.active);

  const head = el('div', 'd-flex align-items-center justify-content-between mb-1');
  const label = el('label', 'form-label fw-semibold mb-0', labelText);
  const counter = el('span', 'small text-secondary');
  head.append(label, counter);

  /* زرار «اختار الكل» لكل مجموعة على حدة — تكليف كل القطاعات حاجة،
     وتكليف كل الأفراد حاجة تانية خالص، وزرار واحد للاتنين كان بيخلط. */
  const tools = el('div', 'd-flex gap-2 mb-2 flex-wrap');
  const allSecBtn = el('button', 'btn btn-sm btn-light border flex-fill', 'كل القطاعات');
  allSecBtn.type = 'button';
  const allUsrBtn = el('button', 'btn btn-sm btn-light border flex-fill', 'كل الأفراد');
  allUsrBtn.type = 'button';
  const clearBtn = el('button', 'btn btn-sm btn-light border flex-fill', 'مسح الاختيار');
  clearBtn.type = 'button';
  if (activeSectors.length) tools.append(allSecBtn);
  if (teachers.length) tools.append(allUsrBtn);
  tools.append(clearBtn);

  /* بحث بالاسم — محلي على القايمة، بنفس تطبيع العربي بتاع باقي التطبيق */
  const search = el('input', 'form-control mb-2');
  search.type = 'search';
  search.placeholder = 'دوّر بالاسم...';
  search.setAttribute('aria-label', 'دوّر على مكلَّف بالاسم');

  const list = el('div', 'picker-list');
  let secHead = null;
  let usrHead = null;

  // 1. القطاعات المفعَّلة
  const sectorBoxes = [];
  if (activeSectors.length) {
    secHead = el('div', 'small fw-bold text-primary px-1 pt-2 pb-1 border-bottom bg-light-subtle d-flex align-items-center gap-1');
    secHead.innerHTML = '<i class="bi bi-diagram-3"></i> القطاعات';
    list.append(secHead);

    for (const s of activeSectors) {
      const row = el('div', 'form-check px-1 border-bottom');
      const input = el('input', 'form-check-input');
      input.type = 'checkbox';
      input.id = idPrefix + 'who-sec-' + s.id;
      input.value = s.id;
      const lab = el('label', 'form-check-label flex-grow-1 text-truncate user-select-none d-flex align-items-center justify-content-between');
      lab.htmlFor = input.id;
      lab.innerHTML = `<span>${esc(sectorLabel(s.name, s.leader_name, { compact: true }))}</span> <span class="badge text-bg-light border small text-secondary">قطاع</span>`;
      input.addEventListener('change', sync);
      row.append(input, lab);
      row.dataset.q = normText(`${s.name} ${s.leader_name || ''}`);
      list.append(row);
      sectorBoxes.push(input);
    }
  }

  // 2. الأفراد
  const userBoxes = [];
  if (teachers.length) {
    usrHead = el('div', 'small fw-bold text-secondary px-1 pt-2 pb-1 border-bottom bg-light-subtle d-flex align-items-center gap-1');
    usrHead.innerHTML = '<i class="bi bi-people"></i> الأفراد';
    list.append(usrHead);

    for (const t of teachers) {
      const row = el('div', 'form-check px-1 border-bottom');
      const input = el('input', 'form-check-input');
      input.type = 'checkbox';
      input.id = idPrefix + 'who-usr-' + t.id;
      input.value = t.id;
      const lab = el('label', 'form-check-label flex-grow-1 text-truncate user-select-none');
      lab.htmlFor = input.id;
      lab.textContent = t.name;
      input.addEventListener('change', sync);
      row.append(input, lab);
      row.dataset.q = normText(t.name);
      list.append(row);
      userBoxes.push(input);
    }
  }

  if (!activeSectors.length && !teachers.length) {
    list.append(el('p', 'text-secondary small m-0 py-2', 'مفيش مكلَّفين متاحين.'));
  }

  const noMatch = el('p', 'text-secondary small m-0 py-2 px-1 d-none', 'مفيش اسم مطابق.');
  list.append(noMatch);

  const isShown = (b) => !b.closest('.form-check').classList.contains('d-none');
  function applySearch() {
    const q = normText(search.value.trim());
    let any = false;
    for (const box of [...sectorBoxes, ...userBoxes]) {
      const row = box.closest('.form-check');
      const hit = !q || row.dataset.q.includes(q);
      row.classList.toggle('d-none', !hit);
      if (hit) any = true;
    }
    secHead?.classList.toggle('d-none', !sectorBoxes.some(isShown));
    usrHead?.classList.toggle('d-none', !userBoxes.some(isShown));
    noMatch.classList.toggle('d-none', any || !(sectorBoxes.length + userBoxes.length));
  }
  search.addEventListener('input', applySearch);

  const or = el('div', 'form-text mt-2 mb-1', 'أو تكليف باسم حر (لجنة، إدارة...):');
  const free = el('input', 'form-control');
  free.type = 'text';
  free.placeholder = 'لجنة الاختبارات';
  free.addEventListener('input', sync);

  function selectedUsers() {
    return userBoxes.filter((b) => b.checked).map((b) => b.value);
  }
  function selectedSectors() {
    return sectorBoxes.filter((b) => b.checked).map((b) => b.value);
  }

  function sync() {
    const uCount = selectedUsers().length;
    const sCount = selectedSectors().length;
    const total = uCount + sCount;

    const parts = [];
    if (uCount) parts.push(`${uCount} فرد`);
    if (sCount) parts.push(`${sCount} قطاع`);
    counter.textContent = parts.length ? `اتختار ${parts.join(' · ')}` : '';

    free.disabled = total > 0;
    free.classList.toggle('opacity-50', total > 0);
  }

  /* كل زرار بيقلب مجموعته هي بس: لو كلها متحددة بيفضّيها، وإلا بيحددها.
     فالزرار بيشيل ويحط من غير ما يلمس المجموعة التانية. */
  const toggleGroup = (group) => {
    /* مع البحث: الزرار بيلمس الظاهر بس — مايختارش ناس انت مش شايفهم */
    const boxes = group.filter(isShown);
    const all = boxes.length > 0 && boxes.every((b) => b.checked);
    for (const b of boxes) b.checked = !all;
    sync();
  };
  allSecBtn.addEventListener('click', () => toggleGroup(sectorBoxes));
  allUsrBtn.addEventListener('click', () => toggleGroup(userBoxes));
  clearBtn.addEventListener('click', () => {
    for (const b of [...userBoxes, ...sectorBoxes]) b.checked = false;
    free.value = '';
    sync();
  });

  node.append(head, tools);
  if (sectorBoxes.length + userBoxes.length > 0) node.append(search);
  node.append(list, or, free);
  sync();

  return {
    node,
    value() {
      const userIds = selectedUsers();
      const sectorIds = selectedSectors();
      if (userIds.length || sectorIds.length) {
        return { assignee_ids: userIds, sector_ids: sectorIds };
      }

      const name = free.value.trim();
      if (name) return { assignee_name: name, assignee_id: '', sector_id: null };

      if (optional) return null;            // قسم اختياري فاضي = مفيش زيادة
      toast('اختار مكلَّف واحد على الأقل أو اكتب اسم', { type: 'warn' });
      return null;
    },
    focusFree: () => free.focus(),
  };
}

/** التعديل: مكلَّف واحد بس — التكليف الموجود صف لشخص أو قطاع واحد */
function singlePicker(teachers, sectors = [], a) {
  const isSec = a && (a.assignee_kind === 'قطاع' || !!a.sector_id);
  const isFree = a && (a.assignee_kind === 'اسم حر' || a.assignee_type === 'اسم حر');
  const isUser = a && !isSec && !isFree;

  // القطاعات المفعَّلة بس، مع إبقاء قطاع التكليف الحالي لو كان موقوفاً حتى لا يضيع اختياره
  const selectableSectors = (sectors || []).filter((s) => s.active || s.id === a?.sector_id);

  const node = el('div', 'mb-3');

  const sel = el('select', 'form-select mb-2 text-truncate');
  sel.id = 'a-who';

  /* القيمة المبدئية — بتتحفظ عبر إعادة بناء القايمة مع البحث */
  let current = isSec ? `sec:${a.sector_id}` : isUser ? `usr:${a.assignee_id}` : isFree ? '__free__' : '';

  /* الخيارات بتتبني من جديد مع كل بحث بدل إخفائها: iOS بيتجاهل
     `hidden` على <option>. المختار حاليًا بيفضل ظاهر دايمًا عشان مايضيعش. */
  function renderOptions(q = '') {
    const hit = (name, val) => !q || val === current || normText(name).includes(q);
    const secs = selectableSectors.filter((x) =>
      hit(`${x.name} ${x.leader_name || ''}`, `sec:${x.id}`));
    const usrs = teachers.filter((t) => hit(t.name, `usr:${t.id}`));
    const opt = (val, label) =>
      `<option value="${esc(val)}"${val === current ? ' selected' : ''}>${label}</option>`;

    let html = '';
    if (secs.length) {
      html += '<optgroup label="القطاعات">' + secs.map((x) => opt(`sec:${x.id}`,
        esc(sectorLabel(x.name, x.leader_name)) + (!x.active ? ' (موقوف)' : ''))).join('') + '</optgroup>';
    }
    if (usrs.length) {
      html += '<optgroup label="الأفراد">' + usrs.map((t) => opt(`usr:${t.id}`, esc(t.name))).join('') + '</optgroup>';
    }
    html += opt('__free__', 'اسم حر (لجنة، إدارة...)');
    sel.innerHTML = html;
    if (current) sel.value = current;
  }

  const search = el('input', 'form-control mb-2');
  search.type = 'search';
  search.placeholder = 'دوّر بالاسم...';
  search.setAttribute('aria-label', 'دوّر على المكلَّف بالاسم');
  search.addEventListener('input', () => renderOptions(normText(search.value.trim())));

  const free = el('input', 'form-control');
  free.type = 'text';
  free.placeholder = 'اكتب الاسم';
  free.value = isFree ? a.assignee_name : '';

  const syncFree = () => free.classList.toggle('d-none', sel.value !== '__free__');
  sel.addEventListener('change', () => { current = sel.value; syncFree(); });

  renderOptions();
  node.append(el('label', 'form-label fw-semibold', 'المكلَّف'), search, sel, free);
  syncFree();

  return {
    node,
    value() {
      if (sel.value.startsWith('sec:')) {
        const sectorId = sel.value.slice(4);
        return { sector_id: sectorId, assignee_id: null, assignee_name: '' };
      }
      if (sel.value.startsWith('usr:')) {
        const userId = sel.value.slice(4);
        return { assignee_id: userId, sector_id: null, assignee_name: '' };
      }
      if (sel.value === '__free__') {
        const name = free.value.trim();
        if (!name) { toast('اكتب اسم المكلَّف', { type: 'warn' }); return null; }
        return { assignee_name: name, assignee_id: null, sector_id: null };
      }
      toast('اختار المكلَّف', { type: 'warn' });
      return null;
    },
    focusFree: () => free.focus(),
  };
}


/* ═══════════════════════════════════════════════════════════════════════════ */

function btn(cls, icon, label, onClick) {
  const b = el('button', `btn ${cls}`);
  b.type = 'button';
  b.innerHTML = `<i class="bi ${icon}"></i> ${esc(label)}`;
  b.addEventListener('click', onClick);
  return b;
}

function rowBtn(icon, title, sub, danger, onClick) {
  const b = el('button', 'row-tap' + (danger ? ' text-danger' : ''));
  b.type = 'button';
  b.innerHTML = `
    <i class="bi ${icon} row-icon${danger ? ' text-danger' : ''}"></i>
    <span class="row-main">
      <span class="row-title">${esc(title)}</span>
      ${sub ? `<span class="row-sub">${esc(sub)}</span>` : ''}
    </span>
  `;
  b.addEventListener('click', onClick);
  return b;
}
