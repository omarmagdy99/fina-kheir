#!/usr/bin/env node
/**
 * 🔴 التحقق من السر (PEPPER) — أخطر خطوة في الترحيل كله
 * =============================================================================
 * ليه الأداة دي موجودة أصلًا:
 *
 *   `wrangler secret list` بيقولك إن السر **موجود**، مش إنه **صح**.
 *   والأمر `$x | npx wrangler secret put NAME` على ويندوز بيعدّي على batch
 *   shim بيبوّظ القيمة من غير أي رسالة خطأ — بيقولك «Success» والسر جواه
 *   حاجة تانية خالص. وساعتها **مفيش حد يقدر يدخل** والسبب مش هيبان.
 *
 * إزاي بنتأكد فعلًا:
 *   1. الأداة بتعمل مستخدم مؤقت عن طريق الـ API بباسورد إحنا عارفينه.
 *   2. بتقرا الـ salt والـ hash اللي **السيرفر** ولّدهم من القاعدة.
 *   3. بتحسب نفس الـ hash هنا بالسر الأصلي بـ `node:crypto`.
 *   4. بتقارن، وبتمسح المستخدم المؤقت في كل الأحوال.
 *
 * الاستخدام:
 *   node tools/verify-pepper.mjs --url https://meeting-may.<sub>.workers.dev \
 *                                --admin-phone 01xxxxxxxxx \
 *                                --admin-pass "باسورد المدير" \
 *                                --db meeting-may
 *
 *   السر نفسه **مايتكتبش في سطر الأوامر** — الأداة بتطلبه منك وقت التشغيل
 *   عشان مايدخلش في تاريخ الشيل.
 * =============================================================================
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';

const PASS_ITERATIONS = 1000;

const sha = (s) => createHash('sha256').update(Buffer.from(String(s), 'utf8')).digest('hex');

function hashPasswordRef(password, salt, pepper) {
  let h = sha(String(salt) + '|' + String(password) + '|' + String(pepper));
  for (let i = 0; i < PASS_ITERATIONS; i++) h = sha(h + pepper);
  return h;
}

/* ---------- المعاملات ---------- */
const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
}
const URL_ = args.url;
const ADMIN_PHONE = args['admin-phone'];
const ADMIN_PASS = args['admin-pass'];
const DB = args.db || 'meeting-may';
const REMOTE = args.local ? '--local' : '--remote';

if (!URL_ || !ADMIN_PHONE || !ADMIN_PASS) {
  console.error('الاستخدام:');
  console.error('  node tools/verify-pepper.mjs --url <رابط الـ Worker> \\');
  console.error('       --admin-phone 01xxxxxxxxx --admin-pass "..." [--db meeting-may] [--local 1]');
  process.exit(1);
}

/** قراءة السر من الطرفية من غير ما يظهر في تاريخ الشيل */
function askSecret(prompt) {
  return new Promise((res) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(prompt, (a) => { rl.close(); res(a.trim()); });
  });
}

async function api(action, payload) {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, ...payload }),
  });
  const j = await r.json();
  if (j.status === 'error') {
    const e = new Error(j.message);
    e.code = j.code;
    throw e;
  }
  return j.data;
}

