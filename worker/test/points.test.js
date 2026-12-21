/**
 * النقط — الاختبار الأهم رقميًا
 * =============================================================================
 * الأرقام المتوقعة هنا **محسوبة بالإيد** في التعليقات جنب كل حالة، مش
 * مأخوذة من مخرجات الكود. لو الكود اتغيّر والاختبار عدّى، يبقى الحساب اليدوي
 * هو اللي بيمسك الفرق.
 * =============================================================================
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { freshDb, call, callErr, seedAdmin, seedUser, loginAs } from './helpers.js';

let admin;
beforeEach(async () => { await freshDb(); admin = await seedAdmin(); });

/** اجتماع منعقد بتاريخ وحضور محدّد — بدون المرور بكل الشاشات */
async function heldMeeting(id, date, attendees = []) {
  await env.DB.prepare(
    `INSERT INTO tl_meetings (id,title,date,status,created_by,created_at,updated_at)
     VALUES (?,?,?,'منعقد','usr_admin',?,?)`
  ).bind(id, 'اجتماع ' + date, date, date + 'T00:00:00.000Z', date + 'T00:00:00.000Z').run();

  for (const a of attendees) {
    await env.DB.prepare('INSERT INTO tl_attendance (meeting_id,user_id,rank) VALUES (?,?,?)')
      .bind(id, a.u, a.r).run();
  }
}

async function asg({ id, user, deadline, status = 'معلق', done_at = null, meeting = 'm1' }) {
  await env.DB.prepare(
    `INSERT INTO tl_assignments (id,meeting_id,text,assignee_kind,assignee_id,assignee_name,
       deadline,status,done_at,created_at,updated_at)
     VALUES (?,?,'تكليف','فرد',?,'x',?,?,?,'2020-01-01','2020-01-01')`
  ).bind(id, meeting, user, deadline, status, done_at).run();
}

const rowOf = (rows, id) => rows.find((r) => r.user_id === id);

