import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { freshDb, call, callErr, seedAdmin, seedTeacher, loginAs } from './helpers.js';
import { env } from 'cloudflare:test';
import { todayYmd } from '../src/util.js';

let admin;
let teacher;

beforeEach(async () => { 
  await freshDb(); 
  admin = await seedAdmin(); 
  teacher = await seedTeacher();
  
  env.GROQ_API_KEY = 'groq-key';
  env.GROQ_MODEL = 'openai/gpt-oss-120b';
  
  // mock globalThis.fetch for Groq
  vi.stubGlobal('fetch', vi.fn());
  
  // mock env.AI for Workers AI
  env.AI = { run: vi.fn() };
  env.WORKERS_AI_MODEL = '@cf/zai-org/glm-4.7-flash';
  env.WORKERS_AI_DAILY_NEURONS = "8000";
  env.WORKERS_AI_NEURONS_PER_M_IN = "5500";
  env.WORKERS_AI_NEURONS_PER_M_OUT = "36400";
  env.WORKERS_AI_MAX_TOKENS = "1024";
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete env.AI;
  delete env.AI_PROVIDERS_CHAT;
  delete env.AI_PROVIDERS_REWRITE;
  delete env.CF_ACCOUNT_ID;
  delete env.CF_ANALYTICS_TOKEN;
});

const usedToday = async (id) => Number((await env.DB.prepare(
  'SELECT count FROM tl_ai_usage WHERE user_id = ? AND day = ?').bind(id, todayYmd()).first())?.count || 0);

describe('المساعد الذكي - الإعدادات والقيود الأساسية', () => {
  it('بيرفض لغير الإدارة (non-admin)', async () => {
    // aiRewrite
    expect(await callErr('aiRewrite', { token: teacher.token, text: 'نص' })).toBe('FORBIDDEN');
    // aiChat
    expect(await callErr('aiChat', { token: teacher.token, messages: [{ role: 'user', text: 'هات' }] })).toBe('FORBIDDEN');
    // usage not counted
    expect(await usedToday(teacher.id)).toBe(0);
  });

  it('بيرفض لو المساعد مقفول من الإعدادات', async () => {
    await call('setSettings', { token: admin.token, settings: { ai_enabled: 0 } });
    expect(await callErr('aiRewrite', { token: admin.token, text: 'نص' })).toBe('AI_DISABLED');
  });

  it('بيرفض AI_NOT_CONFIGURED لو مفتاح Groq و Workers AI مش موجودين', async () => {
    env.GROQ_API_KEY = '';
    delete env.AI;
    expect(await callErr('aiRewrite', { token: admin.token, text: 'نص' })).toBe('AI_NOT_CONFIGURED');
  });

  it('بيرفض لو تخطى الحد اليومي للمستخدم', async () => {
    await call('setSettings', { token: admin.token, settings: { ai_daily_limit: 1 } });
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ choices: [{ message: { content: 'رد' } }] })
    });
    const r1 = await call('aiRewrite', { token: admin.token, text: 'نص' });
    expect(r1.text).toBe('رد');

    expect(await callErr('aiRewrite', { token: admin.token, text: 'نص' })).toBe('AI_LIMIT');
  });
});

