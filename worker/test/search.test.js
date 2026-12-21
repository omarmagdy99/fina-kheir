/** البحث — التطبيع والمقتطف والتصفية بالصلاحيات */
import { describe, it, expect, beforeEach } from 'vitest';
import { freshDb, call, callErr, seedAdmin, seedUser, loginAs } from './helpers.js';
import { normMap, hitOf } from '../src/search.js';
import { normText } from '../src/util.js';

let admin;
beforeEach(async () => { await freshDb(); admin = await seedAdmin(); });

const mk = async (title, date = '2026-08-01') =>
  (await call('createMeeting', { token: admin.token, title, date })).meeting;

describe('normMap — لازم تفضل توأم normText', () => {
  /* 🔴 الاختبار ده هو اللي بيمسك الانحراف: لو حد عدّل normText ونسي normMap،
     المقتطف هيتقص غلط والبحث هيدّي نتايج مختلفة عن اللي على الشاشة. */
  it('بتطلّع نفس نص normText بالظبط', () => {
    const cases = [
      'الأُسْتَاذَة نَجْوَى',
      'مُحَاضَرَة   عن  الإكسيل',
      'ىة ؤئ آإأ',
      '  مسافات    كتير  ',
      'أرقام ٠١٢٣ و ۴۵۶',
      'مَـــدْرَسَة',            // تطويل
      'Mixed English و عربي 42',
      '',
      '   ',
      'ة',
    ];
    for (const c of cases) {
      expect(normMap(c).norm, JSON.stringify(c)).toBe(normText(c));
    }
  });

  it('الخريطة بتشاور على المواضع الأصلية', () => {
    const src = 'الأُسْتَاذَة';
    const nm = normMap(src);
    expect(nm.map).toHaveLength(nm.norm.length);
    for (let i = 0; i < nm.map.length; i++) {
      expect(nm.map[i]).toBeGreaterThanOrEqual(0);
      expect(nm.map[i]).toBeLessThan(src.length);
    }
  });
});

describe('hitOf — المقتطف من النص الأصلي', () => {
  it('🔴 بيرجّع الأصل بتشكيله مش النص المطبّع', () => {
    const src = 'اجتماع الأُسْتَاذَة نَجْوَى مع الأفراد';
    const hit = hitOf(src, normText('الاستاذه'));
    expect(hit).not.toBeNull();
    expect(hit.mark).toBe('الأُسْتَاذَة');       // بتشكيلها زي ما هي
    expect(src).toContain(hit.text.replace(/…/g, ''));
  });

  it('بيحط … على الأطراف المقصوصة', () => {
    const src = 'ا'.repeat(200) + 'كلمة' + 'ب'.repeat(200);
    const hit = hitOf(src, 'كلمه');
    expect(hit.text.startsWith('…')).toBe(true);
    expect(hit.text.endsWith('…')).toBe(true);
  });

  it('بيرجّع null من غير مطابقة', () => {
    expect(hitOf('نص', 'مفيش')).toBeNull();
    expect(hitOf('', 'x')).toBeNull();
  });
});

