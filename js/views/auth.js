// شاشة الدخول
//
// شاشة واحدة: رقم + باسورد.
//
// مفيش تسجيل ذاتي: المدير هو اللي بيضيف الفرد **وبيحطله باسورد مؤقت**.
// أول ما الفرد يدخل بالباسورد ده، الشاشة دي نفسها بتجبره يغيّره قبل
// ما يشوف أي حاجة تانية (`must_change_password` جاي من السيرفر).

import { el, $, esc, setBusy, toast, toastError } from '../ui.js';
import { isValidPhone, normPhone } from '../normalize.js';
import { api } from '../api.js';
import { setSession, setUser, getUser, isLoggedIn, clearSession } from '../store.js';
import { go } from '../router.js';
import { PASS_MIN_LEN, APK_DOWNLOAD_URL } from '../config.js';
import { validatePassword } from '../domain.js';

export function authView(container) {
  /* `oldPass` بيتحفظ لحظيًا بعد الدخول عشان شاشة التغيير الإجباري ماتطلبوش
     من المستخدم تاني — هو لسه كاتبه من ثانية. بيضيع مع أي refresh، وساعتها
     الشاشة بتطلبه عادي. */
  const state = { phone: '', oldPass: '' };

  function draw(children) {
    const wrap = el('div', 'auth-wrap');
    const logo = el('div', 'auth-logo');
    logo.append(el('i', 'bi bi-journal-check'));
    wrap.append(logo, ...children);
    container.replaceChildren(wrap);
    window.scrollTo(0, 0);
  }

  /* ─────────── 1. الدخول ─────────── */

  function stepLogin() {
    const form = el('form', 'card-soft');
    form.innerHTML = `
      <label class="form-label fw-semibold" for="f-phone">رقم التليفون</label>
      <input class="form-control ltr mb-3" id="f-phone" type="tel" inputmode="numeric"
             autocomplete="tel" placeholder="01xxxxxxxxx" maxlength="14" required>

      <label class="form-label fw-semibold" for="f-pass">الباسورد</label>
      <input class="form-control" id="f-pass" type="password"
             autocomplete="current-password" required>
      <div class="form-text">المدير هو اللي بيديك الباسورد أول مرة.</div>

      <button class="btn btn-primary w-100 mt-3" type="submit">دخول</button>
    `;

    const phoneInput = $('#f-phone', form);
    const passInput = $('#f-pass', form);
    phoneInput.value = state.phone;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const phone = normPhone(phoneInput.value);
      if (!isValidPhone(phone)) {
        toast('الرقم مش مظبوط — المفروض 11 رقم يبدأوا بـ 01', { type: 'warn' });
        phoneInput.focus();
        return;
      }

      const btn = $('button[type=submit]', form);
      setBusy(btn, true, 'جاري الدخول...');
      try {
        const r = await api.login(phone, passInput.value);
        state.phone = phone;
        setSession(r.token, r.user);

        if (r.user.must_change_password) {
          state.oldPass = passInput.value;
          stepForceChange();
          return;
        }

        toast('أهلًا يا ' + r.user.name, { type: 'success' });
        go('/');
      } catch (err) {
        toastError(err);
        setBusy(btn, false);
        passInput.value = '';
        passInput.focus();
      }
    });

    const appOptions = el('div', 'apk-download-card');
    appOptions.innerHTML = `
      <div class="small fw-semibold text-secondary mb-2">
        <i class="bi bi-phone"></i> تطبيق الموبايل
      </div>
      <div class="d-flex flex-column gap-2">
        ${APK_DOWNLOAD_URL ? `
        <a class="btn-apple-glass" href="${APK_DOWNLOAD_URL}" download="Talae3.apk">
          <i class="bi bi-android2 text-success fs-5"></i>
          <span>تحميل تطبيق الأندرويد (ملف APK)</span>
        </a>` : ''}
      </div>
    `;

    draw([
      el('h1', 'auth-title', 'فينا خير'),
      el('p', 'auth-sub', 'ادخل برقم تليفونك والباسورد'),
      form,
      ...(APK_DOWNLOAD_URL ? [appOptions] : []),
    ]);
    setTimeout(() => (phoneInput.value ? passInput : phoneInput).focus(), 60);
  }

  /* ─────────── 2. تغيير الباسورد المؤقت — إجباري ─────────── */

  function stepForceChange() {
    const u = getUser();
    const knowOld = !!state.oldPass;

    const form = el('form', 'card-soft');
    form.innerHTML = `
      ${knowOld ? '' : `
        <label class="form-label fw-semibold" for="f-old">الباسورد اللي المدير داهولك</label>
        <input class="form-control mb-3" id="f-old" type="password"
               autocomplete="current-password" required>
      `}

      <label class="form-label fw-semibold" for="f-p1">باسوردك الجديد</label>
      <input class="form-control" id="f-p1" type="password"
             autocomplete="new-password" minlength="${PASS_MIN_LEN}" required>
      <div class="form-text mb-3">${PASS_MIN_LEN} حروف على الأقل.</div>

      <label class="form-label fw-semibold" for="f-p2">تأكيد الباسورد الجديد</label>
      <input class="form-control" id="f-p2" type="password"
             autocomplete="new-password" minlength="${PASS_MIN_LEN}" required>

      <button class="btn btn-success w-100 mt-3" type="submit">حفظ ودخول</button>
    `;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const oldPass = knowOld ? state.oldPass : $('#f-old', form).value;
      const p1 = $('#f-p1', form).value;
      const p2 = $('#f-p2', form).value;

      const chk = validatePassword(p1, p2);
      if (!chk.ok) { toast(chk.message, { type: 'warn' }); return; }

      const btn = $('button[type=submit]', form);
      setBusy(btn, true, 'جاري الحفظ...');
      try {
        await api.changePassword(oldPass, p1);
        state.oldPass = '';
        setUser({ ...getUser(), must_change_password: false });
        toast('تمام — الباسورد بقى بتاعك', { type: 'success' });
        go('/');
      } catch (err) {
        toastError(err);
        setBusy(btn, false);
      }
    });

    /* الخروج هنا مقصود: اللي فتح الشاشة بالغلط لازم يقدر يرجع لشاشة الدخول */
    const out = el('p', 'text-center mt-3 mb-0');
    const link = el('button', 'btn btn-link btn-sm text-secondary', 'تسجيل الخروج');
    link.type = 'button';
    link.addEventListener('click', async () => {
      try { await api.logout(); } catch { /* الجلسة هتتمسح محليًا برضه */ }
      clearSession();
      state.oldPass = '';
      stepLogin();
    });
    out.append(link);

    draw([
      el('h1', 'auth-title', 'أهلًا يا ' + esc(u?.name || '')),
      el('p', 'auth-sub', 'الباسورد ده مؤقت — اختار باسوردك قبل ما تكمّل'),
      form,
      out,
    ]);
    setTimeout(() => $(knowOld ? '#f-p1' : '#f-old', form).focus(), 60);
  }

  /* جلسة شغالة وباسورد مؤقت (refresh وسط الخطوة) → التغيير الإجباري على طول */
  if (isLoggedIn() && getUser()?.must_change_password) stepForceChange();
  else stepLogin();
}