describe('المساعد الذكي - Providers و Failover', () => {
  it('Groq 200 -> env.AI.run عمرها ما تتنادى', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ choices: [{ message: { content: 'من جروك' } }] })
    });

    const r = await call('aiRewrite', { token: admin.token, text: 'نص' });
    expect(r.text).toBe('من جروك');

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(env.AI.run).not.toHaveBeenCalled();

    const req = globalThis.fetch.mock.calls[0];
    expect(req[0]).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(req[1].headers.Authorization).toBe('Bearer groq-key');
    const body = JSON.parse(req[1].body);
    expect(body.model).toBe('openai/gpt-oss-120b');
  });

  it('Groq 429 -> Workers AI بيجاوب بداله', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: false, status: 429, text: async () => 'rate limited'
    });
    env.AI.run.mockResolvedValueOnce({
      choices: [{ message: { content: 'من ووركرز آي' } }]
    });

    const r = await call('aiRewrite', { token: admin.token, text: 'نص' });
    expect(r.text).toBe('من ووركرز آي');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(env.AI.run).toHaveBeenCalledTimes(1);
  });

  it('GROQ_API_KEY مش موجود -> Groq بيتجاوز تماما و Workers AI بيشتغل', async () => {
    env.GROQ_API_KEY = '';
    env.AI.run.mockResolvedValueOnce({
      choices: [{ message: { content: 'من ووركرز آي فقط' } }]
    });

    const r = await call('aiRewrite', { token: admin.token, text: 'نص' });
    expect(r.text).toBe('من ووركرز آي فقط');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(env.AI.run).toHaveBeenCalledTimes(1);
  });

  it('aiRewrite style: short sends short system prompt, missing/other sends minutes prompt', async () => {
    globalThis.fetch.mockResolvedValue({
      ok: true, json: async () => ({ choices: [{ message: { content: 'تم' } }] })
    });
    await call('aiRewrite', { token: admin.token, text: 'نص', style: 'short' });
    await call('aiRewrite', { token: admin.token, text: 'نص' });
    
    const req1 = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    const req2 = JSON.parse(globalThis.fetch.mock.calls[1][1].body);
    
    expect(req1.messages[0].content).toContain('لنص عربي قصير');
    expect(req2.messages[0].content).toContain('لمحضر اجتماع');
  });

  it('chain of groq, groq:qwen/qwen3.8-27b switches model on 429', async () => {
    env.AI_PROVIDERS_CHAT = 'groq, groq:qwen/qwen3.8-27b';
    
    // first call fails
    globalThis.fetch.mockResolvedValueOnce({
      ok: false, status: 429, text: async () => 'error'
    });
    // second call succeeds
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ choices: [{ message: { content: 'من كوين' } }] })
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(r.reply).toBe('من كوين');
    
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(env.AI.run).not.toHaveBeenCalled();
    
    const req1 = globalThis.fetch.mock.calls[0];
    expect(req1[0]).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(JSON.parse(req1[1].body).model).toBe('openai/gpt-oss-120b');
    
    const req2 = globalThis.fetch.mock.calls[1];
    expect(req2[0]).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(JSON.parse(req2[1].body).model).toBe('qwen/qwen3.8-27b');
  });

  it('nvidia is skipped if no key, used when set', async () => {
    env.AI_PROVIDERS_CHAT = 'nvidia';
    
    // no key -> skipped, then error upstream (since no workersai in chain)
    let err = await callErr('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(err).toBe('AI_UPSTREAM');
    expect(globalThis.fetch).not.toHaveBeenCalled();

    // with key
    env.NVIDIA_API_KEY = 'nvidia-key';
    env.NVIDIA_MODEL = 'meta/llama-3.3-70b-instruct';
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ choices: [{ message: { content: 'من نفيديا' } }] })
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(r.reply).toBe('من نفيديا');
    
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    
    const req = globalThis.fetch.mock.calls[0];
    expect(req[0]).toBe('https://api.integrate.nvidia.com/v1/chat/completions'.replace('api.integrate.nvidia.com', 'integrate.api.nvidia.com')); // using exact URL provided
    expect(req[1].headers.Authorization).toBe('Bearer nvidia-key');
    expect(JSON.parse(req[1].body).model).toBe('meta/llama-3.3-70b-instruct');
  });
  
  it('nvidia respects model override in chain', async () => {
    env.AI_PROVIDERS_CHAT = 'nvidia:nemotron-4-340b';
    env.NVIDIA_API_KEY = 'nvidia-key';
    env.NVIDIA_MODEL = 'llama';
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ choices: [{ message: { content: 'done' } }] })
    });

    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    
    const body = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(body.model).toBe('nemotron-4-340b');
  });

  it('unknown provider in chain is ignored', async () => {
    env.AI_PROVIDERS_CHAT = 'unknown, groq';
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ choices: [{ message: { content: 'من جروك' } }] })
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(r.reply).toBe('من جروك');
    
    // Only groq fetch was made
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch.mock.calls[0][0]).toContain('groq');
  });
});

