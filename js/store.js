// الجلسة المحفوظة محليًا — التوكن وبيانات المستخدم
//
// التخزين المحلي هنا مش رفاهية: Apps Script عنده حد تشغيل يومي،
// فكل معلومة نقدر نفتكرها بدل ما نسألها تاني بتوفّر من الحد ده.

import { LS } from './config.js';

let cachedUser = null;

export const getToken = () => localStorage.getItem(LS.token) || '';

export function getUser() {
  if (cachedUser) return cachedUser;
  try {
    const raw = localStorage.getItem(LS.user);
    cachedUser = raw ? JSON.parse(raw) : null;
  } catch { cachedUser = null; }
  return cachedUser;
}

export function setSession(token, user) {
  localStorage.setItem(LS.token, token);
  setUser(user);
}

export function setUser(user) {
  cachedUser = user || null;
  if (user) localStorage.setItem(LS.user, JSON.stringify(user));
  else localStorage.removeItem(LS.user);
}

export function clearSession() {
  localStorage.removeItem(LS.token);
  localStorage.removeItem(LS.user);
  cachedUser = null;
}

export const isLoggedIn = () => !!getToken() && !!getUser();

/** الباسورد المؤقت اللي المدير حطه لسه ما اتغيّرش — كل الشاشات مقفولة لحد ما يتغيّر */
export const mustChangePassword = () => !!getUser()?.must_change_password;

/**
 * فحص صلاحية.
 * ⚠️ ده لإخفاء الأزرار بس — التحقق الحقيقي على السيرفر.
 * أي شاشة بتعتمد على ده لوحده تعتبر مكشوفة.
 */
export function can(perm) {
  const u = getUser();
  return !!(u && u.perms && u.perms[perm]);
}
