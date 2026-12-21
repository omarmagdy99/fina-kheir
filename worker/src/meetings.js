/**
 * لجنة الطلائع — الاجتماعات والبنود والحضور (توأم `04-meetings.gs`)
 * =============================================================================
 * دورة الحياة:  مسودة → منعقد → مغلق
 *
 * الفرق الوحيد عن القديم في التخزين مش في السلوك: الحضور كان عمود
 * `attendees_json` فيه `[{"u":"usr_x","r":1}]`، وبقى جدول `attendance`
 * بقيد `UNIQUE(meeting_id, user_id)`. الرد للواجهة **نفسه بالحرف**:
 * `attendees: [{u, r, name}]` بنفس الترتيب.
 *
 * `r = 0` معناها حاضر من غير ترتيب، واللي مش في الجدول = غايب.
 * `setAttendance` بتستبدل القائمة كاملة (حذف + إدخال في batch واحدة).
 * =============================================================================
 */

import { updateRow, insertRow, orNull, s } from './db.js';
import {
  fail, yes, bit, nowIso, isoOf, newId, cleanName, ymd, isYmd, todayYmd,
  checkFresh, arCompare, MSTATUS,
} from './util.js';

/* ═══════════════════════════════════════════════════════════════════════════
   الاجتماعات
   ═══════════════════════════════════════════════════════════════════════════ */

export async function act_listMeetings(ctx) {
  /* التلاتة مالهمش علاقة ببعض — رحلة واحدة للقاعدة بدل تلاتة ورا بعض. */
  const [rows, stats, att] = await Promise.all([
    ctx.db.all('SELECT * FROM tl_meetings'),
    allMeetingStats(ctx),
    attendCounts(ctx),
  ]);

  const out = rows.map((m) => meetingCard(m, stats, att));

  /* الأحدث الأول — الترتيب على السيرفر عشان الواجهة ماتكرّرهوش كل عرض */
  out.sort((a, b) => {
    if (a.date === b.date) return String(b.created_at).localeCompare(String(a.created_at));
    return String(b.date).localeCompare(String(a.date));
  });

  return { meetings: out };
}

/**
 * المحضر كامل في **طلب واحد**: الاجتماع وحضوره وبنوده وتكليفاته وتعليقاتها.
 * ده مقصود — كل نداء زيادة على شبكة موبايل بيتحس.
 */
export async function act_getMeeting(ctx) {
  const m = await mustMeeting(ctx, ctx.body.id);

  /* كل ده مستقل عن بعضه ومحتاج `m.id` بس — فبيتنفّذ مع بعض.
     كان تسع رحلات ورا بعض؛ بقى رحلة للتأكد من الاجتماع وواحدة لكل الباقي. */
  const [attendees, guests, itemRows, asgRows, cmtRows, teacherRows] =
    await Promise.all([
      attendeesOf(ctx, m.id),
      guestsOf(ctx, m.id),
      ctx.db.all(
        'SELECT * FROM tl_agenda_items WHERE meeting_id = ? ORDER BY "order" ASC', m.id),
      ctx.db.all(
        `SELECT a.*, lu.name AS sector_leader_name
           FROM tl_assignments a
           LEFT JOIN tl_sectors s ON s.id = a.sector_id
           LEFT JOIN tl_users lu ON lu.id = s.leader_id
          WHERE a.meeting_id = ?`, m.id),
      ctx.db.all(
        `SELECT c.* FROM tl_comments c
           JOIN tl_assignments a ON a.id = c.assignment_id
          WHERE a.meeting_id = ?`, m.id),
      /* كشف الأفراد: شاشة الحضور محتاجة الأسماء، والمسجّل ممكن يكون معاه
         p_edit_minutes من غير p_manage_users — يعني listUsers مقفولة في وشه. */
      ctx.db.all('SELECT id, name, reminder_on FROM tl_users WHERE active = 1'),
    ]);

  /* الإحصائيات محسوبة محلياً من الصفوف اللي رجعت لنفس الاجتماع — صفر استعلامات إضافية */
  const liveAsgs = asgRows.filter((a) => a.status !== 'ملغي');
  const stats = {
    items: itemRows.length,
    discussed: itemRows.filter((i) => yes(i.discussed)).length,
    assignments: liveAsgs.length,
    done: liveAsgs.filter((a) => a.status === 'منفذ').length,
  };

  const card = meetingCard(m, stats, attendees.length + guests.length);
  card.attendees = attendees;
  card.guests = guests;
  const items = itemRows.map(itemOut);
  const assignments = asgRows.map(asgOut);
  const comments = cmtRows.map(commentOut);
  /* `active` هنا = «أكتيف» (reminder_on): منتقي المكلَّف بيستبعد غير الأكتيف،
     وشاشة الحضور بتعرض الكل — ممكن يحضر حتى لو مش أكتيف. */
  const teachers = teacherRows.map((u) => ({
    id: String(u.id), name: String(u.name), active: Number(u.reminder_on) !== 0,
  }));

  return { meeting: card, items, assignments, comments, teachers };
}

