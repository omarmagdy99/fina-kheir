/**
 * قالب محضر الاجتماع (شكل محضر 6 أكتوبر 2026) — مصدر واحد للموقع وللأدوات المحلية
 * =============================================================================
 * بيستعمله `export.js` (زرار التصدير في الموقع) و`docs/minutes/template/`
 * (from-db · polish · render). دوال نقية: مفيش ملفات ولا قاعدة بيانات.
 *
 * 🔴 ماتغيّرش شكل القالب إلا لو المالك طلب.
 * =============================================================================
 */

export const MINUTES_CSS = `
:root {
  --green: #166534; --green-d: #0f3d22; --green2: #2f855a; --gold: #b7892b; --brown: #7a5a14;
  --ink: #14221a; --muted: #5f6f66; --line: #d9e7dd; --soft: #f6faf7; --mint: #e9f4ec; --sand: #fbf3df;
}
@page {
  size: A4; margin: 14mm 14mm 16mm;
  @bottom-center { content: "صفحة " counter(page, arabic-indic) " من " counter(pages, arabic-indic);
    font: 11.3px Cairo, Tahoma, sans-serif; color: #7d8a82; }
}
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font: 14px/1.85 Cairo, "Segoe UI", Tahoma, sans-serif; color: var(--ink); background: #fff; }
p { margin: 4px 0 8px; text-align: justify; }
ul { margin: 4px 0 10px; padding: 0 20px 0 0; }
li { margin: 2px 0; text-align: justify; }
li::marker { color: var(--green2); font-size: 1.1em; }

.hero { display: flex; align-items: center; gap: 14px; padding: 20px 22px; border-radius: 14px;
  color: #fff; background: linear-gradient(110deg, var(--green-d) 0%, #1a6b3c 55%, #1f7a45 100%); border-bottom: 5px solid var(--gold); height: 120px; padding-top: 14px; padding-bottom: 14px; }
.hero small { opacity: .85; font-size: 12px; }
.hero h1 { margin: 0; font-size: 25px; font-weight: 800; line-height: 1.4; }
.hero .date { font-size: 14px; opacity: .95; }
.logo { width: 58px; height: 58px; border-radius: 50%; background: var(--sand); color: var(--green-d);
  display: flex; align-items: center; justify-content: center; font-size: 34px; font-weight: 800; line-height: 1;
  padding-bottom: 6px; border: 3px solid var(--gold); flex: none; }

.stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 12px 0; }
.stats div { background: var(--soft); border: 1px solid var(--line); border-radius: 10px; padding: 6px 14px 5px; text-align: center; }
.stats b { display: block; font-size: 21px; font-weight: 800; color: var(--green); line-height: 1.5; }
.stats span { font-size: 11.3px; color: var(--muted); }

.att { border: 1px solid var(--line); border-radius: 10px; padding: 10px 16px 12px; margin-bottom: 14px; }
.att h3 { margin: 0 0 6px; font-size: 15.3px; font-weight: 800; color: var(--green); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chips span { background: var(--mint); color: var(--green-d); border-radius: 999px; padding: 0 12px; line-height: 24px; font-size: 12.7px; font-weight: 600; }

h2.top { font-size: 17.3px; font-weight: 800; margin: 18px 0 4px; padding-bottom: 6px; border-bottom: 2px solid var(--mint); color: var(--green); }
.item { margin-bottom: 14px; }
.item h2 { display: flex; align-items: center; gap: 10px; font-size: 17.3px; font-weight: 800; color: var(--ink); margin: 16px 0 6px;
  padding-bottom: 6px; border-bottom: 1px solid var(--line); break-after: avoid; }
.badge { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 7px;
  background: var(--green); color: #fff; font-size: 14.7px; font-weight: 700; line-height: 1; padding-bottom: 2px; flex: none; }
h3.sub { display: flex; align-items: center; gap: 8px; font-size: 15.3px; font-weight: 800; color: var(--green-d); margin: 12px 0 4px; break-after: avoid; }
.tag { background: var(--mint); color: var(--green); border-radius: 6px; padding: 0 9px; font-size: 12.7px; }
h4.sub2 { font-size: 14px; font-weight: 800; color: var(--green); margin: 10px 0 2px; break-after: avoid; }
.empty { color: var(--muted); font-style: italic; }

.abox { background: var(--soft); border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px 10px; margin-top: 10px; }
.abox-h { font-weight: 800; color: var(--green); font-size: 14px; margin-bottom: 6px; }
.acard { position: relative; background: #fff; border: 1px solid var(--line); border-radius: 9px;
  padding: 8px 44px 8px 12px; margin-top: 6px; break-inside: avoid; }
.acard .num { position: absolute; right: 11px; top: 11px; width: 21px; height: 21px; border-radius: 50%;
  border: 1px solid var(--green2); color: var(--green); display: flex; align-items: center; justify-content: center;
  font-size: 11.3px; font-weight: 700; line-height: 1; padding-bottom: 1px; }
.atext { font-size: 14px; font-weight: 600; }
.ameta { display: flex; justify-content: space-between; align-items: center; margin-top: 4px; font-size: 11.3px; color: var(--muted); }
.ameta b { color: var(--ink); }
.pill { background: var(--green); color: #fff; border-radius: 999px; padding: 0 14px; font-size: 11.3px; font-weight: 600; }
.pill.gold { background: var(--sand); color: var(--brown); border: 1px solid var(--gold); }

.summary { break-before: page; }
.summary > .muted { color: var(--muted); font-size: 12px; margin: 2px 0 10px; }
h3.sum { font-size: 15px; color: var(--green); margin: 14px 0 6px; }
h3.sum::before { content: ""; display: inline-block; width: 9px; height: 9px; border-radius: 2px;
  background: var(--gold); margin-left: 8px; }
.tbl { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; font-size: 12px; }
.tbl th { background: var(--green); color: #fff; padding: 7px 10px; text-align: right; font-weight: 700; }
.tbl td { padding: 7px 10px; border-top: 1px solid var(--line); vertical-align: middle; }
.tbl tr.alt td:not(.who) { background: var(--soft); }
.tbl td.who { background: #e8f2ea; width: 22%; white-space: nowrap; vertical-align: top; }
.tbl td.who small, .tbl td small { display: block; color: var(--muted); font-size: 10.5px; }
.tbl td.d { font-weight: 700; white-space: nowrap; }
.tbl .muted { color: var(--muted); font-size: 11px; white-space: nowrap; }
.matrix th { background: var(--brown); text-align: center; font-size: 11px; }
.matrix th:first-child { text-align: right; }
.matrix td.c { text-align: center; background: var(--sand); color: var(--gold); font-weight: 800; }
.matrix td:nth-child(2) { white-space: nowrap; }
.legend { color: var(--muted); font-size: 11px; margin-top: 6px; }
footer { margin-top: 26px; padding-top: 8px; border-top: 1px dashed var(--line); text-align: center; color: var(--muted); font-size: 11px; }
`;

