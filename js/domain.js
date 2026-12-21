// طبقة النطاق المشتركة (Domain Layer)
//
// تعزل ثوابت الحالات (المحاضر والتكليفات) وقواعد التحقق وحساب المؤشرات
// عن شاشات العرض (Presentation Views) لمنع انهيار الطبقات (Layer Collapse).

import { el, esc, fmtDate } from './ui.js';
import { PASS_MIN_LEN } from './config.js';

/* ═══════════════════════════════════════════════════════════════════════════
   ثوابت الحالات
   ═══════════════════════════════════════════════════════════════════════════ */

export const MSTATUS = {
  draft:  'مسودة',
  held:   'منعقد',
  closed: 'مغلق',
};

export const ASTATUS = {
  open:      'معلق',
  done:      'منفذ',
  cancelled: 'ملغي',
};

/* ═══════════════════════════════════════════════════════════════════════════
   حساب المؤشرات والقواعد
   ═══════════════════════════════════════════════════════════════════════════ */

/** نسبة تغطية البنود (التي نوقشت) — null لو مفيش بنود */
export function calcCoverage(items = []) {
  if (!items || !items.length) return null;
  const discussed = items.filter((i) => i && i.discussed).length;
  return Math.round((discussed / items.length) * 100);
}

/** نسبة تسليم التكليفات المنفذة من الحيّة (غير الملغية) */
export function calcExecution(assignments = []) {
  if (!assignments || !assignments.length) return null;
  const live = assignments.filter((a) => a && a.status !== ASTATUS.cancelled);
  if (!live.length) return null;
  const done = live.filter((a) => a && a.status === ASTATUS.done).length;
  return Math.round((done / live.length) * 100);
}

/** تاريخ الاجتماع منسقاً */
export const meetingDate = (ymd) => (ymd ? fmtDate(ymd) : 'من غير تاريخ');

/** هل التكليف متأخر عن موعده؟ */
export const isOverdue = (a) =>
  a && a.status === ASTATUS.open && !!a.deadline && daysUntil(a.deadline) < 0;

/** فرق الأيام بين تاريخين yyyy-MM-dd — المقارنة باليوم */
export function daysUntil(ymd) {
  if (!ymd) return null;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const a = new Date(ymd + 'T00:00:00');
  const b = new Date(today + 'T00:00:00');
  return Math.round((a - b) / 86400000);
}

/**
 * وصف حالة الموعد بالعربي للتكليف.
 * بيرجّع { text, cls }.
 */
export function dueInfo(a) {
  if (!a) return { text: '', cls: '' };
  if (a.status === ASTATUS.cancelled) return { text: 'ملغي', cls: 'text-secondary' };

  if (a.status === ASTATUS.done) {
    if (!a.deadline || !a.done_at) return { text: 'اتنفذ', cls: 'text-success' };
    const done = String(a.done_at).slice(0, 10);
    return done <= a.deadline
      ? { text: 'اتنفذ في الميعاد', cls: 'text-success' }
      : { text: 'اتنفذ متأخر', cls: 'text-warning-emphasis' };
  }

  if (!a.deadline) return { text: 'من غير موعد', cls: 'text-secondary' };

  const d = daysUntil(a.deadline);
  if (d < 0)  return { text: `متأخر ${Math.abs(d)} يوم`, cls: 'text-danger fw-bold' };
  if (d === 0) return { text: 'النهارده آخر يوم', cls: 'text-danger' };
  if (d === 1) return { text: 'بكرة آخر يوم', cls: 'text-warning-emphasis' };
  return { text: `باقي ${d} يوم`, cls: 'text-secondary' };
}

/* ═══════════════════════════════════════════════════════════════════════════
   التحقق من كلمات المرور (تجريد موحّد)
   ═══════════════════════════════════════════════════════════════════════════ */

export function validatePassword(p1, p2, { label = 'الباسورد' } = {}) {
  const pass = String(p1 || '').trim();
  if (pass.length < PASS_MIN_LEN) {
    return { ok: false, message: `${label} لازم ${PASS_MIN_LEN} حروف على الأقل` };
  }
  if (p2 !== undefined && p2 !== null && pass !== String(p2).trim()) {
    return { ok: false, message: 'الباسوردان مش زي بعض' };
  }
  return { ok: true, value: pass };
}

/* ═══════════════════════════════════════════════════════════════════════════
   الشارات والمؤشرات المرئية
   ═══════════════════════════════════════════════════════════════════════════ */

const MSTATUS_STYLE = {
  'مسودة': 'text-bg-secondary',
  'منعقد': 'text-bg-warning',
  'مغلق':  'text-bg-success',
};

/** محضر من قبل التطبيق — مرجع بس، مالوش نقط (`archived`) */
export function archiveBadge() {
  const b = el('span', 'badge text-bg-light border text-secondary flex-shrink-0');
  b.innerHTML = '<i class="bi bi-archive"></i> أرشيف';
  b.title = 'محضر قديم من قبل التطبيق — للرجوع بس ومالوش نقط';
  return b;
}

export function meetingStatusBadge(status) {
  const b = el('span', `badge ${MSTATUS_STYLE[status] || 'text-bg-light'} flex-shrink-0`);
  b.textContent = status || MSTATUS.draft;
  return b;
}

const ASTATUS_STYLE = {
  [ASTATUS.done]:      'text-bg-success',
  [ASTATUS.cancelled]: 'text-bg-light border text-secondary',
};

export function assignmentStatusBadge(status) {
  const style = ASTATUS_STYLE[status] || 'text-bg-warning';
  const b = el('span', `badge ${style} flex-shrink-0`);
  b.textContent = status || ASTATUS.open;
  return b;
}

/** شريط مؤشر — التغطية والتنفيذ */
export function indicator(label, pct, { color = 'bg-primary', hint = '' } = {}) {
  const wrap = el('div', 'flex-fill');
  const value = pct === null || pct === undefined ? '—' : pct + '%';
  wrap.innerHTML = `
    <div class="d-flex justify-content-between small mb-1">
      <span class="text-secondary">${esc(label)}</span>
      <span class="fw-bold">${esc(value)}</span>
    </div>
    <div class="progress" style="height:6px" role="progressbar" aria-label="${esc(label)}">
      <div class="progress-bar ${color}" style="width:${pct || 0}%"></div>
    </div>
    ${hint ? `<div class="small text-secondary mt-1">${esc(hint)}</div>` : ''}
  `;
  return wrap;
}

/**
 * تنسيق موحد لاسم القطاع مع مسؤوله:
 *   • الافتراضي: «قطاع X (المسؤول: فلان)» / «قطاع X (بلا مسؤول)»
 *   • في الأماكن المضغوطة (compact): «X · المسؤول: فلان» / «X (بلا مسؤول)»
 *   • إذا كان الاسم يبدأ بـ «قطاع » يتم تنظيفه لتجنب تكرار «قطاع قطاع»
 */
export function sectorLabel(name, leaderName, { compact = false, prefix = null, fallback = 'بلا مسؤول' } = {}) {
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