describe('المساعد الذكي - Workers AI Budget', () => {
  const getBudget = async () => Number((await env.DB.prepare("SELECT units FROM ai_budget WHERE provider = 'workersai' AND day = ?").bind(new Date().toISOString().slice(0, 10)).first())?.units || 0);

  beforeEach(() => {
    env.CF_ACCOUNT_ID = undefined;
    env.CF_ANALYTICS_TOKEN = undefined;
    env.GROQ_API_KEY = 'test_key';
    env.WORKERS_AI_DAILY_NEURONS = "8000";
    globalThis.fetch.mockClear();
    env.AI.run.mockClear();
  });

  it('بيخصم worst-case الأول وبعدين يصحح حسب الـ usage', async () => {
    env.GROQ_API_KEY = ''; // أجبره على Workers AI
    env.WORKERS_AI_NEURONS_PER_M_IN = "1000000"; // 1 neuron / token
    env.WORKERS_AI_NEURONS_PER_M_OUT = "1000000"; // 1 neuron / token
    env.WORKERS_AI_MAX_TOKENS = "10";

    env.AI.run.mockResolvedValueOnce({
      choices: [{ message: { content: 'رد' } }],
      usage: { prompt_tokens: 5, completion_tokens: 2 } // actual = 7
    });

    // worst case = input tokens (~250-300 bytes -> 125-150 tokens) + 10 max = ~135-160
    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });

    const units = await getBudget();
    expect(units).toBe(7); // تم تصحيح الميزانية
  });

  it('لو الميزانية هتتخطى الحد، الطلب يترفض كـ AI_UPSTREAM ويترد الاستخدام', async () => {
    env.GROQ_API_KEY = ''; 
    env.WORKERS_AI_DAILY_NEURONS = "100"; // حد صغير جدا
    env.WORKERS_AI_NEURONS_PER_M_IN = "1000000";
    env.WORKERS_AI_NEURONS_PER_M_OUT = "1000000";
    env.WORKERS_AI_MAX_TOKENS = "200"; // worst case هيبقى أكتر من 200، مستحيل يكفي

    const err = await callErr('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(err).toBe('AI_UPSTREAM');
    
    // env.AI.run ماتنادتش عشان الميزانية ماكفتش
    expect(env.AI.run).not.toHaveBeenCalled();
    // عداد المستخدم ماتحسبش (refund)
    expect(await usedToday(admin.id)).toBe(0);
  });

  it('probe success: large account total blocks Workers AI', async () => {
    env.GROQ_API_KEY = ''; 
    env.CF_ACCOUNT_ID = 'acc_123';
    env.CF_ANALYTICS_TOKEN = 'tok_456';
    env.WORKERS_AI_DAILY_NEURONS = "9000"; 
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        data: { viewer: { accounts: [{ aiInferenceAdaptiveGroups: [{ sum: { totalNeurons: 9500 } }] }] } }
      })
    });
    
    const err = await callErr('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(err).toBe('AI_UPSTREAM');
    
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const req = globalThis.fetch.mock.calls[0];
    expect(req[0]).toBe('https://api.cloudflare.com/client/v4/graphql');
    expect(req[1].headers.Authorization).toBe('Bearer tok_456');
    expect(env.AI.run).not.toHaveBeenCalled();
    
    const acc = await env.DB.prepare('SELECT neurons FROM ai_account_usage WHERE day = ?').bind(new Date().toISOString().slice(0, 10)).first();
    expect(acc.neurons).toBe(9500);
  });

  it('probe success: small total allows Workers AI', async () => {
    env.GROQ_API_KEY = ''; 
    env.CF_ACCOUNT_ID = 'acc_123';
    env.CF_ANALYTICS_TOKEN = 'tok_456';
    env.WORKERS_AI_DAILY_NEURONS = "10000"; 
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        data: { viewer: { accounts: [{ aiInferenceAdaptiveGroups: [{ sum: { totalNeurons: 1000 } }] }] } }
      })
    });
    
    env.AI.run.mockResolvedValueOnce({
      choices: [{ message: { content: 'رد' } }]
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(r.reply).toBe('رد');
    expect(env.AI.run).toHaveBeenCalledTimes(1);
  });

  it('cache: second request within minutes does not fetch', async () => {
    env.GROQ_API_KEY = ''; 
    env.CF_ACCOUNT_ID = 'acc_123';
    env.CF_ANALYTICS_TOKEN = 'tok_456';
    
    await env.DB.prepare("INSERT INTO ai_account_usage (day, neurons, our_units, fetched_at) VALUES (?, 1000, 0, ?)").bind(
      new Date().toISOString().slice(0, 10), new Date().toISOString()
    ).run();
    
    env.AI.run.mockResolvedValueOnce({
      choices: [{ message: { content: 'رد' } }]
    });

    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('probe failure falls back to app-only and does not throw', async () => {
    env.GROQ_API_KEY = ''; 
    env.CF_ACCOUNT_ID = 'acc_123';
    env.CF_ANALYTICS_TOKEN = 'tok_456';
    
    globalThis.fetch.mockResolvedValueOnce({ ok: false, status: 500 });
    env.AI.run.mockResolvedValueOnce({ choices: [{ message: { content: 'رد' } }] });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(r.reply).toBe('رد');
    expect(env.AI.run).toHaveBeenCalledTimes(1);
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ errors: [{ message: 'err' }] })
    });
    env.AI.run.mockResolvedValueOnce({ choices: [{ message: { content: 'رد2' } }] });
    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi2' }] });
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ data: null })
    });
    env.AI.run.mockResolvedValueOnce({ choices: [{ message: { content: 'رد3' } }] });
    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi3' }] });
  });

  it('no tokens -> no fetch', async () => {
    env.GROQ_API_KEY = '';
    env.AI.run.mockResolvedValueOnce({ choices: [{ message: { content: 'رد' } }] });
    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('المساعد الذكي - Tools (OpenAI format)', () => {
  it('بينفذ أداة وبيرجع النتيجة في format صح', async () => {
    await call('createMeeting', { token: admin.token, title: 'اجتماع مهم', date: '2026-09-01' });

    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            tool_calls: [{
              id: 'call_1', type: 'function', function: { name: 'listMeetings', arguments: '{}' }
            }]
          }
        }]
      })
    }).mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { content: 'عندك اجتماع مهم' } }]
      })
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'هات اجتماعاتي' }] });
    expect(r.reply).toBe('عندك اجتماع مهم');

    const req2 = JSON.parse(globalThis.fetch.mock.calls[1][1].body);
    const msgs = req2.messages;
    
    // الرسالة اللي قبل الأخيرة هي رد النموذج الأول
    expect(msgs[msgs.length - 2].role).toBe('assistant');
    expect(msgs[msgs.length - 2].tool_calls[0].id).toBe('call_1');
    
    // الرسالة الأخيرة هي رد الأداة
    const lastMsg = msgs[msgs.length - 1];
    expect(lastMsg.role).toBe('tool');
    expect(lastMsg.tool_call_id).toBe('call_1');
    expect(JSON.parse(lastMsg.content).meetings[0].title).toBe('اجتماع مهم');
  });

  it('بيدعم normalisation لشكل Workers AI القديم legacy tools', async () => {
    env.GROQ_API_KEY = ''; // Use Workers AI
    env.AI.run.mockResolvedValueOnce({
      response: "",
      tool_calls: [{ name: 'listMeetings', arguments: {} }] // legacy object instead of string, no type/id
    }).mockResolvedValueOnce({
      response: 'عندك اجتماع مهم'
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'هات اجتماعاتي' }] });
    expect(r.reply).toBe('عندك اجتماع مهم');

    const req2 = env.AI.run.mock.calls[1][1];
    const msgs = req2.messages;
    
    // The messages array is mutated, so at the end it has 5 items: system, user, assistant(tools), tool, assistant(final)
    expect(msgs[2].role).toBe('assistant');
    expect(msgs[2].tool_calls[0].function.arguments).toBe('{}');
    expect(msgs[3].role).toBe('tool');
    expect(JSON.parse(msgs[3].content).meetings).toBeDefined();
  });

  it('invalid JSON arguments -> BAD_ARGS, request succeeds', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            tool_calls: [{
              id: 'call_1', type: 'function', function: { name: 'listMeetings', arguments: '{invalid json' }
            }]
          }
        }]
      })
    }).mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { content: 'done' } }]
      })
    });

    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'هات' }] });
    
    const req2 = JSON.parse(globalThis.fetch.mock.calls[1][1].body);
    const lastMsg = req2.messages[req2.messages.length - 1];
    expect(JSON.parse(lastMsg.content).error).toBe('BAD_ARGS');
  });

  it('proposals whitelist and limits (max 5)', async () => {
    const tool_calls = Array(6).fill(null).map((_, i) => ({
      id: `call_${i}`, type: 'function', function: { name: 'createMeeting', arguments: '{"summary":"s", "title":"t", "date":"d"}' }
    }));
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { role: 'assistant', tool_calls } }]
      })
    }).mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { content: 'done' } }]
      })
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'اعمل' }] });
    expect(r.proposals.length).toBe(5);

    const req2 = JSON.parse(globalThis.fetch.mock.calls[1][1].body);
    const msgs = req2.messages;
    
    // The 6th should have TOO_MANY_PROPOSALS
    expect(JSON.parse(msgs[msgs.length - 1].content).error).toBe('TOO_MANY_PROPOSALS');
  });

  it('بيرفض النص الفاضي واللي أطول من 8000', async () => {
    expect(await callErr('aiRewrite', { token: admin.token, text: '' })).toBe('BAD_INPUT');
    expect(await callErr('aiRewrite', { token: admin.token, text: 'ا'.repeat(8001) })).toBe('BAD_INPUT');
  });

  it('drops leading model messages, filters non user/model, skips empty', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { content: 'done' } }]
      })
    });

    const messages = [
      { role: 'system', text: 'ignore' },
      { role: 'model', text: 'ignore leading model' },
      { role: 'user', text: '' }, // empty, should be skipped
      { role: 'user', text: '  ' }, // empty after trim, skipped
      { role: 'user', text: 'valid user msg' }
    ];

    await call('aiChat', { token: admin.token, messages });
    
    const req = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(req.messages.length).toBe(2); // system prompt + user msg
    expect(req.messages[1].role).toBe('user');
    expect(req.messages[1].content).toBe('valid user msg');
  });

  it('Tool result truncation avoids JSON.parse error', async () => {
    // Make listMeetings return a huge response
    const arr = new Array(1000).fill({ id: 'm1', title: 'اجتماع' });
    const hugeJson = JSON.stringify({ meetings: arr }); // Definitely > 12000 chars
    
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            tool_calls: [{
              id: 'call_1', type: 'function', function: { name: 'listMeetings', arguments: '{}' }
            }]
          }
        }]
      })
    }).mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { content: 'done' } }]
      })
    });
    
    for (let i = 0; i < 150; i++) {
      await call('createMeeting', { token: admin.token, title: 'm' + i, date: '2026-09-01' });
    }

    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'هات' }] });
    
    const req2 = JSON.parse(globalThis.fetch.mock.calls[1][1].body);
    const msgs = req2.messages;
    const lastMsg = msgs[msgs.length - 1];
    
    const parsed = JSON.parse(lastMsg.content);
    expect(parsed.truncated).toBe(true);
    expect(typeof parsed.result_text).toBe('string');
    expect(parsed.result_text.length).toBe(6000);
  });
  
  it('strips extra fields, does not write to DB, returns proposal note to Gemini', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            tool_calls: [{
              id: 'call_1', type: 'function', function: { name: 'createMeeting', arguments: '{"summary":"عمل اجتماع","title":"لقاء","date":"2026-10-10","token":"fake","foo":"bar"}' }
            }]
          }
        }]
      })
    }).mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { content: 'done' } }]
      })
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'اعمل اجتماع' }] });
    
    // Check returned proposals
    expect(r.proposals.length).toBe(1);
    expect(r.proposals[0].action).toBe('createMeeting');
    expect(r.proposals[0].summary).toBe('عمل اجتماع');
    expect(r.proposals[0].payload.title).toBe('لقاء');
    expect(r.proposals[0].payload.date).toBe('2026-10-10');
    expect(r.proposals[0].payload.token).toBeUndefined();
    expect(r.proposals[0].payload.foo).toBeUndefined();

    // Check DB not written
    const meetings = await call('listMeetings', { token: admin.token });
    expect(meetings.meetings.find(m => m.title === 'لقاء')).toBeUndefined();

    // Check next Gemini request
    const req2 = JSON.parse(globalThis.fetch.mock.calls[1][1].body);
    const msgs = req2.messages;
    const lastMsg = msgs[msgs.length - 1];
    expect(JSON.parse(lastMsg.content).status).toBe('proposed');
  });

  it('missing required field -> BAD_ARGS, no proposal', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            tool_calls: [{
              id: 'call_1', type: 'function', function: { name: 'createMeeting', arguments: '{"summary":"عمل اجتماع","title":"لقاء"}' }
            }]
          }
        }]
      })
    }).mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { content: 'done' } }]
      })
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'اعمل اجتماع' }] });
    expect(r.proposals.length).toBe(0);

    const req2 = JSON.parse(globalThis.fetch.mock.calls[1][1].body);
    const msgs = req2.messages;
    const lastMsg = msgs[msgs.length - 1];
    expect(JSON.parse(lastMsg.content).error).toBe('BAD_ARGS');
    expect(JSON.parse(lastMsg.content).missing).toContain('date');
  });
  
  it('unknown / non-whitelisted name -> UNKNOWN_TOOL, no proposal', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            tool_calls: [{
              id: 'call_1', type: 'function', function: { name: 'deleteMeeting', arguments: '{"id":"m1"}' }
            }]
          }
        }]
      })
    }).mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { content: 'done' } }]
      })
    });

    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'احذف' }] });
    expect(r.proposals.length).toBe(0);

    const req2 = JSON.parse(globalThis.fetch.mock.calls[1][1].body);
    const msgs = req2.messages;
    const lastMsg = msgs[msgs.length - 1];
    expect(JSON.parse(lastMsg.content).error).toBe('UNKNOWN_TOOL');
  });
});