function d1(sql) {
  /* بننادي سكريبت wrangler بـ Node على طول بدل `npx`:
       - `npx` على ويندوز اسمه npx.cmd، والاسم المجرّد بيرمي ENOENT.
       - و npx.cmd نفسه بيرمي EINVAL على Node الحديثة، لأن تشغيل ملفات
         .cmd من غير shell اتقفل (حقن معاملات في batch).
       - و shell:true مش حل — الـ SQL فيه مسافات وكان هيتقسّم لكلمات.
     السكريبت ملف .js عادي، فـ process.execPath بيشغّله من غير shell خالص. */
  const WRANGLER = createRequire(import.meta.url).resolve('wrangler/bin/wrangler.js');
  const out = execFileSync(process.execPath, [
    WRANGLER, 'd1', 'execute', DB, REMOTE, '--json', '--command', sql, '-y',
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const m = out.match(/\[[\s\S]*\]/);
  return JSON.parse(m[0])[0].results || [];
}

const line = () => console.log('────────────────────────────────────────');

async function main() {
  console.log('════════════════════════════════════════');
  console.log('  التحقق من الـ PEPPER');
  console.log('════════════════════════════════════════');

  /* ---------- 0) الصحة ---------- */
  const health = await api('health', {});
  console.log('الـ Worker: ' + health.version + '  |  القاعدة: ' + (health.db_ok ? '✔' : '✖'));
  if (!health.pepper_set) {
    console.error('');
    console.error('🔴 السر مش متحط أصلًا على الـ Worker.');
    console.error('   شغّل:  npx wrangler secret put PEPPER');
    console.error('   وبعدين الصق القيمة لما يطلبها. **متستعملش pipe.**');
    process.exit(2);
  }
  console.log('السر متحط على الـ Worker: ✔  (لكن ده مش معناه إنه صح)');
  line();

  const pepper = await askSecret('الصق قيمة الـ PEPPER الأصلية (من Script Properties): ');
  if (!pepper) { console.error('✖ مافيش قيمة.'); process.exit(1); }

  /* ---------- 1) مستخدم مؤقت ---------- */
  const token = (await api('login', { phone: ADMIN_PHONE, password: ADMIN_PASS })).token;

  const stamp = Date.now().toString().slice(-8);
  const tmpPhone = '015' + stamp;                    // 015 + 8 أرقام = صيغة صالحة
  const tmpPass = 'verify-' + Math.random().toString(36).slice(2, 10);
  let tmpId = null;

  try {
    console.log('بنعمل مستخدم مؤقت: ' + tmpPhone);
    tmpId = (await api('addUser', {
      token, name: 'فحص السر — يتمسح', phone: tmpPhone, password: tmpPass,
    })).user.id;

    /* ---------- 2) نقرا اللي السيرفر ولّده ---------- */
    const rows = d1(`SELECT salt, pass_hash FROM tl_users WHERE id = '${tmpId}'`);
    if (!rows.length) throw new Error('مالقيتش المستخدم المؤقت في القاعدة');
    const { salt, pass_hash } = rows[0];

    /* ---------- 3) نحسب نفس الحاجة بره ---------- */
    const expected = hashPasswordRef(tmpPass, salt, pepper);

    line();
    console.log('salt من السيرفر : ' + salt);
    console.log('hash من السيرفر : ' + pass_hash);
    console.log('hash المحسوب هنا: ' + expected);
    line();

    /* ---------- 4) المقارنة ---------- */
    if (expected === pass_hash) {
      console.log('✔✔ السر **مطابق**. الباسوردات القديمة كلها هتشتغل.');
      console.log('');
      console.log('   الخطوة الجاية: جرّب دخول حقيقي بحساب معلم فعلي،');
      console.log('   وبعدين بس غيّر WEB_APP_URL في js/config.js.');
    } else {
      console.error('🔴🔴 السر **مش مطابق**.');
      console.error('');
      console.error('   يعني السر اللي على الـ Worker غير اللي إنت لزقته هنا.');
      console.error('   غالبًا اتحط بـ pipe فاتبوّظ. أعد حطّه تفاعليًا:');
      console.error('       npx wrangler secret put PEPPER');
      console.error('   وبعدين شغّل الأداة دي تاني.');
      console.error('');
      console.error('   🔴 **متغيّرش رابط الـ API في الفرونت إند قبل ما ده يعدّي.**');
      process.exitCode = 3;
    }
  } finally {
    /* ---------- المستخدم المؤقت مايفضلش مهما حصل ---------- */
    if (tmpId) {
      try {
        d1(`DELETE FROM tl_users WHERE id = '${tmpId}'`);
        console.log('');
        console.log('✔ المستخدم المؤقت اتمسح.');
      } catch (e) {
        console.error('⚠️ مقدرتش أمسح المستخدم المؤقت (' + tmpId + ') — امسحه بإيدك:');
        console.error(`    npx wrangler d1 execute ${DB} ${REMOTE} --command "DELETE FROM tl_users WHERE id='${tmpId}'"`);
      }
    }
  }
}

main().catch((e) => {
  console.error('✖ ' + (e.code ? e.code + ': ' : '') + e.message);
  process.exit(1);
});
