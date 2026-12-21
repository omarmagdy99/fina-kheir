/**
 * تطبيق **مستقل تمامًا** لخوارزمية الباسورد بـ node:crypto
 * =============================================================================
 * مالوش أي علاقة بكود الـ Worker — مافيش import من `src/`. ده مقصود:
 * لو الاتنين بيغلطوا نفس الغلطة يبقى الاختبار مالوش أي قيمة.
 *
 * بيتستعمل في:
 *   • `test/password.test.js`      — مقارنة المخرجات على عيّنات
 *   • `tools/verify-pepper.mjs`    — التأكد إن السر على السيرفر هو الصح
 * =============================================================================
 */

import { createHash } from 'node:crypto';

export const PASS_ITERATIONS = 1000;

export const sha256HexRef = (s) =>
  createHash('sha256').update(Buffer.from(String(s), 'utf8')).digest('hex');

export function hashPasswordRef(password, salt, pepper) {
  let h = sha256HexRef(String(salt) + '|' + String(password) + '|' + String(pepper));
  for (let i = 0; i < PASS_ITERATIONS; i++) {
    h = sha256HexRef(h + pepper);
  }
  return h;
}

export const tokenHashRef = (token) => sha256HexRef(String(token));