describe('نقط الحضور — الشرائح الثابتة', () => {
  beforeEach(async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });
    await seedUser({ id: 'u_c', name: 'جمال', phone: '01010000003' });
    await seedUser({ id: 'u_d', name: 'دينا', phone: '01010000004' });
  });

  it('أول=3 · متقدم=2 · حاضر=1 · غايب=0', async () => {
    /* الافتراضيات: first=3 top=2 topSize=3 present=1 absent=0
       u_a مركز 1 ← 3   |  u_b مركز 2 ← 2   |  u_c مركز 4 (بره الـ 3) ← 1
       u_d مش موجود ← غايب ← 0                |  المدير غايب كمان ← 0 */
    await heldMeeting('m1', '2026-08-01',
      [{ u: 'u_a', r: 1 }, { u: 'u_b', r: 2 }, { u: 'u_c', r: 4 }]);

    const rows = (await call('leaderboard', { token: admin.token })).rows;

    expect(rowOf(rows, 'u_a').attend_points).toBe(3);
    expect(rowOf(rows, 'u_b').attend_points).toBe(2);
    expect(rowOf(rows, 'u_c').attend_points).toBe(1);
    expect(rowOf(rows, 'u_d').attend_points).toBe(0);

    expect(rowOf(rows, 'u_a').firsts).toBe(1);
    expect(rowOf(rows, 'u_b').top).toBe(1);
    expect(rowOf(rows, 'u_c').present).toBe(1);
    expect(rowOf(rows, 'u_d').absent).toBe(1);
    /* كلهم اتعدّوا في عدد الاجتماعات */
    for (const id of ['u_a', 'u_b', 'u_c', 'u_d']) expect(rowOf(rows, id).meetings).toBe(1);
  });

  it('r = 0 يعني حاضر من غير ترتيب — نقط الحاضر العادي', async () => {
    await heldMeeting('m1', '2026-08-01', [{ u: 'u_a', r: 0 }]);
    const rows = (await call('leaderboard', { token: admin.token })).rows;
    expect(rowOf(rows, 'u_a').present).toBe(1);
    expect(rowOf(rows, 'u_a').attend_points).toBe(1);
    expect(rowOf(rows, 'u_a').absent).toBe(0);
  });

  it('المسودة بره الحساب خالص', async () => {
    await env.DB.prepare(
      `INSERT INTO tl_meetings (id,title,date,status,created_at,updated_at)
       VALUES ('m9','مسودة','2026-08-01','مسودة','x','x')`).run();
    await env.DB.prepare("INSERT INTO tl_attendance VALUES ('m9','u_a',1)").run();

    const rows = (await call('leaderboard', { token: admin.token })).rows;
    expect(rowOf(rows, 'u_a').meetings).toBe(0);
    expect(rowOf(rows, 'u_a').attend_points).toBe(0);
  });

  it('🔴 الفرد اللي انضم بعد الاجتماع مايتحسبش غايب', async () => {
    await seedUser({ id: 'u_new', name: 'جديد', phone: '01010000009',
      created_at: '2026-09-01T00:00:00.000Z' });
    await heldMeeting('m1', '2026-08-01', [{ u: 'u_a', r: 1 }]);

    const rows = (await call('leaderboard', { token: admin.token })).rows;
    expect(rowOf(rows, 'u_new').absent).toBe(0);
    expect(rowOf(rows, 'u_new').meetings).toBe(0);
    /* والقديم أخد غيابه عادي */
    expect(rowOf(rows, 'u_b').absent).toBe(1);
  });

  it('الموقوف بره الترتيب كله', async () => {
    await seedUser({ id: 'u_off', name: 'موقوف', phone: '01010000008', active: 0 });
    await heldMeeting('m1', '2026-08-01', [{ u: 'u_off', r: 1 }]);
    const rows = (await call('leaderboard', { token: admin.token })).rows;
    expect(rowOf(rows, 'u_off')).toBeUndefined();
  });

  it('المدى بتاريخ الاجتماع', async () => {
    await heldMeeting('m1', '2026-07-15', [{ u: 'u_a', r: 1 }]);
    await heldMeeting('m2', '2026-08-15', [{ u: 'u_a', r: 1 }]);

    const all = (await call('leaderboard', { token: admin.token })).rows;
    expect(rowOf(all, 'u_a').firsts).toBe(2);          // 3 + 3 = 6

    const aug = (await call('leaderboard', {
      token: admin.token, from: '2026-08-01', to: '2026-08-31' })).rows;
    expect(rowOf(aug, 'u_a').firsts).toBe(1);
    expect(rowOf(aug, 'u_a').attend_points).toBe(3);
  });
});

