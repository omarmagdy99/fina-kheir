/**
 * لجنة الطلائع — Web Push خام، من غير أي مكتبة
 * =============================================================================
 * المشروع **مفيهوش build step ولا npm في وقت التشغيل**، فالتشفير مكتوب هنا
 * بالإيد على `crypto.subtle` اللي موجودة أصلًا في Workers.
 *
 * المعايير المنفَّذة:
 *   • RFC 8292 — VAPID: توقيع JWT بـ ES256 يثبت إن الباعت هو إحنا.
 *   • RFC 8291 — تشفير Web Push: ECDH + HKDF لاشتقاق مفتاح لكل رسالة.
 *   • RFC 8188 — تغليف `aes128gcm`: شكل الجسم اللي بيتبعت فعليًا.
 *
 * ليه كل ده؟ لأن خدمة الدفع (FCM عند جوجل، Mozilla، Apple) بتوصّل الرسالة
 * وهي **مش قادرة تقراها**. مفيش وضع «ابعت نص صريح» في البروتوكول أصلًا،
 * فالتشفير مش اختياري.
 *
 * ⚠️ الملف ده **مايتنداش من مسار `fetch`** غير في `testPush` (جهاز واحد).
 *    السبب حد الـ 10ms CPU على الخطة المجانية. الإرسال الحقيقي كله من
 *    معالج `scheduled` اللي عنده 30 ثانية — شوف `notify.js`.
 * =============================================================================
 */

/* ═══════════════════════════════════════════════════════════════════════════
   base64url ⇄ بايتات
   ───────────────────────────────────────────────────────────────────────────
   مفاتيح Web Push كلها base64url (بـ - و _ ومن غير حشو =)، مش base64 عادي.
   ═══════════════════════════════════════════════════════════════════════════ */