export async function act_createMeeting(ctx) {
  const title = cleanName(ctx.body.title);
  if (!title) throw fail('NO_TITLE', 'اكتب عنوان الاجتماع');

  const date = ctx.body.date ? ymd(ctx.body.date) : todayYmd();
  if (!isYmd(date)) throw fail('BAD_DATE', 'التاريخ مش مظبوط');

  const now = nowIso();
  const row = {
    id: newId('mtg'),
    title,
    date,
    status: MSTATUS.draft,
    location: orNull(cleanName(ctx.body.location)),
    created_by: ctx.user.id,
    created_at: now,
    updated_at: now,
  };
  await insertRow(ctx.db, 'tl_meetings', row);

  return { meeting: await cardOf(ctx, row.id) };
}

/**
 * تعديل العنوان والتاريخ والمكان، وتغيير الحالة.
 * الإقفال ليه عملية لوحده. المغلق مايتعدلش غير إنه يترد «منعقد» تاني.
 */
export async function act_updateMeeting(ctx) {
  const m = await mustMeeting(ctx, ctx.body.id);
  checkFresh(m.updated_at, ctx.body.expected_updated_at);

  const status = ctx.body.status === undefined ? null : String(ctx.body.status).trim();
  const closed = String(m.status) === MSTATUS.closed;

  if (status !== null) {
    if (status !== MSTATUS.draft && status !== MSTATUS.held) {
      throw fail('BAD_STATUS',
        status === MSTATUS.closed ? 'الإقفال ليه زرار لوحده' : 'حالة غير معروفة');
    }
  }

  /* المغلق مقفول — الاستثناء الوحيد إعادة الفتح */
  if (closed) {
    if (status !== MSTATUS.held) {
      throw fail('CLOSED', 'المحضر مغلق — افتحه تاني قبل أي تعديل');
    }
    await updateRow(ctx.db, 'tl_meetings',
      { status: MSTATUS.held, updated_at: nowIso() }, 'id', m.id);
    return { meeting: await cardOf(ctx, m.id) };
  }

  const patch = { updated_at: nowIso() };

  if (ctx.body.title !== undefined) {
    const title = cleanName(ctx.body.title);
    if (!title) throw fail('NO_TITLE', 'العنوان مايصحّش يفضل فاضي');
    patch.title = title;
  }
  if (ctx.body.date !== undefined) {
    const date = ymd(ctx.body.date);
    if (!isYmd(date)) throw fail('BAD_DATE', 'التاريخ مش مظبوط');
    patch.date = date;
  }
  if (ctx.body.location !== undefined) patch.location = orNull(cleanName(ctx.body.location));
  if (status !== null) patch.status = status;

  await updateRow(ctx.db, 'tl_meetings', patch, 'id', m.id);
  return { meeting: await cardOf(ctx, m.id) };
}

/** الإقفال: المحضر بيبقى نهائي — مايتعدّلش غير لو اتفتح تاني */
export async function act_closeMeeting(ctx) {
  const m = await mustMeeting(ctx, ctx.body.id);
  checkFresh(m.updated_at, ctx.body.expected_updated_at);

  if (String(m.status) === MSTATUS.closed) {
    throw fail('ALREADY_CLOSED', 'المحضر مغلق أصلًا');
  }
  if (String(m.status) !== MSTATUS.held) {
    throw fail('NOT_HELD', 'ابدأ الاجتماع الأول — المسودة مااتعقدتش عشان تتقفل');
  }

  await updateRow(ctx.db, 'tl_meetings',
    { status: MSTATUS.closed, updated_at: nowIso() }, 'id', m.id);

  return { meeting: await cardOf(ctx, m.id) };
}

