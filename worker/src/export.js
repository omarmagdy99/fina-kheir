/**
 * لجنة الطلائع — تصدير المحضر
 * =============================================================================
 * **مافيش مولّد PDF على الإيدج**، فالرد HTML جاهز للطباعة بنفس الشكل
 * { filename, mime, base64 }: المستخدم بيدوس «طباعة» ← «حفظ كـ PDF»،
 * والمتصفح هو اللي بيشكّل الحروف العربية.
 *
 * الشكل كله في `minutes-template.js` (نفس قالب محضر 6 أكتوبر 2026). هنا بس:
 * الصلاحيات، وقراءة الاجتماع، وتحويله لبيانات القالب. العنوان واسم الملف =
 * **عنوان الاجتماع في التطبيق**.
 *
 * `p_export` **لوحدها مش كفاية** — لازم كمان صلاحية قراءة المحاضر،
 * مايصحّش حد يصدّر محضر مش مسموح له يقراه.
 * =============================================================================
 */

import { s } from './db.js';
import { mustMeeting, attendeesOf, guestsOf } from './meetings.js';
import { fail, yes, ymd, base64FromBytes, ASTATUS } from './util.js';
import { renderMinutesHtml, polish, toBlocks, group } from './minutes-template.js';

export async function act_exportPdf(ctx) {
  if (!yes(ctx.user.p_view_minutes) && !yes(ctx.user.p_edit_minutes)) {
    throw fail('FORBIDDEN', 'مالكش صلاحية قراءة المحاضر');
  }

  const m = await mustMeeting(ctx, ctx.body.id);
  const [attendees, guests, items, asgs, sectorRows] = await Promise.all([
    attendeesOf(ctx, m.id),
    guestsOf(ctx, m.id),
    ctx.db.all('SELECT * FROM tl_agenda_items WHERE meeting_id = ? ORDER BY "order" ASC', m.id),
    ctx.db.all(
      `SELECT a.item_id, a.text, a.deadline, a.status, a.assignee_kind,
              COALESCE(s.name, a.assignee_name) AS assignee_name, a.sector_id
         FROM tl_assignments a
         LEFT JOIN tl_sectors s ON s.id = a.sector_id
        WHERE a.meeting_id = ? ORDER BY a.created_at, a.rowid`, m.id),
    ctx.db.all('SELECT id, name, active FROM tl_sectors ORDER BY "order", rowid'),
  ]);

  /* أعمدة المصفوفة: القطاعات المفعّلة + أي قطاع موقوف عليه تكليف هنا */
  const live = asgs.filter((a) => s(a.status) !== ASTATUS.cancelled);
  const used = new Set(live.map((a) => s(a.sector_id)).filter(Boolean));
  const sectors = sectorRows.filter((r) => yes(r.active) || used.has(s(r.id))).map((r) => s(r.name));

  const rows = live.map((a) => ({ ...a, deadline: a.deadline ? ymd(a.deadline) : '' }));
  const itemIds = new Set(items.map((it) => String(it.id)));
  const title = cleanTitle(m.title) || 'محضر اجتماع';

  const data = polish({
    title,
    date: ymd(m.date),
    footer: 'لجنة الطلائع — القاهرة',
    sectors,
    attendees: [...attendees.map((a) => s(a.name)), ...guests.map((g) => s(g))],
    items: items.map((it) => {
      const blocks = toBlocks(it.discussion);
      if (!blocks.length && !yes(it.discussed)) blocks.push({ empty: 'لم يُناقش هذا البند في الاجتماع.' });
      return {
        title: s(it.title),
        blocks,
        assignments: group(rows.filter((a) => s(a.item_id) === String(it.id)), sectors),
      };
    }),
    general: group(rows.filter((a) => !itemIds.has(s(a.item_id))), sectors),
  });

  return {
    filename: safeName(title) + '.html',
    mime: 'text/html;charset=utf-8',
    base64: base64FromBytes(new TextEncoder().encode(withPrintBar(renderMinutesHtml(data)))),
  };
}

/* أنماط الشاشة بس + زرار الطباعة — الورقة المطبوعة هي القالب زي ما هو */
const SCREEN_CSS = `
.printbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 14px; font-size: 13px; }
.printbar button { font: inherit; font-weight: 700; cursor: pointer; color: #fff; background: #166534;
  border: 0; border-radius: 8px; padding: 9px 18px; min-height: 44px; }
@media screen {
  body { max-width: 800px; margin: 0 auto; padding: 14px; }
  .matrix { display: block; overflow-x: auto; }
}
@media print { .printbar { display: none !important; } }
`;

function withPrintBar(html) {
  const bar = '<div class="printbar">' +
    /* الخط من الشبكة — نستناه قبل الطباعة */
    '<button type="button" onclick="document.fonts.ready.then(function(){window.print()})">طباعة / حفظ كـ PDF</button>' +
    '<span>اختار «حفظ كـ PDF» من قائمة الطابعة.</span></div>';
  return html
    .replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">')
    .replace('</head>', () => `<style>${SCREEN_CSS}</style></head>`)
    .replace('<body>', () => '<body>' + bar);
}

/* حروف مخفية (U+2060 وأمثالها) بتيجي مع اللصق */
function cleanTitle(v) {
  return s(v).replace(/[\u200B-\u200F\u2060-\u2064\uFEFF]/g, '').trim();
}

/** اسم ملف من غير محارف بتكسّر التنزيل */
export function safeName(v) {
  return String(v).replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
}