describe('نقط التنفيذ', () => {
  beforeEach(async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await heldMeeting('m1', '2026-08-01', []);
  });

  it('في الميعاد=2 · متأخر=1 · فايت=-1', async () => {
    /* الافتراضيات: ontime=2 late=1 missed=-1 */
    await asg({ id: 'a1', user: 'u_a', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-09T12:00:00.000Z' });
    await asg({ id: 'a2', user: 'u_a', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-12T12:00:00.000Z' });
    await asg({ id: 'a3', user: 'u_a', deadline: '2020-01-01', status: 'معلق' });

    const p = (await call('myPoints', { token: await loginAs('01010000001') })).points;
    expect(p.ontime).toBe(1);
    expect(p.late).toBe(1);
    expect(p.missed).toBe(1);
    expect(p.task_points).toBe(2 + 1 - 1);   // = 2
  });

  it('🔴 المقارنة باليوم مش بالساعة — تنفيذ 11 بالليل في يوم الموعد = في الميعاد', async () => {
    await asg({ id: 'a1', user: 'u_a', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-10T23:59:59.000Z' });
    const p = (await call('myPoints', { token: await loginAs('01010000001') })).points;
    expect(p.ontime).toBe(1);
    expect(p.late).toBe(0);
  });

  it('«منفذ» من غير done_at بيتحسب متأخر — الأحوط', async () => {
    await asg({ id: 'a1', user: 'u_a', deadline: '2026-08-10', status: 'منفذ', done_at: null });
    const p = (await call('myPoints', { token: await loginAs('01010000001') })).points;
    expect(p.late).toBe(1);
    expect(p.ontime).toBe(0);
  });

  it('تكليف من غير deadline بره الحساب خالص', async () => {
    await asg({ id: 'a1', user: 'u_a', deadline: null, status: 'منفذ', done_at: '2026-08-01T00:00:00.000Z' });
    const p = (await call('myPoints', { token: await loginAs('01010000001') })).points;
    expect(p.task_points).toBe(0);
    expect(p.ontime + p.late + p.missed).toBe(0);
  });

  it('«ملغي» بره الحساب، و«معلق» لسه في وقته = صفر', async () => {
    await asg({ id: 'a1', user: 'u_a', deadline: '2026-08-10', status: 'ملغي' });
    await asg({ id: 'a2', user: 'u_a', deadline: '2099-12-31', status: 'معلق' });
    const p = (await call('myPoints', { token: await loginAs('01010000001') })).points;
    expect(p.task_points).toBe(0);
    expect(p.missed).toBe(0);
  });

  it('«اسم حر» مالوش نقط', async () => {
    await env.DB.prepare(
      `INSERT INTO tl_assignments (id,meeting_id,text,assignee_kind,assignee_id,assignee_name,
         deadline,status,created_at,updated_at)
       VALUES ('a9','m1','t','اسم حر',NULL,'لجنة','2020-01-01','معلق','x','x')`).run();
    const rows = (await call('leaderboard', { token: admin.token })).rows;
    for (const r of rows) expect(r.missed).toBe(0);
  });

  it('🔴 المدى بالـ deadline مش بتاريخ الاجتماع ولا done_at', async () => {
    /* الاجتماع في أغسطس، والموعد في سبتمبر. المدى «سبتمبر» لازم يشوفه. */
    await asg({ id: 'a1', user: 'u_a', deadline: '2026-09-15', status: 'منفذ', done_at: '2026-09-01T00:00:00.000Z' });

    const sep = (await call('leaderboard', {
      token: admin.token, from: '2026-09-01', to: '2026-09-30' })).rows;
    expect(rowOf(sep, 'u_a').ontime).toBe(1);

    const aug = (await call('leaderboard', {
      token: admin.token, from: '2026-08-01', to: '2026-08-31' })).rows;
    expect(rowOf(aug, 'u_a').ontime).toBe(0);
  });
});

describe('الترتيب والجهات', () => {
  it('حساب كامل مطابق للحساب اليدوي', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });

    /* اجتماعان:
         m1  u_a مركز 1 (3)   u_b مركز 2 (2)
         m2  u_a مركز 2 (2)   u_b غايب     (0)
       تكليفات:
         u_a  في الميعاد (+2)  وفايت (-1)  =  +1
         u_b  متأخر     (+1)               =  +1
       الإجمالي:  u_a = 3+2 + 1 = 6      u_b = 2+0 + 1 = 3
       المدير غايب في الاتنين = 0 */
    await heldMeeting('m1', '2026-08-01', [{ u: 'u_a', r: 1 }, { u: 'u_b', r: 2 }]);
    await heldMeeting('m2', '2026-08-05', [{ u: 'u_a', r: 2 }]);
    await asg({ id: 'a1', user: 'u_a', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-10T00:00:00.000Z' });
    await asg({ id: 'a2', user: 'u_a', deadline: '2020-01-01', status: 'معلق' });
    await asg({ id: 'a3', user: 'u_b', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-20T00:00:00.000Z' });

    const r = await call('leaderboard', { token: admin.token });

    expect(rowOf(r.rows, 'u_a').attend_points).toBe(5);
    expect(rowOf(r.rows, 'u_a').task_points).toBe(1);
    expect(rowOf(r.rows, 'u_a').total).toBe(6);

    expect(rowOf(r.rows, 'u_b').attend_points).toBe(2);
    expect(rowOf(r.rows, 'u_b').task_points).toBe(1);
    expect(rowOf(r.rows, 'u_b').total).toBe(3);

    expect(r.rows[0].user_id).toBe('u_a');
    expect(r.rows[0].rank).toBe(1);
    expect(r.rows[1].rank).toBe(2);
  });

  it('الترتيب التنافسي: المتعادلون نفس المركز واللي بعدهم يقفز', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });
    await seedUser({ id: 'u_c', name: 'جمال', phone: '01010000003' });
    /* u_a و u_b مركز 1 (3 لكل) و u_c مركز 4 (1) والمدير غايب (0)
       المتوقع: 1، 1، 3، 4 */
    await heldMeeting('m1', '2026-08-01',
      [{ u: 'u_a', r: 1 }, { u: 'u_b', r: 1 }, { u: 'u_c', r: 4 }]);

    const rows = (await call('leaderboard', { token: admin.token })).rows;
    expect(rows.map((x) => x.rank)).toEqual([1, 1, 3, 4]);
    expect(rowOf(rows, 'u_a').rank).toBe(rowOf(rows, 'u_b').rank);
  });

  it('الجهات: حضور / تنفيذ / الاتنين', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await heldMeeting('m1', '2026-08-01', [{ u: 'u_a', r: 1 }]);        // حضور 3
    await asg({ id: 'a1', user: 'u_a', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-01T00:00:00.000Z' });  // تنفيذ 2

    expect(rowOf((await call('leaderboard', { token: admin.token, mode: 'حضور' })).rows, 'u_a')
      .shown_total).toBe(3);
    expect(rowOf((await call('leaderboard', { token: admin.token, mode: 'تنفيذ' })).rows, 'u_a')
      .shown_total).toBe(2);
    expect(rowOf((await call('leaderboard', { token: admin.token, mode: 'الاتنين' })).rows, 'u_a')
      .shown_total).toBe(5);
  });
});

describe('حواجز النقط', () => {
  it('🔴 myPoints مابترجّعش المركز', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001',
      perms: { p_view_leaderboard: 0 } });
    const p = (await call('myPoints', { token: await loginAs('01010000001') })).points;
    expect(p.rank).toBeUndefined();
    expect(p.shown_total).toBeUndefined();
    expect(p.user_id).toBe('u_a');
  });

  it('🔴 leaderboard مقفولة من غير p_view_leaderboard', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001',
      perms: { p_view_leaderboard: 0 } });
    expect(await callErr('leaderboard', { token: await loginAs('01010000001') }))
      .toBe('FORBIDDEN');
  });

  it('«مش أكتيف» بره لوحة الترتيب، بس نقطه لنفسه شغّالة', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001',
      perms: { p_view_leaderboard: 0 } });
    await seedUser({ id: 'u_b', name: 'بكر', phone: '01010000002' });
    await env.DB.prepare('UPDATE tl_users SET reminder_on = 0 WHERE id = ?').bind('u_a').run();
    await heldMeeting('m1', '2026-08-01', [{ u: 'u_a', r: 1 }, { u: 'u_b', r: 2 }]);

    const rows = (await call('leaderboard', { token: admin.token })).rows;
    expect(rowOf(rows, 'u_a')).toBeUndefined();
    expect(rowOf(rows, 'u_b')).toBeDefined();

    const p = (await call('myPoints', { token: await loginAs('01010000001') })).points;
    expect(p.user_id).toBe('u_a');
    expect(p.firsts).toBe(1);
  });

  it('المدى المقلوب بيترفض', async () => {
    expect(await callErr('leaderboard', {
      token: admin.token, from: '2026-09-01', to: '2026-08-01' })).toBe('BAD_RANGE');
  });
});

