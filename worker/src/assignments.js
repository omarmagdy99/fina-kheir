/**
 * لجنة الطلائع — التكليفات والتعليقات (توأم `05-assignments.gs`)
 * =============================================================================
 * قواعد الصلاحيات هنا **مش في جدول التوجيه** لأنها بتعتمد على الملكية:
 *   • `setAssignmentStatus` : المكلَّف نفسه، أو صاحب p_edit_assignments.
 *   • «ملغي» : لصاحب p_edit_assignments بس — المكلَّف مايلغيش تكليفه.
 *   • `myAssignments` : تكليفاته هو وبس — التصفية على السيرفر.
 *   • `addComment` : اللي يقدر يشوف التكليف أصلًا.
 *
 * الاجتماع المغلق: التكليفات تتضاف وتتعدّل، والحذف يفضل مقفول.
 * محاضر الأرشيف ماتقبلش إضافة أو تعديل التكليفات. تغيير الحالة والتعليقات شغّالين زي الأول.
 * =============================================================================
 */

import { updateRow, insertRow, orNull, s } from './db.js';
import {
  mustMeeting, assertOpen, assertAssignmentsWritable, asgOut, commentOut,
} from './meetings.js';
import {
  fail, yes, nowIso, isoOf, newId, cleanName, ymd, isYmd, checkFresh, ASTATUS, todayYmd,
} from './util.js';
import { notifyNewAssignment, notifyComment, notifyDoneClaim } from './notify.js';

/* ═══════════════════════════════════════════════════════════════════════════
   التكليفات
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * إنشاء تكليف — لواحد أو **لأكتر من فرد**.
 *
 * التكليف على مجموعة بيتكتب **صف لكل فرد** مش صف واحد بقائمة أسماء.
 * السبب: الحالة والنقط والتعليقات كلها لكل فرد لوحده. لو كانوا صف واحد،
 * أول واحد يقول «منفذ» يبقى نفّذ عن الباقي وناخد كلنا نفس النقط.
 */
