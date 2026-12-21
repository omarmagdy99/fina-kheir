/**
 * لجنة الطلائع — جدول التوجيه والتنفيذ (توأم `routes_()` في `Code.gs`)
 * =============================================================================
 * ⚠️ ليه الملف ده منفصل عن `index.js`؟
 *    الـ Workers runtime بيعتبر **كل تصدير مسمّى** من ملف المدخل معالِجًا،
 *    وبيرفض التشغيل بـ:
 *      "Incorrect type for map entry 'X': the provided value is not of type
 *       'function or ExportedHandler'"
 *    يعني `export const APP_VERSION` في ملف المدخل بيكسر النشر. فملف المدخل
 *    بيصدّر `default` وبس، وكل الباقي هنا.
 * =============================================================================
 */

import { makeDb } from './db.js';
import { fail, requirePerm } from './util.js';

import {
  requireAuth, act_login, act_logout, act_me, act_changePassword,
} from './auth.js';
import {
  act_listUsers, act_addUser, act_updateUser, act_setPerms, act_setActive,
  act_setUserPassword, act_getSettings, act_setSettings,
} from './users.js';
import {
  act_listSectors, act_addSector, act_updateSector, act_setSectorActive,
  act_reorderSectors,
} from './sectors.js';
import {
  act_listMeetings, act_getMeeting, act_createMeeting, act_updateMeeting,
  act_deleteMeeting, act_closeMeeting, act_setAttendance,
  act_upsertItem, act_deleteItem, act_reorderItems, act_setItemDiscussed,
} from './meetings.js';
import {
  act_createAssignment, act_updateAssignment, act_deleteAssignment,
  act_setAssignmentStatus, act_reviewDoneClaim, act_myAssignments, act_listAssignments,
  act_addComment, act_deleteComment,
} from './assignments.js';
import { act_myPoints, act_leaderboard } from './points.js';
import { act_search } from './search.js';
import { act_exportPdf } from './export.js';
import {
  act_pushConfig, act_savePushSubscription, act_deletePushSubscription,
  act_testPush,
} from './notify.js';
import { vapidSelfCheck } from './push.js';
import { act_aiRewrite, act_aiChat } from './ai.js';

export const APP_VERSION = '1.0.0-cf';

/* ═══════════════════════════════════════════════════════════════════════════
   جدول التوجيه
   ───────────────────────────────────────────────────────────────────────────
   منقول بالحرف من `routes_()`. القاعدة زي ما هي: **أي عملية جديدة لازم
   تتسجّل هنا** — مفيش تنفيذ بره الجدول، عشان التحقق من الصلاحية مايبقاش
   منسي في دالة.

   ملاحظة: عمود `write` مابقاش بيلف العملية في قفل سكريبت (D1 عنده
   transactions)، وسايبينه لأنه توثيق مفيد لأي عملية بتكتب.
   ═══════════════════════════════════════════════════════════════════════════ */

