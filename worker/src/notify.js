/**
 * لجنة الطلائع — محرّك الإشعارات
 * =============================================================================
 * القاعدة الحاكمة للملف ده:
 *
 *   **مسار الطلب بيكتب في الطابور وبس. الـ Cron هو اللي بيشفّر ويبعت.**
 *
 * السبب رقمي مش ذوقي: خطة Workers المجانية بتدي 10ms CPU للطلب الواحد،
 * وتشفير Web Push (ECDH + HKDF + AES-GCM + توقيع ES256) بياخد جزء معتبر
 * منها **لكل جهاز**. فرد بتلات أجهزة = تلات دورات تشفير في نص الطلب.
 * معالج `scheduled` عنده 30 ثانية، فهو المكان الطبيعي للشغل ده.
 *
 * الاستثناء الوحيد `act_testPush` — جهاز واحد، بمبادرة المستخدم، ونادر.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * دورة الـ Cron (كل 5 دقايق):
 *   1. `sweepReminders`  — مرة واحدة في اليوم، عند الساعة اللي المدير حددها
 *                          بتوقيت القاهرة. بتكنس التكليفات وتحطّ في الطابور.
 *   2. `drainOutbox`     — بتاخد اللي مستني وتبعته لكل أجهزة صاحبه.
 *   3. `prune`           — تنضيف الصفوف القديمة.
 *
 * الترتيب مقصود: الكنس قبل الصرف عشان تذكيرات النهارده تتبعت في نفس الدورة.
 * =============================================================================
 */

import { insertRow } from './db.js';
import { sendPush, vapidFromEnv } from './push.js';
import {
  fail, newId, nowIso, todayYmd, ymd, isYmd, TZ, ASTATUS, yes, formatSectorLabel,
} from './util.js';

/* كام إشعار بالكتير في الدورة الواحدة — سقف احترازي عشان دورة واحدة
   مش هيبقى فيها حاجة تقرب من الـ 30 ثانية مهما كان عدد الأجهزة */
const MAX_PER_TICK = 200;

/* الصفوف المبعوتة بتفضل عشان مفتاح الـ dedupe يفضل ماسك، وبعدين بتتمسح */
const KEEP_SENT_DAYS = 30;

/* ═══════════════════════════════════════════════════════════════════════════
   الطابور
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * بيحطّ إشعارًا في الطابور — **بيبلع تصادم المفتاح بصمت**.
 *
 * `INSERT OR IGNORE` هنا هو كل آلية منع التكرار: الـ Cron بيشتغل كل 5
 * دقايق، فنفس الكنس بيتنفّذ 12 مرة في الساعة. المفتاح الفريد بيخلي 11 منهم
 * ما يعملوش حاجة. من غيره الفرد كان هياخد نفس التذكير كل 5 دقايق.
 *
 * بيرجّع `true` لو الصف اتكتب فعلًا (يعني ده أول مرة).
 */
