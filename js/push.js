// إشعارات الويب — الجهة اللي في المتصفح
//
// الملف ده بيلمّ كل الحاجات المزعجة في Web Push في مكان واحد:
// دعم المتصفح، حالة الإذن، الاشتراك، وقاعدة iOS اللي بتكسر التوقعات.
//
// ⚠️ **iOS مختلف عن كل حاجة تانية.** سفاري على الآيفون بيدعم Web Push من
//    iOS 16.4، لكن **بس لو التطبيق متثبّت على الشاشة الرئيسية**. في تبويب
//    سفاري عادي `window.PushManager` مش موجودة أصلًا. عشان كده `pushState`
//    بترجّع سبب مفصّل مش true/false — الشاشة محتاجة تقول للفرد يعمل إيه،
//    و«الإشعارات مش مدعومة» على آيفون رسالة غلط وبتخلّيه يسيب الموضوع.

import { api } from './api.js';
import { LS } from './config.js';
import { el, openSheet, closeSheet, toast, toastError } from './ui.js';

/* ═══════════════════════════════════════════════════════════════════════════
   كشف البيئة
   ═══════════════════════════════════════════════════════════════════════════ */

export const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  /* آيباد بيقول عن نفسه ماك من iPadOS 13، والفرق الوحيد وجود اللمس */
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** التطبيق شغّال متثبّت (مش في تبويب متصفح)؟ */
export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  window.navigator.standalone === true ||
  (typeof document !== 'undefined' && document.referrer.includes('android-app://')) ||
  !!window.Capacitor;

/**
 * حالة الإشعارات على الجهاز ده.
 * بترجّع `{ can, reason, permission }` — و`reason` هي اللي الشاشة بتترجمها
 * لتعليمات مفهومة.
 */
export function pushState() {
  const permission = (window.Notification && Notification.permission) || 'default';

  if (!('serviceWorker' in navigator)) {
    return { can: false, reason: 'no-sw', permission };
  }
  if (!('PushManager' in window)) {
    /* على آيفون ده معناه «التطبيق مش متثبّت» مش «المتصفح ما بيدعمش» */
    return { can: false, reason: isIOS() ? 'ios-needs-install' : 'no-push', permission };
  }
  if (!('Notification' in window)) {
    return { can: false, reason: 'no-notification', permission };
  }
  if (permission === 'denied') {
    return { can: false, reason: 'denied', permission };
  }
  return { can: true, reason: '', permission };
}

/* ═══════════════════════════════════════════════════════════════════════════
   الاشتراك
   ═══════════════════════════════════════════════════════════════════════════ */

