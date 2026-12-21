/**
 * مساعدات الاختبار — قاعدة D1 حقيقية جوه workerd
 * =============================================================================
 * كل ملف اختبار بينادي `freshDb()` في `beforeEach` فبيبدأ من صفحة بيضا.
 * مفيش mocks: الـ CASCADE والـ UNIQUE والـ batch كلها بتتنفّذ فعلًا.
 * =============================================================================
 */

import { env } from 'cloudflare:test';
/* `?raw` بدل node:fs — مافيش نظام ملفات جوه workerd */
import SCHEMA_TALAE3 from '../migrations/0007_talae3.sql?raw';
import SCHEMA_AI_BUDGET from '../migrations/0004_ai_budget.sql?raw';
import SCHEMA_AI_CALLS from '../migrations/0005_ai_calls.sql?raw';
import SCHEMA_AI_ACCOUNT from '../migrations/0006_ai_account.sql?raw';
import SCHEMA_TL_AI from '../migrations/0008_tl_ai.sql?raw';
import SCHEMA_TL_SECTOR_LEADER from '../migrations/0009_tl_sector_leader.sql?raw';
import SCHEMA_TL_ARCHIVE from '../migrations/0010_tl_archive.sql?raw';
import SCHEMA_TL_DONE_CLAIM from '../migrations/0011_tl_done_claim.sql?raw';
import SCHEMA_TL_REMINDER_ON from '../migrations/0012_tl_reminder_on.sql?raw';
import { handleAction } from '../src/routes.js';
import { hashPassword } from '../src/password.js';

/**
 * كل اختبار بيبدأ من قاعدة فاضية.
 * الـ pool بيلف كل اختبار في تخزين معزول وبيرجّعه بعد الاختبار، فبنطبّق
 * هيكل الطلائع والجداول المشتركة — وده كمان بيتأكد إن ملف الهيكل نفسه شغّال.
 */
export async function freshDb() {
  for (const stmt of splitSql(SCHEMA_TALAE3)) await env.DB.exec(stmt);
  for (const stmt of splitSql(SCHEMA_AI_BUDGET)) await env.DB.exec(stmt);
  for (const stmt of splitSql(SCHEMA_AI_CALLS)) await env.DB.exec(stmt);
  for (const stmt of splitSql(SCHEMA_AI_ACCOUNT)) await env.DB.exec(stmt);
  for (const stmt of splitSql(SCHEMA_TL_AI)) await env.DB.exec(stmt);
  for (const stmt of splitSql(SCHEMA_TL_SECTOR_LEADER)) await env.DB.exec(stmt);
  for (const stmt of splitSql(SCHEMA_TL_ARCHIVE)) await env.DB.exec(stmt);
  for (const stmt of splitSql(SCHEMA_TL_DONE_CLAIM)) await env.DB.exec(stmt);
  for (const stmt of splitSql(SCHEMA_TL_REMINDER_ON)) await env.DB.exec(stmt);
}

/**
 * `env.DB.exec` عايز العبارة في سطر واحد، فبنشيل التعليقات الأول
 * (لو سبناها بتبلع باقي العبارة لما نلمّ السطور) وبعدين نقسّم على `;`.
 * ⚠️ ده لأداة الاختبار بس — النشر الحقيقي بيستعمل
 *    `wrangler d1 execute --file` وهو بيفهم التعليقات لوحده.
 */
function splitSql(sql) {
  return sql
    .split(/\r?\n/)
    .map((l) => l.replace(/--.*/, ''))
    .join('\n')
    .split(';')
    .map((x) => x.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .filter((x) => !/^PRAGMA/i.test(x));      // D1 بيدير الـ PRAGMA بنفسه
}

/** نداء عملية زي ما الواجهة بتناديها بالظبط */
export async function call(action, payload = {}) {
  return await handleAction(env, { action, ...payload });
}

/** نداء بيتوقّع خطأ — بيرجّع الكود */
export async function callErr(action, payload = {}) {
  try {
    await call(action, { action, ...payload });
    return null;
  } catch (e) {
    return e.code || 'NO_CODE';
  }
}

const ALL_PERMS = {
  p_view_minutes: 1, p_view_all_assignments: 1, p_edit_minutes: 1,
  p_edit_assignments: 1, p_export: 1, p_view_leaderboard: 1, p_manage_users: 1,
};

/**
 * مستخدم مباشرة في القاعدة (بيتخطى العمليات عشان الاختبار يبدأ من حالة معروفة).
 * الباسورد بيتعمله hash بنفس الخوارزمية الحقيقية.
 */
export async function seedUser({
  id, name, phone, sector_id = null, password = 'pass123', perms = {}, active = 1,
  created_at = '2020-01-01T00:00:00.000Z', mustChange = 0,
} = {}) {
  const p = { ...ALL_PERMS, ...perms };
  for (const k of Object.keys(ALL_PERMS)) p[k] = p[k] ? 1 : 0;
  const salt = 'saltsaltsaltsaltsaltsaltsaltsalt';

  await env.DB.prepare(
    `INSERT INTO tl_users (id,name,phone,sector_id,pass_hash,salt,must_change_password,verified_at,
       active,p_view_minutes,p_view_all_assignments,p_edit_minutes,p_edit_assignments,
       p_export,p_view_leaderboard,p_manage_users,failed_attempts,locked_until,
       created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,NULL,?,?)`
  ).bind(
    id, name, phone, sector_id,
    password ? hashPassword(password, salt, env.PEPPER) : null,
    password ? salt : null,
    mustChange, '2020-01-01T00:00:00.000Z', active,
    p.p_view_minutes, p.p_view_all_assignments, p.p_edit_minutes,
    p.p_edit_assignments, p.p_export, p.p_view_leaderboard, p.p_manage_users,
    created_at, created_at
  ).run();

  return { id, name, phone, sector_id, password };
}

/** قطاع مباشرة في القاعدة للمساعدة في الاختبارات */
export async function seedSector({
  id = 'sec_1', name = 'القطاع الأول', code = null, order = 1,
  active = 1, is_active, leader_id = null, created_at = '2020-01-01T00:00:00.000Z',
} = {}) {
  const act = is_active !== undefined ? is_active : active;
  await env.DB.prepare(
    `INSERT INTO tl_sectors (id, name, code, "order", active, leader_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, name, code, order, act, leader_id, created_at, created_at).run();
  return { id, name, code, order, active: act, leader_id };
}

/** توكن جلسة حقيقي عن طريق `login` — زي ما المستخدم بيعمل بالظبط */
export async function loginAs(phone, password = 'pass123') {
  const r = await call('login', { phone, password });
  return r.token;
}

/** مدير كامل الصلاحيات + توكنه */
export async function seedAdmin(over = {}) {
  const u = await seedUser({
    id: 'usr_admin', name: 'مدير', phone: '01000000001', ...over,
  });
  return { ...u, token: await loginAs(u.phone, u.password) };
}

/** فرد بالصلاحيات الأساسية بس */
export async function seedTeacher(over = {}) {
  const u = await seedUser({
    id: 'usr_t1', name: 'فرد', phone: '01000000002',
    perms: {
      p_view_minutes: 0, p_view_all_assignments: 0, p_edit_minutes: 0,
      p_edit_assignments: 0, p_export: 0, p_view_leaderboard: 0, p_manage_users: 0,
    },
    ...over,
  });
  return { ...u, token: await loginAs(u.phone, u.password) };
}