/**
 * الحذف بيشيل البنود والتكليفات وتعليقاتها والحضور معاه.
 * القديم كان بيعمل ده بحلقات على أربع تبويبات؛ دلوقتي `ON DELETE CASCADE`
 * بتعمله في عبارة واحدة — مفيش صف يتيم حتى لو الكود نسي جدول.
 */
export async function act_deleteMeeting(ctx) {
  const m = await mustMeeting(ctx, ctx.body.id);
  if (String(m.status) === MSTATUS.closed) {
    throw fail('CLOSED', 'المحضر مغلق — افتحه تاني لو متأكد إنك عايز تمسحه');
  }

  /* العدّ قبل الحذف — الرد بيرجّع الأعداد زي القديم بالظبط */
  const items = Number(await ctx.db.val(
    'SELECT COUNT(*) FROM tl_agenda_items WHERE meeting_id = ?', m.id) || 0);
  const asg = Number(await ctx.db.val(
    'SELECT COUNT(*) FROM tl_assignments WHERE meeting_id = ?', m.id) || 0);
  const cmt = Number(await ctx.db.val(
    `SELECT COUNT(*) FROM tl_comments c JOIN tl_assignments a ON a.id = c.assignment_id
      WHERE a.meeting_id = ?`, m.id) || 0);

  await ctx.db.run('DELETE FROM tl_meetings WHERE id = ?', m.id);

  return { deleted: String(m.id), items, assignments: asg, comments: cmt };
}

/* ═══════════════════════════════════════════════════════════════════════════
   الحضور
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * بتاخد المصفوفة كاملة وتستبدلها — مش تعديل جزئي.
 * الحذف والإدخال في `batch` واحدة، فمفيش لحظة يكون فيها الحضور نص ناقص.
 */
export async function act_setAttendance(ctx) {
  const m = await mustMeeting(ctx, ctx.body.id);
  assertOpen(m);
  checkFresh(m.updated_at, ctx.body.expected_updated_at);

  const input = ctx.body.attendees;
  if (!input || !Array.isArray(input)) {
    throw fail('BAD_ATTENDEES', 'قائمة الحضور مش مظبوطة');
  }

  const known = new Set(
    (await ctx.db.all('SELECT id FROM tl_users')).map((u) => String(u.id)));

  const seen = new Set();
  const clean = [];
  for (const raw of input) {
    const u = String((raw && raw.u) || '');
    if (!u || !known.has(u) || seen.has(u)) continue;   // مجهول أو مكرر ← يتشال بهدوء
    let r = Number((raw && raw.r) || 0);
    if (isNaN(r) || r < 0) r = 0;
    seen.add(u);
    clean.push({ u, r: Math.floor(r) });
  }

  const stmts = [ctx.db.prep('DELETE FROM tl_attendance WHERE meeting_id = ?', m.id)];
  for (const a of clean) {
    stmts.push(ctx.db.prep(
      'INSERT INTO tl_attendance (meeting_id, user_id, rank) VALUES (?, ?, ?)',
      m.id, a.u, a.r));
  }
  stmts.push(ctx.db.prep('UPDATE tl_meetings SET updated_at = ? WHERE id = ?',
    nowIso(), m.id));
  await ctx.db.batch(stmts);

  const card = await cardOf(ctx, m.id);
  card.attendees = await attendeesOf(ctx, m.id);
  return { meeting: card };
}

/* ═══════════════════════════════════════════════════════════════════════════
   البنود
   ═══════════════════════════════════════════════════════════════════════════ */

/** إضافة بند أو تعديله — نفس العملية، الفرق وجود id */
export async function act_upsertItem(ctx) {
  const title = cleanName(ctx.body.title);
  const id = ctx.body.id ? String(ctx.body.id) : '';

  if (id) {
    const it = await mustItem(ctx, id);
    const m = await mustMeeting(ctx, it.meeting_id);
    assertOpen(m);
    checkFresh(it.updated_at, ctx.body.expected_updated_at);

    const patch = { updated_at: nowIso() };
    if (ctx.body.title !== undefined) {
      if (!title) throw fail('NO_TITLE', 'عنوان البند مايصحّش يفضل فاضي');
      patch.title = title;
    }
    if (ctx.body.discussion !== undefined) {
      patch.discussion = orNull(String(ctx.body.discussion || ''));
    }
    if (ctx.body.discussed !== undefined) patch.discussed = bit(!!ctx.body.discussed);

    await updateRow(ctx.db, 'tl_agenda_items', patch, 'id', id);
    return { item: itemOut(await mustItem(ctx, id)) };
  }

  const mtg = await mustMeeting(ctx, ctx.body.meeting_id);
  assertOpen(mtg);
  if (!title) throw fail('NO_TITLE', 'اكتب عنوان البند');

  const now = nowIso();
  const row = {
    id: newId('itm'),
    meeting_id: mtg.id,
    order: await nextOrder(ctx, mtg.id),
    title,
    discussion: orNull(String(ctx.body.discussion || '')),
    discussed: bit(!!ctx.body.discussed),
    created_at: now,
    updated_at: now,
  };
  await insertRow(ctx.db, 'tl_agenda_items', row);

  return { item: itemOut(await mustItem(ctx, row.id)) };
}

