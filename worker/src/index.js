/**
 * لجنة الطلائع — نقطة الاتصال الوحيدة (توأم `doPost` في `Code.gs`)
 * =============================================================================
 * العقد **مانتغيّرش فيه حرف**:
 *   POST  text/plain  {"action":"...", "token":"...", ...}
 *   الرد   {"status":"ok","data":...}
 *      أو  {"status":"error","code":"...","message":"..."}
 *
 * وكود الـ HTTP بيفضل **200 حتى مع الخطأ** — زي Apps Script بالظبط، لأن
 * الواجهة بتفرّق بـ `json.status` مش بكود الاستجابة.
 *
 * `text/plain` مقصود: بيمنع الـ CORS preflight. الطلب بيفضل «بسيط» فالمتصفح
 * بيبعته على طول من غير OPTIONS.
 *
 * ⚠️ الملف ده بيصدّر `default` **وبس**. أي `export` مسمّى هنا بيخلّي الـ
 *    runtime يرفض الـ Worker كله وقت التشغيل. الباقي في `routes.js`.
 * =============================================================================
 */

import { AppError, fail } from './util.js';
import { APP_VERSION, handleAction } from './routes.js';
import { makeDb } from './db.js';
import { runNotificationTick } from './notify.js';

/* ═══════════════════════════════════════════════════════════════════════════
   CORS
   ───────────────────────────────────────────────────────────────────────────
   الواجهة على استضافة تانية (EdgeOne) والـ API هنا، فالطلب cross-origin.
   الطلب نفسه «بسيط» (POST + text/plain) فمافيش preflight، لكن الترويسة
   لازم تكون في الرد وإلا المتصفح بيخبّي الرد عن الجافاسكريبت.

   `ALLOWED_ORIGINS` في `wrangler.toml` — قايمة مفصولة بفواصل. سيبها فاضية
   وقت التجربة بس؛ في الإنتاج حدّد الأصول بالظبط.
   ═══════════════════════════════════════════════════════════════════════════ */

function corsHeaders(env, request) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '')
    .split(',').map((x) => x.trim()).filter(Boolean);

  const h = {
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };

  if (!allowed.length || allowed.includes('*')) {
    h['Access-Control-Allow-Origin'] = origin || '*';
  } else if (origin && (allowed.includes(origin) || origin.startsWith('capacitor://') || origin.startsWith('http://localhost') || origin.startsWith('https://localhost'))) {
    h['Access-Control-Allow-Origin'] = origin;
  } else if (!origin) {
    h['Access-Control-Allow-Origin'] = '*';
  }
  return h;
}

function json(obj, env, request, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json;charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(env, request),
    },
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
   المدخل
   ═══════════════════════════════════════════════════════════════════════════ */

export default {
  /* ═════════════════════════════════════════════════════════════════════════
     الـ Cron — التذكيرات
     ─────────────────────────────────────────────────────────────────────────
     ⚠️ لازم يفضل **جوه كائن الـ default**. `export async function scheduled`
        منفصل بيكسر الـ Worker كله بنفس خطأ الـ named exports فوق.

     الجدولة في `wrangler.toml`: كل 5 دقايق. الدورة بتقرر لوحدها إمتى تكنس
     (مرة في اليوم عند الساعة اللي المدير حددها بتوقيت القاهرة)، وبتصرف
     الطابور في كل دورة.

     الأخطاء **بتتبلع عن قصد**: تذكير فشل مايستاهلش تنبيه Cloudflare بفشل
     الـ Worker. التشخيص من `npx wrangler tail`.
     ═════════════════════════════════════════════════════════════════════════ */
  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    ctx.waitUntil((async () => {
      try {
        const out = await runNotificationTick(makeDb(env.DB), env);
        console.log('notif tick', JSON.stringify(out));
      } catch (e) {
        console.log('notif tick failed:', String((e && e.stack) || e));
      }
    })());
  },

  async fetch(request, env, exCtx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, request) });
    }

    /* فحص سريع من المتصفح — مش نقطة عمل. نفس رد `doGet` القديم بالحرف. */
    if (request.method === 'GET') {
      return json({
        status: 'ok',
        data: {
          app: 'لجنة الطلائع',
          version: APP_VERSION,
          note: 'الـ API بيشتغل على POST بس. ده فحص حياة.',
          time: new Date().toISOString(),
        },
      }, env, request);
    }

    if (request.method !== 'POST') {
      return json({
        status: 'error', code: 'BAD_METHOD', message: 'الطريقة دي مش مدعومة',
      }, env, request);
    }

    let body;
    try {
      const text = await request.text();
      if (!text) throw fail('NO_BODY', 'الطلب فاضي');
      try {
        body = JSON.parse(text);
      } catch {
        throw fail('BAD_JSON', 'محتوى الطلب مش JSON سليم');
      }
    } catch (err) {
      return json({
        status: 'error',
        code: err instanceof AppError ? err.code : 'BAD_JSON',
        message: (err && err.message) || 'محتوى الطلب مش JSON سليم',
      }, env, request);
    }

    if (!env.DB) {
      return json({
        status: 'error', code: 'SERVER_ERROR',
        message: 'قاعدة البيانات مش مربوطة — راجع d1_databases في wrangler.toml',
      }, env, request);
    }

    try {
      const data = await handleAction(env, body, exCtx);
      return json({ status: 'ok', data }, env, request);
    } catch (err) {
      /* أي خطأ غير متوقع بيتحوّل لنفس الشكل — الواجهة عمرها ما تشوف HTML */
      return json({
        status: 'error',
        code: (err && err.code) || 'SERVER_ERROR',
        message: (err && err.message) || 'خطأ غير متوقع',
      }, env, request);
    }
  },
};
