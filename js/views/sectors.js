// إدارة القطاعات — إضافة القطاعات وتعديلها وضبط مسؤوليها وترتيبها
//
// القطاع كيان مكلَّف بياخد تكليفات وبيجمّع نقط في لوحة ترتيب خاصة بيه.
// الصلاحية: p_manage_users. مفيش حذف للقطاعات (التعطيل هو البديل المعتمد).

import { el, $, esc, setBusy, toast, toastError, emptyState,
         openSheet, closeSheet, confirmDialog } from '../ui.js';
import { api } from '../api.js';
import { can } from '../store.js';
import { setTitle, setActions } from '../shell.js';
import { compareText, normText } from '../normalize.js';

export async function sectorsView(container) {
  setTitle('القطاعات');

  if (!can('p_manage_users')) {
    container.replaceChildren(emptyState({
      icon: 'bi-shield-lock-fill',
      title: 'مالكش صلاحية',
      text: 'الشاشة دي للي عنده صلاحية إدارة المستخدمين والقطاعات.',
    }));
    return;
  }

  let sectors = [];
  let users = [];

  /* ---------- زرار الإضافة في الشريط العلوي ---------- */
  const addBtn = el('button', 'topbar-btn');
  addBtn.type = 'button';
  addBtn.setAttribute('aria-label', 'إضافة قطاع');
  addBtn.innerHTML = '<i class="bi bi-plus-lg"></i>';
  addBtn.addEventListener('click', () => openAddSheet(users, reload));
  setActions([addBtn]);

  /* ---------- البحث ---------- */
  const search = el('input', 'form-control');
  search.type = 'search';
  search.placeholder = 'دوّر باسم القطاع أو الكود أو المسؤول';
  search.addEventListener('input', draw);

  const summary = el('p', 'text-secondary small mt-2 mb-2');
  const list = el('div');

  const page = el('div');
  page.append(search, summary, list);

  function draw() {
    const q = normText(search.value);
    const isFiltering = !!q;
    const shown = q
      ? sectors.filter((s) =>
          normText(s.name).includes(q) ||
          (s.code && normText(s.code).includes(q)) ||
          (s.leader_name && normText(s.leader_name).includes(q))
        )
      : sectors;

    const activeCount = sectors.filter((s) => s.active).length;
    summary.textContent =
      `${sectors.length} قطاع · ${activeCount} مفعّل${isFiltering ? ' (الترتيب متوقف أثناء البحث)' : ''}`;

    list.replaceChildren();

    if (!sectors.length) {
      list.append(emptyState({
        icon: 'bi-diagram-3-fill',
        title: 'مفيش قطاعات لسه',
        text: 'ضيف أول قطاع باسمه وحدد مسؤوله عشان تسندله تكليفات.',
        actionLabel: 'إضافة قطاع',
        onAction: () => openAddSheet(users, reload),
      }));
      return;
    }

    if (!shown.length) {
      list.append(el('p', 'text-secondary text-center py-4 mb-0', 'مفيش نتايج للبحث ده'));
      return;
    }

    shown.forEach((s) => {
      const fullIdx = sectors.findIndex((x) => x.id === s.id);
      list.append(sectorRow(s, fullIdx, sectors.length, isFiltering, users, reload, move));
    });
  }

  async function move(idx, delta) {
    const to = idx + delta;
    if (to < 0 || to >= sectors.length) return;

    const next = sectors.slice();
    const [moved] = next.splice(idx, 1);
    next.splice(to, 0, moved);

    const before = sectors;
    sectors = next;
    draw();

    try {
      await api.reorderSectors(next.map((s) => s.id));
    } catch (err) {
      sectors = before;
      draw();
      toastError(err);
    }
  }

  async function reload() {
    const [rSectors, rUsers] = await Promise.all([
      api.listSectors({ include_inactive: true }),
      api.listUsers().catch(() => ({ users: [] })),
    ]);
    sectors = (rSectors.sectors || []).slice().sort((a, b) => a.order - b.order);
    users = (rUsers.users || []).slice().sort((a, b) => compareText(a.name, b.name));
    draw();
  }

  await reload();
  container.replaceChildren(page);
}


/* ═══════════════════════════════════════════════════════════════════════════
   صف القطاع
   ═══════════════════════════════════════════════════════════════════════════ */

