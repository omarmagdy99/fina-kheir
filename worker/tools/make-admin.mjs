#!/usr/bin/env node
/**
 * توليد SQL لأول مدير — التوأم لـ `seedFirstAdmin()` في `00-setup.gs`
 * =============================================================================
 * لقاعدة **جديدة فاضية** بس. لو إنت بترحّل من الشيت، متستعملهاش —
 * المديرين بيجوا مع الترحيل.
 *
 * الاستخدام:
 *   node tools/make-admin.mjs --name "اسمك" --phone 01xxxxxxxxx
 *
 * الأداة بتطلب الـ PEPPER والباسورد وقت التشغيل عشان ما يدخلوش في تاريخ
 * الشيل، وبتطبع SQL على الشاشة — إنت اللي بتقرر تطبّقه فين.
 *
 * ⚠️ الباسورد ده **مؤقت**: العلم `must_change_password` بيتحط معاه، فالتطبيق
 *    هيجبر المدير يغيّره أول دخول. زي القديم بالظبط.
 * =============================================================================
 */

import { createHash, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const PASS_ITERATIONS = 1000;
const PASS_MIN_LEN = 5;

const sha = (s) => createHash('sha256').update(Buffer.from(String(s), 'utf8')).digest('hex');

function hashPassword(password, salt, pepper) {
  let h = sha(String(salt) + '|' + String(password) + '|' + String(pepper));
  for (let i = 0; i < PASS_ITERATIONS; i++) h = sha(h + pepper);
  return h;
}

function normPhone(s) {
  let t = String(s || '');
  t = t.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  t = t.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
  t = t.replace(/[\s\-()+]/g, '');
  if (t.indexOf('0020') === 0) t = '0' + t.substring(4);
  else if (t.indexOf('20') === 0 && t.length === 12) t = '0' + t.substring(2);
  if (t.length === 10 && t.charAt(0) === '1') t = '0' + t;
  return t;
}

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
}

const name = String(args.name || '').replace(/\s+/g, ' ').trim();
const phone = normPhone(args.phone);

if (!name || !/^01[0125][0-9]{8}$/.test(phone)) {
  console.error('الاستخدام: node tools/make-admin.mjs --name "اسمك" --phone 01xxxxxxxxx');
  if (args.phone) console.error(`  الرقم «${args.phone}» مش صالح (اتطبّع لـ «${phone}»).`);
  process.exit(1);
}

/* واجهة قراءة **واحدة** بتتقرا كسطور متتابعة.
   `rl.question` مرتين على أنبوب (`printf ... | node ...`) بتعلّق عند السؤال
   التاني لأن المجرى بيبقى خلص، فبنستعمل الـ async iterator اللي بيشتغل مع
   الطرفية والأنبوب سوا. */
const rl = createInterface({
  input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY,
});
const lines = rl[Symbol.asyncIterator]();
async function ask(q) {
  process.stderr.write(q);
  const { value, done } = await lines.next();
  return done ? '' : String(value).trim();
}

const pepper = await ask('الصق الـ PEPPER (نفس اللي على الـ Worker): ');
const pass = await ask(`\nباسورد مؤقت للمدير (${PASS_MIN_LEN} حروف على الأقل): `);
rl.close();

if (!pepper) { console.error('\n✖ مافيش PEPPER.'); process.exit(1); }
if (pass.length < PASS_MIN_LEN) {
  console.error(`\n✖ الباسورد لازم ${PASS_MIN_LEN} حروف على الأقل.`);
  process.exit(1);
}

const id = 'usr_' + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
const salt = randomUUID().replace(/-/g, '');
const hash = hashPassword(pass, salt, pepper);
const now = new Date().toISOString();
const e = (s) => String(s).replace(/'/g, "''");

console.log(`
-- أول مدير — كل الصلاحيات، وباسورد **مؤقت** لازم يتغيّر أول دخول
INSERT INTO tl_users (
  id, name, phone, pass_hash, salt, must_change_password, verified_at, active,
  p_view_minutes, p_view_all_assignments, p_edit_minutes, p_edit_assignments,
  p_export, p_view_leaderboard, p_manage_users,
  failed_attempts, locked_until, created_at, updated_at
) VALUES (
  '${id}', '${e(name)}', '${phone}', '${hash}', '${salt}', 1, '${now}', 1,
  1, 1, 1, 1, 1, 1, 1,
  0, NULL, '${now}', '${now}'
);`);

console.error(`
════════════════════════════════════════
✔ اتولّد SQL لأول مدير
   الاسم : ${name}
   الرقم : ${phone}

   احفظه في ملف الأول (عشان الباسورد مايدخلش تاريخ الشيل) وبعدين طبّقه:
     node tools/make-admin.mjs --name "..." --phone ... > data/admin.sql
     npx wrangler d1 execute meeting-may --remote --file=./data/admin.sql

   وبعدين ادخل بالباسورد المؤقت — التطبيق هيطلب منك تغيّره على طول.
════════════════════════════════════════`);
