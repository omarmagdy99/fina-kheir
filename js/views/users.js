// إدارة المستخدمين — إضافة الأفراد وتعديلهم وضبط صلاحياتهم
//
// التصفية والبحث هنا **محليًا** على النتيجة اللي رجعت: 30 فرد مش محتاجين
// طلب لكل حرف، وحد التشغيل اليومي في Apps Script بيتحسب علينا.

import { el, $, esc, contactButtons, setBusy, toast, toastError, emptyState,
         openSheet, closeSheet, confirmDialog } from '../ui.js';
import { api } from '../api.js';
import { getUser, can } from '../store.js';
import { setTitle, setActions } from '../shell.js';
import { compareText, normText, normPhone, isValidPhone } from '../normalize.js';
import { PASS_MIN_LEN } from '../config.js';
import { validatePassword, sectorLabel } from '../domain.js';
import { PERM_ORDER, PERM_LABELS, PERM_HINTS, TEMPLATES,
         permsOf, matchTemplate, samePerms, fromList } from '../perms.js';

export async function usersView(container) {
  setTitle('المستخدمون');

  if (!can('p_manage_users')) {
    container.replaceChildren(emptyState({
      icon: 'bi-shield-lock-fill',
      title: 'مالكش صلاحية',
      text: 'الشاشة دي للي عنده صلاحية إدارة المستخدمين.',
    }));
    return;
  }

  const me = getUser();
  let users = [];
  let sectors = [];

  /* ---------- زرار الإضافة في الشريط العلوي ---------- */
  const addBtn = el('button', 'topbar-btn');
  addBtn.type = 'button';
  addBtn.setAttribute('aria-label', 'إضافة فرد');
  addBtn.innerHTML = '<i class="bi bi-person-plus-fill"></i>';
  addBtn.addEventListener('click', () => openAddSheet(reload, sectors));
  setActions([addBtn]);

  /* ---------- البحث ---------- */
  const search = el('input', 'form-control');
  search.type = 'search';
  search.placeholder = 'دوّر بالاسم أو الرقم أو القطاع';
  search.addEventListener('input', draw);

  const summary = el('p', 'text-secondary small mt-2 mb-2');
  const list = el('div');

  const page = el('div');
  page.append(search, summary, list);

  function draw() {
    const q = normText(search.value);
    const sectorMap = new Map(sectors.map((s) => [s.id, sectorLabel(s.name, s.leader_name)]));
    const shown = q
      ? users.filter((u) =>
          normText(u.name).includes(q) ||
          String(u.phone).includes(q) ||
          (u.sector_id && sectorMap.has(u.sector_id) && normText(sectorMap.get(u.sector_id)).includes(q))
        )
      : users;

    const active = users.filter((u) => u.active).length;
    const done = users.filter((u) => !u.must_change_password).length;
    summary.textContent =
      `${users.length} فرد · ${active} مفعّل · ${done} غيّروا الباسورد المؤقت`;

    list.replaceChildren();

    if (!users.length) {
      list.append(emptyState({
        icon: 'bi-people-fill',
        title: 'مفيش أفراد لسه',
        text: 'ضيف أول فرد باسمه ورقمه وباسورد مؤقت، وقوله يغيّره أول ما يدخل.',
        actionLabel: 'إضافة فرد',
        onAction: () => openAddSheet(reload, sectors),
      }));
      return;
    }

    if (!shown.length) {
      list.append(el('p', 'text-secondary text-center py-4 mb-0', 'مفيش نتايج للبحث ده'));
      return;
    }

    for (const u of shown) list.append(userRow(u, me, reload, sectors, sectorMap));
  }

  async function reload() {
    const [rUsers, rSectors] = await Promise.all([
      api.listUsers(),
      api.listSectors({ include_inactive: true }).catch(() => ({ sectors: [] })),
    ]);
    users = rUsers.users.slice().sort((a, b) => compareText(a.name, b.name));
    sectors = (rSectors.sectors || []).slice().sort((a, b) => a.order - b.order);
    draw();
  }

  await reload();
  container.replaceChildren(page);
}


/* ═══════════════════════════════════════════════════════════════════════════
   صف الفرد
   ═══════════════════════════════════════════════════════════════════════════ */

