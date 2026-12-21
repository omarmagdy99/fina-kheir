/**
 * لجنة الطلائع — اختبارات الإشعارات
 * =============================================================================
 * أهم اختبار في الملف ده هو الأول: تشفير Web Push مقارَنًا بـ **متجه
 * الاختبار الرسمي في RFC 8291 §5**. التشفير مكتوب بالإيد من غير مكتبة،
 * والغلطة فيه مش بتبان كخطأ — بتبان كإشعارات ماوصلتش وبس، وده أسوأ نوع
 * أعطال. المتجه بيثبت الناتج **بايت ببايت** مش بالتقريب.
 * =============================================================================
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { freshDb, call, callErr, seedUser, loginAs } from './helpers.js';
import { makeDb } from '../src/db.js';
import { encryptPayload, bytesToB64u, b64uToBytes } from '../src/push.js';
import {
  enqueue, isReminderDue, sweepReminders, notifSettings,
  drainOutbox, pruneOutbox,
} from '../src/notify.js';

/** مستخدم + توكن في سطر واحد — `seedUser` مابترجّعش توكن */
let _n = 0;
async function mkUser({ name, phone, perms = {} } = {}) {
  const all = perms === 'all' ? {} : {
    p_view_minutes: 0, p_view_all_assignments: 0, p_edit_minutes: 0,
    p_edit_assignments: 0, p_export: 0, p_view_leaderboard: 0, p_manage_users: 0,
    ...perms,
  };
  const u = await seedUser({ id: 'usr_' + (++_n) + '_' + phone, name, phone, perms: all });
  return { ...u, token: await loginAs(phone) };
}

/* ═══════════════════════════════════════════════════════════════════════════
   1) التشفير — متجه RFC 8291 §5
   ═══════════════════════════════════════════════════════════════════════════ */

