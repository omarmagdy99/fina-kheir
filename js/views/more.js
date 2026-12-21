// المزيد — الحساب وتغيير الباسورد والخروج

import { el, $, esc, setBusy, toast, toastError,
         openSheet, closeSheet, confirmDialog } from '../ui.js';
import { api } from '../api.js';
import { getUser, clearSession, can } from '../store.js';
import { setTitle } from '../shell.js';
import { go } from '../router.js';
import { PASS_MIN_LEN, APK_DOWNLOAD_URL } from '../config.js';
import { validatePassword } from '../domain.js';
import { PERM_ORDER, PERM_LABELS } from '../perms.js';

export function moreView(container) {
  setTitle('المزيد');
  const u = getUser();

  /* ---------- كارت الحساب ---------- */
  const profile = el('div', 'card-soft');
  profile.innerHTML = `
    <div class="fw-bold fs-5">${esc(u?.name || '')}</div>
    <div class="text-secondary ltr text-start small mb-2">${esc(u?.phone || '')}</div>
    <span class="badge text-bg-success">
      <i class="bi bi-patch-check-fill"></i> مفعّل
    </span>
  `;

  /* ---------- الصلاحيات ---------- */
  const perms = el('div', 'd-flex flex-wrap gap-2');
  const owned = PERM_ORDER.filter((p) => can(p));
  if (owned.length) {
    for (const p of owned) perms.append(el('span', 'badge text-bg-light border', PERM_LABELS[p]));
  } else {
    perms.append(el('span', 'text-secondary small', 'الصلاحيات الأساسية — تكليفاتك ونقطك'));
  }

  /* ---------- الأفعال ---------- */
  const actions = el('div');

  actions.append(linkRow('#/more/notifications', 'bi-bell-fill', 'الإشعارات',
                         'تذكيرات التكليفات على الموبايل'));

  const btnPass = el('button', 'row-tap');
  btnPass.type = 'button';
  btnPass.innerHTML = `
    <i class="bi bi-key-fill row-icon"></i>
    <span class="row-main"><span class="row-title">تغيير الباسورد</span></span>
    <i class="bi bi-chevron-left text-secondary"></i>
  `;
  btnPass.addEventListener('click', openPasswordSheet);

  const btnOut = el('button', 'row-tap text-danger');
  btnOut.type = 'button';
  btnOut.innerHTML = `
    <i class="bi bi-box-arrow-left row-icon text-danger"></i>
    <span class="row-main"><span class="row-title">تسجيل الخروج</span></span>
  `;
  btnOut.addEventListener('click', doLogout);

  actions.append(btnPass, btnOut);

  const nodes = [
    profile,
    el('p', 'section-title', 'صلاحياتك'),
    perms,
  ];

  /* ---------- شاشات زيادة على قد الصلاحيات ---------- */
  if (can('p_view_all_assignments') || can('p_view_leaderboard')) {
    const extra = el('div');
    if (can('p_view_all_assignments')) {
      extra.append(linkRow('#/more/assignments', 'bi-list-check', 'كل التكليفات',
                           'تكليفات كل الأفراد وحالتها'));
      extra.append(linkRow('#/more/analytics', 'bi-graph-up', 'تحليل التكليفات',
                           'رسوم بيانية ومؤشرات لإنجاز التكليفات ومتابعتها'));
    }
    if (can('p_view_leaderboard')) {
      extra.append(linkRow('#/more/leaderboard', 'bi-bar-chart-fill', 'الترتيب والمكافآت',
                           'نقط الحضور والتنفيذ بمدة تختارها'));
    }
    nodes.push(el('p', 'section-title', 'المتابعة'), extra);
  }

  /* ---------- الإدارة — للي عنده p_manage_users بس ---------- */
  if (can('p_manage_users')) {
    const admin = el('div');
    admin.append(
      linkRow('#/more/reminders', 'bi-whatsapp', 'إرسال تذكير', 'اكتب رسالة وافتح واتساب لكل فرد باسمه'),
      linkRow('#/more/assistant', 'bi-stars', 'المساعد الذكي', 'اسأله عن الاجتماعات أو خلّيه يصلّح محضر'),
      linkRow('#/more/users', 'bi-people-fill', 'المستخدمون',
              'إضافة الأفراد وتعديلهم وصلاحياتهم'),
      linkRow('#/more/sectors', 'bi-diagram-3-fill', 'القطاعات',
              'إدارة القطاعات ومسؤوليها وترتيبها'),
      linkRow('#/more/settings', 'bi-sliders', 'إعدادات النقط',
              'قيم الحضور وتنفيذ التكليفات'),
    );
    nodes.push(el('p', 'section-title', 'الإدارة'), admin);
  }

  /* ---------- تطبيق الموبايل ---------- */
  const appSection = el('div');
  /* الصف ده بيظهر بس لو في APK فعلًا. لجنة الطلائع لسه مابنتش نسخة أندرويد،
     و`APK_DOWNLOAD_URL` فاضية — من غير الشرط ده كان الزرار هيوصّل لملف
     تطبيق المعلمين أو لـ 404. */
  if (APK_DOWNLOAD_URL) {
    const apkRow = el('a', 'row-tap');
    apkRow.href = APK_DOWNLOAD_URL;
    apkRow.download = 'Talae3.apk';
    apkRow.innerHTML = `
      <i class="bi bi-android2 row-icon text-success"></i>
      <span class="row-main">
        <span class="row-title">تحميل التطبيق للأندرويد (APK)</span>
        <span class="row-sub">ملف التثبيت المباشر للهاتف</span>
      </span>
      <i class="bi bi-arrow-down-circle text-secondary"></i>
    `;
    appSection.append(apkRow);
  }

  if (appSection.childElementCount) nodes.push(el('p', 'section-title', 'تطبيق الهاتف'), appSection);
  nodes.push(el('p', 'section-title', 'الحساب'), actions);
  container.replaceChildren(...nodes);
}

