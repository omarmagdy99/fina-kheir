/** التكليفات والتعليقات — ومعاها حواجز الصلاحيات القايمة على الملكية */
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { freshDb, call, callErr, seedAdmin, seedUser, seedSector, loginAs } from './helpers.js';

let admin;
beforeEach(async () => { await freshDb(); admin = await seedAdmin(); });

const mk = async () =>
  (await call('createMeeting', { token: admin.token, title: 'اجتماع', date: '2026-08-01' })).meeting;

/** فرد بالصلاحيات الأساسية بس */
async function plainTeacher(id, phone, name = 'فرد') {
  await seedUser({
    id, name, phone,
    perms: { p_view_minutes: 0, p_view_all_assignments: 0, p_edit_minutes: 0,
      p_edit_assignments: 0, p_export: 0, p_view_leaderboard: 0, p_manage_users: 0 },
  });
  return { id, token: await loginAs(phone) };
}

describe('إنشاء التكليف', () => {
  it('تكليف لأكتر من فرد = **صف مستقل لكل واحد**', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });
    const m = await mk();

    const r = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'حضّر الاختبار',
      assignee_ids: ['u_a', 'u_b'], deadline: '2026-08-10',
    });

    expect(r.assignments).toHaveLength(2);
    expect(new Set(r.assignments.map((a) => a.id)).size).toBe(2);   // معرّفين مختلفين
    expect(r.assignments.map((a) => a.assignee_id).sort()).toEqual(['u_a', 'u_b']);
    /* نفس النص والموعد ونفس ختم الإنشاء */
    expect(r.assignments[0].text).toBe(r.assignments[1].text);
    expect(r.assignments[0].created_at).toBe(r.assignments[1].created_at);
    /* والاسم بييجي من القاعدة مش من الواجهة */
    expect(r.assignments.map((a) => a.assignee_name).sort()).toEqual(['أحمد', 'بسمة']);
  });

  it('المكرر بيتشال والمجهول بيرفض الطلب كله', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    const m = await mk();

    const r = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_ids: ['u_a', 'u_a'] });
    expect(r.assignments).toHaveLength(1);

    expect(await callErr('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_ids: ['u_a', 'ghost'] }))
      .toBe('NO_USER');
  });

  it('الاسم الحر بيتقبل من غير حساب', async () => {
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_name: 'لجنة الاختبارات' })).assignment;
    expect(a.assignee_kind).toBe('اسم حر');
    expect(a.assignee_id).toBe('');
    expect(a.assignee_name).toBe('لجنة الاختبارات');
  });

  it('البند لازم يكون تابع لنفس الاجتماع', async () => {
    const m1 = await mk();
    const m2 = await mk();
    const it = (await call('upsertItem', { token: admin.token, meeting_id: m2.id, title: 'بند' })).item;
    expect(await callErr('createAssignment', {
      token: admin.token, meeting_id: m1.id, item_id: it.id, text: 't', assignee_name: 'x' }))
      .toBe('BAD_ITEM');
  });

  it('يتضاف على اجتماع مغلق من غير ما المحضر يتفتح', async () => {
    let m = await mk();
    m = (await call('updateMeeting', { token: admin.token, id: m.id, status: 'منعقد' })).meeting;
    await call('closeMeeting', { token: admin.token, id: m.id });
    const { assignment } = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_name: 'x',
    });
    expect(assignment).toMatchObject({ meeting_id: m.id, text: 't', status: 'معلق' });
    const { meeting } = await call('getMeeting', { token: admin.token, id: m.id });
    expect(meeting.status).toBe('مغلق');
  });

  it('الأرشيف بيرفض إضافة وتعديل التكليفات وبيظهر في القائمة', async () => {
    const m = await mk();
    const { assignment } = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'الأصلي', assignee_name: 'x',
    });
    await env.DB.prepare('UPDATE tl_meetings SET archived = 1, status = ? WHERE id = ?')
      .bind('مغلق', m.id).run();

    expect(await callErr('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'جديد', assignee_name: 'x',
    })).toBe('ARCHIVED');
    expect(await callErr('updateAssignment', {
      token: admin.token, id: assignment.id, text: 'تعديل', expected_updated_at: assignment.updated_at,
    })).toBe('ARCHIVED');
    const { assignments } = await call('listAssignments', { token: admin.token });
    expect(assignments).toEqual([
      expect.objectContaining({ id: assignment.id, text: 'الأصلي', meeting_archived: true }),
    ]);
  });
});

