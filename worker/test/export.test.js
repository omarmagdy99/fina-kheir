/** التصدير + عقد الـ HTTP — الحاجتين اللي الواجهة بتلمسهم مباشرة */
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { freshDb, call, callErr, seedAdmin, seedUser, loginAs } from './helpers.js';
import worker from '../src/index.js';
import { ROUTE_NAMES } from '../src/routes.js';

let admin;
beforeEach(async () => { await freshDb(); admin = await seedAdmin(); });

const decode = (b64) =>
  new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));

describe('exportPdf', () => {
  it('🔴 الرد بنفس شكل القديم: filename + mime + base64', async () => {
    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع أغسطس', date: '2026-08-01' })).meeting;

    const r = await call('exportPdf', { token: admin.token, id: m.id });
    expect(Object.keys(r).sort()).toEqual(['base64', 'filename', 'mime']);
    expect(typeof r.base64).toBe('string');
    expect(r.filename).toContain('اجتماع أغسطس');
  });

  it('🔴 base64 لبايتات UTF-8 — الواجهة بتفكّه بـ atob وبتعمل Blob', async () => {
    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع الأُسْتَاذَة', date: '2026-08-01' })).meeting;

    const html = decode((await call('exportPdf', { token: admin.token, id: m.id })).base64);
    /* لو الترميز غلط العربي كان هيطلع محارف مكسّرة */
    expect(html).toContain('اجتماع الأُسْتَاذَة');
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('dir="rtl"');
  });

  it('بيحط الحضور والبنود والتكليفات بالقالب', async () => {
    await seedUser({ id: 'u_a', name: 'أحمد', phone: '01010000001' });
    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع', date: '2026-08-01', location: 'المعمل' })).meeting;
    const it = (await call('upsertItem', {
      token: admin.token, meeting_id: m.id, title: 'مراجعة المناهج',
      discussion: 'نقاش طويل', discussed: true })).item;
    await call('setAttendance', { token: admin.token, id: m.id, attendees: [{ u: 'u_a', r: 1 }] });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, item_id: it.id,
      text: 'تجهيز المعمل', assignee_ids: ['u_a'], deadline: '2026-08-10' });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تكليف عام', assignee_name: 'لجنة' });

    const html = decode((await call('exportPdf', { token: admin.token, id: m.id })).base64);

    expect(html).toContain('<h1>اجتماع</h1>');             // عنوان الاجتماع زي ما هو
    expect(html).toContain('<span>أحمد</span>');           // الحضور من غير لقب
    expect(html).toContain('مراجعة المناهج');
    expect(html).toContain('نقاش طويل');
    expect(html).toContain('تجهيز المعمل');
    expect(html).toContain('الشيخ أحمد');                  // المكلَّف بلقبه
    expect(html).not.toContain('الشيخ لجنة');              // الاسم الحر من غير لقب
    expect(html).toContain('١٠ أغسطس');                    // التاريخ العربي
    expect(html).toContain('تكليفات عامة');
  });

  it('الملغي مابيدخلش، والبند اللي مااتناقشش بيتقال', async () => {
    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع', date: '2026-08-01' })).meeting;
    await call('upsertItem', { token: admin.token, meeting_id: m.id, title: 'بند فاضي' });
    const a = (await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'تكليف اتلغى', assignee_name: 'لجنة' }));
    await call('setAssignmentStatus', {
      token: admin.token, id: (a.assignment || a.assignments[0]).id, status: 'ملغي' });

    const html = decode((await call('exportPdf', { token: admin.token, id: m.id })).base64);
    expect(html).toContain('لم يُناقش هذا البند في الاجتماع.');
    expect(html).not.toContain('تكليف اتلغى');
  });

  it('🔴 النصوص بتتهرّب — المحضر بيتفتح كصفحة', async () => {
    const m = (await call('createMeeting', {
      token: admin.token, title: '<script>alert(1)</script>', date: '2026-08-01' })).meeting;
    const html = decode((await call('exportPdf', { token: admin.token, id: m.id })).base64);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('🔴 p_export لوحدها مش كفاية — لازم صلاحية قراءة المحاضر', async () => {
    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع', date: '2026-08-01' })).meeting;

    /* معاه p_export بس — الحارس في جدول التوجيه بيوقفه */
    await seedUser({ id: 'u_a', name: 'أ', phone: '01010000001',
      perms: { p_export: 1, p_view_minutes: 0, p_edit_minutes: 0, p_view_all_assignments: 0,
        p_edit_assignments: 0, p_view_leaderboard: 0, p_manage_users: 0 } });
    expect(await callErr('exportPdf', { token: await loginAs('01010000001'), id: m.id }))
      .toBe('FORBIDDEN');
  });

  it('تصدير تكليفات القطاعات بتطلع في مصفوفة القطاعات', async () => {
    const sec = (await call('addSector', {
      token: admin.token, name: 'قطاع الشمال' })).sector;
    const leader = await seedUser({ id: 'u_lead', name: 'أحمد المسؤول', phone: '01011110001' });
    const secWithLeader = (await call('addSector', {
      token: admin.token, name: 'قطاع الجنوب', leader_id: leader.id })).sector;

    const m = (await call('createMeeting', {
      token: admin.token, title: 'اجتماع القطاعات', date: '2026-08-01' })).meeting;
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة الشمال',
      sector_ids: [sec.id], deadline: '2026-08-20' });
    await call('createAssignment', {
      token: admin.token, meeting_id: m.id, text: 'مهمة الجنوب',
      sector_ids: [secWithLeader.id], deadline: '2026-08-20' });

    const html = decode((await call('exportPdf', { token: admin.token, id: m.id })).base64);
    expect(html).toContain('<th>قطاع الشمال</th>');
    expect(html).toContain('<th>قطاع الجنوب</th>');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   عقد الـ HTTP — الجزء اللي لو اتغيّر الواجهة بتقف
   ═══════════════════════════════════════════════════════════════════════════ */
describe('عقد الـ HTTP', () => {
  const post = (body, headers = {}) => worker.fetch(new Request('https://x/', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8', ...headers },
    body: JSON.stringify(body),
  }), env);

  it('النجاح: { status: "ok", data }', async () => {
    const res = await post({ action: 'ping' });
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.status).toBe('ok');
    expect(j.data.pong).toBe(true);
  });

  it('🔴 الخطأ بيرجع بكود HTTP 200 — الواجهة بتفرّق بـ json.status', async () => {
    const res = await post({ action: 'mesh_mawgoda' });
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j).toMatchObject({ status: 'error', code: 'UNKNOWN_ACTION' });
    expect(typeof j.message).toBe('string');
  });

  it('من غير action وبـ JSON مكسور', async () => {
    expect((await (await post({})).json()).code).toBe('NO_ACTION');

    const bad = await worker.fetch(new Request('https://x/', {
      method: 'POST', body: 'مش json' }), env);
    expect((await bad.json()).code).toBe('BAD_JSON');

    const empty = await worker.fetch(new Request('https://x/', {
      method: 'POST', body: '' }), env);
    expect((await empty.json()).code).toBe('NO_BODY');
  });

  it('GET = فحص حياة زي doGet القديم', async () => {
    const res = await worker.fetch(new Request('https://x/'), env);
    const j = await res.json();
    expect(j.status).toBe('ok');
    expect(j.data.app).toBe('لجنة الطلائع');
  });

  it('ترويسات CORS موجودة، و OPTIONS بيرد 204', async () => {
    const res = await post({ action: 'ping' });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const pre = await worker.fetch(new Request('https://x/', { method: 'OPTIONS' }), env);
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });

  it('ALLOWED_ORIGINS بيحصر الأصول لما تتظبط', async () => {
    const scoped = { ...env, ALLOWED_ORIGINS: 'https://app.example.com' };
    const ok = await worker.fetch(new Request('https://x/', {
      method: 'POST', headers: { Origin: 'https://app.example.com' },
      body: JSON.stringify({ action: 'ping' }) }), scoped);
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com');

    const no = await worker.fetch(new Request('https://x/', {
      method: 'POST', headers: { Origin: 'https://evil.example.com' },
      body: JSON.stringify({ action: 'ping' }) }), scoped);
    expect(no.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  /* 37 عملية قبل الإشعارات، + 4 للإشعارات، + 2 للمساعد الذكي، + 5 للقطاعات + اعتماد تاريخ التنفيذ = 49. */
  it('🔴 كل العمليات الـ 49 موجودة بأسمائها', async () => {
    const expected = [
      'ping', 'health',
      'login', 'logout', 'me', 'changePassword',
      'listUsers', 'addUser', 'updateUser', 'setPerms', 'setActive',
      'setUserPassword', 'getSettings', 'setSettings',
      'listSectors', 'addSector', 'updateSector', 'setSectorActive', 'reorderSectors',
      'listMeetings', 'getMeeting', 'createMeeting', 'updateMeeting', 'deleteMeeting',
      'closeMeeting', 'setAttendance', 'upsertItem', 'deleteItem', 'reorderItems',
      'setItemDiscussed',
      'createAssignment', 'updateAssignment', 'deleteAssignment', 'setAssignmentStatus', 'reviewDoneClaim',
      'myAssignments', 'listAssignments', 'addComment', 'deleteComment',
      'myPoints', 'leaderboard', 'search', 'exportPdf',
      'pushConfig', 'savePushSubscription', 'deletePushSubscription', 'testPush',
      'aiRewrite', 'aiChat',
    ];
    expect(ROUTE_NAMES.sort()).toEqual(expected.sort());
  });
});
