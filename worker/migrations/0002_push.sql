-- Meeting May — إشعارات الويب (Web Push)
-- =============================================================================
-- الترحيل ده بيضيف تلات حاجات:
--
--   1. `push_subscriptions` — اشتراك لكل **جهاز** مش لكل مستخدم. المعلم
--      ممكن يكون فاتح التطبيق على موبايله ولابتوبه، وكل واحد ليه endpoint
--      مستقل عند Google/Apple/Mozilla. إلغاء الإشعارات من جهاز = حذف صفه.
--
--   2. `notif_outbox` — صندوق صادر. **مفيش تشفير ولا شبكة في مسار الطلب.**
--      عمليات الكتابة بتحطّ صف هنا وبس (INSERT واحد)، والـ Cron هو اللي
--      بيشفّر ويبعت. السبب: حد الـ 10ms CPU على خطة Workers المجانية —
--      تشفير Web Push لكل جهاز بياخد منها جزء كبير، والـ Cron عنده 30 ثانية.
--
--   3. `remind_every_days` على `assignments` — استثناء اختياري لتكليف واحد.
--      NULL = «امشي على الإعداد العام» (وده الوضع الافتراضي لكل التكليفات
--      القديمة، عشان كده العمود nullable من غير DEFAULT رقمي).
--
-- التشغيل:
--   npx wrangler d1 execute meeting-may --local  --file=./migrations/0002_push.sql
--   npx wrangler d1 execute meeting-may --remote --file=./migrations/0002_push.sql
-- =============================================================================

PRAGMA foreign_keys = ON;

-- ═══════════════════════════════════════════════════════════════════════════
-- push_subscriptions — اشتراك لكل جهاز
-- ───────────────────────────────────────────────────────────────────────────
-- `endpoint` هو المعرّف الحقيقي عند خدمة الدفع، وهو UNIQUE: نفس الجهاز لو
-- سجّل تاني بيحدّث صفه مش بيعمل صف جديد.
--
-- `p256dh` و `auth` مفتاحان بيطلعوا من المتصفح (base64url). من غيرهم مفيش
-- تشفير، ومن غير تشفير مفيش Web Push — البروتوكول مابيسمحش برسالة صريحة.
--
-- `fail_count` بيتزوّد مع كل فشل مؤقت. الفشل النهائي (404/410 = المتصفح
-- ألغى الاشتراك) بيحذف الصف على طول، مش بيزوّد العداد.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  ua         TEXT,                                  -- للعرض في «أجهزتي» بس
  created_at TEXT NOT NULL,
  last_ok    TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- notif_outbox — الصندوق الصادر
-- ───────────────────────────────────────────────────────────────────────────
-- `dedupe_key` هو قلب الجدول: UNIQUE عليه معناه إن الـ Cron يقدر يشتغل
-- كل 5 دقايق ويعيد نفس الكنس من غير ما المعلم ياخد نفس الإشعار 12 مرة.
-- المفاتيح المستعملة:
--     rem:<user_id>:<yyyy-MM-dd>   التذكير الدوري المجمَّع   (مرة في اليوم)
--     due:<assignment_id>           «النهارده الموعد»          (مرة واحدة أبدًا)
--     late:<assignment_id>          «الموعد فات»               (مرة واحدة أبدًا)
--     new:<assignment_id>           تكليف جديد اتسند لك        (مرة واحدة أبدًا)
--     cmt:<comment_id>              تعليق جديد على تكليفك      (مرة واحدة أبدًا)
--     test:<user_id>:<timestamp>    إشعار تجريبي
--
-- `sent_at` NULL = لسه في الطابور. الصفوف المبعوتة بتفضل فترة عشان الـ
-- dedupe يفضل شغّال، وبعدين الكنس بيمسح القديم.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS notif_outbox (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL UNIQUE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  url        TEXT,                                  -- هاش الشاشة، مثلًا '#/'
  tag        TEXT,                                  -- إشعارات بنفس الـ tag بتستبدل بعض
  created_at TEXT NOT NULL,
  send_after TEXT NOT NULL,                         -- ISO — مايتبعتش قبلها
  sent_at    TEXT,                                  -- NULL = في الطابور
  attempts   INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending
  ON notif_outbox(sent_at, send_after);

-- ═══════════════════════════════════════════════════════════════════════════
-- استثناء التكرار لكل تكليف
-- ───────────────────────────────────────────────────────────────────────────
-- NULL  = امشي على `notif_every_days` العام
-- 0     = التكليف ده مالوش تذكير دوري خالص
-- N > 0 = ذكّر كل N يوم
--
-- ⚠️ ALTER TABLE ADD COLUMN مافيهاش IF NOT EXISTS في SQLite. لو شغّلت
--    الملف ده مرتين هتشوف "duplicate column name: remind_every_days" —
--    ده خطأ آمن تمامًا، الترحيل خلص وباقي العبارات اتنفّذت. تجاهله.
-- ═══════════════════════════════════════════════════════════════════════════
ALTER TABLE assignments ADD COLUMN remind_every_days INTEGER;

-- ═══════════════════════════════════════════════════════════════════════════
-- إعدادات الإشعارات — نفس جدول `settings` بتاع النقط
-- ───────────────────────────────────────────────────────────────────────────
-- القيم كلها أعداد صحيحة عشان عمود `value` مُعرَّف INTEGER NOT NULL.
-- الشرح الكامل لكل مفتاح في NOTIF_SETTINGS في `src/users.js`.
-- ═══════════════════════════════════════════════════════════════════════════
INSERT OR IGNORE INTO settings (key, value, updated_at, updated_by) VALUES
  ('notif_enabled',            1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_hour',               8, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_before_days',        3, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_every_days',         1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_overdue_every_days', 1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_on_new',             1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_on_due',             1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_on_comment',         1, '1970-01-01T00:00:00.000Z', 'setup');