describe('تغيير الحالة', () => {
  it('المكلَّف بيقدر ينفّذ تكليفه و done_at بيتحط', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_ids: ['u_a'] })).assignment;

    const r = await call('setAssignmentStatus', { token: t.token, id: a.id, status: 'منفذ' });
    expect(r.assignment.status).toBe('منفذ');
    expect(r.assignment.done_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    /* الرجوع لمعلق بيمسح done_at — ده بند حساب النقط */
    const back = await call('setAssignmentStatus', { token: t.token, id: a.id, status: 'معلق' });
    expect(back.assignment.done_at).toBe('');
  });

  it('🔴 الفرد مايغيّرش حالة تكليف مش بتاعه', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_ids: ['u_b'] })).assignment;

    expect(await callErr('setAssignmentStatus', { token: t.token, id: a.id, status: 'منفذ' }))
      .toBe('FORBIDDEN');
  });

  it('🔴 «ملغي» لصاحب p_edit_assignments بس', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_ids: ['u_a'] })).assignment;

    expect(await callErr('setAssignmentStatus', { token: t.token, id: a.id, status: 'ملغي' }))
      .toBe('FORBIDDEN');
    expect((await call('setAssignmentStatus', { token: admin.token, id: a.id, status: 'ملغي' }))
      .assignment.status).toBe('ملغي');
  });

  it('🔴 شغّالة حتى على اجتماع مغلق — التنفيذ بيحصل بعد الاجتماع', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    let m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_ids: ['u_a'] })).assignment;
    m = (await call('updateMeeting', { token: admin.token, id: m.id, status: 'منعقد' })).meeting;
    await call('closeMeeting', { token: admin.token, id: m.id });

    const r = await call('setAssignmentStatus', { token: t.token, id: a.id, status: 'منفذ' });
    expect(r.assignment.status).toBe('منفذ');

    const { assignment } = await call('updateAssignment', {
      token: admin.token, id: a.id, text: 'تاني', deadline: '2026-08-10',
      expected_updated_at: r.assignment.updated_at,
    });
    expect(assignment).toMatchObject({ text: 'تاني', deadline: '2026-08-10', status: 'منفذ',
      done_at: r.assignment.done_at });
    expect(await callErr('deleteAssignment', { token: admin.token, id: a.id })).toBe('CLOSED');
  });
});

describe('التصفية بالصلاحيات', () => {
  it('🔴 myAssignments بترجّع تكليفاته هو بس', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });
    const m = await mk();
    await call('createAssignment', { token: admin.token, meeting_id: m.id, text: 'بتاعي', assignee_ids: ['u_a'] });
    await call('createAssignment', { token: admin.token, meeting_id: m.id, text: 'بتاع غيري', assignee_ids: ['u_b'] });
    await call('createAssignment', { token: admin.token, meeting_id: m.id, text: 'اسم حر', assignee_name: 'لجنة' });

    const r = await call('myAssignments', { token: t.token });
    expect(r.assignments).toHaveLength(1);
    expect(r.assignments[0].text).toBe('بتاعي');
  });

  it('🔴 listAssignments مقفولة من غير p_view_all_assignments', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    expect(await callErr('listAssignments', { token: t.token })).toBe('FORBIDDEN');
    expect((await call('listAssignments', { token: admin.token })).assignments).toBeDefined();
  });

  it('كشف الأفراد لمحرّر التكليفات اللي ماعندوش صلاحية المحاضر', async () => {
    const perms = { p_view_minutes: 0, p_edit_minutes: 0, p_view_all_assignments: 1, p_manage_users: 0 };
    await seedUser({ id: 'u_edit', name: 'محرّر', phone: '01010000001',
      perms: { ...perms, p_edit_assignments: 1 } });
    await seedUser({ id: 'u_view', name: 'متابع', phone: '01010000002',
      perms: { ...perms, p_edit_assignments: 0 } });
    const editor = await loginAs('01010000001');
    const viewer = await loginAs('01010000002');
    expect((await call('listAssignments', { token: editor })).teachers)
      .toContainEqual({ id: 'u_view', name: 'متابع', active: true });
    await env.DB.prepare('UPDATE tl_users SET reminder_on = 0 WHERE id = ?').bind('u_view').run();
    expect((await call('listAssignments', { token: editor })).teachers)
      .toContainEqual({ id: 'u_view', name: 'متابع', active: false });
    expect((await call('listAssignments', { token: viewer })).teachers).toBeUndefined();
  });

  it('التكليفات بتيجي معاها بيانات الاجتماع والبند', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    const m = await mk();
    const it = (await call('upsertItem', { token: admin.token, meeting_id: m.id, title: 'بند أول' })).item;
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, item_id: it.id, text: 't', assignee_ids: ['u_a'] });

    const a = (await call('myAssignments', { token: t.token })).assignments[0];
    expect(a.meeting_title).toBe('اجتماع');
    expect(a.meeting_date).toBe('2026-08-01');
    expect(a.item_title).toBe('بند أول');
  });
});

