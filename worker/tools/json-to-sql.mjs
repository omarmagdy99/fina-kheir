#!/usr/bin/env node
/**
 * 🔴 أداة Meeting May — **متشغّلهاش على مشروع الطلائع**
 * =============================================================================
 * دي أداة الاستيراد اللي نقلت بيانات تطبيق المعلمين من شيت Google لـ D1،
 * وبتكتب في الجداول **من غير بادئة** (`users` · `meetings` …) — يعني جداول
 * تطبيق تاني شغّال على نفس القاعدة. متسابة للرجوع التاريخي بس.
 *
 * لو محتاج تدخّل بيانات للطلائع، الجداول بتاعتك اسمها `tl_*`.
 * =============================================================================
 *
 * تحويل لقطة الشيت (JSON) إلى SQL جاهز لـ D1
 * =============================================================================
 * الاستخدام:
 *   node tools/json-to-sql.mjs [مسار اللقطة] [مسار الناتج]
 *   الافتراضي: data/sheet-snapshot.json  ←  data/seed.sql
 *
 * اللي بيحصل في التحويل — وليه:
 *
 *   • **كل رقم تليفون بيعدّي على `normPhone`** — دي اللي بترجّع الصفر البادئ
 *     اللي الشيت أكله لما حوّل العمود لرقم.
 *   • «نعم/لا» ← 1/0.
 *   • التواريخ بتتأكد إنها `yyyy-MM-dd`؛ وأي حاجة تانية بتتحوّل، ولو فشلت
 *     بتتسجّل في التحذيرات بدل ما تعدّي بصمت.
 *   • الفاضي ← `NULL` مش `''`، عشان «مافيش قيمة» تفضل مميّزة عن «قيمة فاضية».
 *   • `attendees_json` بيتفكّك لصفوف في `attendance`، والمجهول بيتشال.
 *   • `item_id` اللي بيشاور على بند مش موجود بيتفضّى (بدل ما يكسر الـ FK).
 *   • الجلسات بتترحّل — محدش يتطرد بره التطبيق وقت التحويل.
 *
 * الناتج **مايتحطّش في git** — فيه أسماء وتليفونات وhash باسوردات.
 * =============================================================================
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const IN = process.argv[2] || resolve(ROOT, 'data/sheet-snapshot.json');
const OUT = process.argv[3] || resolve(ROOT, 'data/seed.sql');

/* ═══════════════════════════════════════════════════════════════════════════
   التطبيع — نسخ بالحرف من `src/util.js`
   (مكرّر عن قصد: الأداة دي بتشتغل على node لوحدها، ومحتاجة تفضل
    قابلة للتشغيل حتى لو الـ Worker اتغيّر بعدين.)
   ═══════════════════════════════════════════════════════════════════════════ */

function normPhone(s) {
  if (s === null || s === undefined) return '';
  let t = String(s);
  t = t.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  t = t.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
  t = t.replace(/[\s\-()+]/g, '');
  if (t.indexOf('0020') === 0) t = '0' + t.substring(4);
  else if (t.indexOf('20') === 0 && t.length === 12) t = '0' + t.substring(2);
  if (t.length === 10 && t.charAt(0) === '1') t = '0' + t;
  return t;
}

const isValidPhone = (p) => /^01[0125][0-9]{8}$/.test(p);

