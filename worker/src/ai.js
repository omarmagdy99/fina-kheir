/**
 * لجنة الطلائع — المساعد الذكي
 * =============================================================================
 * بيتعامل مع Groq ثم Workers AI.
 * التصميم stateless، مفيش ذاكرة في السيرفر، العميل بيبعت تاريخ المحادثة كله كل مرة.
 * 
 * أي عمليات كتابة أو تعديل (Proposals) مش بتتنفذ هنا على طول. 
 * المساعد بيقترحها كـ payload وبترجع للمستخدم في الـ frontend يعتمدها بنفسه.
 *
 * أدوات القراءة بتتنفذ عبر `ctx.dispatch` — نفس العملية بنفس التوكن، فالصلاحيات
 * والتصفية بتتطبق لوحدها.
 *
 * ميزانية Workers AI: الخطة المدفوعة بتحاسب على الاستخدام فوق 10,000 مجاني/يوم،
 * الميزانية بتحافظ على حد آمن عن طريق حساب أسوأ استهلاك لكل رسالة وتأكيد الحجز
 * قبل إرسال الطلب، وبعدين تصحيحه حسب الاستهلاك الفعلي. رصيد كلاودفلير بيتصفّر
 * على توقيت UTC مش القاهرة. أي استخدام تاني لـ Workers AI على نفس الحساب بيشارك
 * نفس الرصيد.
 * =============================================================================
 */

import { fail, todayYmd, PERMS } from './util.js';
import { readSettingsList } from './users.js';

/* ═══════════════════════════════════════════════════════════════════════════
   الميزانية لـ Workers AI
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * رصيد الحساب كله من Cloudflare — مش رصيد التطبيق ده.
 * الـ 10,000 neuron المجانية **للحساب**، ومشاريع تانية عليه بتاكل منها،
 * فالحارس لازم يشوف الرقم الحقيقي. النتيجة بتتخزن في `ai_account_usage`
 * وبتتجدد كل `AI_ACCOUNT_PROBE_MINUTES` بس — مش مع كل طلب.
 * ⚠️ أي فشل أو شكل غير متوقع = «مش معروف»، **مش صفر**، والحارس بيرجع
 *    لحساب التطبيق ده لوحده. متخليهاش ترمي أبدًا.
 */
export async function probeAccountUsage(ctx) {
  const env = ctx.env;
  const day = getUtcDay();
  if (env.CF_ACCOUNT_ID && env.CF_ANALYTICS_TOKEN) {
    try {
      const probeMin = Number(env.AI_ACCOUNT_PROBE_MINUTES || 10);
      const cached = await ctx.db.prep(
        `SELECT fetched_at FROM ai_account_usage WHERE day = ?`, day
      ).first();
      
      let needsFetch = true;
      if (cached && cached.fetched_at) {
        const fetchedMs = new Date(cached.fetched_at).getTime();
        if (Date.now() - fetchedMs < probeMin * 60000) {
          needsFetch = false;
        }
      }
      
      if (needsFetch) {
        const gql = `query($id:String!,$start:Date!,$end:Date!){viewer{accounts(filter:{accountTag:$id}){aiInferenceAdaptiveGroups(limit:1000,filter:{date_geq:$start,date_leq:$end}){sum{totalNeurons}}}}}`;
        const resGql = await globalThis.fetch('https://api.cloudflare.com/client/v4/graphql', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${env.CF_ANALYTICS_TOKEN}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            query: gql,
            variables: { id: env.CF_ACCOUNT_ID, start: day, end: day }
          })
        });
        
        let accountNeurons = undefined;
        if (resGql.ok) {
          const json = await resGql.json();
          if (json.errors && json.errors.length > 0) {
            console.log('GraphQL errors');
          } else {
            const groups = json?.data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups;
            if (Array.isArray(groups)) {
              let sum = 0;
              for (const g of groups) {
                const s = g?.sum;
                const n = s?.totalNeurons ?? s?.neurons ?? g?.totalNeurons;
                if (typeof n === 'number' && Number.isFinite(n)) {
                  sum += n;
                }
              }
              accountNeurons = sum;
            } else {
               console.log('GraphQL unexpected shape');
            }
          }
        } else {
          /* 401 = التوكن نفسه مرفوض · 403 = التوكن صح بس من غير صلاحية
             Account Analytics: Read · غير كده الرسالة بتقول السبب */
          console.log('GraphQL fail', resGql.status,
            (await resGql.text().catch(() => '')).slice(0, 200));
        }
        
        if (typeof accountNeurons === 'number') {
          const ourB = await ctx.db.prep(
            `SELECT units FROM ai_budget WHERE provider = 'workersai' AND day = ?`, day
          ).first();
          const ourUnitsNow = ourB ? ourB.units : 0;
          
          await ctx.db.prep(
            `INSERT INTO ai_account_usage (day, neurons, our_units, fetched_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(day) DO UPDATE SET neurons=?2, our_units=?3, fetched_at=?4`,
            day, accountNeurons, ourUnitsNow, new Date().toISOString()
          ).run();
        }
      }
    } catch (err) {
      console.log('probe failed', String(err));
    }
  }
}

