/**
 * إثبات إن الـ SHA-256 المكتوبة بالإيد مطابقة للمرجع
 * =============================================================================
 * المرجع هنا `node:crypto` عن طريق تطبيق **مستقل** في `tools/hash-reference.mjs`
 * مالوش أي import من `src/`. لو الاتنين بيغلطوا نفس الغلطة الاختبار مالوش قيمة.
 * =============================================================================
 */

import { describe, it, expect } from 'vitest';
import { sha256Hex } from '../src/sha256.js';
import { sha256HexRef, hashPasswordRef } from '../tools/hash-reference.mjs';
import { hashPassword, PASS_ITERATIONS } from '../src/password.js';

describe('sha256Hex', () => {
  it('بيطابق المتجهات المعروفة', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  /* 🔴 حدود كتلة الـ 64 بايت — هنا بالظبط بتقع أخطاء الحشو */
  it('بيطابق على حدود الـ 64 بايت', () => {
    for (const len of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129]) {
      const s = 'x'.repeat(len);
      expect(sha256Hex(s), `طول ${len} بايت`).toBe(sha256HexRef(s));
    }
  });

  it('بيطابق على نص عربي (UTF-8 متعدد البايتات)', () => {
    const cases = [
      'محضر اجتماع الأفراد',
      'كلمة السر ١٢٣',
      'الأُسْتَاذَة نَجْوَى',
      'مدرسة مايو — اجتماع شهر أغسطس',
      'ا'.repeat(28),   // 56 بايت
      'ا'.repeat(32),   // 64 بايت
      'ا'.repeat(33),   // 66 بايت
    ];
    for (const c of cases) expect(sha256Hex(c), c).toBe(sha256HexRef(c));
  });

  it('بيطابق على عيّنات عشوائية مختلطة', () => {
    const alphabets = ['abcdefgh', 'ابتثجحخد', '٠١٢٣٤٥٦٧', '😀🎯🔥✨', ' \t\n'];
    for (let i = 0; i < 400; i++) {
      let s = '';
      const n = i % 150;
      for (let j = 0; j < n; j++) {
        const a = alphabets[(i + j) % alphabets.length];
        s += [...a][(i * 7 + j * 3) % [...a].length];
      }
      expect(sha256Hex(s), JSON.stringify(s)).toBe(sha256HexRef(s));
    }
  });
});

describe('hashPassword — الخوارزمية المنقولة', () => {
  it('بتطابق التطبيق المستقل بالحرف', () => {
    const cases = [
      ['pass123', 'saltsaltsaltsaltsaltsaltsaltsalt', 'pepper-value'],
      ['كلمة السر', 'ff00ff00ff00ff00ff00ff00ff00ff00', 'بهار عربي'],
      ['', 's', 'p'],
      ['x'.repeat(300), '0'.repeat(32), 'p'.repeat(64)],
    ];
    for (const [pw, salt, pep] of cases) {
      expect(hashPassword(pw, salt, pep)).toBe(hashPasswordRef(pw, salt, pep));
    }
  });

  it('عدد اللفّات 1000 — تغييره بيبطّل كل الباسوردات', () => {
    expect(PASS_ITERATIONS).toBe(1000);
  });

  it('الفاصل والترتيب salt|password|pepper مايتغيّروش', () => {
    /* لو الترتيب اتقلب، الاتنين دول هيبقوا متساويين وهنعرف */
    expect(hashPassword('a', 'b', 'p')).not.toBe(hashPassword('b', 'a', 'p'));
    /* والفاصل بيمنع الالتباس: ('ab','c') ≠ ('a','bc') */
    expect(hashPassword('bc', 'a', 'p')).not.toBe(hashPassword('c', 'ab', 'p'));
  });

  it('بيرمي NO_PEPPER من غير سر', () => {
    expect(() => hashPassword('x', 'y', '')).toThrowError(/الإعداد ناقص/);
  });
});