const ROUTES = {
  ping:   { auth: false, perm: null, write: false, fn: act_ping },
  health: { auth: false, perm: null, write: false, fn: act_health },

  /* ---------- المصادقة ---------- */
  login:          { auth: false, perm: null, write: true,  fn: act_login },
  logout:         { auth: true,  perm: null, write: true,  fn: act_logout },
  me:             { auth: true,  perm: null, write: false, fn: act_me },
  changePassword: { auth: true,  perm: null, write: true,  fn: act_changePassword },

  /* ---------- إدارة المستخدمين ---------- */
  listUsers:       { auth: true, perm: 'p_manage_users', write: false, fn: act_listUsers },
  addUser:         { auth: true, perm: 'p_manage_users', write: true,  fn: act_addUser },
  updateUser:      { auth: true, perm: 'p_manage_users', write: true,  fn: act_updateUser },
  setPerms:        { auth: true, perm: 'p_manage_users', write: true,  fn: act_setPerms },
  setActive:       { auth: true, perm: 'p_manage_users', write: true,  fn: act_setActive },
  setUserPassword: { auth: true, perm: 'p_manage_users', write: true,  fn: act_setUserPassword },
  getSettings:     { auth: true, perm: 'p_manage_users', write: false, fn: act_getSettings },
  setSettings:     { auth: true, perm: 'p_manage_users', write: true,  fn: act_setSettings },

  /* ---------- القطاعات ---------- */
  listSectors:     { auth: true, perm: null,             write: false, fn: act_listSectors },
  addSector:       { auth: true, perm: 'p_manage_users', write: true,  fn: act_addSector },
  updateSector:    { auth: true, perm: 'p_manage_users', write: true,  fn: act_updateSector },
  setSectorActive: { auth: true, perm: 'p_manage_users', write: true,  fn: act_setSectorActive },
  reorderSectors:  { auth: true, perm: 'p_manage_users', write: true,  fn: act_reorderSectors },

  /* ---------- الاجتماعات والبنود والحضور ---------- */
  /* القراءة مفتوحة لصاحب التحرير كمان — الفلاجز مستقلة، ومحرر من غير
     صلاحية قراءة كان هيتقفل بره الشاشة اللي المفروض يحررها */
  listMeetings:     { auth: true, perm: ['p_view_minutes', 'p_edit_minutes'], write: false, fn: act_listMeetings },
  getMeeting:       { auth: true, perm: ['p_view_minutes', 'p_edit_minutes'], write: false, fn: act_getMeeting },
  createMeeting:    { auth: true, perm: 'p_edit_minutes', write: true, fn: act_createMeeting },
  updateMeeting:    { auth: true, perm: 'p_edit_minutes', write: true, fn: act_updateMeeting },
  deleteMeeting:    { auth: true, perm: 'p_edit_minutes', write: true, fn: act_deleteMeeting },
  closeMeeting:     { auth: true, perm: 'p_edit_minutes', write: true, fn: act_closeMeeting },
  setAttendance:    { auth: true, perm: 'p_edit_minutes', write: true, fn: act_setAttendance },
  upsertItem:       { auth: true, perm: 'p_edit_minutes', write: true, fn: act_upsertItem },
  deleteItem:       { auth: true, perm: 'p_edit_minutes', write: true, fn: act_deleteItem },
  reorderItems:     { auth: true, perm: 'p_edit_minutes', write: true, fn: act_reorderItems },
  setItemDiscussed: { auth: true, perm: 'p_edit_minutes', write: true, fn: act_setItemDiscussed },

  /* ---------- التكليفات والتعليقات ---------- */
  /* ملاحظة: setAssignmentStatus و myAssignments و addComment من غير perm —
     الأساس بيسمح للفرد يشتغل على تكاليفه. التحقق من الملكية جوه الدالة. */
  createAssignment:    { auth: true, perm: 'p_edit_assignments', write: true, fn: act_createAssignment },
  updateAssignment:    { auth: true, perm: 'p_edit_assignments', write: true, fn: act_updateAssignment },
  deleteAssignment:    { auth: true, perm: 'p_edit_assignments', write: true, fn: act_deleteAssignment },
  setAssignmentStatus: { auth: true, perm: null, write: true,  fn: act_setAssignmentStatus },
  reviewDoneClaim:     { auth: true, perm: 'p_edit_assignments', write: true, fn: act_reviewDoneClaim },
  myAssignments:       { auth: true, perm: null, write: false, fn: act_myAssignments },
  listAssignments:     { auth: true, perm: 'p_view_all_assignments', write: false, fn: act_listAssignments },
  addComment:          { auth: true, perm: null, write: true,  fn: act_addComment },
  deleteComment:       { auth: true, perm: null, write: true,  fn: act_deleteComment },

  /* ---------- النقط ---------- */
  myPoints:    { auth: true, perm: null, write: false, fn: act_myPoints },
  leaderboard: { auth: true, perm: 'p_view_leaderboard', write: false, fn: act_leaderboard },

  /* ---------- البحث ---------- */
  /* من غير perm — التصفية جوه الدالة على قد صلاحيات صاحب الطلب */
  search: { auth: true, perm: null, write: false, fn: act_search },

  /* ---------- الإشعارات ---------- */
  /* من غير perm — كل فرد بيدير أجهزته هو. التقييد بـ user_id جوه الدوال.
     إعدادات الإشعارات العامة بتمشي على getSettings/setSettings زي النقط. */
  pushConfig:              { auth: true, perm: null, write: false, fn: act_pushConfig },
  savePushSubscription:    { auth: true, perm: null, write: true,  fn: act_savePushSubscription },
  deletePushSubscription:  { auth: true, perm: null, write: true,  fn: act_deletePushSubscription },
  testPush:                { auth: true, perm: null, write: false, fn: act_testPush },

  /* ---------- المساعد الذكي ---------- */
  aiRewrite: { auth: true, perm: 'p_manage_users', write: true, fn: act_aiRewrite },
  aiChat:    { auth: true, perm: 'p_manage_users', write: true, fn: act_aiChat },

  /* ---------- التصدير ---------- */
  exportPdf: { auth: true, perm: ['p_view_minutes', 'p_edit_minutes'], write: false, fn: act_exportPdf },
};