async function checkBudget(ctx, messages, tools) {
  const env = ctx.env;
  if (!env.AI) return null;

  const limit = Number(env.WORKERS_AI_DAILY_NEURONS || 8000);
  const rateIn = Number(env.WORKERS_AI_NEURONS_PER_M_IN || 5500);
  const rateOut = Number(env.WORKERS_AI_NEURONS_PER_M_OUT || 36400);
  const maxTokens = Number(env.WORKERS_AI_MAX_TOKENS || 1024);

  const payload = JSON.stringify({ messages, tools: tools && tools.length ? tools : undefined });
  const inTokens = Math.ceil(payload.length / 2);
  const worstCaseUnits = Math.ceil((inTokens * rateIn / 1e6) + (maxTokens * rateOut / 1e6));
  
  const day = getUtcDay();

  await ctx.db.prep(
    `INSERT OR IGNORE INTO ai_budget (provider, day, units) VALUES ('workersai', ?, 0)`,
    day
  ).run();

  /* قراءة رصيد الحساب — بتتخزن وبتتجدد كل بضع دقايق بس */
  await probeAccountUsage(ctx);

  const res = await ctx.db.prep(
    `UPDATE ai_budget SET units = units + ?1 
     WHERE provider = 'workersai' AND day = ?2 
     AND units + ?1 + MAX(COALESCE((SELECT neurons - our_units FROM ai_account_usage WHERE day = ?2), 0), 0) <= ?3`,
    worstCaseUnits, day, limit
  ).run();

  if (res.meta.changes !== 1) {
    console.log('workersai budget exhausted');
    return null;
  }

  return { day, worstCaseUnits, rateIn, rateOut };
}

async function correctBudget(ctx, budget, usage) {
  if (!budget || !usage) return;
  /* 🔴 لو الأرقام مش موجودة فعلًا نسيب الحجز بأسوأ حالة — لو اعتبرناها صفر
     الحجز هيتشال والعداد هيبان أقل من الحقيقة، وده بالظبط اللي بيطلّع فاتورة */
  const pIn = Number(usage.prompt_tokens), pOut = Number(usage.completion_tokens);
  if (!Number.isFinite(pIn) || !Number.isFinite(pOut) || (pIn === 0 && pOut === 0)) return;
  const actual = Math.ceil((usage.prompt_tokens * budget.rateIn / 1e6) + (usage.completion_tokens * budget.rateOut / 1e6));
  const diff = actual - budget.worstCaseUnits;
  if (diff === 0) return;

  if (diff > 0) {
    await ctx.db.prep(
      `UPDATE ai_budget SET units = units + ?1 WHERE provider = 'workersai' AND day = ?2`,
      diff, budget.day
    ).run();
  } else {
    await ctx.db.prep(
      `UPDATE ai_budget SET units = MAX(units + ?1, 0) WHERE provider = 'workersai' AND day = ?2`,
      diff, budget.day // diff is negative
    ).run();
  }
}

function getUtcDay() {
  return new Date().toISOString().slice(0, 10);
}

async function recordProviderCall(ctx, provider, model) {
  try {
    const day = getUtcDay();
    await ctx.db.prep(
      `INSERT OR IGNORE INTO ai_calls (day, provider, model) VALUES (?, ?, ?)`,
      day, provider, model
    ).run();
    await ctx.db.prep(
      `UPDATE ai_calls SET calls = calls + 1 WHERE day = ? AND provider = ? AND model = ?`,
      day, provider, model
    ).run();
  } catch (e) {
    console.log('recordProviderCall err', e);
  }
}