export async function enqueue(db, { userId, key, title, body, url, tag, sendAfter }) {
  if (!userId || !key) return false;

  const r = await db.run(
    `INSERT OR IGNORE INTO tl_notif_outbox
       (id, user_id, dedupe_key, title, body, url, tag, created_at, send_after)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('ntf'), String(userId), String(key),
    String(title).slice(0, 120), String(body).slice(0, 400),
    url || '#/', tag || 'general',
    nowIso(), sendAfter || nowIso());

  return Number(r?.meta?.changes || 0) > 0;
}

/**
 * نسخة «مش مهمة لو فشلت» للنداء من مسار الطلب.
 * الإشعار **عمره ما يوقّع عملية**: لو الطابور اتعطل، التكليف بيتكتب برضه.
 */
export async function enqueueSafe(db, payload) {
  try { return await enqueue(db, payload); } catch { return false; }
}

/* ═══════════════════════════════════════════════════════════════════════════
   الإعدادات
   ═══════════════════════════════════════════════════════════════════════════ */

/** إعدادات الإشعارات كأرقام، بقيم افتراضية لو المفتاح ناقص من الجدول */
export async function notifSettings(db) {
  const rows = await db.all(
    "SELECT key, value FROM tl_settings WHERE key LIKE 'notif\\_%' ESCAPE '\\'");
  const map = {};
  for (const r of rows) map[String(r.key).trim()] = Number(r.value);

  const num = (k, d) => (Number.isFinite(map[k]) ? map[k] : d);

  return {
    enabled:      num('notif_enabled', 1) === 1,
    hour:         Math.min(23, Math.max(0, num('notif_hour', 8))),
    beforeDays:   Math.max(0, num('notif_before_days', 3)),
    everyDays:    Math.max(0, num('notif_every_days', 1)),
    overdueEvery: Math.max(0, num('notif_overdue_every_days', 1)),
    onNew:        num('notif_on_new', 1) === 1,
    onDue:        num('notif_on_due', 1) === 1,
    onComment:    num('notif_on_comment', 1) === 1,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   التواريخ
   ═══════════════════════════════════════════════════════════════════════════ */

const _hourFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, hour: '2-digit', hour12: false,
});

/**
 * الساعة الحالية بتوقيت القاهرة.
 * ⚠️ **متحسبهاش بإزاحة ثابتة.** مصر رجّعت التوقيت الصيفي سنة 2023، فـ
 *    UTC+2 بتبقى UTC+3 نص السنة، و`Intl` هي اللي عارفة ده مش إحنا.
 */
const cairoHour = (d = new Date()) => Number(_hourFmt.format(d));

/** فرق الأيام بين تاريخين yyyy-MM-dd (b - a) */
function daysBetween(a, b) {
  const x = Date.parse(a + 'T00:00:00Z');
  const y = Date.parse(b + 'T00:00:00Z');
  if (isNaN(x) || isNaN(y)) return null;
  return Math.round((y - x) / 86400000);
}

/* ═══════════════════════════════════════════════════════════════════════════
   قرار التذكير
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * هل التكليف ده يستاهل تذكير النهارده؟
 *
 * الإيقاع بيتحسب من **الموعد** مش من آخر مرة بعتنا، عشان يفضل ثابت ومتوقَّع:
 * «كل 7 أيام» مع موعد بعد 21 يوم معناها تذكير عند 21 و14 و7 و0 — مش عند
 * أيام عشوائية على حسب إمتى الـ Cron اشتغل أول مرة.
 *
 *   • فات الموعد  → كل `overdueEvery` يوم من يوم الموعد.
 *   • قرّب الموعد  → جوه نافذة `beforeDays`، كل `everyDays` يوم.
 *   • مفيش موعد   → كل `everyDays` يوم من تاريخ الإنشاء.
 *
 * `remind_every_days` على التكليف بيغلب العام:
 *   NULL = العام · 0 = مفيش تذكير للتكليف ده · N = كل N يوم.
 */
export function isReminderDue(asg, today, cfg) {
  const own = asg.remind_every_days;
  const hasOwn = own !== null && own !== undefined && own !== '';
  const every = hasOwn ? Number(own) : cfg.everyDays;

  if (!Number.isFinite(every) || every <= 0) return null;   // مطفي لهذا التكليف

  const dl = ymd(asg.deadline);

  if (isYmd(dl)) {
    const left = daysBetween(today, dl);          // موجب = لسه، سالب = فات
    if (left === null) return null;

    if (left < 0) {
      const over = -left;
      const step = hasOwn ? every : (cfg.overdueEvery || 0);
      if (step <= 0) return null;
      return over % step === 0 ? { kind: 'late', days: over } : null;
    }

    if (left > cfg.beforeDays) return null;       // لسه بدري على النافذة
    return left % every === 0 ? { kind: 'soon', days: left } : null;
  }

  /* من غير موعد — الإيقاع من تاريخ الإنشاء */
  const born = ymd(asg.created_at);
  if (!isYmd(born)) return null;
  const age = daysBetween(born, today);
  if (age === null || age <= 0) return null;
  return age % every === 0 ? { kind: 'open', days: age } : null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   الكنس اليومي
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * بيمرّ على التكليفات المعلّقة ويحطّ في الطابور **إشعارًا واحدًا مجمَّعًا
 * لكل فرد**، مش إشعارًا لكل تكليف.
 *
 * السبب: فرد عليه 6 تكليفات متأخرة كان هيصحى على 6 إشعارات في نفس الثانية،
 * وده أسرع طريق لإنه يقفل الإشعارات من إعدادات الموبايل ويروح منك خالص.
 *
 * الترتيب: «فات الموعد» بيسبق «قرّب»، والأقدم الأول جوه كل مجموعة.
 */
export async function sweepReminders(db, cfg, today = todayYmd()) {
  if (!cfg.enabled) return { users: 0, queued: 0, skipped: 'disabled' };

  /* الأفراد اللي عندهم أجهزة مشتركة بس — مفيش لزوم نكنس لحد مش هيستقبل.
     JOIN جوه SQL بدل ما نجيب كل التكليفات ونصفّي في الذاكرة.
     وتكليفات القطاع بتروح لمسؤول القطاع (leader_id) لو محدد ومفعَّل. */
  const rows = await db.all(
    `SELECT a.id, a.text, a.deadline, a.created_at, a.remind_every_days,
            a.assignee_kind, a.assignee_name,
            sec.name AS sector_name,
            luser.name AS sector_leader_name,
            CASE
              WHEN a.assignee_kind = 'قطاع' THEN sec.leader_id
              ELSE a.assignee_id
            END AS recipient_id,
            m.title AS meeting_title
       FROM tl_assignments a
       JOIN tl_meetings m ON m.id = a.meeting_id
       LEFT JOIN tl_sectors sec ON sec.id = a.sector_id
       LEFT JOIN tl_users luser ON luser.id = sec.leader_id
      WHERE a.status = ?
        AND (
          (a.assignee_kind = 'فرد' AND a.assignee_id IS NOT NULL)
          OR
          (a.assignee_kind = 'قطاع' AND sec.leader_id IS NOT NULL)
        )
        AND (
          CASE
            WHEN a.assignee_kind = 'قطاع' THEN sec.leader_id
            ELSE a.assignee_id
          END
        ) IN (
          SELECT s.user_id FROM tl_push_subscriptions s
          JOIN tl_users u ON u.id = s.user_id AND u.active = 1)`,
    ASTATUS.open);

  let queued = 0;

  /* ---------- (أ) إشعارات اليوم الواحد: «النهارده الموعد» و «الموعد فات» ----------
     دي **مش دورية** — كل تكليف بياخدها مرة واحدة في عمره (المفتاح على
     `assignment_id` من غير تاريخ). لحظة فارقة تستاهل إشعار مستقل. */
  const oneOff = new Set();

  if (cfg.onDue) {
    for (const a of rows) {
      const dl = ymd(a.deadline);
      if (!isYmd(dl)) continue;
      const left = daysBetween(today, dl);

      const isSector = a.assignee_kind === 'قطاع';
      const uid = String(a.recipient_id);

      let key = null, title = '', body = '';
      if (left === 0) {
        key = isSector ? `due:${a.id}:${uid}` : `due:${a.id}`;
        title = 'النهارده آخر يوم';
        const secLabel = isSector
          ? `\n(${formatSectorLabel(a.sector_name || a.assignee_name, a.sector_leader_name)})`
          : '';
        body = String(a.text).slice(0, 150) + '\nالموعد النهارده.' + secLabel;
      } else if (left === -1) {
        key = isSector ? `late:${a.id}:${uid}` : `late:${a.id}`;
        title = 'الموعد فات';
        const secLabel = isSector
          ? `\n(${formatSectorLabel(a.sector_name || a.assignee_name, a.sector_leader_name)})`
          : '';
        body = String(a.text).slice(0, 150) + `\nكان المفروض ${dl}.` + secLabel;
      }
      if (!key) continue;

      const ok = await enqueue(db, {
        userId: uid, key, title, body, url: '#/', tag: 'deadline',
      });
      if (ok) { queued++; oneOff.add(uid); }
    }
  }

  /* ---------- (ب) التذكير الدوري المجمَّع ---------- */
  const perUser = new Map();
  for (const a of rows) {
    const due = isReminderDue(a, today, cfg);
    if (!due) continue;
    const uid = String(a.recipient_id);
    if (!perUser.has(uid)) perUser.set(uid, []);
    perUser.get(uid).push({ ...a, due });
  }

  for (const [uid, list] of perUser) {
    /* خد إشعار موعد النهارده خلاص — التذكير المجمَّع هيبقى تكرار مزعج */
    if (oneOff.has(uid)) continue;

    const late = list.filter((x) => x.due.kind === 'late')
      .sort((a, b) => b.due.days - a.due.days);
    const soon = list.filter((x) => x.due.kind !== 'late')
      .sort((a, b) => a.due.days - b.due.days);

    const parts = [];
    if (late.length) parts.push(`${late.length} متأخر`);
    if (soon.length) parts.push(`${soon.length} قرّب موعده`);

    const title = late.length
      ? `عندك ${late.length} تكليف متأخر`
      : `تذكير: ${soon.length} تكليف عليك`;

    /* أول تلاتة بالنص، والباقي عدد — إشعار الموبايل بيقصّ اللي بعد كده */
    const head = [...late, ...soon];
    const lines = head.slice(0, 3).map((x) => {
      const when = x.due.kind === 'late'
        ? `متأخر ${x.due.days} يوم`
        : (x.due.days === 0 ? 'النهارده' : `باقي ${x.due.days} يوم`);
      const extra = x.assignee_kind === 'قطاع'
        ? ` [${formatSectorLabel(x.sector_name || x.assignee_name, x.sector_leader_name)}]`
        : '';
      return `• ${String(x.text).slice(0, 60)}${extra} — ${when}`;
    });
    if (head.length > 3) lines.push(`و${head.length - 3} غيرهم`);

    const ok = await enqueue(db, {
      userId: uid,
      key: `rem:${uid}:${today}`,             // مرة واحدة في اليوم، مهما اتنده
      title,
      body: (parts.join(' · ') + '\n' + lines.join('\n')).trim(),
      url: '#/',
      tag: 'reminders',                        // بيستبدل تذكير امبارح
    });
    if (ok) queued++;
  }

  return { users: perUser.size, queued };
}

/* ═══════════════════════════════════════════════════════════════════════════
   الصرف
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * بياخد اللي في الطابور ويبعته لكل أجهزة صاحبه.
 *
 * الاشتراك اللي بيرد 404/410 **بيتحذف فورًا** — ده رد قاطع معناه إن
 * المتصفح ألغى الاشتراك (المستخدم مسح بيانات الموقع أو شال التطبيق).
 * الإبقاء عليه معناه محاولة فاشلة كل 5 دقايق للأبد.
 *
 * الصف بيتعلّم «اتبعت» لو **جهاز واحد على الأقل** استلم. لو كلهم فشلوا
 * فشلًا مؤقتًا بيفضل في الطابور لحد 5 محاولات وبعدين بيتسجّل عليه الخطأ
 * ويتقفل — مش هنفضل نحاول للأبد على حاجة مكسورة.
 */
export async function drainOutbox(db, vapid, limit = MAX_PER_TICK, onlyKey = null) {
  if (!vapid.ok) return { sent: 0, failed: 0, dropped: 0, skipped: 'no-vapid' };

  /* الصف اللي اتحاول من أقل من دقيقتين ممكن يكون لسه بيتبعت من مسار
     الطلب (`sendNow`) — الـ Cron يسيبه عشان مايبعتش نفس الإشعار مرتين */
  const busyCut = new Date(Date.now() - 120000).toISOString();
  const pending = onlyKey
    ? await db.all(
      `SELECT * FROM tl_notif_outbox
        WHERE dedupe_key = ? AND sent_at IS NULL AND attempts = 0`, onlyKey)
    : await db.all(
      `SELECT * FROM tl_notif_outbox
        WHERE sent_at IS NULL AND send_after <= ? AND attempts < 5
          AND (attempts = 0 OR created_at <= ?)
        ORDER BY created_at LIMIT ?`,
      nowIso(), busyCut, limit);

  if (!pending.length) return { sent: 0, failed: 0, dropped: 0 };

  /* كاش الأجهزة لكل فرد — الإشعارات المجمَّعة بتخلي نفس الفرد يتكرر */
  const subsOf = new Map();
  let sent = 0, failed = 0, dropped = 0;

  for (const n of pending) {
    const uid = String(n.user_id);

    /* حجز الصف قبل الإرسال: لو مسار تاني (الـ Cron أو `sendNow`) سبقنا
       عليه، `attempts` اتغيّر والتحديث ده مابيلمسش حاجة فنعدّيه */
    const claim = await db.run(
      'UPDATE tl_notif_outbox SET attempts = attempts + 1 WHERE id = ? AND attempts = ? AND sent_at IS NULL',
      n.id, Number(n.attempts || 0));
    if (!Number(claim?.meta?.changes || 0)) continue;

    if (!subsOf.has(uid)) {
      subsOf.set(uid, await db.all(
        'SELECT * FROM tl_push_subscriptions WHERE user_id = ?', uid));
    }
    const subs = subsOf.get(uid);

    /* مفيش أجهزة — الصف مالوش لازمة، اقفله بدل ما يفضل يتقرا كل دورة */
    if (!subs.length) {
      await db.run(
        'UPDATE tl_notif_outbox SET sent_at = ?, last_error = ? WHERE id = ?',
        nowIso(), 'مفيش أجهزة مشتركة', n.id);
      continue;
    }

    const payload = {
      title: String(n.title || ''),
      body: String(n.body || ''),
      url: String(n.url || '#/'),
      tag: String(n.tag || 'general'),
    };

    let anyOk = false;
    let lastErr = '';

    for (const sub of subs) {
      const r = await sendPush(sub, payload, vapid);

      if (r.ok) {
        anyOk = true;
        await db.run(
          'UPDATE tl_push_subscriptions SET last_ok = ?, fail_count = 0 WHERE id = ?',
          nowIso(), sub.id);
      } else if (r.gone) {
        await db.run('DELETE FROM tl_push_subscriptions WHERE id = ?', sub.id);
        dropped++;
        lastErr = r.error;
      } else {
        await db.run(
          'UPDATE tl_push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?',
          sub.id);
        lastErr = r.error;
      }
    }

    if (anyOk) {
      await db.run('UPDATE tl_notif_outbox SET sent_at = ? WHERE id = ?', nowIso(), n.id);
      sent++;
    } else {
      await db.run(
        'UPDATE tl_notif_outbox SET last_error = ? WHERE id = ?',
        String(lastErr).slice(0, 200), n.id);
      failed++;
    }

    /* الأجهزة اتغيّرت (اتحذف منها) — نضّف الكاش عشان الصف اللي بعده */
    subsOf.delete(uid);
  }

  return { sent, failed, dropped };
}

/** تنضيف الصفوف القديمة — الجدول ده بينمو كل يوم ومحدش بيقراه بعد كده */
export async function pruneOutbox(db) {
  const cut = new Date(Date.now() - KEEP_SENT_DAYS * 86400000).toISOString();
  const r = await db.run(
    'DELETE FROM tl_notif_outbox WHERE sent_at IS NOT NULL AND sent_at < ?', cut);
  return Number(r?.meta?.changes || 0);
}

/* ═══════════════════════════════════════════════════════════════════════════
   دورة الـ Cron
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * الدورة الكاملة. بتتنده من `scheduled` في `index.js`، وبتترجّع نتيجة
 * مفصّلة عشان تظهر في `wrangler tail` وقت التشخيص.
 */
export async function runNotificationTick(db, env, now = new Date()) {
  const out = { at: now.toISOString(), swept: null, drained: null, pruned: 0 };

  const cfg = await notifSettings(db);

  /* الكنس مرة واحدة في اليوم عند الساعة المحددة. الـ Cron بيدق كل 5 دقايق،
      فالساعة بتتوافق 12 مرة — و`INSERT OR IGNORE` بيخلي 11 منهم بلا أثر. */
  if (cfg.enabled && cairoHour(now) === cfg.hour) {
    out.swept = await sweepReminders(db, cfg);
  }

  out.drained = await drainOutbox(db, vapidFromEnv(env));

  /* التنضيف مرة في اليوم برضه — مافيش داعي كل 5 دقايق */
  if (cairoHour(now) === 3) out.pruned = await pruneOutbox(db);

  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
   العمليات
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * إعداد الإشعارات لصاحب الطلب — الواجهة بتنده دي قبل ما تعرض الشاشة.
 * المفتاح العام **مش سر**، هو بيتحطّ في `PushManager.subscribe` من المتصفح.
 */
export async function act_pushConfig(ctx) {
  const v = vapidFromEnv(ctx.env || {});
  const cfg = await notifSettings(ctx.db);

  const devices = await ctx.db.all(
    `SELECT id, endpoint, ua, created_at, last_ok
       FROM tl_push_subscriptions WHERE user_id = ? ORDER BY created_at DESC`,
    ctx.user.id);

  return {
    vapid_public_key: v.publicKey,
    ready: v.ok,                    // false = المفاتيح مش متظبّطة على الـ Worker
    enabled: cfg.enabled,           // القفل العام من المدير
    devices: devices.map((d) => ({
      id: d.id,
      ua: String(d.ua || ''),
      created_at: String(d.created_at || ''),
      last_ok: String(d.last_ok || ''),
    })),
  };
}

/**
 * تسجيل جهاز. الاشتراك بيتحدّث لو الـ endpoint موجود — المتصفح بيرجّع نفس
 * الـ endpoint لنفس التثبيت، فده تحديث مش تكرار.
 *
 * 🔒 الاشتراك بيتربط بصاحب الطلب **دايمًا** — مفيش `user_id` جاي من العميل.
 *    ولو الـ endpoint كان مسجّل لفرد تاني (جهاز اتباع أو اتشارك) بينتقل
 *    للجديد بدل ما يفضل باعت إشعارات القديم لصاحبه الجديد.
 */
export async function act_savePushSubscription(ctx) {
  const sub = ctx.body.subscription || {};
  const endpoint = String(sub.endpoint || '').trim();
  const keys = sub.keys || {};
  const p256dh = String(keys.p256dh || '').trim();
  const auth = String(keys.auth || '').trim();

  if (!/^https:\/\//i.test(endpoint)) throw fail('BAD_SUB', 'اشتراك مش سليم');
  if (!p256dh || !auth) throw fail('BAD_SUB', 'مفاتيح الاشتراك ناقصة');
  if (endpoint.length > 1000) throw fail('BAD_SUB', 'الاشتراك طويل بشكل غريب');

  const ua = String(ctx.body.ua || '').slice(0, 160);
  const now = nowIso();

  const existing = await ctx.db.one(
    'SELECT id FROM tl_push_subscriptions WHERE endpoint = ?', endpoint);

  if (existing) {
    await ctx.db.run(
      `UPDATE tl_push_subscriptions
          SET user_id = ?, p256dh = ?, auth = ?, ua = ?, fail_count = 0
        WHERE id = ?`,
      ctx.user.id, p256dh, auth, ua, existing.id);
    return { id: existing.id, created: false };
  }

  const row = {
    id: newId('sub'),
    user_id: ctx.user.id,
    endpoint,
    p256dh,
    auth,
    ua,
    created_at: now,
    last_ok: null,
    fail_count: 0,
  };
  await insertRow(ctx.db, 'tl_push_subscriptions', row);

  return { id: row.id, created: true };
}

/**
 * إلغاء اشتراك جهاز.
 * بيقبل `endpoint` (الجهاز الحالي بيلغي نفسه) أو `id` (من كشف الأجهزة).
 * 🔒 الحذف مقيَّد بـ `user_id` — محدش يلغي جهاز حد تاني.
 */
export async function act_deletePushSubscription(ctx) {
  const endpoint = String(ctx.body.endpoint || '').trim();
  const id = String(ctx.body.id || '').trim();
  if (!endpoint && !id) throw fail('NO_ID', 'مفيش اشتراك محدد');

  const r = id
    ? await ctx.db.run(
      'DELETE FROM tl_push_subscriptions WHERE id = ? AND user_id = ?', id, ctx.user.id)
    : await ctx.db.run(
      'DELETE FROM tl_push_subscriptions WHERE endpoint = ? AND user_id = ?',
      endpoint, ctx.user.id);

  return { deleted: Number(r?.meta?.changes || 0) };
}

/**
 * إشعار تجريبي — **الاستثناء الوحيد اللي بيشفّر في مسار الطلب**.
 * جهاز واحد بمبادرة المستخدم، والانتظار 5 دقايق للـ Cron كان هيخلي الزرار
 * بلا فايدة (محدش هيعرف إذا كان نجح ولا لأ).
 */
export async function act_testPush(ctx) {
  const v = vapidFromEnv(ctx.env || {});
  if (!v.ok) throw fail('NO_VAPID', 'مفاتيح الإشعارات مش متظبّطة على السيرفر');

  const subs = await ctx.db.all(
    'SELECT * FROM tl_push_subscriptions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
    ctx.user.id);
  if (!subs.length) throw fail('NO_DEVICE', 'مفيش جهاز مشترك. فعّل الإشعارات الأول.');

  const r = await sendPush(subs[0], {
    title: 'الإشعارات شغّالة ✅',
    body: 'لو وصلك ده، تذكيرات التكليفات هتوصلك عادي.',
    url: '#/',
    tag: 'test',
  }, v);

  if (r.gone) {
    await ctx.db.run('DELETE FROM tl_push_subscriptions WHERE id = ?', subs[0].id);
    throw fail('SUB_GONE', 'اشتراك الجهاز ده لغى نفسه. فعّل الإشعارات تاني.');
  }
  if (!r.ok) throw fail('PUSH_FAILED', 'الإرسال فشل: ' + r.error);

  return { sent: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
   نداءات من عمليات تانية
   ───────────────────────────────────────────────────────────────────────────
   كلها `enqueueSafe` — INSERT واحد، وأي فشل بيتبلع. الإشعار **عمره ما
   يوقّع عملية**: لو الطابور اتعطل، التكليف بيتكتب برضه.
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * بيبعت صف واحد من الطابور **بعد ما الرد يطلع** (`waitUntil`) بدل ما يستنى
 * دقة الـ Cron الجاية — «تكليف جديد» يوصل في ثواني مش دقايق.
 * لو فشل، الصف لسه في الطابور والـ Cron بيعيده عادي.
 */
function sendNow(ctx, key) {
  const vapid = vapidFromEnv(ctx.env || {});
  if (!vapid.ok || typeof ctx.waitUntil !== 'function') return;
  ctx.waitUntil(drainOutbox(ctx.db, vapid, 5, key).catch(() => {}));
}

/** تكليف جديد اتسند لفرد أو لقطاع (بيروح لمسؤول القطاع) */
export async function notifyNewAssignment(ctx, asg, meetingTitle) {
  const cfg = await notifSettings(ctx.db);
  if (!cfg.enabled || !cfg.onNew) return;

  let recipientId = null;
  let isSector = false;
  let sectorRow = null;

  if (asg.assignee_kind === 'قطاع') {
    if (!asg.sector_id) return;
    sectorRow = await ctx.db.one(
      `SELECT s.id, s.name, s.leader_id, lu.name AS leader_name
         FROM tl_sectors s
         LEFT JOIN tl_users lu ON lu.id = s.leader_id
        WHERE s.id = ?`, asg.sector_id);
    if (!sectorRow || !sectorRow.leader_id) return;       // قطاع من غير مسؤول = مفيش إشعار
    recipientId = String(sectorRow.leader_id);
    isSector = true;
  } else if (asg.assignee_kind === 'فرد' || (!asg.assignee_kind && asg.assignee_id)) {
    if (!asg.assignee_id) return;
    recipientId = String(asg.assignee_id);
  } else {
    return;
  }

  /* اللي كتب التكليف لنفسه مش محتاج إشعار بيه */
  if (String(recipientId) === String(ctx.user.id)) return;

  const dl = ymd(asg.deadline);
  const key = isSector ? `new:${asg.id}:${recipientId}` : `new:${asg.id}`;
  const secLabel = isSector && sectorRow
    ? formatSectorLabel(sectorRow.name || asg.assignee_name, sectorRow.leader_name)
    : '';

  await enqueueSafe(ctx.db, {
    userId: recipientId,
    key,
    title: 'تكليف جديد ليك',
    body: String(asg.text).slice(0, 150)
      + (secLabel ? `\nالمكلَّف: ${secLabel}` : '')
      + (isYmd(dl) ? `\nالموعد: ${dl}` : '')
      + (meetingTitle ? `\nمن اجتماع: ${String(meetingTitle).slice(0, 50)}` : ''),
    url: '#/',
    tag: 'assignment',
  });
  sendNow(ctx, key);
}

/** تعليق جديد على تكليف — بيروح للمكلَّف أو لمسؤول القطاع، مش لصاحب التعليق */
/**
 * فرد قال «اتنفذت يوم كذا» — بيروح لكل اللي يقدروا يعتمدوا (p_edit_assignments)
 * ماعدا صاحب الطلب نفسه.
 */
export async function notifyDoneClaim(ctx, asg, user, day) {
  const cfg = await notifSettings(ctx.db);
  if (!cfg.enabled) return;

  const bosses = await ctx.db.all(
    'SELECT id FROM tl_users WHERE active = 1 AND p_edit_assignments = 1 AND id != ?',
    String(user.id));
  for (const b of bosses) {
    const key = `claim:${asg.id}:${day}:${b.id}`;
    const ok = await enqueueSafe(ctx.db, {
      userId: String(b.id),
      key,
      title: `طلب اعتماد تنفيذ من ${String(user.name).slice(0, 40)}`,
      body: `بيقول اتنفذ يوم ${day}
على: ${String(asg.text).slice(0, 80)}`,
      url: '#/more/assignments',
      tag: 'claim',
    });
    if (ok) sendNow(ctx, key);
  }
}

export async function notifyComment(ctx, asg, comment) {
  const cfg = await notifSettings(ctx.db);
  if (!cfg.enabled || !cfg.onComment) return;

  let recipientId = null;
  let isSector = false;
  let sectorRow = null;

  if (asg.assignee_kind === 'قطاع') {
    if (!asg.sector_id) return;
    sectorRow = await ctx.db.one(
      `SELECT s.id, s.name, s.leader_id, lu.name AS leader_name
         FROM tl_sectors s
         LEFT JOIN tl_users lu ON lu.id = s.leader_id
        WHERE s.id = ?`, asg.sector_id);
    if (!sectorRow || !sectorRow.leader_id) return;       // قطاع من غير مسؤول = مفيش إشعار
    recipientId = String(sectorRow.leader_id);
    isSector = true;
  } else if (asg.assignee_kind === 'فرد' || (!asg.assignee_kind && asg.assignee_id)) {
    if (!asg.assignee_id) return;
    recipientId = String(asg.assignee_id);
  } else {
    return;
  }

  if (String(recipientId) === String(comment.author_id)) return;

  const key = isSector ? `cmt:${comment.id}:${recipientId}` : `cmt:${comment.id}`;
  const secLabel = isSector && sectorRow
    ? formatSectorLabel(sectorRow.name || asg.assignee_name, sectorRow.leader_name)
    : '';

  await enqueueSafe(ctx.db, {
    userId: recipientId,
    key,
    title: `تعليق من ${String(comment.author_name).slice(0, 40)}`,
    body: String(comment.body).slice(0, 150)
      + `\nعلى: ${String(asg.text).slice(0, 60)}`
      + (secLabel ? ` (${secLabel})` : ''),
    url: '#/',
    tag: 'comment',
  });
  sendNow(ctx, key);
}