/** base64url → Uint8Array — الشكل اللي `applicationServerKey` بتطلبه */
function keyBytes(b64u) {
  const t = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = t.length % 4 ? '='.repeat(4 - (t.length % 4)) : '';
  const bin = atob(t + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** كائن الاشتراك بالشكل اللي السيرفر مستنيه */
function subOut(sub) {
  const j = sub.toJSON();
  return {
    endpoint: j.endpoint,
    keys: { p256dh: j.keys.p256dh, auth: j.keys.auth },
  };
}

/** اسم مختصر للجهاز عشان يبان في كشف «أجهزتك» */
function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'أندرويد'
    : isIOS() ? 'آيفون / آيباد'
      : /Windows/.test(ua) ? 'ويندوز'
        : /Mac/.test(ua) ? 'ماك'
          : /Linux/.test(ua) ? 'لينكس' : 'جهاز';
  const br = /Edg\//.test(ua) ? 'Edge'
    : /OPR\//.test(ua) ? 'Opera'
      : /Chrome\//.test(ua) ? 'Chrome'
        : /Firefox\//.test(ua) ? 'Firefox'
          : /Safari\//.test(ua) ? 'Safari' : '';
  return (os + (br ? ' · ' + br : '')) + (isStandalone() ? ' · مثبّت' : '');
}

/**
 * تفعيل الإشعارات على الجهاز ده.
 *
 * ⚠️ `Notification.requestPermission()` **لازم تتنده من حركة مستخدم مباشرة**
 *    (نقرة). لو اتندهت من `load` أو بعد `await` طويل، سفاري بيرفضها من غير
 *    ما يعرض أي حاجة، وبتفضل تتفرج على وعد مارجعش. عشان كده الدالة دي
 *    بتتنده من مستمع النقر مباشرة، وبنجيب `pushConfig` **قبلها** مش بعدها.
 *
 * @param {string} vapidPublicKey من `api.pushConfig()`
 */
export async function enablePush(vapidPublicKey) {
  const st = pushState();
  if (!st.can) throw new Error(st.reason);
  if (!vapidPublicKey) throw new Error('no-vapid');

  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'denied' : 'dismissed');

  const reg = await navigator.serviceWorker.ready;

  /* لو في اشتراك قديم بمفتاح مختلف، لازم يتلغي الأول — المتصفح بيرفض
     `subscribe` بمفتاح تاني على نفس التسجيل */
  const old = await reg.pushManager.getSubscription();
  if (old) {
    const same = old.options
      && new Uint8Array(old.options.applicationServerKey || [])
        .toString() === keyBytes(vapidPublicKey).toString();
    if (!same) await old.unsubscribe();
  }

  const sub = await reg.pushManager.subscribe({
    /* إلزامي في كروم: كل إشعار لازم يبقى ظاهر للمستخدم. مافيش إشعارات صامتة */
    userVisibleOnly: true,
    applicationServerKey: keyBytes(vapidPublicKey),
  });

  await api.savePushSubscription(subOut(sub), deviceLabel());
  return true;
}

/** إلغاء الإشعارات على الجهاز ده — من المتصفح ومن السيرفر */
export async function disablePush() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return false;

  const { endpoint } = sub.toJSON();
  try { await sub.unsubscribe(); } catch { /* السيرفر أهم */ }
  await api.deletePushSubscription({ endpoint });
  return true;
}

/** في اشتراك شغّال على الجهاز ده دلوقتي؟ */
export async function currentSubscription() {
  if (!pushState().can) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch { return null; }
}

/**
 * تصليح صامت وقت تشغيل التطبيق.
 *
 * المتصفح بيلغي الاشتراك من نفسه أحيانًا (تدوير مفاتيح، تنضيف تلقائي،
 * `pushsubscriptionchange`). الفرد مش هيلاحظ — هيلاحظ بس إن الإشعارات
 * بطّلت تيجي وميعرفش ليه. الدالة دي بتتنده مع كل تشغيل وبتعيد التسجيل
 * **من غير ما تطلب إذن** (الإذن مأخوذ خلاص).
 *
 * كلها في `try` واحدة: التصليح ده مايوقّعش تشغيل التطبيق مهما حصل.
 */
export async function ensureSubscription() {
  try {
    if (!pushState().can) return;
    if (Notification.permission !== 'granted') return;

    const reg = await navigator.serviceWorker.ready;
    const cfg = await api.pushConfig();
    if (!cfg.ready || !cfg.enabled) return;

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(cfg.vapid_public_key),
      });
    }
    /* بيتبعت في الحالتين: لو الاشتراك موجود بس السيرفر مش عارفه (الفرد
       دخل من جهاز تاني وقاعدة الأجهزة اتنضّفت) ده بيصلّحها */
    await api.savePushSubscription(subOut(sub), deviceLabel());
  } catch { /* تصليح صامت — الفشل مالوش لازمة يظهر */ }
}

/**
 * النقر على الإشعار وقت ما التطبيق مفتوح: الـ service worker بيبعت رسالة
 * والتطبيق بيوجّه نفسه. الربط ده لازم يتعمل مرة واحدة وقت التشغيل.
 */
