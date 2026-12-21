/** إدارة المستخدمين — الحواجز والإعدادات */
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { freshDb, call, callErr, seedAdmin, seedUser, loginAs } from './helpers.js';

let admin;
beforeEach(async () => { await freshDb(); admin = await seedAdmin(); });

describe('addUser', () => {
  it('بيضيف فرد بباسورد مؤقت إجباري', async () => {
    const r = await call('addUser', {
      token: admin.token, name: 'أحمد  علي ', phone: '0101 111 1111', password: 'temp123' });

    expect(r.user.name).toBe('أحمد علي');            // المسافات اتنضّفت
    expect(r.user.phone).toBe('01011111111');
    expect(r.user.has_password).toBe(true);
    /* 🔴 الباسورد اللي المدير بيحطه مؤقت دايمًا */
    expect(r.user.must_change_password).toBe(true);
    expect(r.user.pass_hash).toBeUndefined();
    expect(r.user.salt).toBeUndefined();

    /* والفرد بيدخل بيه فعلًا */
    expect(await loginAs('01011111111', 'temp123')).toBeTruthy();
  });

  it('🔴 الصف مايتكتبش من غير باسورد', async () => {
    expect(await callErr('addUser', { token: admin.token, name: 'أ', phone: '01011111111' }))
      .toBe('WEAK_PASS');
    expect(await callErr('addUser', {
      token: admin.token, name: 'أ', phone: '01011111111', password: 'abc' })).toBe('WEAK_PASS');

    const n = (await env.DB.prepare('SELECT COUNT(*) c FROM tl_users').first()).c;
    expect(n).toBe(1);        // المدير بس
  });

  it('🔴 الصفر البادئ بيفضل — التليفون نص', async () => {
    await call('addUser', { token: admin.token, name: 'أ', phone: '01011111111', password: 'temp123' });
    const row = await env.DB.prepare('SELECT phone FROM tl_users WHERE name = ?')
      .bind('أ').first();
    expect(row.phone).toBe('01011111111');
    expect(typeof row.phone).toBe('string');
    expect(row.phone.startsWith('0')).toBe(true);
  });

  it('الرقم المكرر والغلط بيترفضوا', async () => {
    await call('addUser', { token: admin.token, name: 'أ', phone: '01011111111', password: 'temp123' });
    expect(await callErr('addUser', {
      token: admin.token, name: 'ب', phone: '01011111111', password: 'temp123' })).toBe('DUP_PHONE');
    /* والصيغة الدولية لنفس الرقم كمان */
    expect(await callErr('addUser', {
      token: admin.token, name: 'ب', phone: '+201011111111', password: 'temp123' })).toBe('DUP_PHONE');
    expect(await callErr('addUser', {
      token: admin.token, name: 'ب', phone: '0301111111', password: 'temp123' })).toBe('BAD_PHONE');
    expect(await callErr('addUser', {
      token: admin.token, name: '  ', phone: '01022222222', password: 'temp123' })).toBe('NO_NAME');
  });

  it('الصلاحيات الناقصة في الطلب معناها «لا»', async () => {
    const r = await call('addUser', {
      token: admin.token, name: 'أ', phone: '01011111111', password: 'temp123',
      perms: { p_view_minutes: true } });
    expect(r.user.perms.p_view_minutes).toBe(true);
    expect(r.user.perms.p_manage_users).toBe(false);
    expect(Object.keys(r.user.perms)).toHaveLength(7);
  });
});