describe('التعليقات', () => {
  it('المكلَّف بيعلّق على تكليفه', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_ids: ['u_a'] })).assignment;

    const c = (await call('addComment', { token: t.token, assignment_id: a.id, body: 'اتعمل' })).comment;
    expect(c.author_id).toBe('u_a');
    expect(c.body).toBe('اتعمل');
  });

  it('🔴 مايعلّقش على تكليف مش بتاعه ومش شايفه', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_ids: ['u_b'] })).assignment;
    expect(await callErr('addComment', { token: t.token, assignment_id: a.id, body: 'x' }))
      .toBe('FORBIDDEN');
  });

  it('الحذف لصاحب التعليق أو لصاحب تحرير التكليفات', async () => {
    const t = await plainTeacher('u_a', '01010000001');
    const t2 = await plainTeacher('u_b', '01010000002', 'بسمة');
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_ids: ['u_a'] })).assignment;
    const c = (await call('addComment', { token: t.token, assignment_id: a.id, body: 'x' })).comment;

    expect(await callErr('deleteComment', { token: t2.token, id: c.id })).toBe('FORBIDDEN');
    expect((await call('deleteComment', { token: admin.token, id: c.id })).deleted).toBe(c.id);
  });

  it('التعليق الفاضي والطويل بيترفضوا', async () => {
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_name: 'لجنة' })).assignment;
    expect(await callErr('addComment', { token: admin.token, assignment_id: a.id, body: '   ' }))
      .toBe('NO_BODY');
    expect(await callErr('addComment', {
      token: admin.token, assignment_id: a.id, body: 'x'.repeat(2001) })).toBe('LONG_BODY');
  });

  it('حذف التكليف بيمسح تعليقاته (CASCADE)', async () => {
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_name: 'لجنة' })).assignment;
    await call('addComment', { token: admin.token, assignment_id: a.id, body: 'x' });
    await call('addComment', { token: admin.token, assignment_id: a.id, body: 'y' });

    const r = await call('deleteAssignment', { token: admin.token, id: a.id });
    expect(r.comments).toBe(2);
  });
});