const yes = (v) => {
  if (v === true || v === 1) return true;
  const s = String(v).trim().toLowerCase();
  return s === '1' || s === 'نعم' || s === 'true' || s === 'yes';
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * yyyy-MM-dd أو null.
 *
 * 🔴 الفخ اللي الدالة دي موجودة عشانه:
 *    لو الشيت حوّل الخلية لكائن Date، التصدير الخام بيطلّعها
 *    «Sat Sep 05 2026 00:00:00 GMT+0200». لو عدّيناها على `new Date(s)`
 *    وبعدين `toISOString()`، منتصف الليل بتوقيت القاهرة بيرجع **اليوم اللي
 *    قبله** بتوقيت UTC — يعني كل التواريخ بتزحف يوم لورا، وحسابات النقط
 *    والمدى كلها تتلخبط بهدوء.
 *
 *    الحل: نقرا اليوم والشهر والسنة **من النص زي ما هما مكتوبين**، من غير
 *    ما نعدّي على أي تحويل منطقة زمنية.
 */
function ymdOrNull(v, warn, what) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();

  /* الشكل المطلوب أصلًا */
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  /* شكل Date.prototype.toString: «Sat Sep 05 2026 ...» */
  const js = s.match(/^[A-Za-z]{3}\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})/);
  if (js) {
    const mi = MONTHS.indexOf(js[1]);
    if (mi >= 0) {
      const out = `${js[3]}-${String(mi + 1).padStart(2, '0')}-${String(js[2]).padStart(2, '0')}`;
      warn.push(`${what}: تاريخ بصيغة الشيت «${s}» ← اتقرا نصًا كـ ${out} (من غير أي إزاحة)`);
      return out;
    }
  }

  /* شكل «MM/DD/YYYY» أو «DD/MM/YYYY» — ملتبس، فبنقف ونسأل */
  if (/^\d{1,2}[/.]\d{1,2}[/.]\d{4}$/.test(s)) {
    warn.push(`🔴 ${what}: تاريخ ملتبس «${s}» (مش واضح شهر/يوم ولا يوم/شهر) ← اتساب NULL، ظبّطه بإيدك`);
    return null;
  }

  warn.push(`🔴 ${what}: تاريخ مش مفهوم «${s}» ← اتساب NULL`);
  return null;
}

const orNull = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v));

/* ═══════════════════════════════════════════════════════════════════════════
   بناء SQL
   ═══════════════════════════════════════════════════════════════════════════ */

const q = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  return "'" + String(v).replace(/'/g, "''") + "'";
};

const insert = (table, cols, vals) =>
  `INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${vals.map(q).join(',')});`;

const PERMS = ['p_view_minutes', 'p_view_all_assignments', 'p_edit_minutes',
  'p_edit_assignments', 'p_export', 'p_view_leaderboard', 'p_manage_users'];