function sectorRow(s, idx, total, isFiltering, users, reload, onMove) {
  const row = el('div', 'row-tap d-flex align-items-center justify-content-between mb-2');
  row.style.cursor = 'pointer';

  const isInactive = !s.active;
  const icon = isInactive ? 'bi-diagram-3 text-secondary' : 'bi-diagram-3-fill text-primary';

  const main = el('div', 'd-flex align-items-center gap-3 flex-grow-1 min-w-0');
  main.innerHTML = `
    <i class="bi ${icon} row-icon"></i>
    <span class="row-main">
      <span class="row-title d-flex align-items-center gap-2 flex-wrap">
        <span class="${isInactive ? 'text-secondary text-decoration-line-through' : ''}">${esc(s.name)}</span>
        ${s.code ? `<span class="badge text-bg-light border">${esc(s.code)}</span>` : ''}
        ${isInactive ? '<span class="badge text-bg-danger">موقوف</span>' : ''}
      </span>
      <span class="row-sub d-block text-secondary small mt-1">
        ${s.leader_name ? `<i class="bi bi-person-badge"></i> مسؤول القطاع: <strong>${esc(s.leader_name)}</strong>` : '<i class="bi bi-person-x"></i> من غير مسؤول'}
        · <i class="bi bi-people"></i> ${s.member_count} ${s.member_count === 1 ? 'فرد' : 'أفراد'}
      </span>
    </span>
  `;
  main.addEventListener('click', () => openSectorSheet(s, users, reload));

  /* أزرار الترتيب بالأسهم (ممنوع drag & drop) */
  const orderControls = el('div', 'd-flex align-items-center gap-1 flex-shrink-0');
  orderControls.addEventListener('click', (e) => e.stopPropagation());

  const upBtn = el('button', 'btn btn-sm btn-light border p-0 d-inline-flex align-items-center justify-content-center');
  upBtn.type = 'button';
  upBtn.style.width = '44px';
  upBtn.style.height = '44px';
  upBtn.setAttribute('aria-label', `تقديم قطاع ${s.name}`);
  upBtn.disabled = isFiltering || idx === 0;
  upBtn.innerHTML = '<i class="bi bi-arrow-up"></i>';
  upBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onMove(idx, -1);
  });

  const downBtn = el('button', 'btn btn-sm btn-light border p-0 d-inline-flex align-items-center justify-content-center');
  downBtn.type = 'button';
  downBtn.style.width = '44px';
  downBtn.style.height = '44px';
  downBtn.setAttribute('aria-label', `تأخير قطاع ${s.name}`);
  downBtn.disabled = isFiltering || idx === total - 1;
  downBtn.innerHTML = '<i class="bi bi-arrow-down"></i>';
  downBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onMove(idx, 1);
  });

  orderControls.append(upBtn, downBtn);
  row.append(main, orderControls);
  return row;
}


/* ═══════════════════════════════════════════════════════════════════════════
   إضافة قطاع جديد
   ═══════════════════════════════════════════════════════════════════════════ */