export const ROUTE_NAMES = Object.keys(ROUTES);

/* ═══════════════════════════════════════════════════════════════════════════
   العمليات المدمجة
   ═══════════════════════════════════════════════════════════════════════════ */

async function act_ping() {
  return { pong: true, time: new Date().toISOString(), version: APP_VERSION };
}

/**
 * فحص التظبيط.
 * 🔴 **بتشتغل من غير الـ PEPPER عن قصد.** لو التوجيه بيتأكد من السر قبل
 *    ما ينادي العملية، الشاشة اللي المفروض تقولك «السر ناقص» بتموت هي كمان
 *    وتسيبك أعمى. عشان كده فحص السر جوه العمليات اللي محتاجاه بس.
 */
async function act_health(ctx) {
  const out = {
    version: APP_VERSION,
    backend: 'cloudflare-workers+d1',
    /* بولياني بس — القيمة نفسها عمرها ما تخرج */
    pepper_set: !!ctx.pepper,
    /* مش «السر موجود» — ده **توقيع بالخاص وتحقق بالعام**، فبيكشف السر
       المبوّظ اللي `wrangler secret list` مابيشوفوش */
    vapid_ok: await vapidSelfCheck(ctx.env || {}),
    cron_ready: true,
    db_ok: false,
    tabs_ok: false,
    missing_tabs: [],
    users_count: 0,
    admins_count: 0,
    settings_count: 0,
  };

  const NEEDED = ['tl_users', 'tl_meetings', 'tl_agenda_items', 'tl_assignments',
    'tl_comments', 'tl_sessions', 'tl_settings', 'tl_attendance', 'tl_sectors'];

  try {
    const have = new Set((await ctx.db.all(
      "SELECT name FROM sqlite_master WHERE type = 'table'"
    )).map((r) => String(r.name)));

    out.db_ok = true;
    out.missing_tabs = NEEDED.filter((t) => !have.has(t));
    out.tabs_ok = out.missing_tabs.length === 0;

    if (have.has('tl_users')) {
      out.users_count = Number(await ctx.db.val('SELECT COUNT(*) FROM tl_users') || 0);
      out.admins_count = Number(await ctx.db.val(
        'SELECT COUNT(*) FROM tl_users WHERE active = 1 AND p_manage_users = 1') || 0);
    }
    if (have.has('tl_settings')) {
      out.settings_count = Number(await ctx.db.val('SELECT COUNT(*) FROM tl_settings') || 0);
    }
  } catch (e) {
    out.db_error = String((e && e.message) || e);
  }

  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
   المعالج — قابل للاختبار من غير شبكة
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * بينفّذ عملية واحدة ويرجّع كائن الرد الموحّد.
 * الاختبارات بتنادي الدالة دي مباشرة، والـ `fetch` بيلفّها بالـ HTTP بس.
 */
export async function handleAction(env, body, exCtx) {
  const action = String((body && body.action) || '').trim();
  if (!action) throw fail('NO_ACTION', 'الطلب من غير action');

  const route = ROUTES[action];
  if (!route) throw fail('UNKNOWN_ACTION', 'عملية غير معروفة: ' + action);

  const ctx = {
    body: body || {},
    user: null,
    db: makeDb(env.DB),
    /* البيئة كاملة — عمليات الإشعارات محتاجة مفاتيح VAPID منها.
       ⚠️ متمرّرش `ctx` ده لأي حاجة بترجّع للعميل: فيه أسرار. */
    env,
    pepper: env.PEPPER || '',
    settingsCache: null,
    /* شغل بيكمّل بعد ما الرد يطلع — من غيره الرد بيستنى الشغل ده.
       مش موجود في الاختبارات ولا في `dispatch`، فالبديل بيشتغل فورًا. */
    waitUntil: (p) => {
      if (exCtx && typeof exCtx.waitUntil === 'function') exCtx.waitUntil(p);
      else if (p && typeof p.catch === 'function') p.catch(() => {});
    },
  };
  
  ctx.dispatch = (action, payload) => handleAction(env, { ...(payload||{}), action, token: body.token }, exCtx);

  if (route.auth) {
    ctx.user = await requireAuth(ctx, body.token);
    if (route.perm) requirePerm(ctx.user, route.perm);
  }

  const data = await route.fn(ctx);
  return data === undefined ? null : data;
}
