/**
 * اختبارات القطاعات — الكيان وعملياته الخمسة، وربط الأفراد بالقطاعات
 * =============================================================================
 * التحقق من:
 *   • صلاحيات العمليات (listSectors مفتوحة للجميع، وباقي العمليات تتطلب p_manage_users).
 *   • منع التكرار (DUP_NAME للاسم و DUP_CODE للكود).
 *   • مسؤول القطاع (leader_id) واشتراط كونه مستخدماً مفعّلاً، وإمكانية تفريغه.
 *   • الحساب التلقائي لـ leader_name و member_count في الاستعراض.
 *   • القفل التفاؤلي (CONFLICT) على التعديل والتفعيل.
 *   • إعادة الترتيب ومطابقة المعرّفات.
 *   • تعيين sector_id للمستخدم في addUser و updateUser وظهوره في listUsers.
 * =============================================================================
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { freshDb, call, callErr, seedAdmin, seedTeacher, seedUser, seedSector, loginAs } from './helpers.js';

let admin;
let teacher;

beforeEach(async () => {
  await freshDb();
  admin = await seedAdmin();
  teacher = await seedTeacher();
});

describe('listSectors', () => {
  it('مفتوحة لأي مستخدم مسجّل بدون الحاجة لصلاحية إدارة المستخدمين', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع المعادي', order: 1, active: 1 });
    const r = await call('listSectors', { token: teacher.token });
    expect(r.sectors).toHaveLength(1);
    expect(r.sectors[0].name).toBe('قطاع المعادي');
  });

  it('ترجع القطاعات النشطة افتراضياً، وترجع الموقوفة مع include_inactive', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع نشط', order: 1, active: 1 });
    await seedSector({ id: 'sec_2', name: 'قطاع موقوف', order: 2, active: 0 });

    const activeOnly = await call('listSectors', { token: teacher.token });
    expect(activeOnly.sectors).toHaveLength(1);
    expect(activeOnly.sectors[0].id).toBe('sec_1');

    const all = await call('listSectors', { token: teacher.token, include_inactive: true });
    expect(all.sectors).toHaveLength(2);
    expect(all.sectors.map((s) => s.id).sort()).toEqual(['sec_1', 'sec_2']);
  });

  it('ترجع الحقول المطلوبة كاملة وتشتق leader_name و member_count', async () => {
    const leader = await seedUser({ id: 'usr_lead', name: 'مسؤول القطاع', phone: '01011112233' });
    await seedSector({ id: 'sec_1', name: 'قطاع حلوان', code: 'HLW', order: 1, active: 1, leader_id: leader.id });

    // إضافة فردين للقطاع
    await seedUser({ id: 'usr_m1', name: 'عضو 1', phone: '01011112234', sector_id: 'sec_1' });
    await seedUser({ id: 'usr_m2', name: 'عضو 2', phone: '01011112235', sector_id: 'sec_1' });

    const r = await call('listSectors', { token: teacher.token });
    expect(r.sectors).toHaveLength(1);
    const sec = r.sectors[0];

    expect(sec.id).toBe('sec_1');
    expect(sec.name).toBe('قطاع حلوان');
    expect(sec.code).toBe('HLW');
    expect(sec.order).toBe(1);
    expect(sec.active).toBe(true);
    expect(sec.leader_id).toBe('usr_lead');
    expect(sec.leader_name).toBe('مسؤول القطاع');
    expect(sec.member_count).toBe(2);
    expect(sec.created_at).toBeTruthy();
    expect(sec.updated_at).toBeTruthy();
  });
});

describe('addSector', () => {
  it('🔴 مقفولة من غير صلاحية p_manage_users', async () => {
    expect(await callErr('addSector', { token: teacher.token, name: 'قطاع جديد' }))
      .toBe('FORBIDDEN');
  });

  it('تضيف قطاعاً جديداً بالاسم والكود والمسؤول وبترتيب تسلسلي', async () => {
    const leader = await seedUser({ id: 'usr_l1', name: 'مسؤول 1', phone: '01019998877' });
    const r = await call('addSector', {
      token: admin.token,
      name: '  قطاع مصر القديمة  ',
      code: '  MQ  ',
      leader_id: leader.id,
    });

    expect(r.sector.id).toMatch(/^sec_/);
    expect(r.sector.name).toBe('قطاع مصر القديمة');
    expect(r.sector.code).toBe('MQ');
    expect(r.sector.leader_id).toBe('usr_l1');
    expect(r.sector.leader_name).toBe('مسؤول 1');
    expect(r.sector.active).toBe(true);
    expect(r.sector.order).toBe(1);
    expect(r.sector.member_count).toBe(0);

    // قطاع ثانٍ يحصل على order = 2
    const r2 = await call('addSector', { token: admin.token, name: 'قطاع الوايلي' });
    expect(r2.sector.order).toBe(2);
    expect(r2.sector.code).toBeNull();
    expect(r2.sector.leader_id).toBeNull();
    expect(r2.sector.leader_name).toBeNull();
  });

  it('الاسم إجباري ويرفض الفاضي', async () => {
    expect(await callErr('addSector', { token: admin.token, name: '   ' })).toBe('NO_NAME');
    expect(await callErr('addSector', { token: admin.token })).toBe('NO_NAME');
  });

  it('🔴 يمنع تكرار الاسم بكود DUP_NAME', async () => {
    await call('addSector', { token: admin.token, name: 'قطاع النزهة' });
    expect(await callErr('addSector', { token: admin.token, name: 'قطاع النزهة' }))
      .toBe('DUP_NAME');
  });

  it('🔴 يمنع تكرار الكود بكود DUP_CODE', async () => {
    await call('addSector', { token: admin.token, name: 'قطاع 1', code: 'SEC1' });
    expect(await callErr('addSector', { token: admin.token, name: 'قطاع 2', code: 'SEC1' }))
      .toBe('DUP_CODE');
  });

  it('مسؤول القطاع يجب أن يكون مستخدماً موجوداً ومفعّلاً', async () => {
    expect(await callErr('addSector', { token: admin.token, name: 'قطاع', leader_id: 'usr_ghost' }))
      .toBe('NO_USER');

    const inact = await seedUser({ id: 'usr_inact', name: 'موقوف', phone: '01019998811', active: 0 });
    expect(await callErr('addSector', { token: admin.token, name: 'قطاع', leader_id: inact.id }))
      .toBe('INACTIVE');
  });
});

describe('updateSector', () => {
  it('🔴 مقفولة من غير p_manage_users', async () => {
    const s = await seedSector({ id: 'sec_1', name: 'قطاع' });
    expect(await callErr('updateSector', { token: teacher.token, id: s.id, name: 'تعديل' }))
      .toBe('FORBIDDEN');
  });

  it('تعديل الاسم والكود ومسؤول القطاع', async () => {
    const leader = await seedUser({ id: 'usr_l2', name: 'مسؤول جديد', phone: '01018887766' });
    const s = await seedSector({ id: 'sec_1', name: 'اسم قديم', code: 'OLD' });

    const r = await call('updateSector', {
      token: admin.token,
      id: s.id,
      name: 'اسم جديد',
      code: 'NEW',
      leader_id: leader.id,
    });

    expect(r.sector.name).toBe('اسم جديد');
    expect(r.sector.code).toBe('NEW');
    expect(r.sector.leader_id).toBe('usr_l2');
    expect(r.sector.leader_name).toBe('مسؤول جديد');
  });

  it('🔴 تفريغ المسؤول صراحة عند تمرير leader_id: null', async () => {
    const leader = await seedUser({ id: 'usr_l3', name: 'مسؤول', phone: '01017776655' });
    const s = await seedSector({ id: 'sec_1', name: 'قطاع', leader_id: leader.id });

    const r = await call('updateSector', {
      token: admin.token,
      id: s.id,
      leader_id: null,
    });

    expect(r.sector.leader_id).toBeNull();
    expect(r.sector.leader_name).toBeNull();
  });

  it('القفل التفاؤلي CONFLICT عند تعارض expected_updated_at', async () => {
    const s = await seedSector({ id: 'sec_1', name: 'قطاع', created_at: '2026-01-01T00:00:00.000Z' });
    expect(await callErr('updateSector', {
      token: admin.token,
      id: s.id,
      name: 'جديد',
      expected_updated_at: '2025-01-01T00:00:00.000Z',
    })).toBe('CONFLICT');
  });

  it('يرفض تكرار الاسم والكود مع قطاع آخر', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع أ', code: 'A' });
    const s2 = await seedSector({ id: 'sec_2', name: 'قطاع ب', code: 'B' });

    expect(await callErr('updateSector', { token: admin.token, id: s2.id, name: 'قطاع أ' }))
      .toBe('DUP_NAME');
    expect(await callErr('updateSector', { token: admin.token, id: s2.id, code: 'A' }))
      .toBe('DUP_CODE');
  });
});

describe('setSectorActive', () => {
  it('🔴 مقفولة من غير p_manage_users', async () => {
    const s = await seedSector({ id: 'sec_1', name: 'قطاع' });
    expect(await callErr('setSectorActive', { token: teacher.token, id: s.id, active: 0 }))
      .toBe('FORBIDDEN');
  });

  it('إيقاف تفعيل القطاع وإعادة تفعيله', async () => {
    const s = await seedSector({ id: 'sec_1', name: 'قطاع', active: 1 });

    const off = await call('setSectorActive', { token: admin.token, id: s.id, active: false });
    expect(off.sector.active).toBe(false);

    const on = await call('setSectorActive', { token: admin.token, id: s.id, active: true });
    expect(on.sector.active).toBe(true);
  });

  it('القفل التفاؤلي CONFLICT عند تعارض expected_updated_at', async () => {
    const s = await seedSector({ id: 'sec_1', name: 'قطاع', created_at: '2026-01-01T00:00:00.000Z' });
    expect(await callErr('setSectorActive', {
      token: admin.token,
      id: s.id,
      active: false,
      expected_updated_at: '2020-01-01T00:00:00.000Z',
    })).toBe('CONFLICT');
  });
});

describe('reorderSectors', () => {
  it('🔴 مقفولة من غير p_manage_users', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع 1' });
    expect(await callErr('reorderSectors', { token: teacher.token, ids: ['sec_1'] }))
      .toBe('FORBIDDEN');
  });

  it('إعادة ترتيب القطاعات بنجاح وتحديث حقل order', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع 1', order: 1 });
    await seedSector({ id: 'sec_2', name: 'قطاع 2', order: 2 });
    await seedSector({ id: 'sec_3', name: 'قطاع 3', order: 3 });

    const r = await call('reorderSectors', { token: admin.token, ids: ['sec_3', 'sec_1', 'sec_2'] });
    expect(r.ordered).toBe(3);

    const list = await call('listSectors', { token: teacher.token });
    expect(list.sectors.map((s) => s.id)).toEqual(['sec_3', 'sec_1', 'sec_2']);
    expect(list.sectors.map((s) => s.order)).toEqual([1, 2, 3]);
  });

  it('يرفض الترتيب الناقص أو المكرر أو غير المطابق', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع 1' });
    await seedSector({ id: 'sec_2', name: 'قطاع 2' });

    expect(await callErr('reorderSectors', { token: admin.token, ids: ['sec_1'] }))
      .toBe('STALE_ORDER');
    expect(await callErr('reorderSectors', { token: admin.token, ids: ['sec_1', 'sec_ghost'] }))
      .toBe('BAD_ORDER');
    expect(await callErr('reorderSectors', { token: admin.token, ids: 'not_array' }))
      .toBe('BAD_ORDER');
  });
});

describe('انتماء الأفراد للقطاعات (addUser, updateUser, listUsers)', () => {
  it('addUser تقبل sector_id اختياري وتتحقق من وجوده في القاعدة', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع الزيتون' });

    const r = await call('addUser', {
      token: admin.token,
      name: 'فرد القطاع',
      phone: '01015554433',
      password: 'temp123password',
      sector_id: 'sec_1',
    });

    expect(r.user.sector_id).toBe('sec_1');

    // التحقق من ظهوره في listUsers
    const list = await call('listUsers', { token: admin.token });
    const u = list.users.find((x) => x.id === r.user.id);
    expect(u.sector_id).toBe('sec_1');

    // قطاع غير موجود يرفض بـ NO_SECTOR
    expect(await callErr('addUser', {
      token: admin.token,
      name: 'فرد آخر',
      phone: '01015554434',
      password: 'temp123password',
      sector_id: 'sec_ghost',
    })).toBe('NO_SECTOR');
  });

  it('updateUser تعدل sector_id وتسمح بتفريغه صراحة بـ null', async () => {
    await seedSector({ id: 'sec_1', name: 'قطاع 1' });
    await seedSector({ id: 'sec_2', name: 'قطاع 2' });

    const u = (await call('addUser', {
      token: admin.token,
      name: 'فرد للتعديل',
      phone: '01016665544',
      password: 'temp123password',
      sector_id: 'sec_1',
    })).user;

    // نقل لقطاع 2
    const moved = await call('updateUser', { token: admin.token, id: u.id, sector_id: 'sec_2' });
    expect(moved.user.sector_id).toBe('sec_2');

    // تفريغ القطاع صراحة
    const cleared = await call('updateUser', { token: admin.token, id: u.id, sector_id: null });
    expect(cleared.user.sector_id).toBeNull();

    // قطاع غير موجود يرفض بـ NO_SECTOR
    expect(await callErr('updateUser', { token: admin.token, id: u.id, sector_id: 'sec_ghost' }))
      .toBe('NO_SECTOR');
  });
});