function openAddSheet(users, reload) {
  const form = el('form');
  const activeUsers = users.filter((u) => u.active);

  form.innerHTML = `
    <label class="form-label fw-semibold" for="sec-name">اسم القطاع</label>
    <input class="form-control mb-3" id="sec-name" type="text" autocomplete="off"
           placeholder="مثلاً: قطاع غرب، قطاع شرق..." required>

    <label class="form-label fw-semibold" for="sec-code">كود القطاع</label>
    <input class="form-control ltr text-start mb-3" id="sec-code" type="text"
           autocomplete="off" placeholder="اختياري — اختصار أو رمز للقطاع">

    <label class="form-label fw-semibold" for="sec-leader">مسؤول القطاع</label>
    <select class="form-select mb-3" id="sec-leader">
      <option value="">(بدون مسؤول حاليًا)</option>
      ${activeUsers.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('')}
    </select>
    <div class="form-text mb-2">
      مسؤول القطاع هو الوحيد المخوّل بتغيير حالة تكليفات قطاعه، وبتظهرله في «تكليفاتي».
    </div>
  `;

  const save = el('button', 'btn btn-primary w-100', 'إضافة القطاع');
  save.type = 'button';

  save.addEventListener('click', async () => {
    const name = $('#sec-name', form).value.trim();
    const code = $('#sec-code', form).value.trim();
    const leaderId = $('#sec-leader', form).value || null;

    if (!name) { toast('اكتب اسم القطاع', { type: 'warn' }); return; }

    setBusy(save, true, 'جاري الإضافة...');
    try {
      await api.addSector({
        name,
        code: code || null,
        leader_id: leaderId,
      });
      closeSheet();
      toast('اتضاف القطاع بنجاح', { type: 'success' });
      await reload();
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  openSheet({ title: 'إضافة قطاع جديد', body: form, footer: save });
}


/* ═══════════════════════════════════════════════════════════════════════════
   تعديل قطاع
   ═══════════════════════════════════════════════════════════════════════════ */

function openSectorSheet(s, users, reload) {
  const body = el('div');

  /* ---------- الحالة ---------- */
  const state = el('div', 'card-soft mb-3');
  state.innerHTML = `
    <div class="d-flex align-items-center gap-2 flex-wrap">
      <span class="badge ${s.active ? 'text-bg-success' : 'text-bg-danger'}">
        ${s.active ? 'مفعّل' : 'موقوف'}
      </span>
      ${s.code ? `<span class="badge text-bg-light border">الكود: ${esc(s.code)}</span>` : ''}
      <span class="badge text-bg-light border"><i class="bi bi-people"></i> ${s.member_count} أفراد</span>
    </div>
    <div class="small text-secondary mt-2">
      ${s.active
        ? 'القطاع مفعّل ويظهر كجهة إسناد في التكليفات.'
        : 'القطاع موقوف — التكليفات القديمة بتفضل زي ما هي، لكن ما ينفعش إسناد تكليفات جديدة له.'}
    </div>
  `;

  /* ---------- النموذج ---------- */
  const form = el('form');
  // Include active users plus current leader even if inactive so selection isn't lost
  const selectableUsers = users.filter((u) => u.active || u.id === s.leader_id);

  form.innerHTML = `
    <label class="form-label fw-semibold" for="esec-name">اسم القطاع</label>
    <input class="form-control mb-3" id="esec-name" type="text" autocomplete="off"
           value="${esc(s.name)}" required>

    <label class="form-label fw-semibold" for="esec-code">كود القطاع</label>
    <input class="form-control ltr text-start mb-3" id="esec-code" type="text"
           autocomplete="off" value="${esc(s.code || '')}" placeholder="اختياري">

    <label class="form-label fw-semibold" for="esec-leader">مسؤول القطاع</label>
    <select class="form-select mb-3" id="esec-leader">
      <option value="">(بدون مسؤول — تفريغ المسؤول)</option>
      ${selectableUsers.map((u) =>
        `<option value="${esc(u.id)}"${u.id === s.leader_id ? ' selected' : ''}>${esc(u.name)}${!u.active ? ' (موقوف)' : ''}</option>`
      ).join('')}
    </select>
    <div class="form-text mb-3">
      تقدر تختار مسؤول جديد أو تفرّغ المسؤول الحالي باختيار «بدون مسؤول».
    </div>
  `;

  /* ---------- الحفظ ---------- */
  const save = el('button', 'btn btn-primary w-100', 'حفظ التعديلات');
  save.type = 'button';

  save.addEventListener('click', async () => {
    const name = $('#esec-name', form).value.trim();
    const code = $('#esec-code', form).value.trim();
    const leaderId = $('#esec-leader', form).value || null;

    if (!name) { toast('الاسم مايصحّش يفضل فاضي', { type: 'warn' }); return; }

    const changed = name !== s.name ||
      (code || null) !== (s.code || null) ||
      leaderId !== (s.leader_id || null);

    if (!changed) { closeSheet(); return; }

    setBusy(save, true, 'جاري الحفظ...');
    try {
      await api.updateSector({
        id: s.id,
        name,
        code: code || null,
        leader_id: leaderId,
        expected_updated_at: s.updated_at,
      });
      closeSheet();
      toast('اتحفظت تعديلات القطاع', { type: 'success' });
      await reload();
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  /* ---------- إجراءات إضافية (تفعيل / إيقاف — مفيش حذف نهائي) ---------- */
  const extra = el('div', 'mt-4');
  const toggleBtn = actionRow({
    icon: s.active ? 'bi-pause-circle' : 'bi-play-circle',
    title: s.active ? 'إيقاف القطاع' : 'إعادة التفعيل',
    sub: s.active
      ? 'يمنع إسناد تكليفات جديدة للقطاع مع بقاء البيانات القديمة'
      : 'يرجّع القطاع لاستقبال التكليفات الجديدة',
    danger: s.active,
    onClick: () => toggleActive(s, reload),
  });

  extra.append(el('p', 'section-title mt-0', 'إجراءات'), toggleBtn);

  body.append(state, form, extra);
  openSheet({ title: s.name, body, footer: save });
}

function actionRow({ icon, title, sub, danger, onClick }) {
  const b = el('button', 'row-tap' + (danger ? ' text-danger' : ''));
  b.type = 'button';
  b.innerHTML = `
    <i class="bi ${icon} row-icon${danger ? ' text-danger' : ''}"></i>
    <span class="row-main">
      <span class="row-title">${esc(title)}</span>
      <span class="row-sub">${esc(sub)}</span>
    </span>
  `;
  b.addEventListener('click', onClick);
  return b;
}

async function toggleActive(s, reload) {
  const ok = await confirmDialog({
    title: s.active ? 'إيقاف القطاع' : 'إعادة التفعيل',
    body: s.active
      ? `«${s.name}» هيتوقف ومش هيظهر كجهة إسناد في التكليفات الجديدة. التكليفات القديمة وأفراد القطاع بيفضلوا زي ما هم.`
      : `«${s.name}» هيرجع مفعّل وهيظهر في منتقي التكليفات الجديدة.`,
    confirmText: s.active ? 'إيقاف' : 'تفعيل',
    danger: s.active,
  });
  if (!ok) return;

  try {
    await api.setSectorActive(s.id, !s.active, s.updated_at);
    closeSheet();
    toast(s.active ? 'القطاع اتوقف' : 'القطاع اتفعّل', { type: 'success' });
    await reload();
  } catch (err) {
    toastError(err);
  }
}