/**
 * حذف بند. تكليفاته **مابتتحذفش** — بتتحول لتكليفات عامة على الاجتماع.
 * ده دلوقتي `ON DELETE SET NULL` على `item_id` في القاعدة نفسها.
 */
export async function act_deleteItem(ctx) {
  const it = await mustItem(ctx, ctx.body.id);
  const m = await mustMeeting(ctx, it.meeting_id);
  assertOpen(m);

  const freed = Number(await ctx.db.val(
    'SELECT COUNT(*) FROM tl_assignments WHERE item_id = ?', it.id) || 0);

  /* الختم الزمني للتكليفات المتحرّرة بيتحدّث زي القديم بالظبط */
  await ctx.db.batch([
    ctx.db.prep('UPDATE tl_assignments SET updated_at = ? WHERE item_id = ?',
      nowIso(), it.id),
    ctx.db.prep('DELETE FROM tl_agenda_items WHERE id = ?', it.id),
  ]);

  return { deleted: String(it.id), freed_assignments: freed };
}

/** الترتيب بيتبعت كقائمة معرّفات بالترتيب الجديد — مفيش drag & drop */
export async function act_reorderItems(ctx) {
  const m = await mustMeeting(ctx, ctx.body.meeting_id);
  assertOpen(m);

  const ids = ctx.body.ids;
  if (!ids || !Array.isArray(ids)) throw fail('BAD_ORDER', 'الترتيب مش مظبوط');

  const rows = await ctx.db.all(
    'SELECT id FROM tl_agenda_items WHERE meeting_id = ?', m.id);
  const own = new Set(rows.map((r) => String(r.id)));

  if (ids.length !== own.size) {
    throw fail('STALE_ORDER',
      'البنود اتغيّرت من جهاز تاني — حدّث الشاشة وأعد الترتيب');
  }

  const now = nowIso();
  const stmts = [];
  for (let i = 0; i < ids.length; i++) {
    const id = String(ids[i]);
    if (!own.has(id)) throw fail('BAD_ORDER', 'بند مش تابع للاجتماع ده');
    stmts.push(ctx.db.prep(
      'UPDATE tl_agenda_items SET "order" = ?, updated_at = ? WHERE id = ?',
      i + 1, now, id));
  }
  await ctx.db.batch(stmts);

  return { ordered: ids.length };
}

export async function act_setItemDiscussed(ctx) {
  const it = await mustItem(ctx, ctx.body.id);
  const m = await mustMeeting(ctx, it.meeting_id);
  assertOpen(m);

  await updateRow(ctx.db, 'tl_agenda_items',
    { discussed: bit(!!ctx.body.discussed), updated_at: nowIso() }, 'id', it.id);

  return { item: itemOut(await mustItem(ctx, it.id)) };
}

/* ═══════════════════════════════════════════════════════════════════════════
   مساعدات
   ═══════════════════════════════════════════════════════════════════════════ */

export async function mustMeeting(ctx, id) {
  if (!id) throw fail('NO_ID', 'الاجتماع مش محدد');
  const m = await ctx.db.one('SELECT * FROM tl_meetings WHERE id = ?', String(id));
  if (!m) throw fail('NO_MEETING', 'الاجتماع مش موجود');
  return m;
}

export async function mustItem(ctx, id) {
  if (!id) throw fail('NO_ID', 'البند مش محدد');
  const it = await ctx.db.one('SELECT * FROM tl_agenda_items WHERE id = ?', String(id));
  if (!it) throw fail('NO_ITEM', 'البند مش موجود');
  return it;
}

