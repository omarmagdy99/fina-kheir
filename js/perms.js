// الصلاحيات السبعة — الأسماء والشرح والقوالب.
//
// ⚠️ القائمة دي لازم تطابق PERMS في apps-script/Code.gs. السيرفر هو الحكم؛
//    اللي هنا للعرض بس (تسميات عربية وقوالب تختصر على المدير).

export const PERM_ORDER = [
  'p_view_minutes',
  'p_view_all_assignments',
  'p_edit_minutes',
  'p_edit_assignments',
  'p_export',
  'p_view_leaderboard',
  'p_manage_users',
];

export const PERM_LABELS = {
  p_view_minutes:         'قراءة المحاضر',
  p_view_all_assignments: 'كل التكليفات',
  p_edit_minutes:         'تحرير المحاضر',
  p_edit_assignments:     'تحرير التكليفات',
  p_export:               'تصدير PDF',
  p_view_leaderboard:     'ترتيب الأفراد',
  p_manage_users:         'إدارة المستخدمين',
};

export const PERM_HINTS = {
  p_view_minutes:         'يقرأ البنود والنقاش والحضور',
  p_view_all_assignments: 'يشوف تكليفات كل الأفراد مش بتاعته بس',
  p_edit_minutes:         'ينشئ ويعدّل الاجتماعات والبنود ويسجّل الحضور',
  p_edit_assignments:     'ينشئ ويعدّل تكليفات لأي حد',
  p_export:               'يصدّر المحضر PDF',
  p_view_leaderboard:     'يشوف ترتيب كل الأفراد بالنقط',
  p_manage_users:         'يضيف الأفراد ويظبط صلاحياتهم وإعدادات النقط',
};

/**
 * القوالب اختصار في الواجهة بس — تحتها فلاجز عادية.
 * «فرد» = الأساس: تكليفاته ونقطه والبحث المصفّى — من غير أي فلاج.
 */
export const TEMPLATES = [
  { key: 'teacher',    label: 'فرد', perms: [] },
  {
    key: 'supervisor', label: 'مشرف',
    perms: ['p_view_minutes', 'p_view_all_assignments', 'p_export', 'p_view_leaderboard'],
  },
  { key: 'admin',      label: 'مدير', perms: PERM_ORDER },
];

/** كائن الصلاحيات الكامل من قالب */
export function permsOf(templateKey) {
  const t = TEMPLATES.find((x) => x.key === templateKey);
  return fromList(t ? t.perms : []);
}

export function fromList(list) {
  const out = {};
  for (const p of PERM_ORDER) out[p] = list.includes(p);
  return out;
}

/** اسم القالب المطابق للصلاحيات دي — أو null لو توليفة مخصصة */
export function matchTemplate(perms) {
  for (const t of TEMPLATES) {
    if (PERM_ORDER.every((p) => !!perms[p] === t.perms.includes(p))) return t.key;
  }
  return null;
}

export function samePerms(a, b) {
  return PERM_ORDER.every((p) => !!a[p] === !!b[p]);
}