export function listenForNotificationClicks() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.type === 'navigate' && typeof d.hash === 'string') {
      location.hash = d.hash.replace(/^#/, '#');
    }
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
   الطلب التلقائي أول ما الفرد يدخل
   ───────────────────────────────────────────────────────────────────────────
   ⚠️ **مفيش طريقة يتفعّل الإشعارات من غير ولا نقرة.** المتصفح هو اللي مانع:
      `Notification.requestPermission()` على سفاري/iOS **لازم** تتنده من
      حركة مستخدم مباشرة، ولو ندهتها وقت التحميل بتترفض في صمت. وكروم بيسمح
      بيها من غير نقرة، بس عنده كشف إساءة بيحط المواقع اللي بتسأل فجأة في
      «الوضع الصامت» — يعني الطلب بيتحجب للأبد بدل ما يتعرض.

   فالحل إن **التطبيق يروح للفرد** بدل ما يستناه يدوّر على الشاشة: درج
   بيطلع لوحده بزرار واحد، والنقرة على الزرار هي الـ gesture اللي المتصفح
   عايزها. وبعد كده كل حاجة أوتوماتيك — `ensureSubscription` بتشتغل مع كل
   تشغيل وبتصلّح أي اشتراك المتصفح لغاه.

   والتأجيل مقصود: الإلحاح بيخلي المستخدم يدوس «حظر»، و«حظر» **مالهاش رجعة**
   من الكود — المتصفح مابيسألش تاني أبدًا. فأحسن نسأل 3 مرات متباعدة ونسكت.
   ═══════════════════════════════════════════════════════════════════════════ */

const ASK_MAX = 3;                       // بعدها نسكت ونسيبها لشاشة الإشعارات
const ASK_GAP_MS = 3 * 24 * 3600 * 1000; // 3 أيام بين المرة والتانية

let askedThisLoad = false;               // مرة واحدة في تحميل الصفحة

function askState() {
  try {
    const raw = localStorage.getItem(LS.pushAsk);
    const v = raw ? JSON.parse(raw) : null;
    return { n: Number(v?.n) || 0, at: Number(v?.at) || 0 };
  } catch { return { n: 0, at: 0 }; }
}

function noteAsked() {
  const s = askState();
  try {
    localStorage.setItem(LS.pushAsk, JSON.stringify({ n: s.n + 1, at: Date.now() }));
  } catch { /* وضع التصفح الخاص — مايستاهلش نوقّع حاجة */ }
}

/** خلاص اتفعّلت أو اترفضت — مفيش داعي نسأل تاني */
function stopAsking() {
  try {
    localStorage.setItem(LS.pushAsk, JSON.stringify({ n: ASK_MAX, at: Date.now() }));
  } catch { /* تجاهل */ }
}

function dueToAsk() {
  const s = askState();
  if (s.n >= ASK_MAX) return false;
  if (!s.at) return true;
  return Date.now() - s.at > ASK_GAP_MS;
}

/**
 * بتتنده مع كل رسم شاشة (مش شاشة الدخول). كل الفروع بتخرج بصمت ما عدا
 * الحالة الوحيدة اللي فيها فايدة: المتصفح لسه ما سألش، والسيرفر جاهز.
 */
export async function maybePromptForPush() {
  if (askedThisLoad) return;
  askedThisLoad = true;

  try {
    const st = pushState();

    /* اترفض قبل كده — المتصفح مش هيسأل تاني، والدرج هيبقى كذب */
    if (st.permission === 'denied') return;

    /* اتفعّل خلاص — سجّل الاشتراك بصمت وخلاص، مفيش أي واجهة */
    if (st.permission === 'granted') { await ensureSubscription(); return; }

    /* آيفون من غير تثبيت: `PushManager` مش موجودة أصلًا، فطلب الإذن
       مالوش معنى. بنعرض تعليمات التثبيت بدلها — ودي المرة الوحيدة اللي
       بنكلّم فيها المستخدم عن حاجة مش قادر ينفّذها بنقرة. */
    const iosInstall = st.reason === 'ios-needs-install';
    if (!st.can && !iosInstall) return;

    if (!dueToAsk()) return;

    /* السيرفر مش متظبّط أو المدير قافل الإشعارات ← متزعّجش الفرد */
    const cfg = await api.pushConfig();
    if (!cfg.ready || !cfg.enabled) return;

    /* الجهاز ده مسجّل عند السيرفر بالفعل؟ (إذن اتمسح محليًا مثلًا) */
    if (iosInstall) { showInstallSheet(); return; }

    showAskSheet(cfg.vapid_public_key);
  } catch { /* الطلب التلقائي مايوقّعش أي شاشة */ }
}

function sheetBody(icon, title, lines) {
  const box = el('div', 'text-center');
  box.innerHTML = `
    <i class="bi ${icon} text-primary" style="font-size:3rem"></i>
    <div class="fw-bold fs-5 mt-2 mb-2">${title}</div>
    <div class="text-secondary small">${lines}</div>
  `;
  return box;
}

function showAskSheet(vapidKey) {
  noteAsked();

  const body = sheetBody('bi-bell-fill', 'خلي تكليفاتك توصلك',
    'هنبعتلك تنبيه على الموبايل بالتكليف الجديد وقبل ما موعده يفوت — '
    + 'من غير ما تفتح التطبيق.<br><span class="fw-semibold">تقدر توقفها في أي وقت من «المزيد ← الإشعارات».</span>');

  const foot = el('div');

  const yes = el('button', 'btn btn-primary w-100', 'فعّل الإشعارات');
  yes.type = 'button';

  const no = el('button', 'btn btn-link w-100 text-secondary mt-1', 'مش دلوقتي');
  no.type = 'button';
  no.addEventListener('click', closeSheet);

  /* 🔴 `requestPermission` بتتنده من جوه الـ handler ده مباشرة.
     أي `await` قبلها بيفقد الـ gesture وسفاري بيرفض في صمت — عشان كده
     المفتاح متمرَّر جاهز، مش بيتجاب هنا. */
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    no.disabled = true;
    yes.textContent = 'جاري التفعيل...';
    try {
      await enablePush(vapidKey);
      stopAsking();
      closeSheet();
      toast('تمام — الإشعارات هتوصلك على الجهاز ده', { type: 'success' });
    } catch (err) {
      closeSheet();
      if (err.message === 'denied') {
        stopAsking();     // المتصفح مش هيسأل تاني، فمفيش لازمة نحاول
        toast('رفضت الإذن. تقدر ترجّعه من إعدادات الموقع في المتصفح.',
          { type: 'warn', delay: 6000 });
      } else if (err.message === 'dismissed') {
        toast('تقدر تفعّلها في أي وقت من «المزيد ← الإشعارات»', { type: 'info' });
      } else {
        toastError(err);
      }
    }
  });

  foot.append(yes, no);
  openSheet({ title: 'الإشعارات', body, footer: foot });
}

function showInstallSheet() {
  noteAsked();

  const body = sheetBody('bi-phone', 'ثبّت التطبيق عشان الإشعارات تشتغل',
    'على الآيفون الإشعارات بتشتغل بس لما التطبيق يتثبّت على الشاشة الرئيسية.'
    + '<br><br>من سفاري: زرار المشاركة '
    + '<i class="bi bi-box-arrow-up"></i> ← <span class="fw-semibold">«إضافة إلى الشاشة الرئيسية»</span>'
    + '<br>وبعدين افتح التطبيق من الأيقونة الجديدة.');

  const ok = el('button', 'btn btn-primary w-100', 'تمام، فهمت');
  ok.type = 'button';
  ok.addEventListener('click', closeSheet);

  openSheet({ title: 'الإشعارات', body, footer: ok });
}