describe('تشفير Web Push', () => {
  /* القيم دي منقولة حرفيًا من نص المعيار. متغيّرش حرف فيها. */
  const VEC = {
    plaintext: 'When I grow up, I want to be a watermelon',
    uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    salt: 'DGv6ra1nlYgDCS1FRnbzlw',
    expected: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  };

  it('🔴 الناتج مطابق لمتجه RFC 8291 بايت ببايت', async () => {
    const body = await encryptPayload(VEC.plaintext, VEC.uaPublic, VEC.auth, {
      salt: VEC.salt, asPublic: VEC.asPublic, asPrivate: VEC.asPrivate,
    });
    expect(bytesToB64u(body)).toBe(VEC.expected);
  });

  it('الترويسة مركّبة صح: salt 16 + rs 4 + idlen 1 + مفتاح 65', async () => {
    const body = await encryptPayload('x', VEC.uaPublic, VEC.auth);
    expect(body.length).toBeGreaterThan(86);
    /* rs = 4096 بترتيب بايت الشبكة */
    expect(new DataView(body.buffer, body.byteOffset).getUint32(16, false)).toBe(4096);
    expect(body[20]).toBe(65);            // idlen
    expect(body[21]).toBe(0x04);          // نقطة غير مضغوطة
  });

  it('كل رسالة ليها salt ومفتاح مؤقت مختلفين', async () => {
    const a = await encryptPayload('نفس النص', VEC.uaPublic, VEC.auth);
    const b = await encryptPayload('نفس النص', VEC.uaPublic, VEC.auth);
    expect(bytesToB64u(a)).not.toBe(bytesToB64u(b));
  });

  it('مفتاح جهاز مكسور بيرمي، مابيبعتش نص صريح', async () => {
    await expect(encryptPayload('x', 'AAAA', VEC.auth)).rejects.toThrow();
  });

  it('base64url رايح جاي من غير خسارة', () => {
    const bytes = new Uint8Array([0, 1, 62, 63, 250, 255, 128]);
    expect([...b64uToBytes(bytesToB64u(bytes))]).toEqual([...bytes]);
    /* من غير حشو ولا + ولا / */
    expect(bytesToB64u(bytes)).not.toMatch(/[+/=]/);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   2) إيقاع التذكير
   ═══════════════════════════════════════════════════════════════════════════ */

describe('قرار التذكير', () => {
  const cfg = { everyDays: 1, overdueEvery: 1, beforeDays: 3, enabled: true };
  const asg = (deadline, own = null, created = '2026-01-01T00:00:00.000Z') =>
    ({ deadline, remind_every_days: own, created_at: created });

  it('بره النافذة = سكوت', () => {
    /* الموعد بعد 10 أيام والنافذة 3 — لسه بدري */
    expect(isReminderDue(asg('2026-05-11'), '2026-05-01', cfg)).toBeNull();
  });

  it('جوه النافذة كل يوم', () => {
    expect(isReminderDue(asg('2026-05-04'), '2026-05-01', cfg))
      .toEqual({ kind: 'soon', days: 3 });
    expect(isReminderDue(asg('2026-05-01'), '2026-05-01', cfg))
      .toEqual({ kind: 'soon', days: 0 });
  });

  it('المتأخر بيفضل يذكّر كل يوم', () => {
    expect(isReminderDue(asg('2026-04-20'), '2026-05-01', cfg))
      .toEqual({ kind: 'late', days: 11 });
  });

  it('«كل أسبوع» بتوقّع على مضاعفات السبعة من الموعد', () => {
    const weekly = { ...cfg, everyDays: 7, beforeDays: 21 };
    /* 21 و 14 و 7 و 0 يوم قبل الموعد — لا غير */
    expect(isReminderDue(asg('2026-05-22'), '2026-05-01', weekly)).toBeTruthy();
    expect(isReminderDue(asg('2026-05-15'), '2026-05-01', weekly)).toBeTruthy();
    expect(isReminderDue(asg('2026-05-08'), '2026-05-01', weekly)).toBeTruthy();
    expect(isReminderDue(asg('2026-05-01'), '2026-05-01', weekly)).toBeTruthy();
    /* الأيام اللي بينهم ساكتة */
    expect(isReminderDue(asg('2026-05-14'), '2026-05-01', weekly)).toBeNull();
    expect(isReminderDue(asg('2026-05-20'), '2026-05-01', weekly)).toBeNull();
  });

  it('استثناء التكليف بيغلب الإعداد العام', () => {
    /* العام كل يوم، والتكليف ده كل تلات أيام */
    expect(isReminderDue(asg('2026-05-02', 3), '2026-05-01', cfg)).toBeNull();
    expect(isReminderDue(asg('2026-05-04', 3), '2026-05-01',
      { ...cfg, beforeDays: 10 })).toBeTruthy();
  });

  it('استثناء = 0 بيسكّت التكليف ده خالص', () => {
    expect(isReminderDue(asg('2026-05-01', 0), '2026-05-01', cfg)).toBeNull();
    expect(isReminderDue(asg('2026-01-01', 0), '2026-05-01', cfg)).toBeNull();
  });

  it('notif_every_days = 0 بيوقّف التذكير الدوري كله', () => {
    expect(isReminderDue(asg('2026-05-01'), '2026-05-01',
      { ...cfg, everyDays: 0 })).toBeNull();
  });

  it('من غير موعد — الإيقاع من تاريخ الإنشاء', () => {
    const noDl = asg('', null, '2026-04-28T10:00:00.000Z');
    expect(isReminderDue(noDl, '2026-05-01', cfg)).toEqual({ kind: 'open', days: 3 });
    /* كل تلات أيام: يوم 3 أيوه، يوم 4 لأ */
    const every3 = { ...cfg, everyDays: 3 };
    expect(isReminderDue(noDl, '2026-05-01', every3)).toBeTruthy();
    expect(isReminderDue(noDl, '2026-05-02', every3)).toBeNull();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   3) الطابور والكنس
   ═══════════════════════════════════════════════════════════════════════════ */

describe('الطابور', () => {
  let db;
  beforeEach(async () => { await freshDb(); db = makeDb(env.DB); });

  it('🔴 نفس المفتاح مابيدخلش مرتين', async () => {
    const u = await mkUser({ name: 'أحمد', phone: '01000000001' });
    const one = { userId: u.id, key: 'rem:x:2026-05-01', title: 'ت', body: 'ب' };

    expect(await enqueue(db, one)).toBe(true);
    expect(await enqueue(db, one)).toBe(false);
    expect(await enqueue(db, one)).toBe(false);

    expect(Number(await db.val('SELECT COUNT(*) FROM tl_notif_outbox'))).toBe(1);
  });

  it('الإعدادات الافتراضية بتتقرا من جدول settings', async () => {
    const cfg = await notifSettings(db);
    expect(cfg).toMatchObject({
      enabled: true, hour: 8, beforeDays: 3, everyDays: 1, overdueEvery: 1,
    });
  });

  it('القفل العام بيوقّف الكنس', async () => {
    await db.run("UPDATE tl_settings SET value = 0 WHERE key = 'notif_enabled'");
    const cfg = await notifSettings(db);
    const r = await sweepReminders(db, cfg, '2026-05-01');
    expect(r.skipped).toBe('disabled');
    expect(r.queued).toBe(0);
  });
});

describe('الكنس اليومي', () => {
  let db, admin, teacher;

  /** فرد عنده جهاز مشترك + تكليف بموعد محدد */
  async function seed(deadline, remind = null) {
    await freshDb();
    db = makeDb(env.DB);
    admin = await mkUser({ name: 'مدير', phone: '01000000000', perms: 'all' });
    teacher = await mkUser({ name: 'سعيد', phone: '01000000002' });

    await call('savePushSubscription', {
      token: teacher.token,
      subscription: {
        endpoint: 'https://push.example.com/x1',
        keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      },
    });

    const m = await call('createMeeting', {
      token: admin.token, title: 'اجتماع مايو', date: '2026-04-01' });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.meeting.id, text: 'يجهّز الخطة',
      assignee_ids: [teacher.id], deadline, remind_every_days: remind });
    return m;
  }

  it('🔴 إشعار واحد مجمَّع للفرد، مش إشعار لكل تكليف', async () => {
    await seed('2026-05-10');
    const m = await call('listMeetings', { token: admin.token });
    /* تلات تكليفات كمان على نفس الفرد، كلهم متأخرين */
    for (const t of ['بند ب', 'بند ج', 'بند د']) {
      await call('createAssignment', {
        token: admin.token, meeting_id: m.meetings[0].id, text: t,
        assignee_ids: [teacher.id], deadline: '2026-05-10' });
    }

    const cfg = await notifSettings(db);
    /* بعد الموعد بيوم — «الموعد فات» بيشتغل مرة لكل تكليف */
    await sweepReminders(db, cfg, '2026-05-20');

    /* `createAssignment` بتحطّ كمان صف `new:` لكل تكليف — الاختبار ده
       عن الكنس، فبنصفّي عليه. */
    const rows = await db.all(
      `SELECT dedupe_key, title FROM tl_notif_outbox
        WHERE user_id = ? AND dedupe_key NOT LIKE 'new:%'`, teacher.id);
    /* يوم 20 مش يوم 11، فمفيش إشعار «الموعد فات» — التذكير المجمَّع بس */
    expect(rows).toHaveLength(1);
    expect(rows[0].dedupe_key).toBe(`rem:${teacher.id}:2026-05-20`);
    expect(rows[0].title).toContain('4');
  });

  it('«الموعد فات» بيتبعت مرة واحدة بس في عمر التكليف', async () => {
    await seed('2026-05-10');
    const cfg = await notifSettings(db);

    await sweepReminders(db, cfg, '2026-05-11');
    await sweepReminders(db, cfg, '2026-05-11');       // نفس اليوم تاني
    const late = await db.all(
      "SELECT * FROM tl_notif_outbox WHERE dedupe_key LIKE 'late:%'");
    expect(late).toHaveLength(1);
    expect(late[0].title).toBe('الموعد فات');
  });

  it('يوم الموعد بيمنع التذكير المجمَّع — مافيش إشعارين في نفس اليوم', async () => {
    await seed('2026-05-10');
    const cfg = await notifSettings(db);
    await sweepReminders(db, cfg, '2026-05-10');

    const rows = await db.all(
      "SELECT dedupe_key FROM tl_notif_outbox WHERE dedupe_key NOT LIKE 'new:%'");
    expect(rows).toHaveLength(1);
    expect(rows[0].dedupe_key).toMatch(/^due:/);
  });

  it('الفرد من غير جهاز مشترك مابيتكنسش أصلًا', async () => {
    await freshDb();
    db = makeDb(env.DB);
    admin = await mkUser({ name: 'مدير', phone: '01000000000', perms: 'all' });
    const t2 = await mkUser({ name: 'بلا جهاز', phone: '01000000003' });

    const m = await call('createMeeting', {
      token: admin.token, title: 'ج', date: '2026-04-01' });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.meeting.id, text: 'حاجة',
      assignee_ids: [t2.id], deadline: '2026-05-10' });

    const r = await sweepReminders(db, await notifSettings(db), '2026-05-20');
    expect(r.queued).toBe(0);
  });

  it('التكليف المنفَّذ بيخرج من الكنس', async () => {
    await seed('2026-05-10');
    const list = await call('myAssignments', { token: teacher.token });
    await call('setAssignmentStatus', {
      token: teacher.token, id: list.assignments[0].id, status: 'منفذ' });

    const r = await sweepReminders(db, await notifSettings(db), '2026-05-20');
    expect(r.queued).toBe(0);
  });

  it('تكليف جديد بيدخل الطابور فورًا وقت الإنشاء', async () => {
    await seed('2026-05-10');
    const rows = await db.all(
      "SELECT * FROM tl_notif_outbox WHERE dedupe_key LIKE 'new:%'");
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(teacher.id);
    expect(rows[0].title).toBe('تكليف جديد ليك');
  });

  it('اللي يكتب تكليف لنفسه مابياخدش إشعار بيه', async () => {
    await seed('2026-05-10');
    const m = await call('listMeetings', { token: admin.token });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.meetings[0].id, text: 'حاجة لنفسي',
      assignee_ids: [admin.id] });

    expect(await db.val(
      'SELECT COUNT(*) FROM tl_notif_outbox WHERE user_id = ?', admin.id)).toBe(0);
  });

  it('استثناء التكليف بيتخزّن وبيرجع في الرد', async () => {
    await seed('2026-05-10', 7);
    const list = await call('myAssignments', { token: teacher.token });
    expect(list.assignments[0].remind_every_days).toBe(7);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   4) اشتراكات الأجهزة
   ═══════════════════════════════════════════════════════════════════════════ */

describe('اشتراكات الأجهزة', () => {
  let a, b;
  const sub = (endpoint) => ({
    endpoint,
    keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
  });

  beforeEach(async () => {
    await freshDb();
    a = await mkUser({ name: 'أ', phone: '01000000001' });
    b = await mkUser({ name: 'ب', phone: '01000000002' });
  });

  it('نفس الـ endpoint بيتحدّث مش بيتكرر', async () => {
    const r1 = await call('savePushSubscription', {
      token: a.token, subscription: sub('https://push.example.com/one') });
    expect(r1.created).toBe(true);

    const r2 = await call('savePushSubscription', {
      token: a.token, subscription: sub('https://push.example.com/one') });
    expect(r2.created).toBe(false);
    expect(r2.id).toBe(r1.id);

    const cfg = await call('pushConfig', { token: a.token });
    expect(cfg.devices).toHaveLength(1);
  });

  it('🔴 محدش يلغي جهاز حد تاني', async () => {
    const r = await call('savePushSubscription', {
      token: a.token, subscription: sub('https://push.example.com/mine') });

    /* «ب» بيحاول يحذف اشتراك «أ» بالـ id */
    const bad = await call('deletePushSubscription', { token: b.token, id: r.id });
    expect(bad.deleted).toBe(0);

    const still = await call('pushConfig', { token: a.token });
    expect(still.devices).toHaveLength(1);

    const good = await call('deletePushSubscription', { token: a.token, id: r.id });
    expect(good.deleted).toBe(1);
  });

  it('🔴 الاشتراك بيتربط بصاحب التوكن، مش بأي user_id في الطلب', async () => {
    await call('savePushSubscription', {
      token: a.token, user_id: b.id, subscription: sub('https://push.example.com/z') });

    expect((await call('pushConfig', { token: a.token })).devices).toHaveLength(1);
    expect((await call('pushConfig', { token: b.token })).devices).toHaveLength(0);
  });

  it('اشتراك ناقص أو مش https بيترفض', async () => {
    expect(await callErr('savePushSubscription', {
      token: a.token, subscription: { endpoint: 'http://x/y', keys: { p256dh: 'a', auth: 'b' } },
    })).toBe('BAD_SUB');

    expect(await callErr('savePushSubscription', {
      token: a.token, subscription: { endpoint: 'https://x/y', keys: {} },
    })).toBe('BAD_SUB');
  });

  it('كل العمليات محتاجة توكن', async () => {
    expect(await callErr('pushConfig', {})).toBe('NO_TOKEN');
    expect(await callErr('savePushSubscription', {})).toBe('NO_TOKEN');
    expect(await callErr('testPush', {})).toBe('NO_TOKEN');
  });

  /* بيئة الاختبار مافيهاش مفاتيح VAPID، والدالة بتفحص تظبيط السيرفر
     الأول — ده السبب الجذري الصح: من غير مفاتيح مفيش إرسال أصلًا،
     سواء كان في جهاز أو مافيش. */
  it('اختبار الإشعار بيقول إن السيرفر مش متظبّط', async () => {
    expect(await callErr('testPush', { token: a.token })).toBe('NO_VAPID');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   5) الصرف
   ═══════════════════════════════════════════════════════════════════════════ */

describe('صرف الطابور', () => {
  let db, u;
  beforeEach(async () => {
    await freshDb();
    db = makeDb(env.DB);
    u = await mkUser({ name: 'مستقبِل', phone: '01000000004' });
  });

  it('من غير مفاتيح VAPID بيقف من غير ما يلمس الطابور', async () => {
    await enqueue(db, { userId: u.id, key: 'k1', title: 'ت', body: 'ب' });
    const r = await drainOutbox(db, { ok: false });
    expect(r.skipped).toBe('no-vapid');
    expect(Number(await db.val(
      'SELECT COUNT(*) FROM tl_notif_outbox WHERE sent_at IS NULL'))).toBe(1);
  });

  it('الصف اللي صاحبه مالوش أجهزة بيتقفل مش بيفضل يتقرا', async () => {
    await enqueue(db, { userId: u.id, key: 'k2', title: 'ت', body: 'ب' });
    const r = await drainOutbox(db, { ok: true, publicKey: 'x', privateKey: 'y', subject: 'mailto:a@b.c' });
    expect(r.sent).toBe(0);

    const row = await db.one("SELECT * FROM tl_notif_outbox WHERE dedupe_key = 'k2'");
    expect(row.sent_at).toBeTruthy();
    expect(row.last_error).toContain('أجهزة');
  });

  it('التنضيف بيمسح المبعوت القديم وبيسيب اللي مستني', async () => {
    await enqueue(db, { userId: u.id, key: 'old', title: 'ت', body: 'ب' });
    await enqueue(db, { userId: u.id, key: 'new', title: 'ت', body: 'ب' });

    const longAgo = new Date(Date.now() - 60 * 86400000).toISOString();
    await db.run("UPDATE tl_notif_outbox SET sent_at = ? WHERE dedupe_key = 'old'", longAgo);

    expect(await pruneOutbox(db)).toBe(1);
    expect(Number(await db.val('SELECT COUNT(*) FROM tl_notif_outbox'))).toBe(1);
  });
});

describe('إشعارات تكليفات القطاعات', () => {
  let db, admin, leader, other;

  beforeEach(async () => {
    await freshDb();
    db = makeDb(env.DB);
    admin = await mkUser({ name: 'مدير', phone: '01000000000', perms: 'all' });
    leader = await mkUser({ name: 'مسؤول قطاع', phone: '01000000010' });
    other = await mkUser({ name: 'عضو عادي', phone: '01000000011' });

    await call('savePushSubscription', {
      token: leader.token,
      subscription: {
        endpoint: 'https://push.example.com/leader',
        keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      },
    });
  });

  it('تكليف جديد لقطاع بيدخل الطابور موجهًا لمسؤول القطاع', async () => {
    const sec = (await call('addSector', {
      token: admin.token, name: 'قطاع الشرق', leader_id: leader.id })).sector;

    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع جديد', date: '2026-05-01' })).meeting;

    const res = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'خطة قطاع الشرق',
      sector_ids: [sec.id], deadline: '2026-05-20' });

    const asgId = res.assignments[0].id;
    const rows = await db.all(
      "SELECT * FROM tl_notif_outbox WHERE dedupe_key LIKE 'new:%'");
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(leader.id);
    expect(rows[0].dedupe_key).toBe(`new:${asgId}:${leader.id}`);
  });

  it('قطاع من غير مسؤول (leader_id IS NULL) مابيبعتش أي إشعار', async () => {
    const sec = (await call('addSector', {
      token: admin.token, name: 'قطاع بلا مسؤول' })).sector;

    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع جديد', date: '2026-05-01' })).meeting;

    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة للقطاع اليتيم',
      sector_ids: [sec.id], deadline: '2026-05-20' });

    const rows = await db.all(
      "SELECT * FROM tl_notif_outbox WHERE dedupe_key LIKE 'new:%'");
    expect(rows).toHaveLength(0);
  });

  it('تعليق على تكليف قطاع بيروح لمسؤول القطاع بالمفتاح cmt:<comment_id>:<user_id>', async () => {
    const sec = (await call('addSector', {
      token: admin.token, name: 'قطاع الشرق', leader_id: leader.id })).sector;

    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع جديد', date: '2026-05-01' })).meeting;

    const res = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'خطة قطاع الشرق',
      sector_ids: [sec.id], deadline: '2026-05-20' });
    const asgId = res.assignments[0].id;

    /* المدير يعلّق على التكليف */
    const cmtRes = await call('addComment', {
      token: admin.token, assignment_id: asgId, body: 'ملاحظة على خطة القطاع' });

    const cmtRows = await db.all(
      "SELECT * FROM tl_notif_outbox WHERE dedupe_key LIKE 'cmt:%'");
    expect(cmtRows).toHaveLength(1);
    expect(cmtRows[0].user_id).toBe(leader.id);
    expect(cmtRows[0].dedupe_key).toBe(`cmt:${cmtRes.comment.id}:${leader.id}`);
  });

  it('الكنس اليومي وتذكيرات الموعد (due و late) لتكليفات القطاع بتروح للمسؤول', async () => {
    const sec = (await call('addSector', {
      token: admin.token, name: 'قطاع الشرق', leader_id: leader.id })).sector;

    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع جديد', date: '2026-04-01' })).meeting;

    const res = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تكليف قطاع',
      sector_ids: [sec.id], deadline: '2026-05-10' });
    const asgId = res.assignments[0].id;

    const cfg = await notifSettings(db);

    /* يوم الموعد */
    await sweepReminders(db, cfg, '2026-05-10');
    const dueRows = await db.all(
      "SELECT * FROM tl_notif_outbox WHERE dedupe_key LIKE 'due:%'");
    expect(dueRows).toHaveLength(1);
    expect(dueRows[0].user_id).toBe(leader.id);
    expect(dueRows[0].dedupe_key).toBe(`due:${asgId}:${leader.id}`);

    /* يوم بعد الموعد */
    await sweepReminders(db, cfg, '2026-05-11');
    const lateRows = await db.all(
      "SELECT * FROM tl_notif_outbox WHERE dedupe_key LIKE 'late:%'");
    expect(lateRows).toHaveLength(1);
    expect(lateRows[0].user_id).toBe(leader.id);
    expect(lateRows[0].dedupe_key).toBe(`late:${asgId}:${leader.id}`);
  });

  it('عدم تصادم dedupe_key بين صف قطاع وصف فرد', async () => {
    /* صف فرد مفتاحه new:<id> وصف قطاع مفتاحه new:<id>:<user_id> */
    const fakeId = 'asg_shared_test';
    const keyIndividual = `new:${fakeId}`;
    const keySector = `new:${fakeId}:${leader.id}`;

    expect(keyIndividual).not.toBe(keySector);

    const ok1 = await enqueue(db, {
      userId: other.id, key: keyIndividual, title: 'فرد', body: 'نص',
    });
    const ok2 = await enqueue(db, {
      userId: leader.id, key: keySector, title: 'قطاع', body: 'نص',
    });

    expect(ok1).toBe(true);
    expect(ok2).toBe(true);

    const all = await db.all(
      'SELECT dedupe_key, user_id FROM tl_notif_outbox WHERE dedupe_key IN (?, ?)',
      keyIndividual, keySector);
    expect(all).toHaveLength(2);
  });
});
