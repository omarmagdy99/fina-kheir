/** الاجتماعات والبنود والحضور — ومعاها إثبات إن قيود القاعدة شغّالة فعلًا */
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { freshDb, call, callErr, seedAdmin, seedUser } from './helpers.js';

let admin;
beforeEach(async () => { await freshDb(); admin = await seedAdmin(); });

const mk = async (over = {}) =>
  (await call('createMeeting', { token: admin.token, title: 'اجتماع أغسطس', date: '2026-08-01', ...over })).meeting;

describe('دورة حياة الاجتماع', () => {
  it('بيتعمل مسودة وبيتنقل منعقد وبعدين مغلق', async () => {
    let m = await mk();
    expect(m.status).toBe('مسودة');

    m = (await call('updateMeeting', {
      token: admin.token, id: m.id, status: 'منعقد',
      expected_updated_at: m.updated_at })).meeting;
    expect(m.status).toBe('منعقد');

    m = (await call('closeMeeting', {
      token: admin.token, id: m.id, expected_updated_at: m.updated_at })).meeting;
    expect(m.status).toBe('مغلق');
  });

  it('المسودة مايصحّش تتقفل', async () => {
    const m = await mk();
    expect(await callErr('closeMeeting', { token: admin.token, id: m.id })).toBe('NOT_HELD');
  });

  it('المغلق مقفول — والاستثناء الوحيد إعادة الفتح', async () => {
    let m = await mk();
    m = (await call('updateMeeting', { token: admin.token, id: m.id, status: 'منعقد' })).meeting;
    m = (await call('closeMeeting', { token: admin.token, id: m.id })).meeting;

    expect(await callErr('updateMeeting', { token: admin.token, id: m.id, title: 'تاني' }))
      .toBe('CLOSED');
    expect(await callErr('deleteMeeting', { token: admin.token, id: m.id })).toBe('CLOSED');

    /* إعادة الفتح مسموحة */
    m = (await call('updateMeeting', { token: admin.token, id: m.id, status: 'منعقد' })).meeting;
    expect(m.status).toBe('منعقد');
  });

  it('«مغلق» عن طريق updateMeeting بيترفض — الإقفال ليه زرار لوحده', async () => {
    const m = await mk();
    expect(await callErr('updateMeeting', { token: admin.token, id: m.id, status: 'مغلق' }))
      .toBe('BAD_STATUS');
  });

  it('القفل التفاؤلي بيرمي CONFLICT', async () => {
    const m = await mk();
    await call('updateMeeting', { token: admin.token, id: m.id, title: 'الأول' });
    expect(await callErr('updateMeeting', {
      token: admin.token, id: m.id, title: 'التاني',
      expected_updated_at: m.updated_at })).toBe('CONFLICT');
  });

  it('التاريخ الغلط بيترفض', async () => {
    expect(await callErr('createMeeting', { token: admin.token, title: 'x', date: 'مش تاريخ' }))
      .toBe('BAD_DATE');
  });
});

describe('البنود', () => {
  it('الترتيب بيتولّد تصاعديًا', async () => {
    const m = await mk();
    for (const t of ['بند أ', 'بند ب', 'بند ج']) {
      await call('upsertItem', { token: admin.token, meeting_id: m.id, title: t });
    }
    const full = await call('getMeeting', { token: admin.token, id: m.id });
    expect(full.items.map((i) => i.order)).toEqual([1, 2, 3]);
    expect(full.items.map((i) => i.title)).toEqual(['بند أ', 'بند ب', 'بند ج']);
  });

  it('reorderItems بيعيد الترتيب', async () => {
    const m = await mk();
    const ids = [];
    for (const t of ['أ', 'ب', 'ج']) {
      ids.push((await call('upsertItem', { token: admin.token, meeting_id: m.id, title: t })).item.id);
    }
    await call('reorderItems', { token: admin.token, meeting_id: m.id, ids: [ids[2], ids[0], ids[1]] });
    const full = await call('getMeeting', { token: admin.token, id: m.id });
    expect(full.items.map((i) => i.title)).toEqual(['ج', 'أ', 'ب']);
  });

  it('reorderItems بعدد ناقص بيرمي STALE_ORDER', async () => {
    const m = await mk();
    const a = (await call('upsertItem', { token: admin.token, meeting_id: m.id, title: 'أ' })).item;
    await call('upsertItem', { token: admin.token, meeting_id: m.id, title: 'ب' });
    expect(await callErr('reorderItems', { token: admin.token, meeting_id: m.id, ids: [a.id] }))
      .toBe('STALE_ORDER');
  });

  /* 🔴 السلوك ده مقصود ومكتوب في الخطة: حذف البند مايحذفش شغل الناس */
  it('حذف البند بيفضّي item_id ومابيحذفش التكليفات', async () => {
    const m = await mk();
    const it = (await call('upsertItem', { token: admin.token, meeting_id: m.id, title: 'بند' })).item;
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, item_id: it.id,
      text: 'تكليف', assignee_name: 'لجنة' })).assignment;

    const r = await call('deleteItem', { token: admin.token, id: it.id });
    expect(r.freed_assignments).toBe(1);

    const full = await call('getMeeting', { token: admin.token, id: m.id });
    expect(full.items).toHaveLength(0);
    expect(full.assignments).toHaveLength(1);
    expect(full.assignments[0].id).toBe(a.id);
    expect(full.assignments[0].item_id).toBe('');    // بقى تكليف عام
  });
});

