/**
 * لجنة الطلائع — نظام النقط والترتيب (توأم `06-points.gs`)
 * =============================================================================
 * ⚠️ النقط **بتتحسب لحظيًا من الداتا الخام ومابتتخزّنش**. تغيير أي إعداد
 *    بيعيد حساب الماضي كله. ده مقصود.
 *
 * جهتان مستقلتان:
 *   • الحضور  : من اجتماعات «منعقد» و«مغلق» بس. شرائح ثابتة عشان حجم
 *               الاجتماع مايأثرش. المدى بـ **تاريخ الاجتماع**.
 *   • التنفيذ : على تكليفات الأفراد المسجّلين بس — «اسم حر» مالوش نقط.
 *               المدى بـ **`deadline`** مش بتاريخ الاجتماع ولا `done_at`.
 *
 * الحساب اتنقل بالحرف من الأصل — حتى التفاصيل اللي بتبان صغيرة:
 *   • الفرد اللي انضم **بعد** تاريخ الاجتماع مايتحسبش غايب ولا يتعدّ.
 *   • «منفذ» من غير `done_at` بيتعامل كمتأخر (الأحوط).
 *   • المقارنة **باليوم مش بالساعة**.
 *   • تكليف من غير `deadline` بيتشال من الحساب خالص.
 *   • اجتماع `archived = 1` (أرشيف ما قبل التطبيق) بره الجهتين خالص.
 * =============================================================================
 */

import { pointSettings } from './users.js';
import { fail, yes, ymd, todayYmd, isYmd, arCompare, isoOf, MSTATUS, ASTATUS } from './util.js';

/* ═══════════════════════════════════════════════════════════════════════════
   العمليات
   ═══════════════════════════════════════════════════════════════════════════ */

export async function act_leaderboard(ctx) {
  const range = readRange(ctx.body);
  let mode = String((ctx.body && ctx.body.mode) || 'الاتنين');
  if (mode !== 'حضور' && mode !== 'تنفيذ' && mode !== 'الاتنين') mode = 'الاتنين';

  const scope = String((ctx.body && ctx.body.scope) || 'users');

  if (scope === 'sectors') {
    /* القطاع مابيحضرش اجتماعات — فلو وضع العرض حضور بس بنرجع قائمة فاضية فورًا */
    if (mode === 'حضور') {
      return {
        from: range.from, to: range.to, mode, scope,
        settings: await pointSettings(ctx),
        rows: [],
      };
    }

    const rows = await computeSectorPoints(ctx, range.from, range.to);
    rankRows(rows, mode);

    return {
      from: range.from, to: range.to, mode, scope,
      settings: await pointSettings(ctx),
      rows,
    };
  }

  const rows = await computePoints(ctx, range.from, range.to, null);
  rankRows(rows, mode);

  return {
    from: range.from, to: range.to, mode, scope: 'users',
    settings: await pointSettings(ctx),
    rows,
  };
}