function userRow(u, me, reload, sectors, sectorMap) {
  const row = el('button', 'row-tap');
  row.type = 'button';

  const isSelf = u.id === me?.id;
  const icon = !u.active ? 'bi-person-slash'
    : u.must_change_password ? 'bi-person-fill' : 'bi-person-check-fill';
  const secName = u.sector_id ? sectorMap.get(u.sector_id) : null;

  row.innerHTML = `
    <i class="bi ${icon} row-icon${u.active ? '' : ' text-danger'}"></i>
    <span class="row-main">
      <span class="row-title d-flex align-items-center gap-2 flex-wrap">
        <span>${esc(u.name)}</span>
        ${secName ? `<span class="badge text-bg-light border text-primary"><i class="bi bi-diagram-3"></i> ${esc(secName)}</span>` : ''}
        ${badges(u, isSelf)}
      </span>
      <span class="row-sub ltr text-start d-block">${esc(u.phone)}</span>
    </span>
    <i class="bi bi-chevron-left text-secondary"></i>
  `;

  row.addEventListener('click', () => openUserSheet(u, me, reload, sectors, secName));

  /* اتصال وواتساب جنب الصف — مش جواه، لأن الصف نفسه زرار */
  if (!u.phone || isSelf) return row;
  const wrap = el('div', 'contact-row');
  const col = el('div', 'contact-col');
  col.append(...contactButtons(u.phone, u.name, 'السلام عليكم'));
  wrap.append(row, col);
  return wrap;
}

function badges(u, isSelf) {
  const out = [];
  const tpl = matchTemplate(u.perms);

  if (tpl === 'admin')       out.push('<span class="badge text-bg-primary">مدير</span>');
  else if (tpl === 'supervisor') out.push('<span class="badge text-bg-info">مشرف</span>');

  if (isSelf) out.push('<span class="badge text-bg-light border">أنت</span>');
  if (!u.active) out.push('<span class="badge text-bg-danger">موقوف</span>');
  else if (!u.has_password) out.push('<span class="badge text-bg-danger">مفيش باسورد</span>');
  else if (u.must_change_password) out.push('<span class="badge text-bg-warning">باسورد مؤقت</span>');
  if (u.locked) out.push('<span class="badge text-bg-secondary">مقفول مؤقتًا</span>');
  if (u.active && !u.reminder_on) out.push('<span class="badge text-bg-light border">مش أكتيف</span>');

  return out.join(' ');
}


/* ═══════════════════════════════════════════════════════════════════════════
   إضافة فرد
   ═══════════════════════════════════════════════════════════════════════════ */