describe('الحضور', () => {
  it('بيتخزّن ويرجع بترتيبه مع الأسماء', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });
    await seedUser({ id: 'u_c', name: 'جمال', phone: '01010000003' });
    const m = await mk();

    const r = await call('setAttendance', {
      token: admin.token, id: m.id,
      attendees: [{ u: 'u_c', r: 0 }, { u: 'u_b', r: 2 }, { u: 'u_a', r: 1 }],
    });

    /* المرتَّبون الأول بترتيبهم، واللي r:0 في الآخر */
    expect(r.meeting.attendees.map((a) => [a.u, a.r]))
      .toEqual([['u_a', 1], ['u_b', 2], ['u_c', 0]]);
    expect(r.meeting.attendees[0].name).toBe('أحمد');
    expect(r.meeting.attendees_count).toBe(3);
  });

  it('المجهول والمكرر بيتشالوا بهدوء', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    const m = await mk();
    const r = await call('setAttendance', {
      token: admin.token, id: m.id,
      attendees: [{ u: 'u_a', r: 1 }, { u: 'u_a', r: 2 }, { u: 'ghost', r: 3 }],
    });
    expect(r.meeting.attendees).toHaveLength(1);
    expect(r.meeting.attendees[0].r).toBe(1);
  });

  it('الاستبدال كامل — القديم بيتشال', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await seedUser({ id: 'u_b', name: 'بسمة', phone: '01010000002' });
    const m = await mk();
    await call('setAttendance', { token: admin.token, id: m.id, attendees: [{ u: 'u_a', r: 1 }, { u: 'u_b', r: 2 }] });
    const r = await call('setAttendance', { token: admin.token, id: m.id, attendees: [{ u: 'u_b', r: 1 }] });
    expect(r.meeting.attendees.map((a) => a.u)).toEqual(['u_b']);
  });

  it('مقفول على الاجتماع المغلق', async () => {
    let m = await mk();
    m = (await call('updateMeeting', { token: admin.token, id: m.id, status: 'منعقد' })).meeting;
    m = (await call('closeMeeting', { token: admin.token, id: m.id })).meeting;
    expect(await callErr('setAttendance', { token: admin.token, id: m.id, attendees: [] }))
      .toBe('CLOSED');
  });
});