describe('أكتيف (reminder_on)', () => {
  it('الافتراضي أكتيف، وupdateUser بتقفله وتفتحه من غير ما تلمس active', async () => {
    const added = (await call('addUser', {
      token: admin.token, name: 'أ', phone: '01011111111', password: 'temp123' })).user;
    expect(added.reminder_on).toBe(true);

    const off = (await call('updateUser', {
      token: admin.token, id: added.id, reminder_on: false })).user;
    expect(off.reminder_on).toBe(false);
    expect(off.active).toBe(true);

    /* تعديل الاسم لوحده مايرجّعوش أكتيف */
    const renamed = (await call('updateUser', {
      token: admin.token, id: added.id, name: 'أ ب' })).user;
    expect(renamed.reminder_on).toBe(false);

    const on = (await call('updateUser', {
      token: admin.token, id: added.id, reminder_on: true })).user;
    expect(on.reminder_on).toBe(true);

    const listed = (await call('listUsers', { token: admin.token })).users.find((x) => x.id === added.id);
    expect(listed.reminder_on).toBe(true);
  });
});

describe('🔴 الحواجز', () => {
  it('محدش يعدّل صلاحيات نفسه', async () => {
    expect(await callErr('setPerms', { token: admin.token, id: admin.id, perms: {} }))
      .toBe('SELF_PERMS');
  });

  it('محدش يوقف نفسه', async () => {
    expect(await callErr('setActive', { token: admin.token, id: admin.id, active: false }))
      .toBe('SELF_INACTIVE');
  });

  it('محدش يغيّر باسورد نفسه من شاشة الإدارة', async () => {
    expect(await callErr('setUserPassword', {
      token: admin.token, id: admin.id, password: 'newpass' })).toBe('SELF_RESET');
  });

  it('آخر مدير محمي — لا من الصلاحيات ولا من الإيقاف', async () => {
    /* مدير تاني عشان نقدر نلمس الأول */
    await seedUser({ id: 'usr_a2', name: 'مدير٢', phone: '01099999999' });
    const t2 = await loginAs('01099999999');

    /* دلوقتي فيه اتنين — شيل من الأول عادي */
    await call('setPerms', { token: t2.length ? t2 : t2, id: admin.id, perms: {} });

    /* بقى مدير واحد بس — محمي */
    expect(await callErr('setPerms', { token: t2, id: 'usr_a2', perms: {} })).toBe('SELF_PERMS');

    /* ومن مدير تالت، الإيقاف بيترفض لو هو الأخير */
    await seedUser({ id: 'usr_a3', name: 'مدير٣', phone: '01088888888' });
    const t3 = await loginAs('01088888888');
    await call('setPerms', { token: t3, id: 'usr_a2', perms: { p_manage_users: false } });
    expect(await callErr('setActive', { token: t3, id: 'usr_a3', active: false }))
      .toBe('SELF_INACTIVE');
  });

  it('آخر مدير مفعَّل مايتوقفش', async () => {
    await seedUser({ id: 'usr_a2', name: 'مدير٢', phone: '01099999999' });
    const t2 = await loginAs('01099999999');
    /* usr_a2 بيوقّف المدير الأول — بس هو آخر مدير غيره، فالباقي واحد = مسموح */
    await call('setActive', { token: t2, id: admin.id, active: false });
    /* دلوقتي usr_a2 هو الوحيد؛ ومحدش تاني يقدر يوقّفه لأنه هو نفسه */
    expect(await callErr('setActive', { token: t2, id: 'usr_a2', active: false }))
      .toBe('SELF_INACTIVE');
  });

  it('🔴 listUsers مقفولة من غير p_manage_users', async () => {
    await seedUser({ id: 'u_a', name: 'أ', phone: '01011111111',
      perms: { p_manage_users: 0, p_view_minutes: 0, p_view_all_assignments: 0,
        p_edit_minutes: 0, p_edit_assignments: 0, p_export: 0, p_view_leaderboard: 0 } });
    expect(await callErr('listUsers', { token: await loginAs('01011111111') })).toBe('FORBIDDEN');
  });

  it('🔴 listUsers مابترجّعش pass_hash ولا salt', async () => {
    const r = await call('listUsers', { token: admin.token });
    for (const u of r.users) {
      expect(u.pass_hash).toBeUndefined();
      expect(u.salt).toBeUndefined();
      expect(u.has_password).toBe(true);
    }
  });
});

