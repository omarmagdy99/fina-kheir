/**
 * لجنة الطلائع — مساعدات عامة
 * =============================================================================
 * توأم الدوال اللي كانت في `Code.gs`. أي فرق هنا بيغيّر سلوك ظاهر:
 * `normText` بيأثر على البحث، و`normPhone` على الدخول، و`ymd` على كل الحسابات.
 * =============================================================================
 */

/** المنطقة الزمنية — كانت `Session.getScriptTimeZone()` في Apps Script */
export const TZ = 'Africa/Cairo';

export const PERMS = [
  'p_view_minutes', 'p_view_all_assignments', 'p_edit_minutes',
  'p_edit_assignments', 'p_export', 'p_view_leaderboard', 'p_manage_users',
];

export const MSTATUS = { draft: 'مسودة', held: 'منعقد', closed: 'مغلق' };
export const ASTATUS = { open: 'معلق', done: 'منفذ', cancelled: 'ملغي' };

/* ═══════════════════════════════════════════════════════════════════════════
   الأخطاء — نفس الأكواد بالحرف
   ═══════════════════════════════════════════════════════════════════════════ */

export class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const fail = (code, message) => new AppError(code, message);

/* ═══════════════════════════════════════════════════════════════════════════
   المعرّفات والوقت
   ═══════════════════════════════════════════════════════════════════════════ */

/** نفس شكل `newId_`: بادئة + base36 للوقت + عشوائي */
export function newId(prefix) {
  return prefix + '_' + Date.now().toString(36) +
         Math.floor(Math.random() * 46656).toString(36);
}

/** توكن 64 hex — نفس `getUuid()+getUuid()` بلا شرطات */
export const newToken = () =>
  crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');

/** salt 32 hex — نفس `getUuid()` بلا شرطات */
export const newSalt = () => crypto.randomUUID().replace(/-/g, '');

export const nowIso = () => new Date().toISOString();

/**
 * ختم زمني كنص ISO. في الشيت ده كان بيتعامل مع خلايا اتحوّلت لـ Date؛
 * في D1 القيمة نص أصلًا، فالدالة بقت تنضيف وحماية من null.
 */
export function isoOf(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

const _ymdFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
});

/** yyyy-MM-dd مهما كان الدخل. توأم `ymd_` بس من غير مفاجآت الشيت. */
export function ymd(v) {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) return _ymdFmt.format(v);
  const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  if (!isNaN(d.getTime())) return _ymdFmt.format(d);
  return s;
}

export const todayYmd = () => _ymdFmt.format(new Date());

export const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s));

/* ═══════════════════════════════════════════════════════════════════════════
   البوليان
   ───────────────────────────────────────────────────────────────────────────
   في D1 القيم أرقام 0/1، لكن الدالة لسه بتقبل «نعم» و true عشان الداتا
   المرحَّلة من الشيت والاختبارات القديمة.
   ═══════════════════════════════════════════════════════════════════════════ */

export function yes(v) {
  if (v === true || v === 1) return true;
  const s = String(v).trim().toLowerCase();
  return s === '1' || s === 'نعم' || s === 'true' || s === 'yes';
}

export const bit = (b) => (b ? 1 : 0);

/* ═══════════════════════════════════════════════════════════════════════════
   النصوص
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * تطبيع النص العربي — منقول بالحرف من `normText_` في Code.gs.
 * ⚠️ أي تعديل هنا لازم يتعمل في `normMap` في `search.js` كمان.
 */
export function normText(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * تطبيع رقم الهاتف — منقول بالحرف من `normPhone_`.
 * ⚠️ دي اللي بترجّع الصفر البادئ اللي الشيت أكله، فبتتنده على كل رقم وقت الترحيل.
 */
export function normPhone(s) {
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

export const isValidPhone = (p) => /^01[0125][0-9]{8}$/.test(p);

export const cleanName = (s) =>
  String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim();

/**
 * تنسيق موحد لاسم القطاع مع مسؤوله:
 *   • الافتراضي: «قطاع X (المسؤول: فلان)» / «قطاع X (بلا مسؤول)»
 *   • في الأماكن المضغوطة (compact): «X · المسؤول: فلان» / «X (بلا مسؤول)»
 */
export function formatSectorLabel(name, leaderName, { compact = false, prefix = null, fallback = 'بلا مسؤول' } = {}) {
  const raw = String(name || '').trim();
  if (!raw) return '';

  const hasSec = raw.startsWith('قطاع ') || raw === 'قطاع';
  const baseName = hasSec ? raw.replace(/^قطاع\s+/, '') : raw;
  const wantPrefix = prefix !== null ? prefix : !compact;

  const displayName = wantPrefix
    ? (hasSec ? raw : (raw ? `قطاع ${raw}` : 'قطاع'))
    : baseName;

  const leader = leaderName ? String(leaderName).trim() : '';

  if (compact) {
    if (leader) return `${displayName} · المسؤول: ${leader}`;
    return fallback ? `${displayName} (${fallback})` : displayName;
  }

  if (leader) return `${displayName} (المسؤول: ${leader})`;
  return fallback ? `${displayName} (${fallback})` : displayName;
}

/** ترتيب عربي — `localeCompare(.., 'ar')` مع بديل لو الـ ICU ناقص */
let _collator = null;
export function arCompare(a, b) {
  if (_collator === null) {
    try { _collator = new Intl.Collator('ar'); }
    catch { _collator = false; }
  }
  const x = String(a), y = String(b);
  return _collator ? _collator.compare(x, y) : (x < y ? -1 : x > y ? 1 : 0);
}

/* ═══════════════════════════════════════════════════════════════════════════
   الصلاحيات — **دايمًا على السيرفر**
   ═══════════════════════════════════════════════════════════════════════════ */

/** `perm` اسم واحد أو مصفوفة بمعنى «أي واحدة تكفي» */
export function requirePerm(user, perm) {
  const list = Array.isArray(perm) ? perm : [perm];
  for (const p of list) if (user && yes(user[p])) return;
  throw fail('FORBIDDEN', 'مالكش صلاحية العملية دي');
}

/**
 * القفل التفاؤلي: بيمنع مشرف يكتب فوق تعديل مشرف تاني.
 * القيمة الفاضية = تخطّي صريح، زي القديم بالظبط.
 */
export function checkFresh(currentUpdatedAt, expected) {
  if (expected === undefined || expected === null || expected === '') return;
  if (isoOf(currentUpdatedAt) !== isoOf(expected)) {
    throw fail('CONFLICT',
      'حد تاني عدّل ده قبلك. حدّث الصفحة وشوف التغيير قبل ما تحفظ.');
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   base64 لبايتات — التوأم لـ `Utilities.base64Encode(blob.getBytes())`
   ═══════════════════════════════════════════════════════════════════════════ */

export function base64FromBytes(bytes) {
  let bin = '';
  const CH = 0x8000;                       // على دفعات عشان مانفجّرش الـ stack
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}
