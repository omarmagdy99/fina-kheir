/**
 * لجنة الطلائع — البحث (توأم `07-search.gs`)
 * =============================================================================
 * شاشة واحدة بتدوّر في تلات أماكن مرة واحدة:
 *   الاجتماعات : title
 *   البنود     : title + discussion
 *   التكليفات  : text + assignee_name
 *
 * **التصفية بالصلاحيات بتحصل هنا قبل الرد** — مش في الواجهة:
 *   • من غير p_view_minutes (ولا p_edit_minutes) → مفيش اجتماعات ولا بنود خالص.
 *   • من غير p_view_all_assignments (ولا p_edit_assignments) → تكليفاته هو بس.
 *
 * ليه التطبيع في الكود مش في SQL؟ لأن `LIKE` في SQLite مابيعرفش قواعد العربي
 * (أ/إ/آ ← ا، و ة ← ه، والتشكيل)، ولو دوّرنا بيه هنفقد نص النتايج. الجداول
 * هنا صغيرة (محاضر لجنة)، والقراءة الكاملة أرخص بكتير من نتيجة ناقصة.
 * =============================================================================
 */

import { fail, yes, ymd, isoOf, normText } from './util.js';
import { s } from './db.js';

export const SEARCH_LIMIT = 50;      // سقف لكل مجموعة
export const SNIPPET_PAD = 45;       // حروف قبل وبعد موضع المطابقة