export function assertOpen(m) {
  if (String(m.status) === MSTATUS.closed) {
    throw fail('CLOSED', 'المحضر مغلق — افتحه تاني قبل أي تعديل');
  }
}

export function assertAssignmentsWritable(m) {
  if (yes(m.archived)) {
    throw fail('ARCHIVED', 'ده محضر من الأرشيف — مايتعدّلش');
  }
}

/**
 * المؤشران: التغطية (بنود نوقشت) والتنفيذ (تكليفات اتنفذت).
 * **بيتحسبوا لحظيًا ومابيتخزنوش** — استعلامين مجمّعين بدل قراءة تبويبين كاملين.
 */
export async function allMeetingStats(ctx) {
  const out = {};
  const slot = (id) => (out[id] ||= { items: 0, discussed: 0, assignments: 0, done: 0 });

  /* الاستعلامان مستقلان تمامًا فبيتنفّذوا مع بعض. القاعدة ممكن تكون في قارة
     تانية عن الـ Worker، وساعتها كل رحلة ذهاب وعودة زيادة بتتحس فعلًا. */
  const [itemRows, asgRows] = await Promise.all([
    ctx.db.all(
      `SELECT meeting_id, COUNT(*) AS items, SUM(discussed) AS discussed
         FROM tl_agenda_items GROUP BY meeting_id`),
    /* «ملغي» بره الحساب — زي القديم */
    ctx.db.all(
      `SELECT meeting_id, COUNT(*) AS n,
              SUM(CASE WHEN status = 'منفذ' THEN 1 ELSE 0 END) AS done
         FROM tl_assignments WHERE status != 'ملغي' GROUP BY meeting_id`),
  ]);

  for (const r of itemRows) {
    const sl = slot(String(r.meeting_id));
    sl.items = Number(r.items || 0);
    sl.discussed = Number(r.discussed || 0);
  }

  for (const r of asgRows) {
    const sl = slot(String(r.meeting_id));
    sl.assignments = Number(r.n || 0);
    sl.done = Number(r.done || 0);
  }

  return out;
}

export async function singleMeetingStats(ctx, meetingId) {
  const [itemRow, asgRow] = await Promise.all([
    ctx.db.one(
      `SELECT COUNT(*) AS items, SUM(discussed) AS discussed
         FROM tl_agenda_items WHERE meeting_id = ?`, String(meetingId)),
    ctx.db.one(
      `SELECT COUNT(*) AS n,
              SUM(CASE WHEN status = 'منفذ' THEN 1 ELSE 0 END) AS done
         FROM tl_assignments WHERE meeting_id = ? AND status != 'ملغي'`, String(meetingId)),
  ]);
  return {
    items: Number(itemRow?.items || 0),
    discussed: Number(itemRow?.discussed || 0),
    assignments: Number(asgRow?.n || 0),
    done: Number(asgRow?.done || 0),
  };
}

export async function attendCounts(ctx) {
  const out = {};
  /* الضيوف (حضور من غير حساب) بيتعدّوا مع الحاضرين — العدد للعرض بس */
  for (const r of await ctx.db.all(
    `SELECT meeting_id, COUNT(*) AS n FROM (
       SELECT meeting_id FROM tl_attendance
       UNION ALL SELECT meeting_id FROM tl_guest_attendance
     ) GROUP BY meeting_id`)) {
    out[String(r.meeting_id)] = Number(r.n || 0);
  }
  return out;
}

export async function singleAttendCount(ctx, meetingId) {
  const r = await ctx.db.one(
    `SELECT (SELECT COUNT(*) FROM tl_attendance WHERE meeting_id = ?1)
          + (SELECT COUNT(*) FROM tl_guest_attendance WHERE meeting_id = ?1) AS n`,
    String(meetingId));
  return Number(r?.n || 0);
}

export function meetingCard(m, stats, attCounts) {
  const st = (stats && (stats[String(m.id)] || (stats.items !== undefined ? stats : null))) ||
    { items: 0, discussed: 0, assignments: 0, done: 0 };
  const att = typeof attCounts === 'number'
    ? attCounts
    : Number((attCounts || {})[String(m.id)] || 0);

  return {
    id: m.id,
    title: s(m.title),
    date: ymd(m.date),
    status: s(m.status) || MSTATUS.draft,
    location: s(m.location),
    /* أرشيف = محضر من قبل التطبيق، مرجع بس ومالوش نقط (0010_tl_archive) */
    archived: yes(m.archived),
    attendees_count: att,
    items_count: st.items,
    discussed_count: st.discussed,
    assignments_count: st.assignments,
    done_count: st.done,
    coverage: st.items ? Math.round((st.discussed / st.items) * 100) : null,
    execution: st.assignments ? Math.round((st.done / st.assignments) * 100) : null,
    created_by: s(m.created_by),
    created_at: isoOf(m.created_at),
    updated_at: isoOf(m.updated_at),
  };
}