describe('المساعد الذكي - مراجعة: الميزانية والنماذج', () => {
  const getBudget = async () => Number((await env.DB.prepare(
    "SELECT units FROM ai_budget WHERE provider = 'workersai' AND day = ?")
    .bind(new Date().toISOString().slice(0, 10)).first())?.units || 0);

  it('🔴 usage بأسماء مش معروفة ← الحجز بيفضل بأسوأ حالة (مايتصفّرش)', async () => {
    env.GROQ_API_KEY = '';
    env.WORKERS_AI_NEURONS_PER_M_IN = '1000000';
    env.WORKERS_AI_NEURONS_PER_M_OUT = '1000000';
    env.WORKERS_AI_MAX_TOKENS = '10';
    env.AI.run.mockResolvedValueOnce({
      choices: [{ message: { content: 'رد' } }],
      usage: { input_tokens: 5, output_tokens: 2 },
    });
    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'hi' }] });
    expect(await getBudget()).toBeGreaterThan(10);
  });

  it('🔴 الحجز بيتراكم ويقفل Workers AI قبل ما يعدّي الحد', async () => {
    env.GROQ_API_KEY = '';
    env.AI.run.mockResolvedValue({ choices: [{ message: { content: 'رد' } }] });  // من غير usage
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare("INSERT INTO ai_budget (provider, day, units) VALUES ('workersai', ?, 7990)")
      .bind(day).run();
    const err = await callErr('aiRewrite', { token: admin.token, text: 'نص' });
    expect(err).toBe('AI_UPSTREAM');
    expect(env.AI.run).not.toHaveBeenCalled();
    expect(await getBudget()).toBe(7990);
  });

  it('التصليح بيستعمل AI_PROVIDERS_REWRITE والمحادثة AI_PROVIDERS_CHAT', async () => {
    env.AI_PROVIDERS_REWRITE = 'groq:allam-2-7b';
    env.AI_PROVIDERS_CHAT = 'groq:openai/gpt-oss-120b';
    globalThis.fetch.mockResolvedValue({
      ok: true, json: async () => ({ choices: [{ message: { content: 'تمام' } }] }),
    });
    await call('aiRewrite', { token: admin.token, text: 'نص' });
    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'هات' }] });
    const b1 = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    const b2 = JSON.parse(globalThis.fetch.mock.calls[1][1].body);
    expect(b1.model).toBe('allam-2-7b');
    expect(b1.reasoning_effort).toBeUndefined();
    expect(b2.model).toBe('openai/gpt-oss-120b');
    expect(b2.reasoning_effort).toBe('low');
  });
});