export async function act_createAssignment(ctx) {
  const m = await mustMeeting(ctx, ctx.body.meeting_id);
  assertAssignmentsWritable(m);

  const text = cleanName(ctx.body.text);
  if (!text) throw fail('NO_TEXT', 'اكتب نص التكليف');

  const itemId = await itemInMeeting(ctx, ctx.body.item_id, m.id);
  const deadline = normDeadline(ctx.body.deadline);
  const remind = normRemind(ctx.body.remind_every_days);
  const people = await resolveAssignees(ctx, ctx.body);

  const now = nowIso();
  const rows = people.map((who) => ({
    id: newId('asg'),
    meeting_id: m.id,
    item_id: itemId,
    text,
    assignee_kind: who.type,
    assignee_id: orNull(who.id),
    sector_id: orNull(who.sector_id),
    assignee_name: who.name,
    deadline,
    status: ASTATUS.open,
    done_at: null,
    remind_every_days: remind,
    created_by: ctx.user.id,
    created_at: now,          // نفس الختم للمجموعة كلها
    updated_at: now,
  }));

  /* كلهم في transaction واحدة — يا المجموعة كلها يا ولا واحد */
  await ctx.db.batch(rows.map((r) => ctx.db.prep(
    `INSERT INTO tl_assignments
       (id, meeting_id, item_id, text, assignee_kind, assignee_id, sector_id, assignee_name,
        deadline, status, done_at, remind_every_days, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    r.id, r.meeting_id, r.item_id, r.text, r.assignee_kind, r.assignee_id, r.sector_id,
    r.assignee_name, r.deadline, r.status, r.done_at, r.remind_every_days,
    r.created_by, r.created_at, r.updated_at)));

  /* إشعار «تكليف جديد» — مجرد صف في الطابور، والـ Cron هو اللي بيبعت.
     أي فشل هنا بيتبلع جوه `enqueueSafe`: التكليف اتكتب خلاص، وإشعار
     ضايع أهون بكتير من عملية بترجع خطأ بعد ما كتبت. */
  for (const r of rows) await notifyNewAssignment(ctx, r, m.title);

  const out = [];
  for (const r of rows) out.push(asgOut(await mustAssignment(ctx, r.id)));

  return { assignments: out, assignment: out[0] };
}

export async function act_updateAssignment(ctx) {
  const a = await mustAssignment(ctx, ctx.body && ctx.body.id);
  const m = await mustMeeting(ctx, a.meeting_id);
  assertAssignmentsWritable(m);
  checkFresh(a.updated_at, ctx.body && ctx.body.expected_updated_at);

  const patch = { updated_at: nowIso() };

  if (ctx.body && ctx.body.text !== undefined) {
    const text = cleanName(ctx.body.text);
    if (!text) throw fail('NO_TEXT', 'نص التكليف مايصحّش يفضل فاضي');
    patch.text = text;
  }
  if (ctx.body && ctx.body.item_id !== undefined) {
    patch.item_id = await itemInMeeting(ctx, ctx.body.item_id, m.id);
  }
  if (ctx.body && ctx.body.deadline !== undefined) {
    patch.deadline = normDeadline(ctx.body.deadline);
  }
  if (ctx.body && ctx.body.remind_every_days !== undefined) {
    patch.remind_every_days = normRemind(ctx.body.remind_every_days);
  }

  /* تبديل جهة التكليف: فرد / قطاع / اسم حر مع الحفاظ على قيد CHECK */
  const body = ctx.body || {};
  const hasSectorId = body.sector_id !== undefined && body.sector_id !== null && String(body.sector_id).trim() !== '';
  const hasAssigneeId = body.assignee_id !== undefined && body.assignee_id !== null && String(body.assignee_id).trim() !== '';
  const hasAssigneeName = body.assignee_name !== undefined && body.assignee_name !== null && cleanName(body.assignee_name) !== '';

  if (hasSectorId) {
    const sec = await ctx.db.one('SELECT id, name, active FROM tl_sectors WHERE id = ?', String(body.sector_id).trim());
    if (!sec) throw fail('NO_SECTOR', 'القطاع مش موجود');
    if (!yes(sec.active)) throw fail('INACTIVE', 'القطاع موقوف');
    patch.assignee_kind = 'قطاع';
    patch.sector_id = String(sec.id);
    patch.assignee_id = null;
    patch.assignee_name = String(sec.name);
  } else if (hasAssigneeId) {
    const u = await ctx.db.one('SELECT id, name FROM tl_users WHERE id = ?', String(body.assignee_id).trim());
    if (!u) throw fail('NO_USER', 'المكلَّف مش موجود');
    patch.assignee_kind = 'فرد';
    patch.assignee_id = String(u.id);
    patch.sector_id = null;
    patch.assignee_name = String(u.name);
  } else if (hasAssigneeName) {
    patch.assignee_kind = 'اسم حر';
    patch.assignee_id = null;
    patch.sector_id = null;
    patch.assignee_name = cleanName(body.assignee_name);
  } else if (body.assignee_id !== undefined || body.sector_id !== undefined || body.assignee_name !== undefined) {
    throw fail('NO_ASSIGNEE', 'اختار المكلَّف أو اكتب اسم');
  }

  await updateRow(ctx.db, 'tl_assignments', patch, 'id', a.id);
  return { assignment: asgOut(await mustAssignment(ctx, a.id)) };
}

export async function act_deleteAssignment(ctx) {
  const a = await mustAssignment(ctx, ctx.body.id);
  const m = await mustMeeting(ctx, a.meeting_id);
  assertOpen(m);

  const comments = Number(await ctx.db.val(
    'SELECT COUNT(*) FROM tl_comments WHERE assignment_id = ?', a.id) || 0);

  /* التعليقات بتروح مع التكليف — `ON DELETE CASCADE` */
  await ctx.db.run('DELETE FROM tl_assignments WHERE id = ?', a.id);

  return { deleted: String(a.id), comments };
}

/**
 * تغيير الحالة — المكلَّف الفرد، أو مسؤول القطاع لتكليفات القطاع،
 * أو صاحب p_edit_assignments.
 * «ملغي» لصاحب p_edit_assignments فقط.
 * `done_at` بيتحط لحظة التنفيذ وبيتمسح لو رجع «معلق»، لأنه محور
 * حساب النقط (في الميعاد / متأخر).
 */
export async function act_setAssignmentStatus(ctx) {
  const a = await mustAssignment(ctx, ctx.body && ctx.body.id);
  const status = String((ctx.body && ctx.body.status) || '').trim();

  if (status !== ASTATUS.open && status !== ASTATUS.done && status !== ASTATUS.cancelled) {
    throw fail('BAD_STATUS', 'حالة غير معروفة');
  }

  const boss = yes(ctx.user.p_edit_assignments);
  let mine = false;

  if (a.assignee_kind === 'قطاع') {
    if (a.sector_id) {
      const isLeader = await ctx.db.val(
        'SELECT 1 FROM tl_sectors WHERE id = ? AND leader_id = ?',
        a.sector_id, ctx.user.id);
      mine = !!isLeader;
    }
  } else if (a.assignee_kind === 'فرد') {
    mine = String(a.assignee_id || '') === String(ctx.user.id);
  }

  if (!boss && !mine) throw fail('FORBIDDEN', 'التكليف ده مش بتاعك');
  if (status === ASTATUS.cancelled && !boss) {
    throw fail('FORBIDDEN', 'الإلغاء لصاحب صلاحية تحرير التكليفات بس');
  }

  /* «اتنفذ يوم كذا» — تاريخ تنفيذ حقيقي أقدم من النهاردة (0011_tl_done_claim) */
  const doneOn = readDoneOn(ctx.body, status);

  const patch = { status, updated_at: nowIso() };
  let claimed = false;
  if (status === ASTATUS.done) {
    patch.done_at = a.done_at ? isoOf(a.done_at) : nowIso();
    if (doneOn && boss) {
      /* المدير بيكتب التاريخ على طول، وأي طلب معلّق بيتقفل معاه */
      patch.done_at = dayIso(doneOn);
      Object.assign(patch, NO_CLAIM);
    } else if (doneOn) {
      /* الفرد: التنفيذ بيتسجّل بالتاريخ الفعلي للتسجيل (يعني متأخر لو الموعد فات)،
         والتاريخ اللي بيقوله طلب مستني اعتماد المدير — مايأثرش في النقط قبلها */
      patch.done_claim = doneOn;
      patch.done_claim_by = String(ctx.user.id);
      patch.done_claim_at = nowIso();
      claimed = true;
    }
  } else {
    if (status === ASTATUS.open) patch.done_at = null;
    Object.assign(patch, NO_CLAIM);
  }

  await updateRow(ctx.db, 'tl_assignments', patch, 'id', a.id);
  let comment = null;
  if (claimed) {
    comment = await logComment(ctx, a, `طلب اعتماد: التكليف اتنفذ يوم ${doneOn}`);
    await notifyDoneClaim(ctx, a, ctx.user, doneOn);
  }
  const out = { assignment: asgOut(await mustAssignment(ctx, a.id)) };
  if (comment) out.comment = comment;
  return out;
}

const NO_CLAIM = Object.freeze({ done_claim: null, done_claim_by: null, done_claim_at: null });

/** منتصف اليوم UTC — يفضل نفس اليوم بتوقيت القاهرة، والمقارنة في النقط باليوم */
const dayIso = (day) => day + 'T12:00:00.000Z';

function readDoneOn(body, status) {
  const raw = body && body.done_on;
  if (raw === undefined || raw === null || raw === '') return '';
  if (status !== ASTATUS.done) throw fail('BAD_DONE_ON', 'تاريخ التنفيذ مع «منفذ» بس');
  const day = ymd(raw);
  if (!isYmd(day)) throw fail('BAD_DATE', 'تاريخ التنفيذ مش مظبوط');
  if (day > todayYmd()) throw fail('FUTURE_DATE', 'تاريخ التنفيذ مايبقاش في المستقبل');
  return day;
}

/** تعليق تلقائي باسم اللي عمل الحركة — سجل مرئي للطلب واعتماده */
async function logComment(ctx, a, body) {
  const row = {
    id: newId('cmt'),
    assignment_id: a.id,
    author_id: ctx.user.id,
    author_name: ctx.user.name,
    body,
    created_at: nowIso(),
  };
  await insertRow(ctx.db, 'tl_comments', row);
  return commentOut(row);
}

/**
 * اعتماد أو رفض «اتنفذ يوم كذا» اللي طلبه المكلَّف — لصاحب p_edit_assignments.
 *   • اعتماد: `done_at` = التاريخ المطلوب، فالنقط بتتحسب عليه.
 *   • رفض: الطلب بيتمسح والتنفيذ بيفضل بتاريخ تسجيله.
 */
export async function act_reviewDoneClaim(ctx) {
  const a = await mustAssignment(ctx, ctx.body && ctx.body.id);
  const day = s(a.done_claim);
  if (!day) throw fail('NO_CLAIM', 'مفيش طلب اعتماد على التكليف ده');
  if (a.status !== ASTATUS.done) throw fail('NOT_DONE', 'التكليف مش منفذ');

  const approve = ctx.body.approve === true || ctx.body.approve === 1 || ctx.body.approve === '1';
  const patch = { ...NO_CLAIM, updated_at: nowIso() };
  if (approve) patch.done_at = dayIso(day);

  await updateRow(ctx.db, 'tl_assignments', patch, 'id', a.id);
  const comment = await logComment(ctx, a, approve
    ? `اتعمد: التكليف اتنفذ يوم ${day}`
    : `اترفض طلب اعتماد تاريخ التنفيذ (${day}) — فضل بتاريخ التسجيل`);
  return { assignment: asgOut(await mustAssignment(ctx, a.id)), comment };
}

/**
 * تكليفاتي — التصفية على السيرفر:
 * تكليفات المستخدم الشخصية + تكليفات القطاعات التي يرأسها (مسؤول القطاع).
 * ممتزجة في قائمة واحدة.
 */
export async function act_myAssignments(ctx) {
  const rows = await ctx.db.all(
    `SELECT a.*, lu.name AS sector_leader_name
       FROM tl_assignments a
       LEFT JOIN tl_sectors s ON s.id = a.sector_id
       LEFT JOIN tl_users lu ON lu.id = s.leader_id
      WHERE a.assignee_id = ?
         OR a.sector_id IN (SELECT id FROM tl_sectors WHERE leader_id = ?)`,
    ctx.user.id, ctx.user.id);
  return await withMeta(ctx, rows);
}

/** كل التكليفات — لصاحب p_view_all_assignments (الحارس في جدول التوجيه) */
export async function act_listAssignments(ctx) {
  const rows = await ctx.db.all(
    `SELECT a.*, lu.name AS sector_leader_name
       FROM tl_assignments a
       LEFT JOIN tl_sectors s ON s.id = a.sector_id
       LEFT JOIN tl_users lu ON lu.id = s.leader_id`);
  /* محرّر التكليفات اللي مالوش صلاحية المحاضر محتاج الأسماء للمنتقي. */
  const needsTeachers = yes(ctx.user.p_edit_assignments) &&
    !yes(ctx.user.p_view_minutes) && !yes(ctx.user.p_edit_minutes);
  if (!needsTeachers) return await withMeta(ctx, rows);

  const [data, teachers] = await Promise.all([
    withMeta(ctx, rows),
    ctx.db.all('SELECT id, name, reminder_on FROM tl_users WHERE active = 1'),
  ]);
  return {
    ...data,
    teachers: teachers.map((u) => ({
      id: String(u.id), name: String(u.name), active: Number(u.reminder_on) !== 0,
    })),
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   التعليقات
   ═══════════════════════════════════════════════════════════════════════════ */

export async function act_addComment(ctx) {
  const a = await mustAssignment(ctx, ctx.body.assignment_id);
  await assertCanSee(ctx, ctx.user, a);

  const body = String(
    ctx.body.body === undefined || ctx.body.body === null ? '' : ctx.body.body).trim();
  if (!body) throw fail('NO_BODY', 'اكتب التعليق');
  if (body.length > 2000) throw fail('LONG_BODY', 'التعليق طويل أوي');

  const row = {
    id: newId('cmt'),
    assignment_id: a.id,
    author_id: ctx.user.id,
    author_name: ctx.user.name,
    body,
    created_at: nowIso(),
  };
  await insertRow(ctx.db, 'tl_comments', row);

  await notifyComment(ctx, a, row);

  return { comment: commentOut(row) };
}

/** الحذف لصاحب التعليق، أو لصاحب صلاحية تحرير التكليفات */
export async function act_deleteComment(ctx) {
  const c = await ctx.db.one('SELECT * FROM tl_comments WHERE id = ?',
    String(ctx.body.id || ''));
  if (!c) throw fail('NO_COMMENT', 'التعليق مش موجود');

  if (String(c.author_id) !== String(ctx.user.id) && !yes(ctx.user.p_edit_assignments)) {
    throw fail('FORBIDDEN', 'مش هتقدر تمسح تعليق حد تاني');
  }

  await ctx.db.run('DELETE FROM tl_comments WHERE id = ?', c.id);
  return { deleted: String(c.id) };
}

/* ═══════════════════════════════════════════════════════════════════════════
   مساعدات
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * استثناء تكرار التذكير لتكليف واحد.
 *   '' / null  → NULL = امشي على `notif_every_days` العام
 *   0          → التكليف ده مالوش تذكير دوري خالص
 *   1..90      → ذكّر كل N يوم
 */
export function normRemind(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 90) {
    throw fail('BAD_REMIND', 'تكرار التذكير لازم رقم صحيح بين 0 و 90');
  }
  return n;
}

export async function mustAssignment(ctx, id) {
  if (!id) throw fail('NO_ID', 'التكليف مش محدد');
  const a = await ctx.db.one(
    `SELECT a.*, lu.name AS sector_leader_name
       FROM tl_assignments a
       LEFT JOIN tl_sectors s ON s.id = a.sector_id
       LEFT JOIN tl_users lu ON lu.id = s.leader_id
      WHERE a.id = ?`, String(id));
  if (!a) throw fail('NO_ASSIGNMENT', 'التكليف مش موجود');
  return a;
}

/**
 * مين يشوف التكليف:
 *   • المكلَّف الفرد، أو مسؤول القطاع لتكليفات القطاع.
 *   • أو صاحب صلاحية رؤية كل التكليفات (p_view_all_assignments) أو تحريرها (p_edit_assignments).
 * أفراد القطاع العاديين مايشوفوش تكليفات القطاع إلا إذا كانت عندهم إحدى الصلاحيتين.
 */
export async function assertCanSee(ctx, user, a) {
  if (yes(user.p_view_all_assignments) || yes(user.p_edit_assignments)) return;
  if (a.assignee_kind === 'فرد' && String(a.assignee_id || '') === String(user.id)) return;
  if (a.assignee_kind === 'قطاع' && a.sector_id) {
    const isLeader = await ctx.db.val(
      'SELECT 1 FROM tl_sectors WHERE id = ? AND leader_id = ?',
      a.sector_id, user.id);
    if (isLeader) return;
  }
  throw fail('FORBIDDEN', 'التكليف ده مش بتاعك');
}

/**
 * قائمة المكلَّفين للإنشاء:
 * تقبل أفراداً (assignee_ids / assignee_id) وقطاعات (sector_ids / sector_id) واسماً حراً.
 * يكتب صفاً مستقلاً لكل فرد ولكل قطاع، بنفس النص والموعد وختم الإنشاء.
 */
export async function resolveAssignees(ctx, body) {
  const hasUserIds = Array.isArray(body && body.assignee_ids) && body.assignee_ids.length > 0;
  const hasSectorIds = Array.isArray(body && body.sector_ids) && body.sector_ids.length > 0;
  const hasSingleUser = !hasUserIds && body && body.assignee_id !== undefined && body.assignee_id !== null && String(body.assignee_id).trim() !== '';
  const hasSingleSector = !hasSectorIds && body && body.sector_id !== undefined && body.sector_id !== null && String(body.sector_id).trim() !== '';

  const userIds = hasUserIds ? body.assignee_ids : (hasSingleUser ? [body.assignee_id] : []);
  const sectorIds = hasSectorIds ? body.sector_ids : (hasSingleSector ? [body.sector_id] : []);

  const seenUsers = new Set();
  const userTargets = [];
  for (const raw of userIds) {
    const id = String(raw || '').trim();
    if (!id || seenUsers.has(id)) continue;
    seenUsers.add(id);

    const u = await ctx.db.one('SELECT id, name FROM tl_users WHERE id = ?', id);
    if (!u) throw fail('NO_USER', 'واحد من المكلَّفين مش موجود');
    userTargets.push({ type: 'فرد', id: String(u.id), sector_id: null, name: String(u.name) });
  }

  const seenSectors = new Set();
  const sectorTargets = [];
  for (const raw of sectorIds) {
    const id = String(raw || '').trim();
    if (!id || seenSectors.has(id)) continue;
    seenSectors.add(id);

    const sec = await ctx.db.one('SELECT id, name, active FROM tl_sectors WHERE id = ?', id);
    if (!sec) throw fail('NO_SECTOR', 'واحد من القطاعات مش موجود');
    if (!yes(sec.active)) throw fail('INACTIVE', 'القطاع موقوف');
    sectorTargets.push({ type: 'قطاع', id: null, sector_id: String(sec.id), name: String(sec.name) });
  }

  const out = [...userTargets, ...sectorTargets];

  if (!out.length && body) {
    const name = cleanName(body.assignee_name);
    if (name) {
      out.push({ type: 'اسم حر', id: null, sector_id: null, name });
    }
  }

  if (!out.length) throw fail('NO_ASSIGNEE', 'اختار المكلَّف أو اكتب اسم');
  if (out.length > 60) throw fail('TOO_MANY', 'عدد المكلَّفين كبير أوي');
  return out;
}

/**
 * المكلَّف: فرد مسجّل (بيدخل في النقط)، أو اسم حر زي «لجنة الاختبارات»
 * (بيتسجّل في المحضر من غير حساب ومن غير نقط).
 * الاسم بييجي من القاعدة مش من الواجهة — الواجهة مش مصدر حقيقة.
 */
export async function resolveAssignee(ctx, body) {
  const id = String(body.assignee_id || '').trim();
  if (id) {
    const u = await ctx.db.one('SELECT id, name FROM tl_users WHERE id = ?', id);
    if (!u) throw fail('NO_USER', 'المكلَّف مش موجود');
    return { type: 'فرد', id: String(u.id), name: String(u.name) };
  }

  const name = cleanName(body.assignee_name);
  if (!name) throw fail('NO_ASSIGNEE', 'اختار المكلَّف أو اكتب اسم');
  return { type: 'اسم حر', id: '', name };
}

export async function itemInMeeting(ctx, itemId, meetingId) {
  const id = String(itemId || '').trim();
  if (!id) return null;
  const it = await ctx.db.one('SELECT meeting_id FROM tl_agenda_items WHERE id = ?', id);
  if (!it || String(it.meeting_id) !== String(meetingId)) {
    throw fail('BAD_ITEM', 'البند ده مش تابع للاجتماع');
  }
  return id;
}

export function normDeadline(v) {
  if (v === undefined || v === null || v === '') return null;
  const d = ymd(v);
  if (!isYmd(d)) throw fail('BAD_DATE', 'موعد التنفيذ مش مظبوط');
  return d;
}

/**
 * بيلزق عنوان الاجتماع وتاريخه وعنوان البند، ومعاهم تعليقات المجموعة —
 * الواجهة محتاجاهم في كارت واحد.
 */
async function withMeta(ctx, rows) {
  const list = rows.map(asgOut);
  if (!list.length) return { assignments: [], comments: [] };

  /* التلاتة مالهمش علاقة ببعض، فرحلة واحدة للقاعدة بدل تلاتة ورا بعض. */
  const ids = new Set(list.map((a) => a.id));
  const [meetRows, itemRows, cmtRows] = await Promise.all([
    ctx.db.all('SELECT id, title, date, status, archived FROM tl_meetings'),
    ctx.db.all('SELECT id, title FROM tl_agenda_items'),
    ctx.db.all('SELECT * FROM tl_comments'),
  ]);

  const meets = {};
  for (const m of meetRows) {
    meets[String(m.id)] = {
      title: String(m.title), date: ymd(m.date), status: String(m.status), archived: yes(m.archived),
    };
  }

  const items = {};
  for (const it of itemRows) {
    items[String(it.id)] = String(it.title);
  }

  for (const a of list) {
    const m = meets[a.meeting_id];
    a.meeting_title = m ? m.title : '(اجتماع محذوف)';
    a.meeting_date = m ? m.date : '';
    a.meeting_status = m ? m.status : '';
    a.meeting_archived = m?.archived ?? false;
    a.item_title = a.item_id ? (items[a.item_id] || '') : '';
  }

  /* تعليقات المجموعة دي بس */
  const comments = cmtRows
    .filter((c) => ids.has(String(c.assignment_id)))
    .map(commentOut);

  return { assignments: list, comments };
}