function main() {
  let snap;
  try {
    snap = JSON.parse(readFileSync(IN, 'utf8'));
  } catch (e) {
    console.error(`✖ مش قادر أقرا اللقطة من: ${IN}`);
    console.error('  شغّل exportAllJson في محرر Apps Script واحفظ الناتج هناك.');
    console.error('  ' + e.message);
    process.exit(1);
  }

  const T = snap.tables || {};
  const rowsOf = (n) => (T[n] && T[n].rows) || [];
  const warn = [];
  const sql = [];
  const stats = {};

  sql.push('-- لقطة الشيت متحوّلة لـ SQL — مولَّدة آليًا، متعدّلهاش بالإيد');
  sql.push(`-- المصدر: ${snap.spreadsheet || '?'}  |  التصدير: ${snap.exported_at || '?'}`);
  sql.push(`-- التوليد: ${new Date().toISOString()}`);
  sql.push('');

  /* ---------- users ---------- */
  const userIds = new Set();
  const seenPhones = new Map();
  for (const u of rowsOf('users')) {
    const id = String(u.id || '').trim();
    if (!id) { warn.push('⚠️ users: صف من غير id ← اتشال'); continue; }

    const phone = normPhone(u.phone);
    if (!isValidPhone(phone)) {
      warn.push(`⚠️ users «${u.name}»: رقم مش صالح «${u.phone}» ← اتحوّل لـ «${phone}»، راجعه`);
    }
    if (seenPhones.has(phone)) {
      warn.push(`🔴 users: الرقم «${phone}» مكرر (${seenPhones.get(phone)} و ${u.name}) ← التاني اتشال`);
      continue;
    }
    seenPhones.set(phone, u.name);
    userIds.add(id);

    const cols = ['id', 'name', 'phone', 'pass_hash', 'salt', 'must_change_password',
      'verified_at', 'active', ...PERMS, 'failed_attempts', 'locked_until',
      'created_at', 'updated_at'];
    const vals = [
      id, String(u.name || ''), phone,
      orNull(u.pass_hash), orNull(u.salt),
      yes(u.must_change_password) ? 1 : 0,
      orNull(u.verified_at),
      yes(u.active) ? 1 : 0,
      ...PERMS.map((p) => (yes(u[p]) ? 1 : 0)),
      Number(u.failed_attempts || 0) || 0,
      orNull(u.locked_until),
      orNull(u.created_at) || new Date().toISOString(),
      orNull(u.updated_at) || new Date().toISOString(),
    ];
    sql.push(insert('users', cols, vals));
  }
  stats.users = userIds.size;

  /* ---------- meetings + attendance ---------- */
  const meetingIds = new Set();
  const attendance = [];
  for (const m of rowsOf('meetings')) {
    const id = String(m.id || '').trim();
    if (!id) { warn.push('⚠️ meetings: صف من غير id ← اتشال'); continue; }
    meetingIds.add(id);

    const date = ymdOrNull(m.date, warn, `meetings «${m.title}».date`);
    if (!date) warn.push(`🔴 meetings «${m.title}»: من غير تاريخ ← اتحط تاريخ اليوم`);

    sql.push(insert('meetings',
      ['id', 'title', 'date', 'status', 'location', 'created_by', 'created_at', 'updated_at'],
      [id, String(m.title || ''), date || new Date().toISOString().slice(0, 10),
        String(m.status || 'مسودة'), orNull(m.location), orNull(m.created_by),
        orNull(m.created_at) || new Date().toISOString(),
        orNull(m.updated_at) || new Date().toISOString()]));

    /* attendees_json ← صفوف في attendance */
    let list = [];
    try { list = JSON.parse(String(m.attendees_json || '[]')); } catch { list = []; }
    if (!Array.isArray(list)) list = [];

    const seen = new Set();
    for (const a of list) {
      const uid = String((a && a.u) || '');
      if (!uid) continue;
      if (!userIds.has(uid)) {
        warn.push(`⚠️ الحضور: «${uid}» في اجتماع «${m.title}» مش في users ← اتشال`);
        continue;
      }
      if (seen.has(uid)) continue;
      seen.add(uid);
      let r = Number((a && a.r) || 0);
      if (isNaN(r) || r < 0) r = 0;
      attendance.push([id, uid, Math.floor(r)]);
    }
  }
  stats.meetings = meetingIds.size;

  for (const [mid, uid, r] of attendance) {
    sql.push(insert('attendance', ['meeting_id', 'user_id', 'rank'], [mid, uid, r]));
  }
  stats.attendance = attendance.length;

  /* ---------- agenda_items ---------- */
  const itemIds = new Set();
  for (const it of rowsOf('agenda_items')) {
    const id = String(it.id || '').trim();
    if (!id) continue;
    const mid = String(it.meeting_id || '').trim();
    if (!meetingIds.has(mid)) {
      warn.push(`⚠️ بند «${it.title}» تابع لاجتماع مش موجود «${mid}» ← اتشال`);
      continue;
    }
    itemIds.add(id);
    sql.push(insert('agenda_items',
      ['id', 'meeting_id', 'order', 'title', 'discussion', 'discussed', 'created_at', 'updated_at'],
      [id, mid, Number(it.order || 1) || 1, String(it.title || ''),
        orNull(it.discussion), yes(it.discussed) ? 1 : 0,
        orNull(it.created_at) || new Date().toISOString(),
        orNull(it.updated_at) || new Date().toISOString()]));
  }
  stats.agenda_items = itemIds.size;

  /* ---------- assignments ---------- */
  const asgIds = new Set();
  for (const a of rowsOf('assignments')) {
    const id = String(a.id || '').trim();
    if (!id) continue;
    const mid = String(a.meeting_id || '').trim();
    if (!meetingIds.has(mid)) {
      warn.push(`⚠️ تكليف «${a.text}» تابع لاجتماع مش موجود ← اتشال`);
      continue;
    }

    let itemId = orNull(a.item_id);
    if (itemId && !itemIds.has(itemId)) {
      warn.push(`⚠️ تكليف «${a.text}»: البند «${itemId}» مش موجود ← بقى تكليف عام`);
      itemId = null;
    }

    let assigneeId = orNull(a.assignee_id);
    let type = String(a.assignee_type || 'معلم');
    if (assigneeId && !userIds.has(assigneeId)) {
      warn.push(`⚠️ تكليف «${a.text}»: المكلَّف «${assigneeId}» مش في users ← بقى اسم حر`);
      assigneeId = null;
      type = 'اسم حر';
    }
    if (!assigneeId) type = 'اسم حر';
    if (type !== 'معلم' && type !== 'اسم حر') type = assigneeId ? 'معلم' : 'اسم حر';

    let status = String(a.status || 'معلق');
    if (!['معلق', 'منفذ', 'ملغي'].includes(status)) {
      warn.push(`⚠️ تكليف «${a.text}»: حالة غير معروفة «${status}» ← بقت «معلق»`);
      status = 'معلق';
    }

    asgIds.add(id);
    sql.push(insert('assignments',
      ['id', 'meeting_id', 'item_id', 'text', 'assignee_type', 'assignee_id',
        'assignee_name', 'deadline', 'status', 'done_at', 'created_by',
        'created_at', 'updated_at'],
      [id, mid, itemId, String(a.text || ''), type, assigneeId,
        String(a.assignee_name || ''),
        ymdOrNull(a.deadline, warn, `تكليف «${a.text}».deadline`),
        status, orNull(a.done_at), orNull(a.created_by),
        orNull(a.created_at) || new Date().toISOString(),
        orNull(a.updated_at) || new Date().toISOString()]));
  }
  stats.assignments = asgIds.size;

  /* ---------- comments ---------- */
  let nComments = 0;
  for (const c of rowsOf('comments')) {
    const id = String(c.id || '').trim();
    if (!id) continue;
    const aid = String(c.assignment_id || '').trim();
    if (!asgIds.has(aid)) {
      warn.push(`⚠️ تعليق على تكليف مش موجود «${aid}» ← اتشال`);
      continue;
    }
    nComments++;
    sql.push(insert('comments',
      ['id', 'assignment_id', 'author_id', 'author_name', 'body', 'created_at'],
      [id, aid, orNull(c.author_id), String(c.author_name || ''),
        String(c.body || ''), orNull(c.created_at) || new Date().toISOString()]));
  }
  stats.comments = nComments;

  /* ---------- sessions ----------
     🔴 الترحيل ده مقصود: من غيره كل المعلمين هيتطردوا بره التطبيق لحظة
        التحويل، والباسورد المؤقت بتاع بعضهم يمكن يكون اتنسي. */
  let nSessions = 0;
  const now = new Date().toISOString();
  for (const s of rowsOf('sessions')) {
    const th = String(s.token_hash || '').trim();
    const uid = String(s.user_id || '').trim();
    if (!th || !userIds.has(uid)) continue;
    const exp = orNull(s.expires_at);
    if (exp && exp < now) continue;                  // المنتهية مالهاش لازمة
    nSessions++;
    sql.push(insert('sessions',
      ['token_hash', 'user_id', 'created_at', 'expires_at', 'last_seen'],
      [th, uid, orNull(s.created_at) || now,
        exp || new Date(Date.now() + 30 * 86400000).toISOString(),
        orNull(s.last_seen)]));
  }
  stats.sessions = nSessions;

  /* ---------- settings ---------- */
  let nSettings = 0;
  for (const st of rowsOf('settings')) {
    const key = String(st.key || '').trim();
    if (!key) continue;
    const n = Number(st.value);
    if (isNaN(n)) { warn.push(`⚠️ إعداد «${key}»: قيمة مش رقم «${st.value}» ← اتشال`); continue; }
    nSettings++;
    sql.push(`INSERT INTO settings (key,value,updated_at,updated_by) VALUES ` +
      `(${q(key)},${Math.round(n)},${q(orNull(st.updated_at) || now)},` +
      `${q(orNull(st.updated_by) || 'migration')}) ` +
      `ON CONFLICT(key) DO UPDATE SET value=excluded.value, ` +
      `updated_at=excluded.updated_at, updated_by=excluded.updated_by;`);
  }
  stats.settings = nSettings;

  /* ---------- الكتابة ---------- */
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, sql.join('\n') + '\n', 'utf8');

  console.log('════════════════════════════════════════');
  console.log('✔ اتولّد: ' + OUT);
  console.log('');
  for (const [k, v] of Object.entries(stats)) {
    console.log('  ' + k.padEnd(14) + v + ' صف');
  }
  console.log('');
  if (warn.length) {
    console.log(`── تحذيرات (${warn.length}) ──────────────────`);
    for (const w of warn) console.log('  ' + w);
    console.log('');
    console.log('  راجعها قبل ما تطبّق الملف على الإنتاج.');
  } else {
    console.log('  مفيش تحذيرات — الداتا كلها عدّت نضيفة.');
  }
  console.log('════════════════════════════════════════');
  console.log('');
  console.log('الخطوة الجاية — جرّب محليًا الأول:');
  console.log('  npx wrangler d1 execute meeting-may --local --file=./migrations/0001_init.sql');
  console.log(`  npx wrangler d1 execute meeting-may --local --file=${OUT}`);
}

main();