/** كارت اجتماع واحد — بيعيد قراءته من القاعدة بعد أي كتابة باستعلام مفهرس على الاجتماع بس */
export async function cardOf(ctx, id) {
  const m = await mustMeeting(ctx, id);
  const [stats, att] = await Promise.all([
    singleMeetingStats(ctx, m.id),
    singleAttendCount(ctx, m.id),
  ]);
  return meetingCard(m, stats, att);
}

/** الحضور بأسمائهم ومراكزهم — المرتَّبون الأول، وبعدين اللي r:0 */
export async function attendeesOf(ctx, meetingId) {
  const rows = await ctx.db.all(
    `SELECT a.user_id AS u, a.rank AS r, u.name AS name
       FROM tl_attendance a LEFT JOIN tl_users u ON u.id = a.user_id
      WHERE a.meeting_id = ?`, meetingId);

  const out = rows.map((r) => ({
    u: String(r.u),
    r: Number(r.r || 0),
    name: r.name === null || r.name === undefined ? '(محذوف)' : String(r.name),
  }));

  out.sort((a, b) => {
    if ((a.r === 0) !== (b.r === 0)) return a.r === 0 ? 1 : -1;
    if (a.r !== b.r) return a.r - b.r;
    return arCompare(a.name, b.name);
  });
  return out;
}

/**
 * حضور من غير حساب — أسماء بس بترتيب المحضر الأصلي. مالهمش نقط لأنهم
 * مش في `tl_users` أصلًا. (اتعمل لأرشيف المحاضر القديمة)
 */
export async function guestsOf(ctx, meetingId) {
  const rows = await ctx.db.all(
    'SELECT name FROM tl_guest_attendance WHERE meeting_id = ? ORDER BY "order" ASC, name ASC',
    meetingId);
  return rows.map((r) => String(r.name));
}

export function itemOut(it) {
  return {
    id: it.id,
    meeting_id: it.meeting_id,
    order: Number(it.order || 0),
    title: s(it.title),
    discussion: s(it.discussion),
    discussed: yes(it.discussed),
    created_at: isoOf(it.created_at),
    updated_at: isoOf(it.updated_at),
  };
}

export function asgOut(a) {
  return {
    id: a.id,
    meeting_id: s(a.meeting_id),
    item_id: s(a.item_id),
    text: s(a.text),
    assignee_kind: s(a.assignee_kind),
    assignee_id: s(a.assignee_id),
    sector_id: s(a.sector_id),
    assignee_name: s(a.assignee_name),
    sector_leader_name: a.sector_leader_name ? s(a.sector_leader_name) : null,
    deadline: ymd(a.deadline),
    status: s(a.status),
    /* استثناء تكرار التذكير — '' معناها «امشي على الإعداد العام» */
    remind_every_days:
      (a.remind_every_days === null || a.remind_every_days === undefined)
        ? '' : Number(a.remind_every_days),
    done_at: isoOf(a.done_at === null ? '' : a.done_at),
    /* «اتنفذ يوم كذا» مستني اعتماد المدير — '' = مفيش طلب (0011_tl_done_claim) */
    done_claim: ymd(a.done_claim),
    done_claim_by: s(a.done_claim_by),
    done_claim_at: isoOf(a.done_claim_at === null || a.done_claim_at === undefined ? '' : a.done_claim_at),
    created_by: s(a.created_by),
    created_at: isoOf(a.created_at),
    updated_at: isoOf(a.updated_at),
  };
}

export function commentOut(c) {
  return {
    id: c.id,
    assignment_id: c.assignment_id,
    author_id: s(c.author_id),
    author_name: s(c.author_name),
    body: s(c.body),
    created_at: isoOf(c.created_at),
  };
}

async function nextOrder(ctx, meetingId) {
  const max = await ctx.db.val(
    'SELECT MAX("order") FROM tl_agenda_items WHERE meeting_id = ?', meetingId);
  return Number(max || 0) + 1;
}