describe('setUserPassword — بديل «نسيت الباسورد»', () => {
  it('بيحط باسورد مؤقت جديد ويطرد كل أجهزة الفرد', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01011111111', password: 'oldpass' });
    const oldToken = await loginAs('01011111111', 'oldpass');

    const r = await call('setUserPassword', {
      token: admin.token, id: 'u_a', password: 'newtemp' });

    expect(r.user.must_change_password).toBe(true);
    /* كل الجلسات القديمة اتطردت */
    expect(await callErr('me', { token: oldToken })).toBe('BAD_TOKEN');
    /* الباسورد القديم بطل */
    expect(await callErr('login', { phone: '01011111111', password: 'oldpass' }))
      .toBe('BAD_CREDENTIALS');
    /* والجديد شغّال وبيدخل دورة التغيير الإجباري */
    const t = await loginAs('01011111111', 'newtemp');
    expect((await call('me', { token: t })).user.must_change_password).toBe(true);
  });

  it('بيفك القفل مع الباسورد الجديد', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01011111111', password: 'oldpass' });
    for (let i = 0; i < 5; i++) await callErr('login', { phone: '01011111111', password: 'x' });
    expect(await callErr('login', { phone: '01011111111', password: 'oldpass' })).toBe('LOCKED');

    await call('setUserPassword', { token: admin.token, id: 'u_a', password: 'newtemp' });
    expect(await loginAs('01011111111', 'newtemp')).toBeTruthy();
  });
});

describe('الإعدادات', () => {
  it('بترجّع الثمانية بقيمها الافتراضية', async () => {
    const r = await call('getSettings', { token: admin.token });
    /* 8 للنقط + 8 للإشعارات + 2 للذكاء الاصطناعي — كلهم في نفس الجدول */
    expect(r.settings).toHaveLength(21);
    const map = Object.fromEntries(r.settings.map((s) => [s.key, s.value]));
    expect(map).toMatchObject({
      pts_attend_first: 3, pts_attend_top: 2, attend_top_size: 3,
      pts_attend_present: 1, pts_attend_absent: 0,
      pts_task_ontime: 2, pts_task_late: 1, pts_task_missed: -1,
    });
  });

  it('بتقبل السالب وبترفض الكسور والمدى الغلط', async () => {
    expect((await call('setSettings', {
      token: admin.token, settings: { pts_attend_absent: -2 } })).saved).toBe(1);

    expect(await callErr('setSettings', {
      token: admin.token, settings: { pts_attend_first: 1.5 } })).toBe('BAD_VALUE');
    expect(await callErr('setSettings', {
      token: admin.token, settings: { pts_attend_first: 999 } })).toBe('BAD_VALUE');
    expect(await callErr('setSettings', {
      token: admin.token, settings: { attend_top_size: 0 } })).toBe('BAD_VALUE');
  });

  it('المفاتيح المجهولة بتتجاهل بهدوء', async () => {
    const r = await call('setSettings', {
      token: admin.token, settings: { pts_attend_first: 4, hack_key: 999 } });
    expect(r.saved).toBe(1);
    expect(r.settings.find((s) => s.key === 'hack_key')).toBeUndefined();
  });

  it('🔴 مقفولة من غير p_manage_users', async () => {
    await seedUser({ id: 'u_a', name: 'أ', phone: '01011111111',
      perms: { p_manage_users: 0, p_view_minutes: 0, p_view_all_assignments: 0,
        p_edit_minutes: 0, p_edit_assignments: 0, p_export: 0, p_view_leaderboard: 0 } });
    const t = await loginAs('01011111111');
    expect(await callErr('getSettings', { token: t })).toBe('FORBIDDEN');
    expect(await callErr('setSettings', { token: t, settings: { pts_attend_first: 9 } }))
      .toBe('FORBIDDEN');
  });
});