async function getTodayUsage(ctx) {
  try {
    const day = getUtcDay();
    /* بنحدّث رصيد الحساب في الخلفية عشان الشاشة تعرضه حتى لو Cloudflare
       مااستُخدمتش خالص — والرد مايستناش القراءة دي */
    if (ctx.waitUntil) ctx.waitUntil(probeAccountUsage(ctx));
    const callsObj = await ctx.db.prep(
      `SELECT provider, model, calls FROM ai_calls WHERE day = ? ORDER BY calls DESC`,
      day
    ).all();
    const calls = callsObj && callsObj.results ? callsObj.results : (Array.isArray(callsObj) ? callsObj : []);
    const b = await ctx.db.prep(
      `SELECT units FROM ai_budget WHERE provider = 'workersai' AND day = ?`,
      day
    ).first();
    const limit = Number(ctx.env.WORKERS_AI_DAILY_NEURONS || 8000);
    const ourUnitsNow = b ? b.units : 0;
    
    let account = null;
    let unknown = true;
    let stale = false;
    
    if (ctx.env.CF_ACCOUNT_ID && ctx.env.CF_ANALYTICS_TOKEN) {
      const acc = await ctx.db.prep(
        `SELECT neurons, our_units, fetched_at FROM ai_account_usage WHERE day = ?`, day
      ).first();
      if (acc) {
        unknown = false;
        account = acc.neurons + Math.max(0, ourUnitsNow - acc.our_units);
        if (acc.fetched_at) {
          const probeMin = Number(ctx.env.AI_ACCOUNT_PROBE_MINUTES || 10);
          if (Date.now() - new Date(acc.fetched_at).getTime() > probeMin * 60000) {
            stale = true;
          }
        }
      }
    }
    
    return {
      calls,
      workersai: { units: ourUnitsNow, limit, account, unknown, stale }
    };
  } catch (e) {
    return undefined;
  }
}

const HTTP_PROVIDERS = {
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', keyEnv: 'GROQ_API_KEY', modelEnv: 'GROQ_MODEL', defaultModel: 'openai/gpt-oss-120b' },
  nvidia: { url: 'https://integrate.api.nvidia.com/v1/chat/completions', keyEnv: 'NVIDIA_API_KEY', modelEnv: 'NVIDIA_MODEL', defaultModel: 'meta/llama-3.3-70b-instruct' }
};

/**
 * رد بلا نص ولا نداء أداة = فشل، مش نجاح.
 * ⚠️ الحالة دي بتحصل فعلًا: نموذج «مفكّر» بيستهلك السقف كله في التفكير
 *    فيرجع `content` فاضي، والمستخدم يشوف كارت فاضي. بنعدّي للمزوّد اللي بعده.
 */
function usable(msg) {
  if (!msg) return false;
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) return true;
  return typeof msg.content === 'string' && msg.content.trim() !== '';
}

/**
 * @param {{ maxTokens?: number, mode?: string }} [opts]
 */
