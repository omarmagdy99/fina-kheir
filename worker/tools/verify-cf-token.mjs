#!/usr/bin/env node
/**
 * التأكد من توكن إحصائيات Cloudflare — قبل ما تحطه سر على الـ Worker
 * =============================================================================
 * الحارس بتاع Workers AI بيقرا استهلاك **الحساب كله** من GraphQL. لو التوكن
 * غلط الـ Worker بيرجع للحساب المحلي بصمت (وبيكتب السبب في `wrangler tail`).
 * الأداة دي بتقولك السبب على طول من غير نشر ولا انتظار.
 *
 *     node tools/verify-cf-token.mjs
 *
 * بتطلب التوكن وقت التشغيل — **مش في سطر الأوامر** عشان مايدخلش تاريخ الشيل،
 * ومابيتكتبش في أي ملف ولا بيتبعت لأي حد غير Cloudflare نفسها.
 *
 * بتعمل فحصين:
 *   1. `/user/tokens/verify` — التوكن نفسه صالح؟
 *   2. نفس استعلام الـ Worker بالظبط — الصلاحية تكفي وبترجّع رقم؟
 * =============================================================================
 */

import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const TOML = new URL('../wrangler.toml', import.meta.url);

const c = {
  b: (s) => `\x1b[1m${s}\x1b[0m`,
  g: (s) => `\x1b[32m${s}\x1b[0m`,
  r: (s) => `\x1b[31m${s}\x1b[0m`,
  y: (s) => `\x1b[33m${s}\x1b[0m`,
};

/** معرّف الحساب من `wrangler.toml` — نفس القيمة اللي الـ Worker بيستعملها */
function accountIdFromToml() {
  try {
    const m = readFileSync(TOML, 'utf8').match(/^\s*CF_ACCOUNT_ID\s*=\s*"([^"]*)"/m);
    return (m && m[1]) || '';
  } catch {
    return '';
  }
}

function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a.trim()); }));
}

const utcDay = () => new Date().toISOString().slice(0, 10);

const GQL = `query($id:String!,$start:Date!,$end:Date!){viewer{accounts(filter:{accountTag:$id}){aiInferenceAdaptiveGroups(limit:1000,filter:{date_geq:$start,date_leq:$end}){sum{totalNeurons}}}}}`;

const main = async () => {
  const accountId = accountIdFromToml() || await ask('معرّف الحساب (CF_ACCOUNT_ID): ');
  if (!accountId) { console.error(c.r('✖ مفيش معرّف حساب')); process.exit(2); }
  console.log(`الحساب: ${c.b(accountId)}`);

  const token = await ask('التوكن (مش هيتعرض ولا يتخزن): ');
  if (!token) { console.error(c.r('✖ مفيش توكن')); process.exit(2); }
  if (/\s/.test(token)) {
    console.log(c.y('⚠ فيه مسافة أو سطر جديد جوه التوكن — ده لوحده بيخلّيه مرفوض'));
  }

  const auth = { Authorization: `Bearer ${token}` };

  /* ١) التوكن صالح أصلًا؟ */
  let res = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: auth });
  let body = await res.json().catch(() => ({}));
  if (!res.ok || !body.success) {
    const err = (body.errors && body.errors[0]) || {};
    console.error(c.r(`\n✖ التوكن نفسه مرفوض (HTTP ${res.status})`));
    console.error(`  ${err.code || ''} ${err.message || JSON.stringify(body).slice(0, 200)}`);
    console.error('\n  اعمل واحد جديد: My Profile ← API Tokens ← Create Token ← Custom');
    console.error('  والصلاحية: Account ← Account Analytics ← Read');
    process.exit(3);
  }
  console.log(c.g(`✔ التوكن صالح (${(body.result && body.result.status) || 'active'})`));

  /* ٢) نفس استعلام الـ Worker */
  const day = utcDay();
  res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: GQL, variables: { id: accountId, start: day, end: day } }),
  });
  body = await res.json().catch(() => ({}));

  if (!res.ok) {
    console.error(c.r(`\n✖ الاستعلام اترفض (HTTP ${res.status})`));
    console.error(`  ${JSON.stringify(body).slice(0, 300)}`);
    process.exit(4);
  }
  if (body.errors && body.errors.length) {
    console.error(c.r('\n✖ Cloudflare رجّعت خطأ في الاستعلام:'));
    for (const e of body.errors) console.error(`  • ${e.message}`);
    console.error(c.y('\n  لو الرسالة عن الصلاحيات: التوكن محتاج Account Analytics: Read.'));
    console.error(c.y('  لو عن حقل مش موجود: الاستعلام في worker/src/ai.js محتاج تظبيط — ابعتلي الرسالة.'));
    process.exit(5);
  }

  const groups = body?.data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups;
  if (!Array.isArray(groups)) {
    console.error(c.r('\n✖ شكل الرد مش زي المتوقع:'));
    console.error(`  ${JSON.stringify(body).slice(0, 300)}`);
    process.exit(5);
  }

  let total = 0;
  for (const g of groups) {
    const n = g?.sum?.totalNeurons ?? g?.sum?.neurons ?? g?.totalNeurons;
    if (Number.isFinite(n)) total += n;
  }

  console.log(c.g(`✔ الاستعلام شغّال — استهلاك الحساب النهارده (${day} UTC): ${c.b(total)} neuron`));
  console.log('\nكده التوكن تمام. لو الـ Worker لسه بيقول «مش متاح»:');
  console.log('  npx wrangler secret put CF_ANALYTICS_TOKEN   ← الصق نفس القيمة دي');
  console.log('  npx wrangler deploy');
};

main().catch((e) => { console.error(c.r('✖ ' + (e && e.message))); process.exit(1); });