describe('search', () => {
  it('بيلاقي رغم اختلاف الهمزة والتاء المربوطة والتشكيل', async () => {
    await mk('اجتماع الأُسْتَاذَة نجوى');
    const r = await call('search', { token: admin.token, q: 'الاستاذه' });
    expect(r.meetings).toHaveLength(1);
    expect(r.meetings[0].snippet.mark).toBe('الأُسْتَاذَة');
  });

  it('حرف واحد بيترفض', async () => {
    expect(await callErr('search', { token: admin.token, q: 'ا' })).toBe('SHORT_QUERY');
  });

  it('بيدوّر في البنود (عنوان + نقاش) والتكليفات', async () => {
    const m = await mk('اجتماع');
    await call('upsertItem', {
      token: admin.token, meeting_id: m.id,
      title: 'مراجعة المناهج', discussion: 'اتكلمنا عن الكيمياء' });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تجهيز معمل الكيمياء', assignee_name: 'لجنة' });

    const r = await call('search', { token: admin.token, q: 'الكيمياء' });
    expect(r.items).toHaveLength(1);
    expect(r.assignments).toHaveLength(1);
    expect(r.meetings).toHaveLength(0);
  });

  it('العنوان له أولوية على النقاش في المقتطف', async () => {
    const m = await mk('اجتماع');
    await call('upsertItem', {
      token: admin.token, meeting_id: m.id,
      title: 'بند المناهج', discussion: 'كلام تاني عن المناهج' });
    const r = await call('search', { token: admin.token, q: 'المناهج' });
    expect(r.items[0].snippet.text).toContain('بند');
  });

  it('المدى بيصفّي، ومن غير مدى كل حاجة بتعدّي', async () => {
    await mk('اجتماع يوليو', '2026-07-01');
    await mk('اجتماع أغسطس', '2026-08-01');

    expect((await call('search', { token: admin.token, q: 'اجتماع' })).meetings).toHaveLength(2);
    expect((await call('search', {
      token: admin.token, q: 'اجتماع', from: '2026-08-01' })).meetings).toHaveLength(1);
  });

  it('الترتيب بتاريخ الاجتماع: الأحدث افتراضيًا، و asc للأقدم', async () => {
    await mk('اجتماع ب', '2026-07-01');
    await mk('اجتماع ج', '2026-09-01');
    await mk('اجتماع أ', '2026-05-01');

    const dates = async (sort) =>
      (await call('search', { token: admin.token, q: 'اجتماع', sort })).meetings.map((m) => m.date);

    expect(await dates()).toEqual(['2026-09-01', '2026-07-01', '2026-05-01']);
    expect(await dates('asc')).toEqual(['2026-05-01', '2026-07-01', '2026-09-01']);
  });

  it('تصفية الحالة على التكليفات', async () => {
    const m = await mk('اجتماع');
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تجهيز المعمل', assignee_name: 'لجنة' })).assignment;
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تجهيز القاعة', assignee_name: 'لجنة' });
    await call('setAssignmentStatus', { token: admin.token, id: a.id, status: 'منفذ' });

    expect((await call('search', { token: admin.token, q: 'تجهيز' })).assignments).toHaveLength(2);
    expect((await call('search', {
      token: admin.token, q: 'تجهيز', status: 'منفذ' })).assignments).toHaveLength(1);
  });
});

describe('🔴 التصفية بالصلاحيات — قبل الرد مش في الواجهة', () => {
  it('من غير صلاحية المحاضر: مفيش اجتماعات ولا بنود خالص', async () => {
    const m = await mk('اجتماع الأفراد');
    await call('upsertItem', { token: admin.token, meeting_id: m.id, title: 'بند الأفراد' });

    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001',
      perms: { p_view_minutes: 0, p_edit_minutes: 0, p_view_all_assignments: 0,
        p_edit_assignments: 0, p_export: 0, p_view_leaderboard: 0, p_manage_users: 0 } });

    const r = await call('search', { token: await loginAs('01010000001'), q: 'الأفراد' });
    expect(r.meetings).toEqual([]);
    expect(r.items).toEqual([]);
    expect(r.scope.minutes).toBe(false);
  });

  it('من غير p_view_all_assignments: تكليفاته هو بس', async () => {
    const m = await mk('اجتماع');
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001',
      perms: { p_view_minutes: 1, p_view_all_assignments: 0, p_edit_minutes: 0,
        p_edit_assignments: 0, p_export: 0, p_view_leaderboard: 0, p_manage_users: 0 } });
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });

    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تجهيز بتاعي', assignee_ids: ['u_a'] });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تجهيز بتاع غيري', assignee_ids: ['u_b'] });

    const r = await call('search', { token: await loginAs('01010000001'), q: 'تجهيز' });
    expect(r.assignments).toHaveLength(1);
    expect(r.assignments[0].assignee_id).toBe('u_a');
    expect(r.scope.all_assignments).toBe(false);
  });

  it('صاحب p_edit_minutes بيشوف المحاضر حتى من غير p_view_minutes', async () => {
    await mk('اجتماع الأفراد');
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001',
      perms: { p_view_minutes: 0, p_edit_minutes: 1, p_view_all_assignments: 0,
        p_edit_assignments: 0, p_export: 0, p_view_leaderboard: 0, p_manage_users: 0 } });
    const r = await call('search', { token: await loginAs('01010000001'), q: 'الأفراد' });
    expect(r.meetings).toHaveLength(1);
  });

  it('نتائج البحث عن تكليف قطاع تتضمن sector_leader_name', async () => {
    const leader = await seedUser({ id: 'u_slead', name: 'مسؤول المقطم', phone: '01011110002' });
    const sec = (await call('addSector', {
      token: admin.token, name: 'قطاع المقطم', leader_id: leader.id })).sector;
    const m = await mk('اجتماع المقطم');
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مشروع بيئي في المقطم', sector_ids: [sec.id] });

    const r = await call('search', { token: admin.token, q: 'مشروع بيئي' });
    expect(r.assignments).toHaveLength(1);
    expect(r.assignments[0].sector_leader_name).toBe('مسؤول المقطم');
  });
});