describe('المساعد الذكي - الرد الفاضي', () => {
  const empty = () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'length' }] }),
  });
  const good = (text) => ({
    ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: text } }] }),
  });

  it('🔴 Groq رجّع رد فاضي ← بيعدّي للمزوّد اللي بعده مش بيرجّع فاضي', async () => {
    env.AI_PROVIDERS_REWRITE = 'groq,workersai';
    globalThis.fetch.mockResolvedValueOnce(empty());
    env.AI.run.mockResolvedValueOnce({ choices: [{ message: { content: 'النص المظبوط' } }] });

    const r = await call('aiRewrite', { token: admin.token, text: 'نص فيه غلط' });
    expect(r.text).toBe('النص المظبوط');
    expect(env.AI.run).toHaveBeenCalledTimes(1);
    delete env.AI_PROVIDERS_REWRITE;
  });

  it('🔴 كل المزوّدين رجّعوا فاضي ← AI_UPSTREAM مش نص فاضي', async () => {
    env.AI_PROVIDERS_REWRITE = 'groq,workersai';
    globalThis.fetch.mockResolvedValue(empty());
    env.AI.run.mockResolvedValue({ choices: [{ message: { content: '   ' } }] });

    expect(await callErr('aiRewrite', { token: admin.token, text: 'نص فيه غلط' })).toBe('AI_UPSTREAM');
    delete env.AI_PROVIDERS_REWRITE;
  });

  it('gpt-oss بياخد max_completion_tokens مش max_tokens', async () => {
    env.AI_PROVIDERS_CHAT = 'groq:openai/gpt-oss-120b';
    globalThis.fetch.mockResolvedValueOnce(good('تمام'));
    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'هات' }] });
    const body = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(body.max_tokens).toBeUndefined();
    expect(body.max_completion_tokens).toBeGreaterThan(0);
    expect(body.reasoning_effort).toBe('low');
  });

  it('qwen بياخد plain max_tokens', async () => {
    env.AI_PROVIDERS_CHAT = 'groq:qwen/qwen3.8-27b';
    globalThis.fetch.mockResolvedValueOnce(good('تمام'));
    await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'هات' }] });
    const body = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('التصليح بياخد سقف أكبر من المحادثة', async () => {
    env.GROQ_MODEL = 'llama-x';
    globalThis.fetch.mockResolvedValue(good('تمام'));
    await call('aiRewrite', { token: admin.token, text: 'نص طويل شوية عشان يتصلح' });
    const body = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(body.max_tokens).toBe(3000);
  });
});