export function b64uToBytes(s) {
  const t = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = t.length % 4 ? '='.repeat(4 - (t.length % 4)) : '';
  const bin = atob(t + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64u(bytes) {
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const utf8 = (s) => new TextEncoder().encode(s);

function concat(...arrays) {
  let n = 0;
  for (const a of arrays) n += a.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const a of arrays) { out.set(a, o); o += a.length; }
  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
   HKDF — بـ HMAC-SHA256 يدوي
   ───────────────────────────────────────────────────────────────────────────
   `crypto.subtle.deriveBits({name:'HKDF'})` موجودة، بس RFC 8291 بيستعمل
   HKDF بخطوتين منفصلتين وبمفاتيح وسيطة بنحتاجها بعينها، فالتنفيذ المباشر
   بـ HMAC أوضح وأقل عرضة للغلط من تلبيس الـ API.
   ═══════════════════════════════════════════════════════════════════════════ */

async function hmac(keyBytes, data) {
  const k = await crypto.subtle.importKey(
    'raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

/** HKDF كامل: extract ثم expand لجولة واحدة (كل مخرجاتنا ≤ 32 بايت) */
async function hkdf(salt, ikm, info, length) {
  const prk = await hmac(salt, ikm);
  const okm = await hmac(prk, concat(info, new Uint8Array([1])));
  return okm.subarray(0, length);
}

/* ═══════════════════════════════════════════════════════════════════════════
   VAPID — إثبات هوية الباعت
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * بيستورد مفتاح التوقيع الخاص.
 * الخاص متخزّن كـ 32 بايت خام (`d`)، والعام كنقطة غير مضغوطة 65 بايت
 * (`0x04 || x || y`) — فالإحداثيات بتتقص من العام مباشرة. ده نفس الشكل
 * اللي بتطلعه `tools/gen-vapid.mjs` وبتاخده مكتبة web-push المعروفة.
 */
async function importVapidKey(publicB64u, privateB64u) {
  const pub = b64uToBytes(publicB64u);
  if (pub.length !== 65 || pub[0] !== 0x04) {
    throw new Error('VAPID_PUBLIC_KEY مش نقطة P-256 غير مضغوطة (65 بايت تبدأ بـ 0x04)');
  }
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: bytesToB64u(pub.subarray(1, 33)),
    y: bytesToB64u(pub.subarray(33, 65)),
    d: bytesToB64u(b64uToBytes(privateB64u)),
    ext: true,
  };
  return await crypto.subtle.importKey(
    'jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

/**
 * ترويسة `Authorization` لخدمة دفع معيّنة.
 * الـ `aud` لازم يكون **أصل** الـ endpoint بالظبط (سكيم + هوست)، لأن كل
 * خدمة بترفض توكن متعمول لخدمة تانية.
 */
async function vapidHeader(endpoint, publicB64u, privateB64u, subject) {
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;   // < 24 ساعة إلزاميًا

  const head = bytesToB64u(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = bytesToB64u(utf8(JSON.stringify({ aud, exp, sub: subject })));
  const signed = utf8(head + '.' + body);

  const key = await importVapidKey(publicB64u, privateB64u);
  /* WebCrypto بترجّع r||s خام 64 بايت — وده بالظبط اللي JWS عايزه،
     من غير أي تحويل من/لـ DER. */
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, signed));

  const jwt = head + '.' + body + '.' + bytesToB64u(sig);
  return `vapid t=${jwt}, k=${publicB64u}`;
}

/* ═══════════════════════════════════════════════════════════════════════════
   تشفير الحمولة — RFC 8291 + RFC 8188
   ═══════════════════════════════════════════════════════════════════════════ */

const RECORD_SIZE = 4096;

/**
 * بيرجّع جسم الطلب الكامل جاهز للإرسال.
 *
 * الجسم = salt(16) ‖ rs(4) ‖ idlen(1) ‖ المفتاح العام المؤقت(65) ‖ المشفَّر
 *
 * المفتاح المؤقت (`as_*`) **بيتولد لكل رسالة**. ده مش تزيّد: هو اللي بيخلي
 * كل رسالة ليها مفتاح مستقل، فكشف واحدة مايكشفش اللي قبلها.
 *
 * `fixed` **للاختبار بس** — بيحقن الـ salt والمفتاح المؤقت بدل العشوائي،
 * عشان الاختبار يقارن الناتج ببايتات متجه RFC 8291 §5 حرفًا بحرف. أي نداء
 * حقيقي بيسيبه فاضي فالعشوائية شغّالة.
 */
export async function encryptPayload(plaintext, p256dhB64u, authB64u, fixed = null) {
  const uaPublic = b64uToBytes(p256dhB64u);
  const authSecret = b64uToBytes(authB64u);

  if (uaPublic.length !== 65) throw new Error('p256dh مش 65 بايت');

  let asPrivate, asPublic;
  if (fixed && fixed.asPublic && fixed.asPrivate) {
    const pub = b64uToBytes(fixed.asPublic);
    asPublic = pub;
    asPrivate = await crypto.subtle.importKey('jwk', {
      kty: 'EC',
      crv: 'P-256',
      x: bytesToB64u(pub.subarray(1, 33)),
      y: bytesToB64u(pub.subarray(33, 65)),
      d: fixed.asPrivate,
      ext: true,
    }, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const pair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }

  const uaKey = await crypto.subtle.importKey(
    'raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);

  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaKey }, asPrivate, 256));

  /* الاشتقاق المزدوج بتاع RFC 8291: السر المشترك بيتخلط بسر الاشتراك
     (`auth`) الأول، وبعدين بالـ salt. الخطوة الأولى هي اللي بتربط المفتاح
     بالجهاز ده بالذات. */
  const keyInfo = concat(utf8('WebPush: info'), new Uint8Array([0]), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);

  const salt = (fixed && fixed.salt)
    ? b64uToBytes(fixed.salt)
    : crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);

  /* 0x02 = فاصل «ده آخر سجل». من غيره خدمة الدفع بتقول padding error. */
  const padded = concat(utf8(plaintext), new Uint8Array([2]));

  const aesKey = await crypto.subtle.importKey(
    'raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, padded));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, RECORD_SIZE, false);   // big-endian

  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/* ═══════════════════════════════════════════════════════════════════════════
   الإرسال
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * بيبعت إشعارًا واحدًا لاشتراك واحد.
 *
 * الرد **مش استثناء**: بيرجّع `{ ok, status, gone, error }` عشان اللي فوق
 * يفرّق بين تلات حالات مختلفة تمامًا:
 *   • `gone`  → 404/410: المتصفح ألغى الاشتراك. **احذف الصف**، الإعادة عبث.
 *   • `!ok`   → 429/5xx: عطل مؤقت. سيب الصف وحاول تاني.
 *   • `ok`    → اتسلّم لخدمة الدفع (مش بالضرورة اتعرض — دي مسؤولية الجهاز).
 *
 * @param {{endpoint:string,p256dh:string,auth:string}} sub
 * @param {object} payload كائن بيتسلسل JSON ويوصل `sw.js` كما هو
 * @param {{publicKey:string,privateKey:string,subject:string}} vapid
 */
export async function sendPush(sub, payload, vapid, ttl = 24 * 3600) {
  try {
    const body = await encryptPayload(JSON.stringify(payload), sub.p256dh, sub.auth);
    const auth = await vapidHeader(
      sub.endpoint, vapid.publicKey, vapid.privateKey, vapid.subject);

    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: auth,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        /* `high` مش `normal`: على أندرويد FCM بيأجّل الـ normal لحد ما
           الموبايل يصحى من وضع توفير البطارية (Doze) — ممكن ساعات.
           التكليفات والتذكيرات لازم توصل في وقتها. */
        Urgency: 'high',
      },
      body,
    });

    if (res.ok) return { ok: true, status: res.status, gone: false, error: '' };

    let detail = '';
    try { detail = (await res.text()).slice(0, 200); } catch { /* مش مهم */ }

    return {
      ok: false,
      status: res.status,
      gone: res.status === 404 || res.status === 410,
      error: `HTTP ${res.status} ${detail}`.trim(),
    };
  } catch (e) {
    /* غلط في التشفير أو مفتاح مكسور — مش هيتصلّح بإعادة المحاولة، بس
       مابنحذفش الاشتراك عشان مانخسرش جهاز بسبب باج عندنا. */
    return { ok: false, status: 0, gone: false, error: String((e && e.message) || e) };
  }
}

/**
 * فحص ذاتي: هل المفتاح الخاص اللي على السيرفر **هو فعلًا** نص المفتاح العام
 * اللي في `wrangler.toml`؟
 *
 * ليه الدالة دي موجودة؟ نفس درس الـ `PEPPER` في README: **«اتكتب» ≠ «صح»**.
 * `wrangler secret list` بيقولك إن السر موجود، مش إنه مضبوط — والقيمة ممكن
 * تكون اتبوّظت وهي رايحة (الـ pipe على ويندوز بيعمل كده من غير أي رسالة).
 * السر المكسور مابيبانش كخطأ، بيبان كإشعارات ماوصلتش وبس.
 *
 * الفحص: وقّع بالخاص وتحقّق بالعام. مايتسربش أي حاجة — بولياني بس.
 */
export async function vapidSelfCheck(env) {
  const v = vapidFromEnv(env);
  if (!v.ok) return false;
  try {
    const key = await importVapidKey(v.publicKey, v.privateKey);
    const msg = utf8('vapid self check');
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, msg);

    const pub = b64uToBytes(v.publicKey);
    const vk = await crypto.subtle.importKey(
      'raw', pub, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, vk, sig, msg);
  } catch {
    /* الاستيراد نفسه بيفشل لو الخاص مش نص العام — وده الغرض */
    return false;
  }
}

/** بيقرأ إعداد VAPID من البيئة ويتأكد إنه كامل. */
export function vapidFromEnv(env) {
  const publicKey = String(env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(env.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(env.VAPID_SUBJECT || '').trim() || 'mailto:admin@example.com';
  return { publicKey, privateKey, subject, ok: !!publicKey && !!privateKey };
}