describe('الإعدادات بتعيد حساب الماضي', () => {
  it('تغيير الإعداد بيغيّر نقط اجتماع قديم فورًا', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await heldMeeting('m1', '2026-08-01', [{ u: 'u_a', r: 1 }]);

    expect(rowOf((await call('leaderboard', { token: admin.token })).rows, 'u_a')
      .attend_points).toBe(3);

    await call('setSettings', { token: admin.token, settings: { pts_attend_first: 10 } });

    expect(rowOf((await call('leaderboard', { token: admin.token })).rows, 'u_a')
      .attend_points).toBe(10);
  });

  it('attend_top_size بيوسّع شريحة المتقدمين', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await heldMeeting('m1', '2026-08-01', [{ u: 'u_a', r: 5 }]);
    /* topSize=3 ← المركز 5 بره ← حاضر عادي = 1 */
    expect(rowOf((await call('leaderboard', { token: admin.token })).rows, 'u_a')
      .attend_points).toBe(1);

    await call('setSettings', { token: admin.token, settings: { attend_top_size: 5 } });
    /* دلوقتي 5 جوه الشريحة ← متقدم = 2 */
    expect(rowOf((await call('leaderboard', { token: admin.token })).rows, 'u_a')
      .attend_points).toBe(2);
  });
});

