/** المصادقة والجلسات والباسوردات */
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { freshDb, call, callErr, seedUser, seedAdmin, loginAs } from './helpers.js';

beforeEach(freshDb);

describe('login', () => {
  it('بيدخل برقم وباسورد صح ويرجّع توكن ومستخدم', async () => {
    await seedUser({ id: 'u1', name: 'أحمد', phone: '01011111111', password: 'secret1' });
    const r = await call('login', { phone: '01011111111', password: 'secret1' });

    expect(r.token).toMatch(/^[0-9a-f]{64}$/);
    expect(r.user.name).toBe('أحمد');
    /* ⚠️ الحقول السرية عمرها ما تخرج */
    expect(r.user.pass_hash).toBeUndefined();
    expect(r.user.salt).toBeUndefined();
  });

  it('بيقبل الصيغة الدولية والأرقام العربية', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    expect((await call('login', { phone: '+20 101 111 1111', password: 'secret1' })).token)
      .toBeTruthy();
    expect((await call('login', { phone: '٠١٠١١١١١١١١', password: 'secret1' })).token)
      .toBeTruthy();
  });

  it('بيرفض الباسورد الغلط بنفس الرسالة العامة', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    expect(await callErr('login', { phone: '01011111111', password: 'wrong' }))
      .toBe('BAD_CREDENTIALS');
    /* رقم مش موجود = نفس الكود — مانقولش لحد إن الرقم مسجّل ولا لأ */
    expect(await callErr('login', { phone: '01099999999', password: 'x' }))
      .toBe('BAD_CREDENTIALS');
  });

  it('بيقفل الحساب بعد 5 محاولات', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    for (let i = 0; i < 4; i++) {
      expect(await callErr('login', { phone: '01011111111', password: 'x' }))
        .toBe('BAD_CREDENTIALS');
    }
    expect(await callErr('login', { phone: '01011111111', password: 'x' })).toBe('LOCKED');
    /* حتى بالباسورد الصح — مقفول يعني مقفول */
    expect(await callErr('login', { phone: '01011111111', password: 'secret1' })).toBe('LOCKED');
  });

  it('العدّاد بيترجع صفر بعد دخول ناجح', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    await callErr('login', { phone: '01011111111', password: 'x' });
    await call('login', { phone: '01011111111', password: 'secret1' });
    const u = await env.DB.prepare('SELECT failed_attempts FROM tl_users WHERE id=?')
      .bind('u1').first();
    expect(u.failed_attempts).toBe(0);
  });

  it('بيرفض الحساب الموقوف', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1', active: 0 });
    expect(await callErr('login', { phone: '01011111111', password: 'secret1' })).toBe('INACTIVE');
  });

  it('بيرفض الحساب اللي مالوش باسورد بنفس الرسالة العامة', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: null });
    expect(await callErr('login', { phone: '01011111111', password: 'x' })).toBe('BAD_CREDENTIALS');
  });
});

describe('الجلسات', () => {
  it('التوكن نفسه مابيتخزّنش — الـ hash بتاعه بس', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    const token = await loginAs('01011111111', 'secret1');
    const rows = await env.DB.prepare('SELECT * FROM tl_sessions').all();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0].token_hash).not.toBe(token);
    expect(rows.results[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('التوكن الغلط بيرمي BAD_TOKEN', async () => {
    expect(await callErr('me', { token: 'nope' })).toBe('BAD_TOKEN');
    expect(await callErr('me', {})).toBe('NO_TOKEN');
  });

  it('الجلسة المنتهية بترمي EXPIRED وبتتمسح', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    const token = await loginAs('01011111111', 'secret1');
    await env.DB.prepare('UPDATE tl_sessions SET expires_at = ?')
      .bind('2000-01-01T00:00:00.000Z').run();
    expect(await callErr('me', { token })).toBe('EXPIRED');
    expect((await env.DB.prepare('SELECT COUNT(*) c FROM tl_sessions').first()).c).toBe(0);
  });

  it('إيقاف الحساب بيقطع الجلسة القايمة', async () => {
    const admin = await seedAdmin();
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    const token = await loginAs('01011111111', 'secret1');
    await call('setActive', { token: admin.token, id: 'u1', active: false });
    expect(await callErr('me', { token })).toBe('BAD_TOKEN');   // الجلسة اتشالت
  });

  it('logout بيمسح الجلسة دي بس', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    const t1 = await loginAs('01011111111', 'secret1');
    const t2 = await loginAs('01011111111', 'secret1');
    await call('logout', { token: t1 });
    expect(await callErr('me', { token: t1 })).toBe('BAD_TOKEN');
    expect((await call('me', { token: t2 })).user.id).toBe('u1');
  });
});

describe('changePassword', () => {
  it('بيغيّر الباسورد وبينزّل علم التغيير الإجباري', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1', mustChange: 1 });
    const token = await loginAs('01011111111', 'secret1');
    expect((await call('me', { token })).user.must_change_password).toBe(true);

    await call('changePassword', { token, old_password: 'secret1', new_password: 'brandnew' });

    expect((await call('me', { token })).user.must_change_password).toBe(false);
    expect(await loginAs('01011111111', 'brandnew')).toBeTruthy();
    expect(await callErr('login', { phone: '01011111111', password: 'secret1' }))
      .toBe('BAD_CREDENTIALS');
  });

  it('بيطرد الأجهزة التانية ويسيب الجهاز الحالي', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    const mine = await loginAs('01011111111', 'secret1');
    const other = await loginAs('01011111111', 'secret1');

    await call('changePassword', { token: mine, old_password: 'secret1', new_password: 'brandnew' });

    expect((await call('me', { token: mine })).user.id).toBe('u1');
    expect(await callErr('me', { token: other })).toBe('BAD_TOKEN');
  });

  it('بيرفض الباسورد القديم الغلط والقصير والمكرر', async () => {
    await seedUser({ id: 'u1', name: 'أ', phone: '01011111111', password: 'secret1' });
    const token = await loginAs('01011111111', 'secret1');
    expect(await callErr('changePassword', { token, old_password: 'nope', new_password: 'brandnew' }))
      .toBe('BAD_CREDENTIALS');
    expect(await callErr('changePassword', { token, old_password: 'secret1', new_password: 'abc' }))
      .toBe('WEAK_PASS');
    expect(await callErr('changePassword', { token, old_password: 'secret1', new_password: 'secret1' }))
      .toBe('SAME_PASS');
  });
});

describe('health', () => {
  it('بتشتغل من غير توكن وبترجّع حالة السر', async () => {
    const r = await call('health');
    expect(r.pepper_set).toBe(true);
    expect(r.db_ok).toBe(true);
    expect(r.tabs_ok).toBe(true);
    expect(r.missing_tabs).toEqual([]);
  });

  it('🔴 بتشتغل حتى لو السر ناقص — وإلا شاشة التشخيص تعمى', async () => {
    const { handleAction } = await import('../src/routes.js');
    const r = await handleAction({ ...env, PEPPER: '' }, { action: 'health' });
    expect(r.pepper_set).toBe(false);
    expect(r.db_ok).toBe(true);
  });
});