export const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const ad = v => String(v).replace(/[0-9]/g, d => AR_DIGITS[d]);
const esc = v => String(v ?? '').replace(/[&<>"]/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* **عريض** داخل أي نص */
const rich = v => ad(esc(v)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

function ymdParts(ymd) { const [y, m, d] = ymd.split('-').map(Number); return { y, m, d }; }
function dayMonth(ymd) { const { m, d } = ymdParts(ymd); return ad(d) + ' ' + MONTHS[m - 1]; }
function fullDate(ymd) { const { y } = ymdParts(ymd); return dayMonth(ymd) + ' ' + ad(y); }

/* ─── تطبيع التكليفات ─────────────────────────────────────────────────────── */
function who(a, allSectors) {
  if (a.sectors) {
    const list = a.sectors === 'all' ? allSectors : a.sectors;
    return { kind: 'sectors', list, all: list.length === allSectors.length };
  }
  return { kind: 'person', name: a.who };
}

function renderAssignmentCard(a, n, allSectors) {
  const w = who(a, allSectors);
  let pill;
  if (w.kind === 'person') pill = `<span class="pill">${rich(w.name)}</span>`;
  else if (w.all) pill = `<span class="pill gold">جميع القطاعات (${ad(w.list.length)})</span>`;
  else pill = `<span class="pill gold">${rich(w.list.join('، '))}</span>`;
  const due = a.due ? `<span class="due">الموعد: <b>${dayMonth(a.due)}</b></span>` : '<span></span>';
  return `<div class="acard"><span class="num">${ad(n)}</span>
    <div class="atext">${rich(a.text)}</div>
    <div class="ameta">${pill}${due}</div></div>`;
}

function renderBlocks(blocks) {
  return (blocks || []).map(b => {
    if (b.empty) return `<p class="empty">${rich(b.empty)}</p>`;
    if (b.h) {
      const tag = b.tag ? `<span class="tag">${rich(b.tag)}</span>` : '';
      return `<h3 class="sub">${tag}${rich(b.h)}</h3>`;
    }
    if (b.h2) return `<h4 class="sub2">${rich(b.h2)}</h4>`;
    if (b.p) return `<p>${rich(b.p)}</p>`;
    if (b.ul) return `<ul>${b.ul.map(x => `<li>${rich(x)}</li>`).join('')}</ul>`;
    return '';
  }).join('\n');
}

/* ─── الصفحة كلها ─────────────────────────────────────────────────────────── */
export function renderMinutesHtml(data) {
  const sectors = data.sectors || [];
  let n = 0;
  const all = []; // كل التكليفات بترتيب الظهور، لجداول الملخص

  const itemsHtml = (data.items || []).map((it, i) => {
    const cards = (it.assignments || []).map(a => {
      n += 1; all.push({ ...a, item: it.title, n });
      return renderAssignmentCard(a, n, sectors);
    });
    const box = cards.length
      ? `<div class="abox"><div class="abox-h">التكليفات</div>${cards.join('')}</div>` : '';
    return `<section class="item">
      <h2><span class="badge">${ad(i + 1)}</span>${rich(it.title)}</h2>
      ${renderBlocks(it.blocks)}${box}</section>`;
  }).join('\n');

  let generalHtml = '';
  if ((data.general || []).length) {
    const cards = data.general.map(a => {
      n += 1; all.push({ ...a, item: 'تكليف عام', n });
      return renderAssignmentCard(a, n, sectors);
    });
    generalHtml = `<section class="item"><h2><span class="badge">★</span>تكليفات عامة</h2>
      <div class="abox"><div class="abox-h">التكليفات</div>${cards.join('')}</div></section>`;
  }

  /* ملخص الأفراد: كل مكلَّف وتكليفاته مرتبة بالأقرب موعدًا */
  const byDue = (a, b) => (a.due || '9').localeCompare(b.due || '9');
  const people = new Map();
  for (const a of all.filter(x => !x.sectors)) {
    if (!people.has(a.who)) people.set(a.who, []);
    people.get(a.who).push(a);
  }
  const peopleRows = [...people.entries()].map(([name, list]) => {
    list.sort(byDue);
    return list.map((a, i) => `<tr${i ? ' class="alt"' : ''}>
      ${i === 0 ? `<td class="who" rowspan="${list.length}"><b>${rich(name)}</b>
         <small>${ad(list.length)} ${list.length > 10 || list.length < 3 ? 'تكليف' : 'تكليفات'}</small></td>` : ''}
      <td>${rich(a.text)}</td><td class="muted">${rich(a.item)}</td>
      <td class="d">${a.due ? dayMonth(a.due) : '—'}</td></tr>`).join('');
  }).sort().join('');
  const peopleHtml = people.size ? `<h3 class="sum">تكليفات الأفراد</h3>
    <table class="tbl"><thead><tr><th>الاسم</th><th>التكليف</th><th>البند</th><th>الموعد</th></tr></thead>
    <tbody>${peopleRows}</tbody></table>` : '';

  /* مصفوفة القطاعات */
  const secAll = all.filter(x => x.sectors).sort(byDue);
  const matrixHtml = secAll.length ? `<h3 class="sum">تكليفات القطاعات</h3>
    <table class="tbl matrix"><thead><tr><th>التكليف</th><th>الموعد</th>
    ${sectors.map(s => `<th>${rich(s)}</th>`).join('')}</tr></thead><tbody>
    ${secAll.map(a => {
      const list = a.sectors === 'all' ? sectors : a.sectors;
      return `<tr><td>${rich(a.text)}<small class="muted">${rich(a.item)}</small></td>
        <td class="d">${a.due ? dayMonth(a.due) : '—'}</td>
        ${sectors.map(s => `<td class="c">${list.includes(s) ? '✓' : '—'}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table>
    <p class="legend">العلامة ✓ = التكليف على القطاع ده · «—» = مش عليه.</p>` : '';

  const att = data.attendees || [];
  const css = MINUTES_CSS;
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>${esc(data.title || 'محضر اجتماع')}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${css}</style></head><body>
<header class="hero"><div class="logo">ط</div><div>
  <small>محضر اجتماع</small><h1>${rich(data.title)}</h1>
  <div class="date">بتاريخ ${fullDate(data.date)}</div></div></header>
<div class="stats">
  <div><b>${ad(att.length)}</b><span>الحضور</span></div>
  <div><b>${ad((data.items || []).length)}</b><span>البنود</span></div>
  <div><b>${ad(n)}</b><span>التكليفات</span></div></div>
<section class="att"><h3>الحضور</h3><div class="chips">
  ${att.map(a => `<span>${rich(a)}</span>`).join('')}</div></section>
<h2 class="top">البنود</h2>
${itemsHtml}
${generalHtml}
${n ? `<section class="summary"><h2 class="top">ملخص التكليفات</h2>
<p class="muted">كل مكلَّف وتكليفاته مرتبة بالموعد — الأقرب أولًا.</p>${peopleHtml}${matrixHtml}</section>` : ''}
<footer>${rich(data.footer || 'لجنة الطلائع — القاهرة')}</footer>
</body></html>`;
}

/* نص النقاش ← كتل */
export function toBlocks(text) {
  const blocks = [];
  let ul = null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line) { ul = null; continue; }
    if (/^[-*•]\s+/.test(line)) {
      if (!ul) { ul = []; blocks.push({ ul }); }
      ul.push(line.replace(/^[-*•]\s+/, ''));
      continue;
    }
    ul = null;
    const sec = line.match(/^━+\s*(.+?)\s*━+$/);
    if (sec) blocks.push({ h: sec[1] });
    else if (/^\d+[.)]\s+/.test(line)) blocks.push({ h2: line.replace(/^\d+[.)]\s+/, '') });
    else blocks.push({ p: line });
  }
  return blocks;
}

/* تجميع: نفس النص + نفس البند + نفس الموعد على قطاعات ← تكليف واحد */
export function group(list, sectors) {
  const out = []; const bySector = new Map();
  for (const a of list) {
    const base = { text: a.text, due: a.deadline || undefined };
    if (a.assignee_kind === 'قطاع') {
      const key = [a.item_id, a.text, a.deadline].join('|');
      if (!bySector.has(key)) { const g = { ...base, sectors: [] }; bySector.set(key, g); out.push(g); }
      bySector.get(key).sectors.push(a.assignee_name);
    } else out.push({ ...base, who: a.assignee_name, ...(a.assignee_kind === 'اسم حر' && { free: true }) });
  }
  for (const g of out) if (g.sectors && g.sectors.length === sectors.length) g.sectors = 'all';
  return out;
}

export const NO_TITLE = new Set([/* أسماء تتكتب من غير لقب */]);
export const withSheikh = name => {
  const n = String(name).replace(/^الشيخ\s+/, '').trim();
  return NO_TITLE.has(n) ? n : 'الشيخ ' + n;
};

const LBL = /^([^:«»*]{1,30}):\s+(.+)$/;
const bold = s => (s.startsWith('**') ? s : (m => (m ? `**${m[1]}:** ${m[2]}` : s))(s.match(LBL)));
const ORD = ['أولًا', 'ثانيًا', 'ثالثًا', 'رابعًا', 'خامسًا', 'سادسًا', 'سابعًا', 'ثامنًا', 'تاسعًا', 'عاشرًا'];

export function polish(d) {
  for (const it of d.items || []) {
    const out = [];
    let secN = 0;
    const numbered = /الربع سنوي/.test(it.title);
    for (const b of it.blocks || []) {
      if (b.ul) { out.push({ ul: b.ul.map(bold) }); continue; }
      if (b.p && /:$/.test(b.p)) { out.push({ h2: b.p.replace(/:$/, '') }); continue; }
      if (b.p) { out.push({ p: bold(b.p) }); continue; }
      if (b.h) { out.push({ tag: b.tag || ORD[secN], h: b.h.replace(/^[✅💡⚠️\uFE0F\s]+/u, '') }); secN++; continue; }
      if (b.h2 && numbered && LBL.test(b.h2)) {
        const last = out[out.length - 1];
        if (last && last.ul && last._num) last.ul.push(bold(b.h2));
        else out.push({ ul: [bold(b.h2)], _num: true });
        continue;
      }
      if (b.h2 && numbered && /:$/.test(b.h2)) { out.push({ h2: b.h2.replace(/:$/, '') }); continue; }
      out.push(b);
    }
    out.forEach(b => delete b._num);
    it.blocks = out;
  }
  for (const it of [...(d.items || []), { assignments: d.general }])
    for (const a of it.assignments || []) if (a.who && !a.free) a.who = withSheikh(a.who);
  d.attendees = (d.attendees || []).map(n => n.replace(/^الشيخ\s+/, ''));
  return d;
}