describe('لوحة ترتيب القطاعات (scope: sectors)', () => {
  async function seedSector({ id, name, active = 1, order = 1, leader_id = null }) {
    await env.DB.prepare(
      `INSERT INTO tl_sectors (id, name, "order", active, leader_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
    ).bind(id, name, order, active, leader_id).run();
  }

  async function sectorAsg({ id, sector, deadline, status = 'معلق', done_at = null, meeting = 'm1' }) {
    await env.DB.prepare(
      `INSERT INTO tl_assignments (id,meeting_id,text,assignee_kind,sector_id,assignee_name,
         deadline,status,done_at,created_at,updated_at)
       VALUES (?,?,'تكليف قطاع','قطاع',?,'قطاع x',?,?,?,'2020-01-01','2020-01-01')`
    ).bind(id, meeting, sector, deadline, status, done_at).run();
  }

  const secRowOf = (rows, id) => rows.find((r) => r.sector_id === id);

  it('scope: sectors بترجع القطاعات والافتراضي (أو scope: users) بيرجع الأفراد دون تغيير', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await seedSector({ id: 'sec_1', name: 'قطاع الشمال' });
    await seedSector({ id: 'sec_2', name: 'قطاع الجنوب' });

    /* الافتراضي = users */
    const defRes = await call('leaderboard', { token: admin.token });
    expect(defRes.rows.some((r) => r.user_id === 'u_a')).toBe(true);
    expect(defRes.rows.some((r) => r.sector_id === 'sec_1')).toBe(false);

    /* صراحة scope: users */
    const userRes = await call('leaderboard', { token: admin.token, scope: 'users' });
    expect(userRes.rows.some((r) => r.user_id === 'u_a')).toBe(true);
    expect(userRes.rows.some((r) => r.sector_id === 'sec_1')).toBe(false);

    /* scope: sectors */
    const secRes = await call('leaderboard', { token: admin.token, scope: 'sectors' });
    expect(secRes.rows).toHaveLength(2);
    expect(secRowOf(secRes.rows, 'sec_1')).toBeDefined();
    expect(secRowOf(secRes.rows, 'sec_1').id).toBe('sec_1');
    expect(secRowOf(secRes.rows, 'sec_1').leader_name).toBeNull();
  });

  it('ترجع leader_name و leader_id في صفوف القطاعات بلوحة الترتيب', async () => {
    const leader = await seedUser({ id: 'u_lead_sec', name: 'قائد القطاع', phone: '01011119999' });
    await seedSector({ id: 'sec_lead', name: 'قطاع الوايلي', leader_id: leader.id });
    const secRes = await call('leaderboard', { token: admin.token, scope: 'sectors' });
    const row = secRowOf(secRes.rows, 'sec_lead');
    expect(row).toBeDefined();
    expect(row.leader_name).toBe('قائد القطاع');
    expect(row.leader_id).toBe('u_lead_sec');
  });

  it('نقط القطاع من التنفيذ (في الميعاد / متأخر / فايت) بإعدادات pts_sector_task_*', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع الشمال' });
    await heldMeeting('m1', '2026-08-01', []);

    /* تعديل إعدادات القطاعات للتأكد من استخدامها هي مش إعدادات الأفراد */
    await env.DB.prepare("UPDATE tl_settings SET value = 5 WHERE key = 'pts_sector_task_ontime'").run();
    await env.DB.prepare("UPDATE tl_settings SET value = 3 WHERE key = 'pts_sector_task_late'").run();
    await env.DB.prepare("UPDATE tl_settings SET value = -2 WHERE key = 'pts_sector_task_missed'").run();

    /* 1 في الميعاد (+5) · 1 متأخر (+3) · 1 فايت (-2) */
    await sectorAsg({ id: 'sa1', sector: 'sec_1', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-10T15:00:00.000Z' });
    await sectorAsg({ id: 'sa2', sector: 'sec_1', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-15T15:00:00.000Z' });
    await sectorAsg({ id: 'sa3', sector: 'sec_1', deadline: '2020-01-01', status: 'معلق' });

    const r = await call('leaderboard', { token: admin.token, scope: 'sectors' });
    const s = secRowOf(r.rows, 'sec_1');
    expect(s.ontime).toBe(1);
    expect(s.late).toBe(1);
    expect(s.missed).toBe(1);
    expect(s.task_points).toBe(5 + 3 - 2);   // = 6
    expect(s.total).toBe(6);
    expect(s.attend_points).toBe(0);
    expect(s.meetings).toBe(0);
  });

  it('المدى بالـ deadline مش بتاريخ الاجتماع ولا done_at', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع الشمال' });
    await heldMeeting('m1', '2026-08-01', []);

    /* الاجتماع في أغسطس والتنفيذ في أغسطس، لكن الموعد في سبتمبر */
    await sectorAsg({ id: 'sa1', sector: 'sec_1', deadline: '2026-09-15', status: 'منفذ', done_at: '2026-08-25T10:00:00.000Z' });

    const sep = (await call('leaderboard', {
      token: admin.token, scope: 'sectors', from: '2026-09-01', to: '2026-09-30' })).rows;
    expect(secRowOf(sep, 'sec_1').ontime).toBe(1);

    const aug = (await call('leaderboard', {
      token: admin.token, scope: 'sectors', from: '2026-08-01', to: '2026-08-31' })).rows;
    expect(secRowOf(aug, 'sec_1').ontime).toBe(0);
  });

  it('«ملغي» بره الحساب بالكامل وتكليف من غير deadline بره الحساب', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع الشمال' });
    await heldMeeting('m1', '2026-08-01', []);

    await sectorAsg({ id: 'sa1', sector: 'sec_1', deadline: '2020-01-01', status: 'ملغي' });
    await sectorAsg({ id: 'sa2', sector: 'sec_1', deadline: null, status: 'منفذ', done_at: '2026-08-01T10:00:00.000Z' });

    const r = await call('leaderboard', { token: admin.token, scope: 'sectors' });
    const s = secRowOf(r.rows, 'sec_1');
    expect(s.task_points).toBe(0);
    expect(s.ontime + s.late + s.missed).toBe(0);
  });

  it('وضع الحضور مع scope: sectors بيرجع قائمة فاضية', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع الشمال' });
    const r = await call('leaderboard', { token: admin.token, scope: 'sectors', mode: 'حضور' });
    expect(r.rows).toEqual([]);
  });

  it('🔴 leaderboard مقفولة لـ scope: sectors من غير p_view_leaderboard', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001',
      perms: { p_view_leaderboard: 0 } });
    expect(await callErr('leaderboard', { token: await loginAs('01010000001'), scope: 'sectors' }))
      .toBe('FORBIDDEN');
  });

  it('عزل كامل: تكليفات القطاعات لا تدخل في نقط الأفراد وتكليفات الأفراد لا تدخل في نقط القطاعات', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await seedSector({ id: 'sec_1', name: 'قطاع الشمال' });
    await heldMeeting('m1', '2026-08-01', []);

    /* تكليف فرد وتكليف قطاع وتكليف اسم حر */
    await asg({ id: 'a1', user: 'u_a', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-10T10:00:00.000Z' });
    await sectorAsg({ id: 'sa1', sector: 'sec_1', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-10T10:00:00.000Z' });
    await env.DB.prepare(
      `INSERT INTO tl_assignments (id,meeting_id,text,assignee_kind,assignee_name,deadline,status,created_at,updated_at)
       VALUES ('free1','m1','حر','اسم حر','لجنة','2020-01-01','معلق','2020-01-01','2020-01-01')`
    ).run();

    const uRows = (await call('leaderboard', { token: admin.token, scope: 'users' })).rows;
    expect(rowOf(uRows, 'u_a').ontime).toBe(1);

    const sRows = (await call('leaderboard', { token: admin.token, scope: 'sectors' })).rows;
    expect(secRowOf(sRows, 'sec_1').ontime).toBe(1);
  });
});

describe('أرشيف المحاضر القديمة (archived = 1) — مرجع بس ومالوش نقط', () => {
  const secRowOf = (rows, id) => rows.find((r) => r.sector_id === id);
  async function seedSector({ id, name }) {
    await env.DB.prepare(
      `INSERT INTO tl_sectors (id,name,"order",active,created_at,updated_at)
       VALUES (?,?,1,1,'2020-01-01','2020-01-01')`).bind(id, name).run();
  }
  async function sectorAsg({ id, sector, deadline, meeting }) {
    await env.DB.prepare(
      `INSERT INTO tl_assignments (id,meeting_id,text,assignee_kind,sector_id,assignee_name,
         deadline,status,created_at,updated_at)
       VALUES (?,?,'تكليف قطاع','قطاع',?,'قطاع x',?,'معلق','2020-01-01','2020-01-01')`
    ).bind(id, meeting, sector, deadline).run();
  }

  it('🔴 الحضور والتكليفات في اجتماع أرشيف مابيتحسبوش — لا للفرد ولا للقطاع', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await seedSector({ id: 'sec_1', name: 'قطاع الشمال' });

    /* اجتماع عادي: أول واحد حضر (3) + تكليف في الميعاد (2) = 5 */
    await heldMeeting('m1', '2026-08-01', [{ u: 'u_a', r: 1 }]);
    await asg({ id: 'a1', user: 'u_a', deadline: '2026-08-10', status: 'منفذ', done_at: '2026-08-10T10:00:00.000Z' });

    /* اجتماع أرشيف مغلق: نفس الحضور وتكليف فات ومعلق — كان هيدي 3 و -1 */
    await heldMeeting('m_old', '2026-08-02', [{ u: 'u_a', r: 1 }]);
    await env.DB.prepare(`UPDATE tl_meetings SET archived = 1, status = 'مغلق' WHERE id = 'm_old'`).run();
    await asg({ id: 'a_old', user: 'u_a', deadline: '2026-08-05', meeting: 'm_old' });
    await asg({ id: 'a_old2', user: 'u_a', deadline: '2026-08-05', status: 'منفذ',
      done_at: '2026-08-04T10:00:00.000Z', meeting: 'm_old' });
    await sectorAsg({ id: 'sa_old', sector: 'sec_1', deadline: '2026-08-05', meeting: 'm_old' });

    const r = rowOf((await call('leaderboard', { token: admin.token })).rows, 'u_a');
    expect(r.meetings).toBe(1);
    expect(r.firsts).toBe(1);
    expect(r.ontime).toBe(1);
    expect(r.missed).toBe(0);
    expect(r.total).toBe(5);

    const mine = (await call('myPoints', { token: await loginAs('01010000001') })).points;
    expect(mine.total).toBe(5);

    const sec = secRowOf((await call('leaderboard', { token: admin.token, scope: 'sectors' })).rows, 'sec_1');
    expect(sec.missed).toBe(0);
    expect(sec.total).toBe(0);
  });
});