function linkRow(href, icon, title, sub) {
  const a = el('a', 'row-tap');
  a.href = href;
  a.innerHTML = `
    <i class="bi ${icon} row-icon"></i>
    <span class="row-main">
      <span class="row-title">${esc(title)}</span>
      <span class="row-sub">${esc(sub)}</span>
    </span>
    <i class="bi bi-chevron-left text-secondary"></i>
  `;
  return a;
}

/* ═══════════════════════════════════════════════════════════════════════════ */

function openPasswordSheet() {
  const form = el('form');
  form.innerHTML = `
    <label class="form-label fw-semibold" for="c-old">الباسورد الحالي</label>
    <input class="form-control mb-3" id="c-old" type="password"
           autocomplete="current-password" required>

    <label class="form-label fw-semibold" for="c-p1">الباسورد الجديد</label>
    <input class="form-control" id="c-p1" type="password"
           autocomplete="new-password" minlength="${PASS_MIN_LEN}" required>
    <div class="form-text mb-3">${PASS_MIN_LEN} حروف على الأقل.</div>

    <label class="form-label fw-semibold" for="c-p2">تأكيد الباسورد الجديد</label>
    <input class="form-control" id="c-p2" type="password"
           autocomplete="new-password" minlength="${PASS_MIN_LEN}" required>

    <p class="form-text mt-3 mb-0">
      تغيير الباسورد بيخرّج أي جهاز تاني مسجّل بحسابك.
    </p>
  `;

  const save = el('button', 'btn btn-primary w-100', 'حفظ');
  save.type = 'button';

  save.addEventListener('click', async () => {
    const oldPass = $('#c-old', form).value;
    const p1 = $('#c-p1', form).value;
    const p2 = $('#c-p2', form).value;

    const chk = validatePassword(p1, p2, { label: 'الباسورد الجديد' });
    if (!chk.ok) { toast(chk.message, { type: 'warn' }); return; }

    setBusy(save, true, 'جاري الحفظ...');
    try {
      await api.changePassword(oldPass, p1);
      closeSheet();
      toast('الباسورد اتغيّر', { type: 'success' });
    } catch (err) {
      toastError(err);
      setBusy(save, false);
    }
  });

  openSheet({ title: 'تغيير الباسورد', body: form, footer: save });
}

async function doLogout() {
  const ok = await confirmDialog({
    title: 'تسجيل الخروج',
    body: 'هتحتاج تدخل بالباسورد تاني. تكمّل؟',
    confirmText: 'خروج',
  });
  if (!ok) return;

  try { await api.logout(); } catch { /* الجلسة هتتمسح محليًا برضه */ }
  clearSession();
  go('/auth');
}