describe('تكليفات القطاعات (إسناد، تعديل، تنفيذ، رؤية)', () => {
  it('إنشاء تكليف لقطاع (مفرد أو جمع أو خليط مع أفراد)', async () => {
    const leader = await plainTeacher('u_l', '01010000010', 'مسؤول الشمال');
    await seedSector({ id: 's_north', name: 'قطاع الشمال', code: 'NORTH', leader_id: leader.id });
    await seedSector({ id: 's_south', name: 'قطاع الجنوب', code: 'SOUTH' });
    const user1 = await plainTeacher('u_1', '01010000011', 'أحمد');
    const m = await mk();

    // 1) إسناد لقطاع واحد عبر sector_id
    const r1 = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تقرير الشمال', sector_id: 's_north',
    });
    expect(r1.assignment.assignee_kind).toBe('قطاع');
    expect(r1.assignment.sector_id).toBe('s_north');
    expect(r1.assignment.assignee_id).toBe('');
    expect(r1.assignment.assignee_name).toBe('قطاع الشمال');
    expect(r1.assignment.sector_leader_name).toBe('مسؤول الشمال');
    expect(r1.assignment.status).toBe('معلق');

    // 2) إسناد خليط: قطاعات + أفراد
    const r2 = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة مشتركة',
      assignee_ids: [user1.id], sector_ids: ['s_north', 's_south'],
    });
    expect(r2.assignments).toHaveLength(3);
    const kinds = r2.assignments.map((a) => a.assignee_kind).sort();
    expect(kinds).toEqual(['فرد', 'قطاع', 'قطاع']);
    const secIds = r2.assignments.filter((a) => a.assignee_kind === 'قطاع').map((a) => a.sector_id).sort();
    expect(secIds).toEqual(['s_north', 's_south']);
    const sNorthAsg = r2.assignments.find((a) => a.sector_id === 's_north');
    const sSouthAsg = r2.assignments.find((a) => a.sector_id === 's_south');
    const u1Asg = r2.assignments.find((a) => a.assignee_id === user1.id);
    expect(sNorthAsg.sector_leader_name).toBe('مسؤول الشمال');
    expect(sSouthAsg.sector_leader_name).toBeNull();
    expect(u1Asg.sector_leader_name).toBeNull();
  });

  it('تعديل اسم مسؤول القطاع ينعكس حياً في التكليفات (join حي)', async () => {
    const leader = await plainTeacher('u_lead1', '01010000088', 'الاسم القديم');
    const sec = (await call('addSector', {
      token: admin.token, name: 'قطاع التجربة', leader_id: leader.id })).sector;
    const m = await mk();
    const created = await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة حية', sector_id: sec.id });
    expect(created.assignment.sector_leader_name).toBe('الاسم القديم');

    // تعديل اسم المستخدم
    await call('updateUser', { token: admin.token, id: leader.id, name: 'الاسم الجديد' });

    // استعراض التكليفات
    const list = await call('listAssignments', { token: admin.token });
    const asg = list.assignments.find((a) => a.id === created.assignment.id);
    expect(asg.sector_leader_name).toBe('الاسم الجديد');
  });

  it('رفض الإسناد لقطاع غير موجود أو غير نشط', async () => {
    await seedSector({ id: 's_archived', name: 'قطاع ملغي', code: 'OLD', is_active: 0 });
    const m = await mk();

    expect(await callErr('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة', sector_id: 'ghost_sec',
    })).toBe('NO_SECTOR');

    expect(await callErr('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة', sector_id: 's_archived',
    })).toBe('INACTIVE');
  });

  it('تعديل التكليف والتبديل بين قطاع وفرد واسم حر مع سلامة قيود الجدول', async () => {
    const leader = await plainTeacher('u_l', '01010000010', 'مسؤول');
    await seedSector({ id: 's_north', name: 'قطاع الشمال', code: 'NORTH', leader_id: leader.id });
    const u = await plainTeacher('u_indiv', '01010000012', 'فرد');
    const m = await mk();

    // يبدأ فرد
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'الأصل', assignee_ids: [u.id],
    })).assignment;
    expect(a.assignee_kind).toBe('فرد');
    expect(a.assignee_id).toBe(u.id);

    // يتحول لقطاع
    const up1 = (await call('updateAssignment', {
      token: admin.token, id: a.id, sector_id: 's_north',
    })).assignment;
    expect(up1.assignee_kind).toBe('قطاع');
    expect(up1.sector_id).toBe('s_north');
    expect(up1.assignee_id).toBe('');
    expect(up1.assignee_name).toBe('قطاع الشمال');

    // يتحول لاسم حر
    const up2 = (await call('updateAssignment', {
      token: admin.token, id: a.id, assignee_name: 'جهة خارجية',
    })).assignment;
    expect(up2.assignee_kind).toBe('اسم حر');
    expect(up2.sector_id).toBe('');
    expect(up2.assignee_id).toBe('');
    expect(up2.assignee_name).toBe('جهة خارجية');

    // يرجع فرد تاني
    const up3 = (await call('updateAssignment', {
      token: admin.token, id: a.id, assignee_id: u.id,
    })).assignment;
    expect(up3.assignee_kind).toBe('فرد');
    expect(up3.assignee_id).toBe(u.id);
    expect(up3.sector_id).toBe('');
    expect(up3.assignee_name).toBe('فرد');
  });

  it('تغيير اسم الفرد أو القطاع بيتنقل لتكليفاتهم القديمة وتعليقاتهم', async () => {
    const u = await plainTeacher('u_rn', '01010000020', 'احمد');
    await seedSector({ id: 's_rn', name: 'شرق', code: 'E' });

    const m = await mk();
    const a1 = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'للفرد', assignee_id: u.id,
    })).assignment;
    const a2 = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'للقطاع', sector_id: 's_rn',
    })).assignment;
    await call('addComment', { token: u.token, assignment_id: a1.id, body: 'تمام' });

    await call('updateUser', { token: admin.token, id: u.id, name: 'الشيخ احمد' });
    const sec = (await call('listSectors', { token: admin.token })).sectors.find((x) => x.id === 's_rn');
    await call('updateSector', {
      token: admin.token, id: 's_rn', name: 'شرق أ', expected_updated_at: sec.updated_at,
    });

    const { assignments, comments } = await call('listAssignments', { token: admin.token });
    expect(assignments.find((x) => x.id === a1.id).assignee_name).toBe('الشيخ احمد');
    expect(assignments.find((x) => x.id === a2.id).assignee_name).toBe('شرق أ');
    expect(comments.find((c) => c.assignment_id === a1.id).author_name).toBe('الشيخ احمد');
  });

  it('تغيير حالة تكليف القطاع: مسؤول القطاع مسموح له، عضو عادي أو مسؤول قطاع تاني ممنوع', async () => {
    const leader = await plainTeacher('u_l', '01010000010', 'مسؤول الشمال');
    const member = await plainTeacher('u_m', '01010000011', 'عضو الشمال');
    const otherLeader = await plainTeacher('u_o', '01010000012', 'مسؤول الجنوب');

    await seedSector({ id: 's_north', name: 'قطاع الشمال', code: 'NORTH', leader_id: leader.id });
    await seedSector({ id: 's_south', name: 'قطاع الجنوب', code: 'SOUTH', leader_id: otherLeader.id });
    await call('updateUser', { token: admin.token, id: member.id, sector_id: 's_north' });

    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة قطاع الشمال', sector_id: 's_north',
    })).assignment;

    // مسؤول القطاع يقدر يغير الحالة لمنفذ ويرجعها لمعلق
    const s1 = await call('setAssignmentStatus', {
      token: leader.token, id: a.id, status: 'منفذ',
    });
    expect(s1.assignment.status).toBe('منفذ');

    const s2 = await call('setAssignmentStatus', {
      token: leader.token, id: a.id, status: 'معلق',
    });
    expect(s2.assignment.status).toBe('معلق');

    // عضو القطاع العادي ممنوع FORBIDDEN
    expect(await callErr('setAssignmentStatus', {
      token: member.token, id: a.id, status: 'منفذ',
    })).toBe('FORBIDDEN');

    // مسؤول قطاع آخر ممنوع FORBIDDEN
    expect(await callErr('setAssignmentStatus', {
      token: otherLeader.token, id: a.id, status: 'منفذ',
    })).toBe('FORBIDDEN');

    // مسؤول القطاع نفسه ممنوع يلغي التكليف (ملغي مقتصرة على p_edit_assignments)
    expect(await callErr('setAssignmentStatus', {
      token: leader.token, id: a.id, status: 'ملغي',
    })).toBe('FORBIDDEN');

    // صاحب p_edit_assignments (الأدمن) يقدر يلغيه
    const sAdmin = await call('setAssignmentStatus', {
      token: admin.token, id: a.id, status: 'ملغي',
    });
    expect(sAdmin.assignment.status).toBe('ملغي');
  });

  it('قطاع بدون مسؤول لا يستطيع أحد تغيير حالته سوى صاحب p_edit_assignments', async () => {
    await seedSector({ id: 's_orphan', name: 'قطاع بلا مسؤول', code: 'ORPHAN' });
    const anyUser = await plainTeacher('u_any', '01010000015', 'أي حد');
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة بلا قائد', sector_id: 's_orphan',
    })).assignment;

    expect(await callErr('setAssignmentStatus', {
      token: anyUser.token, id: a.id, status: 'منفذ',
    })).toBe('FORBIDDEN');

    const ok = await call('setAssignmentStatus', {
      token: admin.token, id: a.id, status: 'منفذ',
    });
    expect(ok.assignment.status).toBe('منفذ');
  });

  it('myAssignments يجمع تكليفات الفرد وتكليفات القطاعات التي يقودها فقط ويميّزها', async () => {
    const leader = await plainTeacher('u_l', '01010000010', 'مسؤول الشمال');
    const member = await plainTeacher('u_m', '01010000011', 'عضو الشمال');
    await seedSector({ id: 's_north', name: 'قطاع الشمال', code: 'NORTH', leader_id: leader.id });
    await call('updateUser', { token: admin.token, id: member.id, sector_id: 's_north' });

    const m = await mk();
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تكليفي الشخصي', assignee_ids: [leader.id],
    });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تكليف قطاعي', sector_id: 's_north',
    });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تكليف العضو', assignee_ids: [member.id],
    });

    // المسؤول يطلب myAssignments -> يشوف الشخصي + قطاعه
    const rLead = await call('myAssignments', { token: leader.token });
    expect(rLead.assignments).toHaveLength(2);
    const kinds = rLead.assignments.map((a) => a.assignee_kind).sort();
    expect(kinds).toEqual(['فرد', 'قطاع']);
    const secAsg = rLead.assignments.find((a) => a.assignee_kind === 'قطاع');
    expect(secAsg.sector_id).toBe('s_north');
    expect(secAsg.assignee_name).toBe('قطاع الشمال');

    // العضو يطلب myAssignments -> يشوف الشخصي بس ومش هيشوف تكليف القطاع
    const rMember = await call('myAssignments', { token: member.token });
    expect(rMember.assignments).toHaveLength(1);
    expect(rMember.assignments[0].text).toBe('تكليف العضو');
  });

  it('التعليقات على تكليف القطاع: القائد يعلّق والعضو العادي ممنوع', async () => {
    const leader = await plainTeacher('u_l', '01010000010', 'مسؤول الشمال');
    const member = await plainTeacher('u_m', '01010000011', 'عضو الشمال');
    await seedSector({ id: 's_north', name: 'قطاع الشمال', code: 'NORTH', leader_id: leader.id });
    await call('updateUser', { token: admin.token, id: member.id, sector_id: 's_north' });

    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة الشمال', sector_id: 's_north',
    })).assignment;

    // القائد يضيف تعليق بنجاح
    const c = (await call('addComment', {
      token: leader.token, assignment_id: a.id, body: 'جاري التنسيق مع أعضاء القطاع',
    })).comment;
    expect(c.author_id).toBe(leader.id);

    // عضو القطاع العادي ممنوع من التعليق
    expect(await callErr('addComment', {
      token: member.token, assignment_id: a.id, body: 'تعليق عضو',
    })).toBe('FORBIDDEN');
  });

  it('الأمان: listAssignments محمي بالصلاحية و search لا يسرب تكليفات قطاعات أخرى', async () => {
    const leaderNorth = await plainTeacher('u_ln', '01010000021', 'قائد الشمال');
    const leaderSouth = await plainTeacher('u_ls', '01010000022', 'قائد الجنوب');
    await seedSector({ id: 's_north', name: 'قطاع الشمال', code: 'NORTH', leader_id: leaderNorth.id });
    await seedSector({ id: 's_south', name: 'قطاع الجنوب', code: 'SOUTH', leader_id: leaderSouth.id });

    const m = await mk();
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'متابعة تجهيزات الشمال', sector_id: 's_north',
    });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'متابعة تجهيزات الجنوب', sector_id: 's_south',
    });

    // مستخدم عادي بدون p_view_all_assignments يطلب listAssignments -> مرفوض
    expect(await callErr('listAssignments', { token: leaderNorth.token })).toBe('FORBIDDEN');

    // بحث لقائد الشمال: يلاقي تكليف الشمال ولا يتسرب له الجنوب
    const sNorth = await call('search', { token: leaderNorth.token, q: 'متابعة' });
    expect(sNorth.assignments).toHaveLength(1);
    expect(sNorth.assignments[0].sector_id).toBe('s_north');
    expect(sNorth.assignments[0].assignee_kind).toBe('قطاع');

    // بحث لقائد الجنوب: يلاقي الجنوب بس
    const sSouth = await call('search', { token: leaderSouth.token, q: 'متابعة' });
    expect(sSouth.assignments).toHaveLength(1);
    expect(sSouth.assignments[0].sector_id).toBe('s_south');
  });
});


