/**
 * تطبيق ملف SQL على D1 — البديل الشغّال لـ `--file --remote`
 * =============================================================================
 * `npx wrangler d1 execute <db> --remote --file=x.sql` بيفشل على المشروع ده بـ
 *
 *     Authentication error [code: 10000]
 *
 * لأنه بيرفع الملف على endpoint `/import`، واللي توكن الـ OAuth بيترفض عليه.
 * نفس التوكن بينفّذ `--command` على `/query` عادي جدًا — والـ `/query` بيقبل
 * عبارات متعددة في نداء واحد. فالسكريبت ده بيقرا الملف ويبعته كده.
 *
 *     node tools/apply-remote.mjs meeting-may ./migrations/0009_tl_sector_leader.sql
 *     node tools/apply-remote.mjs meeting-may ./data/admin.sql
 *
 * ⚠️ بيكتب على **الإنتاج**. القاعدة مشتركة مع Meeting May — أي عبارة من غير
 *    بادئة `tl_` بتلمس داتا تطبيق تاني شغّال.
 *
 * حاجتان بيتعامل معاهم:
 *   • **PRAGMA بتتشال** — D1 بيرفضها، والـ DDL مش محتاجها.
 *   • **الترميز**: بيشغّل `wrangler.js` بـ Node مباشرة مش `npx.cmd`، لأن الـ
 *     `.cmd` محتاج shell على ويندوز والـ shell بيلخبط العربي في الـ argv.
 *     وقبل أي كتابة بيبعت جملة فيها عربي ويتأكد إنها رجعت سليمة — لأن
 *     التلف هنا معناه قيم `CHECK` مكسورة في القاعدة، وده بيتكشف متأخر جدًا.
 *
 * ⚠️ تقسيم العبارات على `;` بسيط عن قصد. مايشتغلش لو في `;` جوه نص —
 *    مفيش حاجة كده في ترحيلات المشروع، ولو حصل يومًا لازم يتظبط.
 * =============================================================================
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [, , dbName, file] = process.argv;
if (!dbName || !file) { console.error('usage: node apply-remote.mjs <db> <file.sql>'); process.exit(2); }

// wrangler.js مباشرة مش npx.cmd — الـ .cmd محتاج shell في Node 24،
// والـ shell هو بالظبط اللي بيلخبط العربي في الـ argv على ويندوز.
const WRANGLER = 'node_modules/wrangler/bin/wrangler.js';
const run = (sql) => execFileSync(
  process.execPath,
  [WRANGLER, 'd1', 'execute', dbName, '--remote', '--json', '--command', sql],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
);

// 1) اختبار ترميز — لو العربي اتلف هنا، مانكملش
const probe = run("SELECT 'مسودة' AS a, 'اسم حر' AS b, 'قطاع' AS c");
for (const want of ['مسودة', 'اسم حر', 'قطاع']) {
  if (!probe.includes(want)) {
    console.error(`✗ الترميز اتلف في الـ argv — "${want}" مارجعتش زي ما هي. وقفت قبل أي كتابة.`);
    console.error(probe.slice(0, 2000));
    process.exit(1);
  }
}
console.log('✓ الترميز سليم — العربي بيروح ويرجع كما هو');

// 2) تنضيف الملف: تعليقات السطر و PRAGMA (D1 بيرفضها والـ DDL مش محتاجها)
const sql = readFileSync(file, 'utf8')
  .split('\n')
  .map((l) => l.replace(/--.*$/, ''))          // مفيش '--' جوه أي نص في الملف ده
  .filter((l) => l.trim() && !/^\s*PRAGMA\b/i.test(l))
  .join('\n');

console.log(`↑ باعت ${sql.split(';').filter((s) => s.trim()).length} عبارة...`);
try {
  const out = run(sql);
  const ok = (out.match(/"success": true/g) || []).length;
  console.log(`✓ تمّت — ${ok} عبارة رجعت success`);
} catch (e) {
  /* رسالة wrangler الحقيقية أنفع بكتير من الـ stack trace. أشهر سبب:
     إعادة تشغيل ترحيل فيه ALTER TABLE ADD COLUMN — SQLite مافيهاش
     IF NOT EXISTS للأعمدة، فبترجع "duplicate column name". لو ده السبب
     يبقى الترحيل اتطبّق خلاص والخطأ آمن. */
  const detail = String(e.stderr || '') + String(e.stdout || '');
  console.error('✗ فشل التطبيق:');
  console.error(detail.split('\n').filter((l) => /error|ERROR|✘/.test(l)).slice(0, 5).join('\n') || detail.slice(-1500));
  process.exit(1);
}
