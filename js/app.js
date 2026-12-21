// نقطة البداية — تسجيل الشاشات وتشغيل الموجّه

import { initSheet, toastError } from './ui.js';
import { route, start, setBeforeRender, currentPath, go } from './router.js';
import { showChrome, renderNav, setActions, setTitle, setBack, renderAiFab } from './shell.js';
import { isLoggedIn, setUser } from './store.js';
import { api } from './api.js';
import { listenForNotificationClicks, maybePromptForPush } from './push.js';

import { authView } from './views/auth.js';
import { homeView } from './views/home.js';
import { moreView } from './views/more.js';
import { searchView } from './views/search.js';
import { usersView } from './views/users.js';
import { remindersView } from './views/reminders.js';
import { sectorsView } from './views/sectors.js';
import { settingsView } from './views/settings.js';
import { assignmentsView } from './views/assignments.js';
import { analyticsView } from './views/analytics.js';
import { leaderboardView } from './views/leaderboard.js';
import { meetingsView } from './views/meetings.js';
import { meetingView } from './views/meeting.js';
import { attendanceView } from './views/attendance.js';
import { compareView } from './views/compare.js';
import { notificationsView } from './views/notifications.js';
import { assistantView } from './views/assistant.js';

/* ─────────── الشاشات ─────────── */

route('/auth', authView, { isPublic: true });
route('/', homeView);
route('/more', moreView);

/* شاشات الإدارة تحت /more عشان «المزيد» يفضل مضوّي في الشريط السفلي،
   ويبقى واضح للمستخدم يرجع منين */
route('/more/users', usersView);
route('/more/reminders', remindersView);
route('/more/sectors', sectorsView);
route('/more/settings', settingsView);
route('/more/assignments', assignmentsView);
route('/more/analytics', analyticsView);
route('/more/leaderboard', leaderboardView);
route('/more/notifications', notificationsView);
route('/more/assistant', assistantView);

/* الاجتماعات: القائمة ← المحضر ← تسجيل الحضور */
route('/meetings', meetingsView);
route('/meetings/:id', meetingView);
route('/meetings/:id/attendance', attendanceView);
route('/meetings/:id/compare/:otherId', compareView);

route('/search', searchView);

/* ─────────── الهيكل حوالين كل شاشة ─────────── */

setBeforeRender((path) => {
  const chrome = path !== '/auth';
  showChrome(chrome);
  setActions([]);

  /* شاشة داخلية (فيها أكتر من مقطع) ← زرار رجوع للمستوى اللي فوقها */
  const cut = path.lastIndexOf('/');
  setBack(chrome && cut > 0 ? () => go(path.slice(0, cut)) : null);

  if (chrome) renderNav(path);
  else setTitle('');

  renderAiFab(path);

  /* الطلب التلقائي للإشعارات.
     هنا مش في `start()` عشان الحارس يكون خلص شغله: الفرد اللي لسه هيغيّر
     باسورده المؤقت بيتردّ على `/auth`، وده بيمنع الدرج إنه يطلع فوق شاشة
     تغيير الباسورد الإجباري. الدالة نفسها بتشتغل مرة واحدة في التحميل
     وبتخرج بصمت في كل الحالات ما عدا لما يبقى في فايدة فعلية. */
  if (chrome) maybePromptForPush();
});

/* ─────────── التشغيل ─────────── */

initSheet();

/* تثبيت التطبيق اتشال بطلب المستخدم. الـ manifest لسه موجود (الإشعارات
   على iOS محتاجاه)، فكروم ممكن يعرض شريط التثبيت لوحده — ده بيمنعه. */
window.addEventListener('beforeinstallprompt', (e) => e.preventDefault());
start();

/* تسجيل الـ service worker — بيفتح «تثبيت التطبيق» على أندرويد، وهو كمان
   اللي بيستقبل الإشعارات والتطبيق مقفول.
   مافيهوش كاش عن قصد (اقرأ التعليق في sw.js). file:// بيرفضه، ومش مشكلة. */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    /* التصليح الصامت للاشتراك مش هنا — `maybePromptForPush` بتعمله لما
       يكون الإذن مأخوذ. لو ندهناه هنا كمان يبقى طلبين زيادة على شبكة
       الموبايل مع كل تحميل، وهي نفس النتيجة. */
    navigator.serviceWorker.register('sw.js').catch(() => { /* مش شرط ينجح */ });
  });
}

/* النقر على إشعار والتطبيق مفتوح ← الـ service worker بيبعت الشاشة المطلوبة */
listenForNotificationClicks();

/**
 * تحديث بيانات المستخدم في الخلفية.
 * السبب: الصلاحيات ممكن تكون اتغيّرت من المدير وإحنا شايلين نسخة قديمة
 * في localStorage. الشاشة بتتعرض من الكاش الأول عشان تبقى فورية،
 * وده بيصحّحها بعدها من غير ما المستخدم يستنى.
 */
if (isLoggedIn()) {
  api.me()
    .then((r) => {
      setUser(r.user);
      /* المدير غيّر الباسورد وإحنا فاتحين → الحارس يوديه للتغيير الإجباري */
      if (r.user.must_change_password && currentPath() !== '/auth') { go('/auth'); return; }
      if (currentPath() !== '/auth') renderNav(currentPath());
    })
    .catch((err) => {
      // الجلسة الميتة بيتصرّف فيها api.js نفسه؛ الباقي مجرد إشعار
      if (err.code === 'NETWORK') return;
      if (!['NO_TOKEN', 'BAD_TOKEN', 'EXPIRED', 'INACTIVE', 'UNVERIFIED'].includes(err.code)) {
        toastError(err);
      }
    });
}
