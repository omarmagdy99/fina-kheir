/**
 * لجنة الطلائع — الباسوردات والجلسات (توأم `01-auth.gs`)
 * =============================================================================
 * 🔴 الملف ده **منقول بالحرف**. الفاصل `|`، وترتيب `salt|password|pepper`،
 *    وعدد اللفّات 1000، وإن اللفّة بتضيف الـ pepper على الـ hex — كل واحدة
 *    فيهم لو اتغيّرت، **كل الباسوردات الموجودة تبطل** ومحدش يقدر يدخل.
 *
 * الإثبات: `tools/verify-pepper.mjs` بيحسب نفس الحاجة بـ `node:crypto` بره
 * الـ Worker ويقارن، و`test/password.test.js` بيقارن الاتنين على عيّنات.
 * =============================================================================
 */

import { sha256Hex } from './sha256.js';
import { fail, newSalt, nowIso } from './util.js';

export const PASS_ITERATIONS = 1000;   // تغييرها بعد أول تسجيل بيبطّل باسوردات الكل
export const PASS_MIN_LEN = 5;
export const SESSION_DAYS = 30;
export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;

/**
 * hash الباسورد — نفس `hashPassword_` بالحرف.
 *
 *   h = sha256( salt + '|' + password + '|' + pepper )
 *   كرّر 1000 مرة: h = sha256( h + pepper )
 */
export function hashPassword(password, salt, pepper) {
  if (!pepper) throw fail('NO_PEPPER', 'الإعداد ناقص — شغّل initProps');

  let h = sha256Hex(String(salt) + '|' + String(password) + '|' + String(pepper));
  for (let i = 0; i < PASS_ITERATIONS; i++) {
    h = sha256Hex(h + pepper);
  }
  return h;
}

/**
 * حقول الباسورد اللي المدير بيحطه — **مؤقت دايمًا**.
 * ده المصدر الوحيد اللي بيرفع `must_change_password`، فمفيش طريق يكتب
 * باسورد من غير العلم ده. بيرمي `WEAK_PASS` قبل أي كتابة.
 */
export function passwordPatch(password, pepper) {
  const pass = String(password === undefined || password === null ? '' : password);
  if (pass.length < PASS_MIN_LEN) {
    throw fail('WEAK_PASS', 'الباسورد لازم ' + PASS_MIN_LEN + ' حروف على الأقل');
  }

  const salt = newSalt();
  return {
    salt,
    pass_hash: hashPassword(pass, salt, pepper),
    must_change_password: 1,
    verified_at: nowIso(),
    failed_attempts: 0,
    locked_until: null,
  };
}

/** hash التوكن — من غير pepper ومن غير تكرار، زي القديم بالظبط */
export const tokenHash = (token) => sha256Hex(String(token));