describe('المؤشران', () => {
  it('التغطية والتنفيذ بيتحسبوا لحظيًا', async () => {
    const m = await mk();
    const i1 = (await call('upsertItem', { token: admin.token, meeting_id: m.id, title: 'أ' })).item;
    await call('upsertItem', { token: admin.token, meeting_id: m.id, title: 'ب' });
    await call('setItemDiscussed', { token: admin.token, id: i1.id, discussed: true });

    const a1 = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't1', assignee_name: 'لجنة' })).assignment;
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't2', assignee_name: 'لجنة' });
    await call('setAssignmentStatus', { token: admin.token, id: a1.id, status: 'منفذ' });

    const card = (await call('getMeeting', { token: admin.token, id: m.id })).meeting;
    expect(card.items_count).toBe(2);
    expect(card.discussed_count).toBe(1);
    expect(card.coverage).toBe(50);
    expect(card.assignments_count).toBe(2);
    expect(card.done_count).toBe(1);
    expect(card.execution).toBe(50);
  });

  it('«ملغي» بره حساب التنفيذ', async () => {
    const m = await mk();
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 't', assignee_name: 'لجنة' })).assignment;
    await call('setAssignmentStatus', { token: admin.token, id: a.id, status: 'ملغي' });
    const card = (await call('getMeeting', { token: admin.token, id: m.id })).meeting;
    expect(card.assignments_count).toBe(0);
    expect(card.execution).toBeNull();
  });

  it('من غير بنود = null مش صفر', async () => {
    const card = await mk();
    expect(card.coverage).toBeNull();
    expect(card.execution).toBeNull();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   🔴 قيود القاعدة — الحاجة اللي القديم كان بيعملها بحلقات ممكن تنسى جدول
   ═══════════════════════════════════════════════════════════════════════════ */
describe('CASCADE من القاعدة نفسها', () => {
  it('حذف الاجتماع بيمسح البنود والتكليفات والتعليقات والحضور', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    const m = await mk();
    const it = (await call('upsertItem', { token: admin.token, meeting_id: m.id, title: 'بند' })).item;
    await call('setAttendance', { token: admin.token, id: m.id, attendees: [{ u: 'u_a', r: 1 }] });
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, item_id: it.id,
      text: 'تكليف', assignee_name: 'لجنة' })).assignment;
    await call('addComment', { token: admin.token, assignment_id: a.id, body: 'تعليق' });

    const r = await call('deleteMeeting', { token: admin.token, id: m.id });
    expect(r).toMatchObject({ items: 1, assignments: 1, comments: 1 });

    for (const t of ['tl_agenda_items', 'tl_assignments', 'tl_comments', 'tl_attendance']) {
      const n = (await env.DB.prepare(`SELECT COUNT(*) c FROM ${t}`).first()).c;
      expect(n, `الجدول ${t} لازم يبقى فاضي`).toBe(0);
    }
  });

  it('حذف المستخدم بيشيل جلساته وحضوره', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    const token = (await call('login', { phone: '01010000001', password: 'pass123' })).token;
    const m = await mk();
    await call('setAttendance', { token: admin.token, id: m.id, attendees: [{ u: 'u_a', r: 1 }] });

    await env.DB.prepare('DELETE FROM tl_users WHERE id = ?').bind('u_a').run();

    expect((await env.DB.prepare('SELECT COUNT(*) c FROM tl_sessions WHERE user_id=?')
      .bind('u_a').first()).c).toBe(0);
    expect((await env.DB.prepare('SELECT COUNT(*) c FROM tl_attendance WHERE user_id=?')
      .bind('u_a').first()).c).toBe(0);
    expect(token).toBeTruthy();
  });

  it('الرقم فريد — القاعدة هي الحكم مش الكود', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    await expect(
      env.DB.prepare(
        `INSERT INTO tl_users (id,name,phone,created_at,updated_at)
         VALUES ('u_dup','مكرر','01010000001','x','x')`).run()
    ).rejects.toThrow(/UNIQUE/);
  });

  it('الحضور صف واحد لكل (اجتماع × فرد)', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    const m = await mk();
    await env.DB.prepare('INSERT INTO tl_attendance (meeting_id,user_id,rank) VALUES (?,?,1)')
      .bind(m.id, 'u_a').run();
    await expect(
      env.DB.prepare('INSERT INTO tl_attendance (meeting_id,user_id,rank) VALUES (?,?,2)')
        .bind(m.id, 'u_a').run()
    ).rejects.toThrow(/UNIQUE|PRIMARY/i);
  });
});

describe('حضور من غير حساب (tl_guest_attendance)', () => {
  it('getMeeting بيرجّع الضيوف بترتيبهم ويعدّهم مع الحاضرين — وlistMeetings كمان', async () => {
    const m = await mk();
    for (const [name, order] of [['ش عمرو فاروق', 2], ['م أحمد أمين', 1]]) {
      await env.DB.prepare('INSERT INTO tl_guest_attendance (meeting_id,name,"order") VALUES (?,?,?)')
        .bind(m.id, name, order).run();
    }
    await env.DB.prepare(`UPDATE tl_meetings SET archived = 1 WHERE id = ?`).bind(m.id).run();

    const full = await call('getMeeting', { token: admin.token, id: m.id });
    expect(full.meeting.guests).toEqual(['م أحمد أمين', 'ش عمرو فاروق']);
    expect(full.meeting.attendees).toEqual([]);
    expect(full.meeting.attendees_count).toBe(2);
    expect(full.meeting.archived).toBe(true);

    const card = (await call('listMeetings', { token: admin.token })).meetings.find((x) => x.id === m.id);
    expect(card.attendees_count).toBe(2);
    expect(card.archived).toBe(true);
  });

  it('حذف الاجتماع بيمسح ضيوفه معاه', async () => {
    const m = await mk();
    await env.DB.prepare('INSERT INTO tl_guest_attendance (meeting_id,name) VALUES (?,?)')
      .bind(m.id, 'ضيف').run();
    await call('deleteMeeting', { token: admin.token, id: m.id });
    expect((await env.DB.prepare('SELECT COUNT(*) c FROM tl_guest_attendance').first()).c).toBe(0);
  });
});