describe('تنفيذ بتاريخ سابق (done_on) + اعتماد المدير', () => {
  async function lateAsg(userId) {
    const m = await mk();
    return (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تكليف فات ميعاده',
      assignee_id: userId, deadline: '2026-08-10',
    })).assignment;
  }
  const pointsOf = async (id) =>
    (await call('leaderboard', { token: admin.token, mode: 'تنفيذ' })).rows.find((r) => r.user_id === id);

  it('المدير بيكتب تاريخ التنفيذ على طول — والنقط «في الميعاد»', async () => {
    const t = await plainTeacher('u_t', '01010000009');
    const a = await lateAsg(t.id);
    const r = await call('setAssignmentStatus', {
      token: admin.token, id: a.id, status: 'منفذ', done_on: '2026-08-09' });
    expect(r.assignment.done_at.slice(0, 10)).toBe('2026-08-09');
    expect(r.assignment.done_claim).toBe('');
    const p = await pointsOf(t.id);
    expect(p.ontime).toBe(1);
    expect(p.late).toBe(0);
  });

  it('🔴 الفرد: بيتسجّل متأخر لحد الاعتماد — وبعد الاعتماد بيبقى في الميعاد', async () => {
    const t = await plainTeacher('u_t', '01010000009');
    const a = await lateAsg(t.id);
    const r = await call('setAssignmentStatus', {
      token: t.token, id: a.id, status: 'منفذ', done_on: '2026-08-09' });
    expect(r.assignment.status).toBe('منفذ');
    expect(r.assignment.done_claim).toBe('2026-08-09');
    expect(r.assignment.done_claim_by).toBe(t.id);
    expect(r.assignment.done_at.slice(0, 10)).not.toBe('2026-08-09');   // تاريخ التسجيل
    expect((await pointsOf(t.id)).late).toBe(1);

    /* الفرد مايعتمدش لنفسه */
    expect(await callErr('reviewDoneClaim', { token: t.token, id: a.id, approve: true }))
      .toBe('FORBIDDEN');

    const ok = await call('reviewDoneClaim', { token: admin.token, id: a.id, approve: true });
    expect(ok.assignment.done_at.slice(0, 10)).toBe('2026-08-09');
    expect(ok.assignment.done_claim).toBe('');
    const p = await pointsOf(t.id);
    expect(p.ontime).toBe(1);
    expect(p.late).toBe(0);

    /* سجل مرئي في التعليقات: الطلب ثم الاعتماد */
    const mine = await call('myAssignments', { token: t.token });
    const bodies = mine.comments.filter((c) => c.assignment_id === a.id).map((c) => c.body);
    expect(bodies.some((b) => b.includes('طلب اعتماد'))).toBe(true);
    expect(bodies.some((b) => b.includes('اتعمد'))).toBe(true);
  });

  it('الرفض بيمسح الطلب ويسيب تاريخ التسجيل', async () => {
    const t = await plainTeacher('u_t', '01010000009');
    const a = await lateAsg(t.id);
    const before = (await call('setAssignmentStatus', {
      token: t.token, id: a.id, status: 'منفذ', done_on: '2026-08-09' })).assignment;
    const r = await call('reviewDoneClaim', { token: admin.token, id: a.id, approve: false });
    expect(r.assignment.done_claim).toBe('');
    expect(r.assignment.done_at).toBe(before.done_at);
    expect(await callErr('reviewDoneClaim', { token: admin.token, id: a.id, approve: true }))
      .toBe('NO_CLAIM');
  });

  it('الرجوع لـ«معلق» بيمسح الطلب، والتاريخ في المستقبل مرفوض', async () => {
    const t = await plainTeacher('u_t', '01010000009');
    const a = await lateAsg(t.id);
    await call('setAssignmentStatus', { token: t.token, id: a.id, status: 'منفذ', done_on: '2026-08-09' });
    const back = await call('setAssignmentStatus', { token: t.token, id: a.id, status: 'معلق' });
    expect(back.assignment.done_claim).toBe('');
    expect(await callErr('setAssignmentStatus', {
      token: t.token, id: a.id, status: 'منفذ', done_on: '2999-01-01' })).toBe('FUTURE_DATE');
    expect(await callErr('setAssignmentStatus', {
      token: t.token, id: a.id, status: 'معلق', done_on: '2026-08-09' })).toBe('BAD_DONE_ON');
  });

  it('فرد تاني مايقدرش يطلب على تكليف مش بتاعه', async () => {
    const t = await plainTeacher('u_t', '01010000009');
    const o = await plainTeacher('u_o', '01010000008');
    const a = await lateAsg(t.id);
    expect(await callErr('setAssignmentStatus', {
      token: o.token, id: a.id, status: 'منفذ', done_on: '2026-08-09' })).toBe('FORBIDDEN');
  });
});