async function callProvider(ctx, messages, tools, opts = {}) {
  const env = ctx.env;
  
  let providersStr = env.AI_PROVIDERS;
  if (opts.mode === 'rewrite') {
    providersStr = env.AI_PROVIDERS_REWRITE || env.AI_PROVIDERS || 'groq,workersai';
  } else if (opts.mode === 'chat') {
    providersStr = env.AI_PROVIDERS_CHAT || env.AI_PROVIDERS || 'groq,workersai';
  } else {
    providersStr = env.AI_PROVIDERS || 'groq,workersai';
  }
  
  const providers = String(providersStr).split(',').map(x => x.trim()).filter(Boolean);
  
  const hasWorkersAI = !!env.AI;
  let hasKeyInChain = false;
  for (const entry of providers) {
    const colonIdx = entry.indexOf(':');
    const pName = colonIdx !== -1 ? entry.substring(0, colonIdx) : entry;
    if (HTTP_PROVIDERS[pName] && !!env[HTTP_PROVIDERS[pName].keyEnv]) {
      hasKeyInChain = true;
    }
  }

  if (!hasKeyInChain && !hasWorkersAI) {
    throw fail('AI_NOT_CONFIGURED', 'المساعد لسه ماتظبّطش على السيرفر (مفتاح Groq أو NVIDIA أو Workers AI)');
  }

  let lastStatus = 0;
  
  const maxTokens = Number(opts.maxTokens || env.AI_MAX_TOKENS || 1024);
  const reqBody = { messages, max_tokens: maxTokens };
  if (tools && tools.length > 0) {
    reqBody.tools = tools;
  }

  for (const entry of providers) {
    const colonIdx = entry.indexOf(':');
    let pName = entry, pModel = null;
    if (colonIdx !== -1) {
      pName = entry.substring(0, colonIdx);
      pModel = entry.substring(colonIdx + 1);
    }

    if (HTTP_PROVIDERS[pName]) {
      const pConf = HTTP_PROVIDERS[pName];
      const key = env[pConf.keyEnv];
      if (!key) continue;

      try {
        const model = pModel || env[pConf.modelEnv] || pConf.defaultModel;
        const bodyObj = { model, ...reqBody };
        
        if (model.includes('gpt-oss')) {
          bodyObj.reasoning_effort = 'low';
          delete bodyObj.max_tokens;
          bodyObj.max_completion_tokens = maxTokens;
        }

        const body = JSON.stringify(bodyObj);
        const res = await globalThis.fetch(pConf.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${key}`
          },
          body
        });
        
        if (res.ok) {
          const json = await res.json();
          const msg = json.choices && json.choices[0] && json.choices[0].message;
          if (usable(msg)) {
            console.log('ai ok', pName, model);
            await recordProviderCall(ctx, pName, model);
            return { message: msg, usage: json.usage };
          }
          console.log(pName, 'empty reply', json.choices && json.choices[0] && json.choices[0].finish_reason);
          lastStatus = 0;
          continue;
        }
        lastStatus = res.status;
        console.log(`${pName} fail`, res.status, (await res.text().catch(() => '')).slice(0, 200));
      } catch (err) {
        console.log(`${pName} fetch error`);
      }
    } else if (pName === 'workersai') {
      if (!hasWorkersAI) continue;
      
      const budget = await checkBudget(ctx, messages, tools);
      if (!budget) {
        lastStatus = 429;
        continue;
      }
      
      try {
        const model = pModel || env.WORKERS_AI_MODEL || '@cf/zai-org/glm-4.7-flash';
        const res = await env.AI.run(model, reqBody);
        
        let message = res.response ? { role: 'assistant', content: res.response } : res.choices?.[0]?.message;
        
        // normalise legacy tool calls shape
        if (res.tool_calls) {
          if (!message) message = { role: 'assistant', content: null };
          message.tool_calls = res.tool_calls.map((tc, idx) => ({
            id: `call_${idx}`,
            type: 'function',
            function: {
              name: tc.name,
              arguments: typeof tc.arguments === 'object' ? JSON.stringify(tc.arguments) : String(tc.arguments || '{}')
            }
          }));
        }
        
        if (usable(message)) {
          console.log('ai ok workersai', model);
          if (res.usage) await correctBudget(ctx, budget, res.usage);
          await recordProviderCall(ctx, 'workersai', model);
          return { message, usage: res.usage };
        }
        console.log('workersai malformed or empty response');
      } catch (err) {
        console.log('workersai run error');
      }
    }
  }

  if (lastStatus === 429) {
    throw fail('AI_UPSTREAM', 'الحد المجاني خلص مؤقتًا — جرّب كمان شوية.');
  }
  throw fail('AI_UPSTREAM', 'خدمة الذكاء الاصطناعي مش متاحة دلوقتي — جرّب كمان شوية.');
}

/** الطلب اللي فشل فيه مابيتحسبش من الحد اليومي */
async function refundUsage(ctx) {
  await ctx.db.prep(
    `UPDATE tl_ai_usage SET count = MAX(count - 1, 0) WHERE user_id = ? AND day = ?`,
    ctx.user.id, todayYmd()
  ).run();
}

async function withRefund(ctx, fn) {
  try {
    return await fn();
  } catch (e) {
    if (e && e.code === 'AI_UPSTREAM') await refundUsage(ctx);
    throw e;
  }
}

async function checkUsageAndIncrement(ctx) {
  const settings = await readSettingsList(ctx);
  const getSetting = (k) => {
    const s = settings.find(x => x.key === k);
    return s ? s.value : undefined;
  };
  
  const enabled = getSetting('ai_enabled') ?? 1;
  const limit = getSetting('ai_daily_limit') ?? 40;

  if (enabled === 0) throw fail('AI_DISABLED', 'المساعد الذكي مقفول من الإعدادات');
  
  const hasGroq = !!ctx.env.GROQ_API_KEY;
  const hasWorkersAI = !!ctx.env.AI;
  const hasNvidia = !!ctx.env.NVIDIA_API_KEY;
  if (!hasGroq && !hasWorkersAI && !hasNvidia) throw fail('AI_NOT_CONFIGURED', 'المساعد لسه ماتظبّطش على السيرفر (مفتاح Groq أو NVIDIA أو Workers AI)');

  const today = todayYmd();
  const userId = ctx.user.id;

  await ctx.db.prep(
    `INSERT INTO tl_ai_usage (user_id, day, count) VALUES (?, ?, 0)
     ON CONFLICT(user_id, day) DO NOTHING`,
    userId, today
  ).run();

  const currentCount = Number(await ctx.db.val(
    `SELECT count FROM tl_ai_usage WHERE user_id = ? AND day = ?`,
    userId, today
  ));

  if (currentCount >= limit) {
    throw fail('AI_LIMIT', 'خلصت رسائلك النهارده، جرب بكره.');
  }

  await ctx.db.prep(
    `UPDATE tl_ai_usage SET count = count + 1 WHERE user_id = ? AND day = ?`,
    userId, today
  ).run();

  return { used: currentCount + 1, limit };
}

export async function act_aiRewrite(ctx) {
  const { text, style } = ctx.body;
  if (typeof text !== 'string' || !text.trim()) throw fail('BAD_INPUT', 'النص مطلوب');
  if (text.length > 8000) throw fail('BAD_INPUT', 'النص طويل جدا (أقصى حاجة 8000 حرف)');

  const usage = await checkUsageAndIncrement(ctx);

  let sysPrompt = 'مهمتك هي تصليح الإملاء والصياغة لمحضر اجتماع باللغة العربية (المصرية). حافظ على المعنى تماما، لا تخترع أي معلومات من عندك. قسم النص إلى بنود واضحة بعناوين قصيرة. حافظ على الأسماء والتواريخ والأرقام كما هي. رد بالنص المصحح فقط.';
  if (style === 'short') {
    sysPrompt = 'مهمتك هي تصليح الإملاء والصياغة لنص عربي قصير (ملاحظة، تكليف، تعليق). حافظ على المعنى والطول والنبرة تماما؛ لا تضف أي عناوين أو نقاط أو معلومات جديدة؛ لا تضف أي تحية؛ رد بالنص المصحح فقط.';
  }

  const messages = [
    { role: 'system', content: sysPrompt },
    { role: 'user', content: text }
  ];

  /* التصليح مش محتاج أدوات، فبياخد نموذج عربي مخصوص بحد منفصل
     (allam-2-7b: 7K طلب/يوم) بدل ما يستهلك من حد المحادثة */
  const response = await withRefund(ctx, () => callProvider(ctx, messages, [], {
    mode: 'rewrite',
    /* الرد هنا طوله زي النص الأصلي تقريبًا — 1024 بتقصّ المحضر الطويل */
    maxTokens: Number(ctx.env.AI_REWRITE_MAX_TOKENS || 3000),
  }));
  const replyText = response.message.content || '';
  
  const today = await getTodayUsage(ctx);
  if (today) usage.today = today;
  
  return { text: replyText, usage };
}

const TOOLS_DECL = [
  {
    type: 'function',
    function: {
      name: 'search',
      description: 'البحث في الاجتماعات والبنود والتكليفات',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string', description: 'كلمة البحث' },
          from: { type: 'string', description: 'من تاريخ YYYY-MM-DD' },
          to: { type: 'string', description: 'إلى تاريخ YYYY-MM-DD' },
          status: { type: 'string', description: 'حالة التكليف', enum: ['معلق', 'منفذ', 'ملغي'] }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'listMeetings',
      description: 'عرض قائمة الاجتماعات',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'getMeeting',
      description: 'عرض تفاصيل اجتماع معين والبنود والتكليفات الخاصة به. مهم جدا للحصول على teachers ومعرفة id الخاص بكل فرد.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'معرف الاجتماع' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'myAssignments',
      description: 'عرض تكليفاتي',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'listAssignments',
      description: 'عرض كل التكليفات',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'myPoints',
      description: 'عرض نقاطي',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string' },
          to: { type: 'string' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'leaderboard',
      description: 'عرض الترتيب والنقاط للمستحدمين',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string' },
          to: { type: 'string' },
          mode: { type: 'string', description: 'نوع الترتيب', enum: ['الاتنين', 'حضور', 'تنفيذ'] },
          scope: { type: 'string', description: 'users = ترتيب الأفراد (الافتراضي)، sectors = ترتيب القطاعات', enum: ['users', 'sectors'] }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'listSectors',
      description: 'قائمة القطاعات: الاسم والمسؤول (leader_name) وهل القطاع مفعّل. استخدمها لأي سؤال عن القطاعات أو مسؤوليها.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'listUsers',
      description: 'قائمة كل المستخدمين: الاسم والرقم والقطاع التابع له والصلاحيات وهل هو مفعّل.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'overview',
      description: 'ملخص مجمّع جاهز بالأرقام لكل القطاعات (المسؤول، الأعضاء، عدد التكليفات معلق/منفذ/متأخر/ملغي) ولكل فرد (نفس العدّادات)، مع عدد الاجتماعات. أنسب أداة لأسئلة «مين عليه كام تكليف» و«حال القطاع X» لأنها مختصرة ومش بتتقطع.',
      parameters: {
        type: 'object',
        properties: {
          sector: { type: 'string', description: 'اختياري: اسم قطاع لتضييق الملخص عليه' }
        }
      }
    }
  }
];

/** أدوات قراءة محلية: بتقرا من القاعدة مباشرة وبترد بملخص مضغوط */
async function runOverview(ctx, args) {
  const today = todayYmd();
  const sectors = await ctx.db.all(
    `SELECT s.id, s.name, s.active, s.leader_id, u.name AS leader_name
       FROM tl_sectors s LEFT JOIN tl_users u ON u.id = s.leader_id`);
  const users = await ctx.db.all(`SELECT id, name, sector_id, active FROM tl_users`);
  const asg = await ctx.db.all(
    `SELECT assignee_kind, assignee_id, sector_id, status, deadline FROM tl_assignments`);
  const meetings = await ctx.db.all(`SELECT COUNT(*) AS n FROM tl_meetings WHERE archived = 0`);

  const blank = () => ({ total: 0, pending: 0, done: 0, overdue: 0, cancelled: 0 });
  const bump = (c, a) => {
    c.total++;
    if (a.status === 'منفذ') c.done++;
    else if (a.status === 'ملغي') c.cancelled++;
    else {
      c.pending++;
      if (a.deadline && a.deadline < today) c.overdue++;
    }
  };

  const bySector = new Map(sectors.map((x) => [x.id, blank()]));
  const byUser = new Map(users.map((x) => [x.id, blank()]));
  for (const a of asg) {
    if (a.assignee_kind === 'قطاع' && bySector.has(a.sector_id)) bump(bySector.get(a.sector_id), a);
    else if (a.assignee_kind === 'فرد' && byUser.has(a.assignee_id)) bump(byUser.get(a.assignee_id), a);
  }

  const want = String(args.sector || '').trim();
  const secRows = sectors
    .filter((x) => !want || x.name.includes(want))
    .map((x) => ({
      name: x.name,
      active: !!x.active,
      leader: x.leader_name || null,
      members: users.filter((u) => u.sector_id === x.id).map((u) => u.name),
      assignments: bySector.get(x.id),
    }));
  const sectorIds = new Set(sectors.filter((x) => !want || x.name.includes(want)).map((x) => x.id));
  const userRows = users
    .filter((u) => !want || sectorIds.has(u.sector_id))
    .map((u) => ({
      name: u.name,
      sector: (sectors.find((x) => x.id === u.sector_id) || {}).name || null,
      active: !!u.active,
      assignments: byUser.get(u.id),
    }));

  return { today, meetings: meetings[0] ? meetings[0].n : 0, sectors: secRows, users: userRows };
}


const PROPOSAL_ACTIONS = Object.freeze([
  'createMeeting', 'updateMeeting', 'upsertItem', 
  'createAssignment', 'setAssignmentStatus', 
  'addComment', 'setItemDiscussed'
]); // مكررة في js/api.js قصداً

const WRITE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'createMeeting',
      description: 'اقتراح إنشاء اجتماع جديد',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'وصف عربي قصير للإجراء' },
          title: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          location: { type: 'string' }
        },
        required: ['summary', 'title', 'date']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'updateMeeting',
      description: 'اقتراح تعديل اجتماع',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'وصف عربي قصير للإجراء' },
          id: { type: 'string' },
          expected_updated_at: { type: 'string' },
          title: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          location: { type: 'string' },
          status: { type: 'string', enum: ['مسودة', 'منعقد', 'مغلق'] }
        },
        required: ['summary', 'id', 'expected_updated_at']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'upsertItem',
      description: 'اقتراح إضافة أو تعديل بند في محضر اجتماع',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'وصف عربي قصير للإجراء' },
          id: { type: 'string', description: 'معرف البند (اختياري للإضافة)' },
          meeting_id: { type: 'string' },
          title: { type: 'string' },
          discussion: { type: 'string' },
          discussed: { type: 'boolean' },
          expected_updated_at: { type: 'string' }
        },
        required: ['summary', 'meeting_id', 'title']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'createAssignment',
      description: 'اقتراح إضافة تكليف جديد',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'وصف عربي قصير للإجراء' },
          meeting_id: { type: 'string' },
          item_id: { type: 'string' },
          text: { type: 'string' },
          assignee_ids: { type: 'array', items: { type: 'string' } },
          deadline: { type: 'string', description: 'YYYY-MM-DD' },
          remind_every_days: { type: 'number' }
        },
        required: ['summary', 'meeting_id', 'text', 'assignee_ids', 'deadline']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'setAssignmentStatus',
      description: 'اقتراح تغيير حالة تكليف',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'وصف عربي قصير للإجراء' },
          id: { type: 'string' },
          status: { type: 'string', enum: ['معلق', 'منفذ', 'ملغي'] }
        },
        required: ['summary', 'id', 'status']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'addComment',
      description: 'اقتراح إضافة تعليق على تكليف',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'وصف عربي قصير للإجراء' },
          assignment_id: { type: 'string' },
          body: { type: 'string' }
        },
        required: ['summary', 'assignment_id', 'body']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'setItemDiscussed',
      description: 'اقتراح تغيير حالة مناقشة بند',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'وصف عربي قصير للإجراء' },
          id: { type: 'string' },
          discussed: { type: 'boolean' }
        },
        required: ['summary', 'id', 'discussed']
      }
    }
  }
];

function buildSystemPrompt(ctx) {
  const u = ctx.user;
  const perms = PERMS.filter(p => u[p] == 1).join(', ');
  const dateStr = todayYmd();
  const dayName = new Intl.DateTimeFormat('ar-EG', {weekday: 'long', timeZone: 'Africa/Cairo'}).format(new Date());

  return `أنت مساعد ذكي لتطبيق إدارة محاضر الاجتماعات.
اسم المستخدم الحالي: ${u.name}
صلاحيات المستخدم: ${perms || 'لا يوجد'}
تاريخ اليوم: ${dateStr} (${dayName} بتوقيت القاهرة)

دليل التطبيق:
- الشاشات: الرئيسية/تكليفاتي، الاجتماعات، المحضر، الحضور، البحث، المزيد، كل التكليفات، تحليل التكليفات، الترتيب والمكافآت، القطاعات، المستخدمين، الإعدادات.
- القطاعات: التكليف بيروح لفرد أو لقطاع. كل قطاع ليه مسؤول واحد (leader) هو اللي بيغيّر حالة تكليفات قطاعه، والقطاع مابيحضرش اجتماعات (نقطه من التنفيذ بس). للأسئلة عن القطاعات والمسؤولين والأعضاء استخدم listSectors / listUsers / overview، وماتقولش «معنديش معلومة» قبل ما تجرّبهم.
- الصلاحيات: 
  p_view_minutes (رؤية المحاضر), p_edit_minutes (تعديل المحاضر), p_view_all_assignments (رؤية كل التكليفات), p_edit_assignments (تعديل التكليفات), p_export (تصدير), p_view_leaderboard (رؤية الترتيب), p_manage_users (إدارة المستخدمين).
- حالات التكليف: معلق, منفذ, ملغي.
- حالات الاجتماع: مسودة, منعقد, مغلق.
- النقاط: حضور (شرائح: أول، متقدم، حاضر، غايب) وتنفيذ مهام (في الموعد، متأخر، فوت الموعد).

قواعد هامة جدا:
1. أجب بالعامية المصرية باختصار شديد.
2. لا تخترع معلومة أبدا ليست موجودة في نتائج الأدوات. استخدم الأدوات للبحث.
3. قبل أي تكليف يجب استخدام getMeeting لمعرفة teachers وتحويل اسم الفرد إلى id.
4. أي تحديث يحتاج expected_updated_at من آخر قراءة.
5. إذا لم يكن الاسم واضحا اسأل المستخدم.
6. إذا أرجعت الأداة خطأ صلاحية (مثل FORBIDDEN) أخبر المستخدم أنه غير مسموح له برؤية ذلك.
7. أدوات التعديل (مثل createMeeting وغيرها) بتقترح التعديل فقط ولا تنفذه فورا. المستخدم هيشوف بطاقة تأكيد.
8. بعد اقتراح أي تعديل، بلغ المستخدم باختصار إيه اللي اقترحته واطلب منه يأكده من البطاقة.
9. لا تدعي أبدا إن حاجة اتنفذت إلا لو كان في تاريخ المحادثة ملاحظة «(تم تنفيذ: ...)».
10. بالنسبة للتواريخ النسبية (زي «الخميس الجاي») استنتجها من تاريخ اليوم.`;
}

export async function act_aiChat(ctx) {
  let { messages: inputMessages } = ctx.body;
  if (!Array.isArray(inputMessages)) throw fail('BAD_INPUT', 'الرسائل مطلوبة');
  
  inputMessages = inputMessages.filter(m => (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && m.text.trim().length > 0);
  
  while (inputMessages.length > 0 && inputMessages[0].role === 'model') {
    inputMessages.shift();
  }
  
  inputMessages = inputMessages.slice(-20);
  if (inputMessages.length === 0) throw fail('BAD_INPUT', 'الرسائل مطلوبة');
  
  const lastMsg = inputMessages[inputMessages.length - 1];
  if (lastMsg.role !== 'user') throw fail('BAD_INPUT', 'آخر رسالة يجب أن تكون من المستخدم');

  for (let m of inputMessages) {
    m.text = m.text.trim().substring(0, 4000);
  }

  const usage = await checkUsageAndIncrement(ctx);

  const messages = [{ role: 'system', content: buildSystemPrompt(ctx) }];
  for (const m of inputMessages) {
    messages.push({ role: m.role === 'model' ? 'assistant' : 'user', content: m.text });
  }

  const toolsList = [...TOOLS_DECL];
  if (ctx.user.p_edit_minutes == 1) {
    toolsList.push(...WRITE_TOOLS.filter(t => ['createMeeting', 'updateMeeting', 'upsertItem', 'setItemDiscussed'].includes(t.function.name)));
  }
  if (ctx.user.p_edit_assignments == 1) {
    toolsList.push(...WRITE_TOOLS.filter(t => t.function.name === 'createAssignment'));
  }
  toolsList.push(...WRITE_TOOLS.filter(t => ['setAssignmentStatus', 'addComment'].includes(t.function.name)));

  const result = await withRefund(ctx, () => chatLoop(ctx, messages, toolsList, usage));
  const today = await getTodayUsage(ctx);
  if (today) result.usage.today = today;
  return result;
}

async function chatLoop(ctx, messages, tools, usage) {
  let rounds = 0;
  let replyText = '';
  const proposals = [];

  while (rounds < 5) {
    const response = await callProvider(ctx, messages, tools, { mode: 'chat' });

    const message = response.message;
    // Some models return empty string for content when making tool calls
    const content = message.content !== undefined ? message.content : null;
    
    // Append the assistant message (excluding internal reasoning if present, keeping tool_calls)
    messages.push({
      role: 'assistant',
      content: content,
      tool_calls: message.tool_calls
    });

    if (content) {
      replyText = content; // Keep the last meaningful text response
    }

    if (!message.tool_calls || message.tool_calls.length === 0) {
      break;
    }

    // Execute functions
    for (const tc of message.tool_calls) {
      const name = tc.function.name;
      let argsStr = tc.function.arguments;
      let args;
      
      try {
        args = typeof argsStr === 'string' ? JSON.parse(argsStr || '{}') : argsStr;
      } catch (e) {
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify({ error: 'BAD_ARGS' })
        });
        continue;
      }

      const isReadTool = TOOLS_DECL.find(t => t.function.name === name);
      const isWriteTool = WRITE_TOOLS.find(t => t.function.name === name);
      
      if (!isReadTool && !isWriteTool) {
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify({ error: 'UNKNOWN_TOOL' })
        });
        continue;
      }
      
      if (isWriteTool) {
        if (proposals.length >= 5) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify({ error: 'TOO_MANY_PROPOSALS' })
          });
          continue;
        }

        const required = isWriteTool.function.parameters.required || [];
        const missing = required.filter(req => args[req] === undefined);
        if (missing.length > 0) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify({ error: 'BAD_ARGS', missing })
          });
          continue;
        }

        const payload = {};
        for (const key of Object.keys(isWriteTool.function.parameters.properties)) {
          if (key !== 'summary' && args[key] !== undefined) {
            payload[key] = args[key];
          }
        }

        proposals.push({
          action: name,
          payload,
          summary: args.summary
        });

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify({ status: 'proposed', note: 'اتعرض على المستخدم للتأكيد — ماتقولش إنه اتنفذ' })
        });
        continue;
      }

      try {
        const result = name === 'overview'
          ? await runOverview(ctx, args)
          : await ctx.dispatch(name, args);
        const resultJson = JSON.stringify(result);
        if (resultJson.length > 6000) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify({ truncated: true, result_text: resultJson.substring(0, 6000) })
          });
        } else {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: resultJson
          });
        }
      } catch (err) {
        if (err.code) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify({ error: err.code, message: err.message })
          });
        } else {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify({ error: 'INTERNAL_ERROR', message: String(err) })
          });
        }
      }
    }

    rounds++;
  }

  if (rounds >= 5) {
    replyText = 'بعتذر، حاولت كتير بس ماقدرتش أوصل لنتيجة. ممكن تحاول تسأل بطريقة تانية؟';
  }
  if (!replyText) {
    replyText = proposals.length
      ? 'جهّزت لك الاقتراح تحت — راجعه وأكّده.'
      : 'معلش، ماقدرتش أرد على ده. جرّب تسأل بطريقة تانية.';
  }

  return { reply: replyText, proposals, usage };
}

