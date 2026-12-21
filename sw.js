/**
 * Service worker — **من غير أي كاش، عن قصد**.
 *
 * ليه موجود:
 *   1. كروم على أندرويد مش بيعرض «تثبيت التطبيق» من غير service worker
 *      فيه معالج fetch. فالمعالج بيمرّر الطلب زي ما هو وخلاص.
 *   2. **الإشعارات**. Web Push مالوش طريق تاني: الرسالة المشفّرة بتوصل
 *      للـ service worker حتى والتطبيق مقفول، وهو اللي بيعرضها.
 *
 * ⚠️ متحطش كاش هنا. التطبيق ملفاته ES modules بتتحدّث مع كل نشر، وكاش
 *    الـ service worker هيخلي المعلمين شايفين نسخة قديمة من غير ما يعرفوا،
 *    والمشكلة دي أصعب في الحل من إنهم يستنوا تحميل الملفات من الشبكة.
 */

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  e.respondWith(fetch(e.request));
});

/* ═══════════════════════════════════════════════════════════════════════════
   الإشعارات
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * وصول إشعار.
 *
 * `showNotification` **إلزامي**: المتصفح بيدي الـ service worker إذنًا
 * مؤقتًا بالشغل عشان يعرض إشعار، ولو ماعرضش المتصفح بيحسبها إساءة وممكن
 * يوقّف اشتراك الموقع كله. عشان كده حتى الحمولة المكسورة بتعرض إشعارًا عام
 * بدل ما نتجاهلها.
 */
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = {}; }

  const title = d.title || 'Meeting May';

  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || 'عندك تحديث في التكليفات',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    /* نفس الـ tag بيستبدل الإشعار القديم بدل ما يتكدّس فوقه — تذكير
       النهارده بياخد مكان تذكير امبارح مايقعدش جنبه */
    tag: d.tag || 'general',
    lang: 'ar',
    dir: 'rtl',
    data: { url: d.url || '#/' },
    /* من غير ده الإشعار بيختفي لوحده على الديسكتوب قبل ما المعلم يشوفه */
    requireInteraction: false,
  }));
});

/**
 * النقر على الإشعار.
 *
 * لو التطبيق مفتوح في تبويب، بنركّز عليه ونوجّهه للشاشة — **مش** بنفتح
 * تبويب جديد. فتح تبويب مع كل إشعار بيسيب المعلم بعشر نسخ من التطبيق.
 */
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = (e.notification.data && e.notification.data.url) || '#/';

  e.waitUntil((async () => {
    const scope = new URL(self.registration.scope);
    const target = scope.origin + scope.pathname + hash;

    const tabs = await self.clients.matchAll({
      type: 'window', includeUncontrolled: true,
    });

    for (const c of tabs) {
      if (!c.url.startsWith(scope.origin + scope.pathname)) continue;
      /* `navigate` مش مدعومة في كل المتصفحات — الرسالة هي البديل الأأمن،
         والتطبيق بيسمعها في `js/push.js` ويغيّر الـ hash بنفسه */
      try { c.postMessage({ type: 'navigate', hash }); } catch { /* عادي */ }
      return await c.focus();
    }

    if (self.clients.openWindow) return await self.clients.openWindow(target);
  })());
});

/**
 * خدمة الدفع بتلغي الاشتراك أحيانًا من نفسها (تدوير مفاتيح مثلًا) وبتبعت
 * الحدث ده. مابنقدرش نجدّد من هنا من غير المفتاح العام، فبنسيب التطبيق
 * يصلّحها أول ما يتفتح — `ensureSubscription` في `js/push.js` بتتنده مع
 * كل تشغيل وبتلاقي الاشتراك ناقص فتعيده.
 */
self.addEventListener('pushsubscriptionchange', () => { /* التصليح عند الفتح */ });