function openAddSheet(reload, sectors = []) {
  const form = el('form');
  const activeSectors = sectors.filter((s) => s.active);

  form.innerHTML = `
    <label class="form-label fw-semibold" for="u-name">اسم الفرد</label>
    <input class="form-control mb-3" id="u-name" type="text" autocomplete="off" required>

    <label class="form-label fw-semibold" for="u-phone">رقم الموبايل</label>
    <input class="form-control ltr text-start" id="u-phone" type="tel"
           inputmode="numeric" autocomplete="off" placeholder="01xxxxxxxxx" required>
    <div class="form-text mb-3">الرقم ده هو اسم الدخول.</div>

    <label class="form-label fw-semibold" for="u-sector">القطاع</label>
    <select class="form-select mb-3" id="u-sector">
      <option value="">(بدون قطاع — عام على المحافظة)</option>
      ${activeSectors.map((s) => `<option value="${esc(s.id)}">${esc(sectorLabel(s.name, s.leader_name))}</option>`).join('')}
    </select>

    <label class="form-label fw-semibold" for="u-pass">الباسورد المؤقت</label>
    <input class="form-control ltr text-start" id="u-pass" type="text"
           autocomplete="off" minlength="${PASS_MIN_LEN}" required>
    <div class="form-text mb-2">
      ${PASS_MIN_LEN} حروف على الأقل. ابعته للفرد — التطبيق هيطلب منه
      يغيّره أول ما يدخل، فمالوش لازمة بعد كده.
    </div>
  `;

  const gen = el('button', 'btn btn-light border btn-sm mb-3');
  gen.type = 'button';
  gen.innerHTML = '<i class="bi bi-shuffle"></i> ولّد باسورد';
  gen.addEventListener('click', () => { $('#u-pass', form).value = randomPass(); });
  form.append(gen);

  let perms = permsOf('teacher');
  const picker = templatePicker(() => perms, (p) => { perms = p; });
  form.append(el('label', 'form-label fw-semibold', 'الصلاحيات'), picker.node);

  const save = el('button', 'btn btn-primary w-100', 'إضافة');
  save.type = 'button';

  save.addEventListener('click', async () => {
    const name = $('#u-name', form).value.trim();
    const phone = normPhone($('#u-phone', form).value);
    const sectorId = $('#u-sector', form).value || null;
    const password = $('#u-pass', form).value;

    if (!name) { toast('اكتب اسم الفرد', { type: 'warn' }); return; }
    if (!isValidPhone(phone)) {
      toast('الرقم مش مظبوط — 11 رقم يبدأوا بـ 01', { type: 'warn' });
      return;
    }
    const chk = validatePassword(password);
    if (!chk.ok) { toast(chk.message, { type: 'warn' }); return; }

    setBusy(save, true, 'جاري الإضافة...');
    try {
      await api.addUser({ name, phone, password, perms, sector_id: sectorId });
      closeSheet();
      toast('اتضاف الفرد — ابعتله رقمه والباسورد المؤقت', { type: 'success' });
      await reload();
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  openSheet({ title: 'إضافة فرد', body: form, footer: save });
}


/* ═══════════════════════════════════════════════════════════════════════════
   تعديل فرد
   ═══════════════════════════════════════════════════════════════════════════ */

function openUserSheet(u, me, reload, sectors = [], secName = null) {
  const isSelf = u.id === me?.id;
  const body = el('div');

  /* ---------- الحالة ---------- */
  const state = el('div', 'card-soft mb-3');
  state.innerHTML = `
    <div class="d-flex align-items-center gap-2 flex-wrap">
      ${secName ? `<span class="badge text-bg-light border text-primary"><i class="bi bi-diagram-3"></i> ${esc(secName)}</span>` : ''}
      ${badges(u, isSelf) || '<span class="badge text-bg-light border">فرد</span>'}
    </div>
    <div class="small text-secondary mt-2">
      ${!u.has_password
        ? 'مفيش باسورد — حطّله واحد من «إجراءات» تحت عشان يقدر يدخل.'
        : u.must_change_password
          ? 'الباسورد اللي عنده مؤقت — لسه ما غيّرهوش، يعني ما دخلش التطبيق لسه.'
          : 'الحساب شغّال، والفرد حاطط باسورده الخاص.'}
    </div>
  `;

  /* ---------- الاسم والرقم والقطاع ---------- */
  const form = el('form');
  form.innerHTML = `
    <label class="form-label fw-semibold" for="e-name">الاسم</label>
    <input class="form-control mb-3" id="e-name" type="text" autocomplete="off"
           value="${esc(u.name)}">

    <label class="form-label fw-semibold" for="e-phone">رقم الموبايل</label>
    <input class="form-control ltr text-start mb-3" id="e-phone" type="tel"
           inputmode="numeric" autocomplete="off" value="${esc(u.phone)}">
    <div class="form-text mb-3">تغيير الرقم بيغيّر اسم الدخول. الباسورد مابيتغيّرش معاه.</div>

    <label class="form-label fw-semibold" for="e-sector">القطاع</label>
    <select class="form-select mb-3" id="e-sector">
      <option value="">(بدون قطاع — عام على المحافظة)</option>
      ${sectors.map((s) =>
        `<option value="${esc(s.id)}"${u.sector_id === s.id ? ' selected' : ''}>${esc(sectorLabel(s.name, s.leader_name))}${!s.active ? ' (موقوف)' : ''}</option>`
      ).join('')}
    </select>

    <div class="form-check form-switch mb-3">
      <input class="form-check-input" type="checkbox" role="switch" id="e-remind"${u.reminder_on ? ' checked' : ''}>
      <label class="form-check-label fw-semibold" for="e-remind">أكتيف — يظهر في التذكير ولوحة الترتيب واختيار المكلَّف</label>
    </div>
  `;

  /* ---------- الصلاحيات ---------- */
  let perms = { ...u.perms };
  const picker = templatePicker(() => perms, (p) => { perms = p; }, { disabled: isSelf });

  const permsHead = el('label', 'form-label fw-semibold mt-2', 'الصلاحيات');
  const selfNote = isSelf
    ? el('div', 'alert alert-warning py-2 small', 'مش هتقدر تعدّل صلاحيات نفسك — خلّي مدير تاني يعملها.')
    : null;

  /* ---------- الحفظ ---------- */
  const save = el('button', 'btn btn-primary w-100', 'حفظ');
  save.type = 'button';

  save.addEventListener('click', async () => {
    const name = $('#e-name', form).value.trim();
    const phone = normPhone($('#e-phone', form).value);
    const sectorId = $('#e-sector', form).value || null;

    if (!name) { toast('الاسم مايصحّش يفضل فاضي', { type: 'warn' }); return; }
    if (!isValidPhone(phone)) {
      toast('الرقم مش مظبوط — 11 رقم يبدأوا بـ 01', { type: 'warn' });
      return;
    }

    const sectorChanged = sectorId !== (u.sector_id || null);
    const reminderOn = $('#e-remind', form).checked;
    const infoChanged = name !== u.name || phone !== normPhone(u.phone) || sectorChanged ||
      reminderOn !== !!u.reminder_on;
    const permsChanged = !isSelf && !samePerms(perms, u.perms);

    if (!infoChanged && !permsChanged) { closeSheet(); return; }

    setBusy(save, true, 'جاري الحفظ...');
    try {
      /* الختم بيتجدد بعد كل كتابة — لازم ناخد الجديد للطلب اللي بعده */
      let stamp = u.updated_at;

      if (infoChanged) {
        const r = await api.updateUser({
          id: u.id, name, phone, sector_id: sectorId, reminder_on: reminderOn,
          expected_updated_at: stamp,
        });
        stamp = r.user.updated_at;
      }
      if (permsChanged) {
        await api.setPerms(u.id, perms, stamp);
      }

      closeSheet();
      toast('اتحفظ', { type: 'success' });
      await reload();
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  /* ---------- أفعال إضافية ---------- */
  const extra = el('div', 'mt-4');
  const extraRows = [];

  /* تغيير باسورد النفس ممنوع على السيرفر — «تغيير الباسورد» في «المزيد» هو الطريق */
  if (!isSelf) {
    extraRows.push(actionRow({
      icon: 'bi-key-fill',
      title: u.has_password ? 'تعيين باسورد جديد' : 'تعيين باسورد',
      sub: 'باسورد مؤقت — الفرد بيغيّره أول ما يدخل',
      danger: false,
      onClick: () => setPassword(u, reload),
    }));
  }

  if (!isSelf) {
    extraRows.push(actionRow({
      icon: u.active ? 'bi-pause-circle' : 'bi-play-circle',
      title: u.active ? 'إيقاف الحساب' : 'إعادة التفعيل',
      sub: u.active
        ? 'يقفل الدخول فورًا من غير حذف أي بيانات'
        : 'يرجّع الدخول تاني',
      danger: u.active,
      onClick: () => toggleActive(u, reload),
    }));
  }

  if (extraRows.length) {
    extra.append(el('p', 'section-title mt-0', 'إجراءات'), ...extraRows);
  }

  body.append(state, form, permsHead);
  if (selfNote) body.append(selfNote);
  body.append(picker.node, extra);

  openSheet({ title: u.name, body, footer: save });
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

async function toggleActive(u, reload) {
  const ok = await confirmDialog({
    title: u.active ? 'إيقاف الحساب' : 'إعادة التفعيل',
    body: u.active
      ? `«${u.name}» مش هيقدر يدخل التطبيق، وأي جهاز داخل بحسابه هيتطرد. البيانات كلها بتفضل زي ما هي.`
      : `«${u.name}» هيقدر يدخل تاني بنفس الباسورد.`,
    confirmText: u.active ? 'إيقاف' : 'تفعيل',
    danger: u.active,
  });
  if (!ok) return;

  try {
    await api.setActive(u.id, !u.active, u.updated_at);
    closeSheet();
    toast(u.active ? 'الحساب اتوقف' : 'الحساب اترجّع', { type: 'success' });
    await reload();
  } catch (err) { toastError(err); }
}

/**
 * تعيين باسورد مؤقت لفرد — ده بديل «نسيت الباسورد»، لأن مفيش قناة
 * نبعت عليها كود. الدرج بيتبدل محتواه لأن الدرج واحد في التطبيق كله.
 */
function setPassword(u, reload) {
  const form = el('form');
  form.innerHTML = `
    <p class="small text-secondary">
      الباسورد ده مؤقت: «${esc(u.name)}» هيتطرد من كل أجهزته، وأول ما يدخل
      بيه التطبيق هيطلب منه يحط باسورد بتاعه.
    </p>

    <label class="form-label fw-semibold" for="p-new">الباسورد المؤقت</label>
    <input class="form-control ltr text-start" id="p-new" type="text"
           autocomplete="off" minlength="${PASS_MIN_LEN}" required>
    <div class="form-text">${PASS_MIN_LEN} حروف على الأقل.</div>
  `;

  const gen = el('button', 'btn btn-light border btn-sm mt-2');
  gen.type = 'button';
  gen.innerHTML = '<i class="bi bi-shuffle"></i> ولّد باسورد';
  gen.addEventListener('click', () => { $('#p-new', form).value = randomPass(); });
  form.append(gen);

  const save = el('button', 'btn btn-primary w-100', 'حفظ الباسورد');
  save.type = 'button';

  save.addEventListener('click', async () => {
    const password = $('#p-new', form).value;
    const chk = validatePassword(password);
    if (!chk.ok) { toast(chk.message, { type: 'warn' }); return; }

    setBusy(save, true, 'جاري الحفظ...');
    try {
      await api.setUserPassword(u.id, password, u.updated_at);
      closeSheet();
      toast('اتحفظ — ابعت الباسورد للفرد', { type: 'success' });
      await reload();
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  openSheet({ title: 'باسورد ' + u.name, body: form, footer: save });
  setTimeout(() => $('#p-new', form).focus(), 60);
}

/** حروف وأرقام من غير المتشابهين (0/O و 1/l) — بيتقري في رسالة واتساب */
function randomPass() {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  for (const n of crypto.getRandomValues(new Uint8Array(8))) out += chars[n % chars.length];
  return out;
}


/* ═══════════════════════════════════════════════════════════════════════════
   منتقي الصلاحيات — قوالب فوق ومفاتيح تحت
   ═══════════════════════════════════════════════════════════════════════════ */

function templatePicker(get, set, { disabled = false } = {}) {
  const node = el('div');

  const chips = el('div', 'd-flex gap-2 flex-wrap mb-3');
  const switches = el('div');

  const chipBtns = TEMPLATES.map((t) => {
    const b = el('button', 'btn btn-sm btn-outline-primary', t.label);
    b.type = 'button';
    b.disabled = disabled;
    b.addEventListener('click', () => {
      set(fromList(t.perms));
      sync();
    });
    chips.append(b);
    return { key: t.key, btn: b };
  });

  const boxes = PERM_ORDER.map((p) => {
    const wrap = el('div', 'form-check form-switch py-1');
    const input = el('input', 'form-check-input');
    input.type = 'checkbox';
    input.id = 'perm-' + p;
    input.disabled = disabled;

    const label = el('label', 'form-check-label');
    label.htmlFor = input.id;
    label.innerHTML = `
      <span class="fw-semibold">${esc(PERM_LABELS[p])}</span>
      <span class="d-block small text-secondary">${esc(PERM_HINTS[p])}</span>
    `;

    input.addEventListener('change', () => {
      set({ ...get(), [p]: input.checked });
      syncChips();
    });

    wrap.append(input, label);
    switches.append(wrap);
    return { perm: p, input };
  });

  function syncChips() {
    const active = matchTemplate(get());
    for (const c of chipBtns) {
      c.btn.classList.toggle('btn-primary', c.key === active);
      c.btn.classList.toggle('btn-outline-primary', c.key !== active);
    }
  }

  function sync() {
    for (const b of boxes) b.input.checked = !!get()[b.perm];
    syncChips();
  }

  node.append(chips, switches);
  sync();
  return { node, sync };
}