export async function act_search(ctx) {
  const q = normText(ctx.body.q);
  if (q.length < 2) throw fail('SHORT_QUERY', 'اكتب حرفين على الأقل');

  const from = ctx.body.from ? ymd(ctx.body.from) : '';
  const to = ctx.body.to ? ymd(ctx.body.to) : '';
  const status = String(ctx.body.status || '').trim();
  const dir = ctx.body.sort === 'asc' ? 1 : -1;        // الافتراضي: الأحدث أولًا

  const seesMinutes = yes(ctx.user.p_view_minutes) || yes(ctx.user.p_edit_minutes);
  const seesAll = yes(ctx.user.p_view_all_assignments) || yes(ctx.user.p_edit_assignments);

  const out = {
    q,
    from, to,
    meetings: [], items: [], assignments: [],
    more: { meetings: false, items: false, assignments: false },
    scope: { minutes: seesMinutes, all_assignments: seesAll },
  };

  /* ---------- خريطة الاجتماعات (بتستخدم في التلات مجموعات) ---------- */
  const meets = {};
  for (const m of await ctx.db.all('SELECT id, title, date, status FROM tl_meetings')) {
    meets[String(m.id)] = {
      id: String(m.id),
      title: s(m.title),
      date: ymd(m.date),
      status: s(m.status),
    };
  }

  /* ---------- الاجتماعات ---------- */
  if (seesMinutes) {
    for (const key of Object.keys(meets)) {
      const mm = meets[key];
      if (!inSearchRange(mm.date, from, to)) continue;

      const hit = hitOf(mm.title, q);
      if (!hit) continue;

      out.meetings.push({
        id: mm.id, title: mm.title, date: mm.date, status: mm.status, snippet: hit,
      });
    }
  }

  /* ---------- البنود ---------- */
  if (seesMinutes) {
    for (const it of await ctx.db.all('SELECT * FROM tl_agenda_items')) {
      const parent = meets[String(it.meeting_id)];
      if (!parent) continue;
      if (!inSearchRange(parent.date, from, to)) continue;

      /* العنوان الأول: لو المطابقة فيه المقتطف يبقى أوضح */
      const h = hitOf(s(it.title), q) || hitOf(s(it.discussion), q);
      if (!h) continue;

      out.items.push({
        id: it.id,
        meeting_id: it.meeting_id,
        meeting_title: parent.title,
        meeting_date: parent.date,
        order: Number(it.order || 0),
        title: s(it.title),
        discussed: yes(it.discussed),
        snippet: h,
      });
    }
  }

  /* ---------- التكليفات ---------- */
  /* التصفية بالصلاحية والحالة في الاستعلام نفسه — مش بعد القراءة:
     من غير p_view_all_assignments: تكليفاته هو + تكليفات القطاعات اللي هو مسؤولها */
  let asgSql = `SELECT a.*, lu.name AS sector_leader_name
                  FROM tl_assignments a
                  LEFT JOIN tl_sectors s ON s.id = a.sector_id
                  LEFT JOIN tl_users lu ON lu.id = s.leader_id
                 WHERE 1=1`;
  const asgArgs = [];
  if (!seesAll) {
    asgSql += ' AND (a.assignee_id = ? OR a.sector_id IN (SELECT id FROM tl_sectors WHERE leader_id = ?))';
    asgArgs.push(ctx.user.id, ctx.user.id);
  }
  if (status) {
    asgSql += ' AND a.status = ?';
    asgArgs.push(status);
  }
  const asgs = await ctx.db.all(asgSql, ...asgArgs);

  for (const a of asgs) {
    const st = s(a.status);
    if (status && st !== status) continue;

    const deadline = ymd(a.deadline);
    const parentM = meets[String(a.meeting_id)];
    const when = deadline || (parentM ? parentM.date : '');
    if (!inSearchRange(when, from, to)) continue;

    const ha = hitOf(s(a.text), q) || hitOf(s(a.assignee_name), q) || (a.sector_leader_name ? hitOf(s(a.sector_leader_name), q) : null);
    if (!ha) continue;

    out.assignments.push({
      id: a.id,
      meeting_id: s(a.meeting_id),
      meeting_title: parentM ? parentM.title : '(اجتماع محذوف)',
      meeting_date: parentM ? parentM.date : '',
      item_id: s(a.item_id),
      text: s(a.text),
      assignee_kind: s(a.assignee_kind),
      assignee_name: s(a.assignee_name),
      assignee_id: s(a.assignee_id),
      sector_id: s(a.sector_id),
      sector_leader_name: a.sector_leader_name ? s(a.sector_leader_name) : null,
      deadline,
      status: st,
      done_at: isoOf(a.done_at === null ? '' : a.done_at),
      snippet: ha,
    });
  }

  /* الترتيب بتاريخ الاجتماع **قبل** السقف — وإلا «الأقدم أولًا» هترتّب
     خمسين عشوائيين بدل ما تجيب الأقدم فعلًا */
  for (const [key, field] of [['meetings', 'date'], ['items', 'meeting_date'], ['assignments', 'meeting_date']]) {
    out[key].sort((a, b) => dir * String(a[field]).localeCompare(String(b[field])) ||
                            (a.order || 0) - (b.order || 0));
    out.more[key] = out[key].length > SEARCH_LIMIT;
    out[key] = out[key].slice(0, SEARCH_LIMIT);
  }

  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
   التطبيع مع تتبّع المواضع
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * نفس قواعد `normText` بالظبط، بس بترجّع كمان خريطة:
 * map[i] = موضع الحرف الأصلي المقابل للحرف رقم i في النص المطبّع.
 *
 * ⚠️ أي تعديل في `normText` لازم يتعمل هنا — وإلا المقتطف هيتقص غلط.
 *    في اختبار (`test/search.test.js`) بيتأكد إن `normMap(x).norm === normText(x)`
 *    على عيّنات، فالانحراف بيتمسك بدل ما يعدّي بصمت.
 */
export function normMap(str0) {
  const str = String(str0 === null || str0 === undefined ? '' : str0);
  let out = '';
  const map = [];
  let lastSpace = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str.charAt(i);
    const code = str.charCodeAt(i);

    /* التشكيل والتطويل بيتشالوا خالص */
    if ((code >= 0x064B && code <= 0x0652) || code === 0x0640) continue;

    let c = ch;
    if (ch === 'أ' || ch === 'إ' || ch === 'آ' || ch === 'ٱ') c = 'ا';
    else if (ch === 'ة') c = 'ه';
    else if (ch === 'ى') c = 'ي';
    else if (ch === 'ؤ') c = 'و';
    else if (ch === 'ئ') c = 'ي';
    else if (code >= 0x0660 && code <= 0x0669) c = String(code - 0x0660);
    else if (code >= 0x06F0 && code <= 0x06F9) c = String(code - 0x06F0);

    if (/\s/.test(c)) {
      if (lastSpace || out.length === 0) continue;    // مسافات متتالية أو بداية
      c = ' ';
      lastSpace = true;
    } else {
      lastSpace = false;
      c = c.toLowerCase();
    }

    out += c;
    map.push(i);
  }

  while (out.length && out.charAt(out.length - 1) === ' ') {
    out = out.substring(0, out.length - 1);
    map.pop();
  }

  return { norm: out, map };
}

/**
 * بيرجّع { text, mark } أو null لو مفيش مطابقة.
 *   text : مقتطف من النص **الأصلي** حوالين المطابقة (بتشكيله وهمزاته)
 *   mark : الجزء الأصلي اللي طابق — الواجهة بتلوّنه
 */
export function hitOf(original, q) {
  if (!original) return null;

  const nm = normMap(original);
  const at = nm.norm.indexOf(q);
  if (at < 0) return null;

  const endN = at + q.length;
  const markStart = nm.map[at];
  const markEnd = (endN < nm.map.length ? nm.map[endN] : original.length);

  const start = Math.max(0, at - SNIPPET_PAD);
  const end = Math.min(nm.norm.length, endN + SNIPPET_PAD);
  const cutStart = nm.map[start];
  const cutEnd = (end < nm.map.length ? nm.map[end] : original.length);

  let text = String(original).substring(cutStart, cutEnd);
  if (start > 0) text = '…' + text;
  if (end < nm.norm.length) text = text + '…';

  return { text, mark: String(original).substring(markStart, markEnd) };
}

export function inSearchRange(day, from, to) {
  if (!from && !to) return true;      // من غير مدى = كل حاجة، حتى اللي من غير تاريخ
  if (!day) return false;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}