/** نقط الفرد نفسه — متاحة للكل من غير أي صلاحية إضافية، **من غير المركز** */
export async function act_myPoints(ctx) {
  const range = readRange(ctx.body);
  const rows = await computePoints(ctx, range.from, range.to, ctx.user.id);

  return {
    from: range.from, to: range.to,
    settings: await pointSettings(ctx),
    points: rows.length ? rows[0] : emptyRow(ctx.user.id, ctx.user.name),
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   الحساب
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @param {string} from  yyyy-MM-dd أو '' = من البداية
 * @param {string} to    yyyy-MM-dd أو '' = لحد النهاردة
 * @param {string|null} onlyUserId  لو موجود بيرجّع صف واحد بس
 */
export async function computePoints(ctx, from, to, onlyUserId) {
  const st = await pointSettings(ctx);
  const today = todayYmd();

  /* ---------- الأفراد اللي بيدخلوا الحساب: المفعَّلون والأكتيف بس ---------- */
  const userRows = onlyUserId
    ? await ctx.db.all(
        'SELECT id, name, created_at FROM tl_users WHERE active = 1 AND id = ?',
        String(onlyUserId))
    /* لوحة الترتيب الكاملة بتستبعد كمان اللي متعلّم عليهم «مش أكتيف» (reminder_on = 0).
       نقط الفرد لنفسه (myPoints) مابتتأثرش — بيشوف نقطه عادي. */
    : await ctx.db.all('SELECT id, name, created_at FROM tl_users WHERE active = 1 AND reminder_on = 1');

  const users = {};
  const order = [];
  for (const u of userRows) {
    const id = String(u.id);
    users[id] = emptyRow(id, String(u.name));
    /* تاريخ الانضمام: الغياب مابيتحسبش عن اجتماعات قبل ما الفرد يتضاف */
    users[id]._joined = ymd(u.created_at);
    order.push(id);
  }
  if (!order.length) return [];

  /* ---------- الحضور ---------- */
  /* اجتماعات الأرشيف (محاضر ما قبل التطبيق) مرجع بس — مالهاش نقط */
  let meetSql = `SELECT id, date FROM tl_meetings WHERE status IN (?, ?) AND archived = 0`;
  const meetArgs = [MSTATUS.held, MSTATUS.closed];
  if (from && to) { meetSql += ` AND date >= ? AND date <= ?`; meetArgs.push(from, to); }
  else if (from) { meetSql += ` AND date >= ?`; meetArgs.push(from); }
  else if (to) { meetSql += ` AND date <= ?`; meetArgs.push(to); }

  const inRangeMeetings = await ctx.db.all(meetSql, ...meetArgs);

  if (inRangeMeetings.length) {
    /* قراءة واحدة للحضور — مقيدة بالفرد لو الحساب لفردي */
    const rankByMeeting = {};
    const attSql = onlyUserId
      ? 'SELECT meeting_id, user_id, rank FROM tl_attendance WHERE user_id = ?'
      : 'SELECT meeting_id, user_id, rank FROM tl_attendance';
    const attArgs = onlyUserId ? [String(onlyUserId)] : [];
    for (const r of await ctx.db.all(attSql, ...attArgs)) {
      (rankByMeeting[String(r.meeting_id)] ||= {})[String(r.user_id)] = Number(r.rank || 0);
    }

    for (const m of inRangeMeetings) {
      const mdate = ymd(m.date);
      const rankOf = rankByMeeting[String(m.id)] || {};

      for (const uid of order) {
        const u = users[uid];
        const present = Object.prototype.hasOwnProperty.call(rankOf, uid);

        if (!present) {
          /* انضم بعد الاجتماع؟ مايتحسبش غايب — وإلا كل فرد جديد يبدأ برصيد غياب */
          if (u._joined && mdate && u._joined > mdate) continue;
          u.absent++;
          u.attend_points += st.absent;
          u.meetings++;
          continue;
        }

        const r = rankOf[uid];
        u.meetings++;
        if (r === 1) { u.firsts++; u.attend_points += st.first; }
        else if (r >= 2 && r <= st.topSize) { u.top++; u.attend_points += st.top; }
        else { u.present++; u.attend_points += st.present; }
      }
    }
  }

  /* ---------- تنفيذ التكليفات ---------- */
  let asgSql = `SELECT assignee_id, assignee_kind, status, deadline, done_at
     FROM tl_assignments
    WHERE assignee_id IS NOT NULL AND assignee_kind = 'فرد' AND status != 'ملغي'
      AND meeting_id NOT IN (SELECT id FROM tl_meetings WHERE archived = 1)`;
  const asgArgs = [];
  if (onlyUserId) {
    asgSql += ` AND assignee_id = ?`;
    asgArgs.push(String(onlyUserId));
  }
  if (from && to) { asgSql += ` AND deadline >= ? AND deadline <= ?`; asgArgs.push(from, to); }
  else if (from) { asgSql += ` AND deadline >= ?`; asgArgs.push(from); }
  else if (to) { asgSql += ` AND deadline <= ?`; asgArgs.push(to); }

  const asgs = await ctx.db.all(asgSql, ...asgArgs);

  for (const a of asgs) {
    const aid = String(a.assignee_id || '');
    if (!aid || !users[aid]) continue;              // مستخدم موقوف أو بره التصفية

    const deadline = ymd(a.deadline);
    if (!deadline) continue;                        // من غير موعد = مالوش مكان في المدة
    if (!inRange(deadline, from, to)) continue;

    const row = users[aid];
    const stt = String(a.status || '');

    if (stt === ASTATUS.done) {
      /* المقارنة **باليوم مش بالساعة**: تنفيذ 11 بالليل في يوم الموعد = في الميعاد.
         و«منفذ» من غير done_at (مايفترضش يحصل) بيتعامل كمتأخر — الأحوط. */
      const doneDay = isoOf(a.done_at === null ? '' : a.done_at).slice(0, 10);
      if (doneDay && doneDay <= deadline) { row.ontime++; row.task_points += st.ontime; }
      else { row.late++; row.task_points += st.late; }
      continue;
    }

    if (stt === ASTATUS.open && deadline < today) {
      row.missed++;
      row.task_points += st.missed;
    }
    /* معلق ولسه في وقته = صفر، ومابيتعدّش في أي خانة */
  }

  return order.map((id) => {
    const row = users[id];
    delete row._joined;
    row.total = row.attend_points + row.task_points;
    return row;
  });
}

/**
 * حساب نقط القطاعات لحظيًا من تكليفاتها:
 *   • القطاع مابيحضرش اجتماعات — النقط من التنفيذ فقط.
 *   • المدى الزمني بـ deadline مش بتاريخ الاجتماع ولا done_at.
 *   • التكليف الملغي بره الحساب بالكامل زي الأفراد بالظبط.
 *   • التكليف من غير deadline بره الحساب.
 *
 * @param {string} from  yyyy-MM-dd أو '' = من البداية
 * @param {string} to    yyyy-MM-dd أو '' = لحد النهاردة
 */
export async function computeSectorPoints(ctx, from, to) {
  const st = await pointSettings(ctx);
  const today = todayYmd();

  /* القطاعات المفعَّلة بس، بنفس ترتيب العرض المعتمد */
  const sectorRows = await ctx.db.all(
    `SELECT s.id, s.name, s.leader_id, lu.name AS leader_name
       FROM tl_sectors s
       LEFT JOIN tl_users lu ON lu.id = s.leader_id
      WHERE s.active = 1
      ORDER BY s."order" ASC, s.created_at ASC`);

  const sectors = {};
  const order = [];
  for (const s of sectorRows) {
    const id = String(s.id);
    sectors[id] = emptySectorRow(id, String(s.name), s.leader_name, s.leader_id);
    order.push(id);
  }
  if (!order.length) return [];

  /* تنفيذ تكليفات القطاعات — التكليفات المسندة لقطاع ومش ملغية */
  let asgSql = `SELECT sector_id, assignee_kind, status, deadline, done_at
     FROM tl_assignments
    WHERE sector_id IS NOT NULL AND assignee_kind = 'قطاع' AND status != 'ملغي'
      AND meeting_id NOT IN (SELECT id FROM tl_meetings WHERE archived = 1)`;
  const asgArgs = [];
  if (from && to) { asgSql += ` AND deadline >= ? AND deadline <= ?`; asgArgs.push(from, to); }
  else if (from) { asgSql += ` AND deadline >= ?`; asgArgs.push(from); }
  else if (to) { asgSql += ` AND deadline <= ?`; asgArgs.push(to); }

  const asgs = await ctx.db.all(asgSql, ...asgArgs);

  const ontimePts = st.sector_ontime !== undefined ? st.sector_ontime : 2;
  const latePts = st.sector_late !== undefined ? st.sector_late : 1;
  const missedPts = st.sector_missed !== undefined ? st.sector_missed : -1;

  for (const a of asgs) {
    const sid = String(a.sector_id || '');
    if (!sid || !sectors[sid]) continue;              // قطاع موقوف أو مش مسجّل

    const deadline = ymd(a.deadline);
    if (!deadline) continue;                        // من غير موعد = مالوش مكان في المدة
    if (!inRange(deadline, from, to)) continue;

    const row = sectors[sid];
    const stt = String(a.status || '');

    if (stt === ASTATUS.done) {
      /* المقارنة باليوم مش بالساعة، والمنفذ من غير done_at بيتحسب متأخر — الأحوط */
      const doneDay = isoOf(a.done_at === null ? '' : a.done_at).slice(0, 10);
      if (doneDay && doneDay <= deadline) { row.ontime++; row.task_points += ontimePts; }
      else { row.late++; row.task_points += latePts; }
      continue;
    }

    if (stt === ASTATUS.open && deadline < today) {
      row.missed++;
      row.task_points += missedPts;
    }
    /* معلق ولسه في وقته = صفر، ومابيتعدّش في أي خانة */
  }

  return order.map((id) => {
    const row = sectors[id];
    row.total = row.task_points;
    return row;
  });
}

/** الترتيب تنازلي بالإجمالي حسب الجهة، والتعادل أبجديًا بالاسم */
export function rankRows(rows, mode) {
  rows.sort((a, b) => {
    const av = modeTotal(a, mode), bv = modeTotal(b, mode);
    if (av !== bv) return bv - av;
    return arCompare(a.name, b.name);
  });

  /* ترتيب تنافسي زي الحضور: المتعادلون نفس المركز واللي بعدهم يقفز */
  for (let i = 0; i < rows.length; i++) {
    rows[i].shown_total = modeTotal(rows[i], mode);
    rows[i].rank = (i > 0 && rows[i].shown_total === rows[i - 1].shown_total)
      ? rows[i - 1].rank
      : i + 1;
  }
}

function modeTotal(row, mode) {
  if (mode === 'حضور') return row.attend_points;
  if (mode === 'تنفيذ') return row.task_points;
  return row.total;
}

/* ═══════════════════════════════════════════════════════════════════════════
   مساعدات
   ═══════════════════════════════════════════════════════════════════════════ */

export function emptyRow(id, name) {
  return {
    user_id: id, name,
    attend_points: 0, task_points: 0, total: 0,
    firsts: 0, top: 0, present: 0, absent: 0, meetings: 0,
    ontime: 0, late: 0, missed: 0,
  };
}

export function emptySectorRow(id, name, leader_name = null, leader_id = null) {
  return {
    sector_id: id, id, name,
    leader_name: leader_name ? String(leader_name) : null,
    leader_id: leader_id ? String(leader_id) : null,
    attend_points: 0, task_points: 0, total: 0,
    firsts: 0, top: 0, present: 0, absent: 0, meetings: 0,
    ontime: 0, late: 0, missed: 0,
  };
}

export function readRange(body) {
  const from = body && body.from ? ymd(body.from) : '';
  const to = body && body.to ? ymd(body.to) : '';
  if (from && !isYmd(from)) throw fail('BAD_DATE', 'تاريخ البداية مش مظبوط');
  if (to && !isYmd(to)) throw fail('BAD_DATE', 'تاريخ النهاية مش مظبوط');
  if (from && to && from > to) throw fail('BAD_RANGE', 'البداية بعد النهاية');
  return { from, to };
}

export function inRange(day, from, to) {
  if (!day) return false;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}