describe('المساعد الذكي - تسجيل الاستخدام اليومي (ai_calls)', () => {
  it('النجاح بيسجل في ai_calls وبيعمل increment', async () => {
    globalThis.fetch.mockResolvedValue({
      ok: true, json: async () => ({ choices: [{ message: { content: 'رد' } }] })
    });
    
    const r1 = await call('aiRewrite', { token: admin.token, text: 'نص' });
    expect(r1.usage.today.calls).toEqual([{ provider: 'groq', model: 'openai/gpt-oss-120b', calls: 1 }]);
    
    const r2 = await call('aiRewrite', { token: admin.token, text: 'نص' });
    expect(r2.usage.today.calls).toEqual([{ provider: 'groq', model: 'openai/gpt-oss-120b', calls: 2 }]);
  });

  it('الفشل ما بيتحسبش، واللي بينجح (workersai) هو اللي بيتحسب', async () => {
    globalThis.fetch.mockResolvedValueOnce({ ok: false, status: 500 });
    env.AI.run.mockResolvedValueOnce({ choices: [{ message: { content: 'من كلاودفلير' } }] });
    
    const r = await call('aiRewrite', { token: admin.token, text: 'نص' });
    expect(r.usage.today.calls).toEqual([{ provider: 'workersai', model: '@cf/zai-org/glm-4.7-flash', calls: 1 }]);
  });

  it('المحادثة اللي بتستخدم أداة بتحسب مكالمتين', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'listMeetings', arguments: '{}' } }] } }]
      })
    }).mockResolvedValueOnce({
      ok: true, json: async () => ({
        choices: [{ message: { content: 'عندك اجتماع' } }]
      })
    });
    
    const r = await call('aiChat', { token: admin.token, messages: [{ role: 'user', text: 'هات' }] });
    expect(r.usage.today.calls).toEqual([{ provider: 'groq', model: 'openai/gpt-oss-120b', calls: 2 }]);
  });

  it('جدول ai_calls مكسور مابيفشلش الطلب وبيرجع من غير usage.today', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ choices: [{ message: { content: 'رد' } }] })
    });
    
    await env.DB.exec('DROP TABLE ai_calls');
    
    const r = await call('aiRewrite', { token: admin.token, text: 'نص' });
    expect(r.text).toBe('رد');
    expect(r.usage.today).toBeUndefined();
  });
});

