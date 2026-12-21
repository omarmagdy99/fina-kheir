-- لجنة الطلائع — محافظة القاهرة
-- =============================================================================
-- جداول مستقلة تمامًا جوه **نفس قاعدة البيانات** بتاعة Meeting May.
-- العزل بالبادئة `tl_` وبس — مفيش ولا مفتاح أجنبي بيعدّي الحدّ، ومفيش عمود
-- بيتزوّد على أي جدول قديم. يعني:
--
--   • أي شغل هنا **مستحيل** يكسر Meeting May.
--   • المستخدمون مستقلون (`tl_users` + `tl_sessions`) — اللي في اللجنتين
--     بياخد حسابين. ده اللي اتختار عن قصد: صلاحيات الطلائع مالهاش لازمة
--     في تطبيق المعلمين والعكس.
--   • الإعدادات مستقلة (`tl_settings`) — نقط الطلائع ليها قيمها هي.
--
-- الفرق الجوهري عن Meeting May: **التكليف ممكن يروح لقطاع مش لفرد.**
-- الاجتماع شهري وبنوده واحدة، لكن التكليف بيتسند إما لفرد وإما لقطاع،
-- وكل ناحية ليها نقطها ولوحة ترتيبها.
--
-- نفس قواعد `0001_init.sql`: التليفون TEXT، التواريخ TEXT بصيغة
-- yyyy-MM-dd، «نعم/لا» INTEGER 0/1، والفاضي NULL مش نص فاضي.
-- =============================================================================

PRAGMA foreign_keys = ON;

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_sectors — القطاعات
-- ───────────────────────────────────────────────────────────────────────────
-- القطاع كيان مكلَّف بحاله: بياخد تكليفات وبيجمّع نقط زي الفرد بالظبط،
-- بس **مابيحضرش** — الحضور للأفراد لوحدهم (جدول `tl_attendance`).
--
-- `order` للترتيب في القوايم والمناقلة بالأسهم (مفيش drag & drop في التطبيق).
-- الكلمة محجوزة في SQL فبتتكتب بين علامتين.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_sectors (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  code       TEXT UNIQUE,                           -- اختصار اختياري للعرض المضغوط
  "order"    INTEGER NOT NULL DEFAULT 1,
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tl_sectors_order ON tl_sectors("order");

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_users — الأفراد وحساباتهم وصلاحياتهم
-- ───────────────────────────────────────────────────────────────────────────
-- نسخة طبق الأصل من `users` بتاعة Meeting May — نفس السبع صلاحيات ونفس
-- منطق الباسورد المؤقت — زايد عمود واحد: `sector_id`.
--
-- `sector_id` **اختياري**: الفرد ممكن يكون تابع لقطاع وممكن يكون على مستوى
-- المحافظة (أمين اللجنة مثلًا). و `ON DELETE SET NULL` عشان حذف القطاع
-- مايحذفش ناسه — يفضّيهم بس.
--
-- ⚠️ إدارة القطاعات تحت `p_manage_users` — مفيش فلاج تامن. اللي بيضيف
--    أفراد هو نفسه اللي بيرتّب القطاعات.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_users (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  phone                  TEXT NOT NULL UNIQUE,     -- 11 رقم يبدأوا 01، مطبَّعين
  sector_id              TEXT REFERENCES tl_sectors(id) ON DELETE SET NULL,
  pass_hash              TEXT,                     -- NULL = المدير لسه ماحطّش باسورد
  salt                   TEXT,
  must_change_password   INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0,1)),
  verified_at            TEXT,
  active                 INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),

  p_view_minutes         INTEGER NOT NULL DEFAULT 0 CHECK (p_view_minutes IN (0,1)),
  p_view_all_assignments INTEGER NOT NULL DEFAULT 0 CHECK (p_view_all_assignments IN (0,1)),
  p_edit_minutes         INTEGER NOT NULL DEFAULT 0 CHECK (p_edit_minutes IN (0,1)),
  p_edit_assignments     INTEGER NOT NULL DEFAULT 0 CHECK (p_edit_assignments IN (0,1)),
  p_export               INTEGER NOT NULL DEFAULT 0 CHECK (p_export IN (0,1)),
  p_view_leaderboard     INTEGER NOT NULL DEFAULT 0 CHECK (p_view_leaderboard IN (0,1)),
  p_manage_users         INTEGER NOT NULL DEFAULT 0 CHECK (p_manage_users IN (0,1)),

  failed_attempts        INTEGER NOT NULL DEFAULT 0,
  locked_until           TEXT,                     -- NULL = مش مقفول
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tl_users_sector ON tl_users(sector_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_sessions — التوكن نفسه لا يُخزَّن أبدًا، الـ hash بتاعه بس
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES tl_users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen  TEXT
);
CREATE INDEX IF NOT EXISTS idx_tl_sessions_user ON tl_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_tl_sessions_exp  ON tl_sessions(expires_at);

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_meetings — الاجتماع الشهري
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_meetings (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  date       TEXT NOT NULL,                        -- yyyy-MM-dd
  status     TEXT NOT NULL DEFAULT 'مسودة' CHECK (status IN ('مسودة','منعقد','مغلق')),
  location   TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tl_meetings_date ON tl_meetings(date);

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_attendance — حضور الأفراد
-- ───────────────────────────────────────────────────────────────────────────
-- rank = 0 معناها «حاضر من غير ترتيب». اللي مش في الجدول = غايب.
-- الترتيب تنافسي (1،2،2،4) زي Meeting May بالظبط.
-- **القطاعات مالهاش حضور** — الحضور شخصي، والقطاع بياخد نقطه من التنفيذ بس.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_attendance (
  meeting_id TEXT NOT NULL REFERENCES tl_meetings(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES tl_users(id)    ON DELETE CASCADE,
  rank       INTEGER NOT NULL DEFAULT 0 CHECK (rank >= 0),
  PRIMARY KEY (meeting_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_tl_attendance_user ON tl_attendance(user_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_agenda_items — البنود
-- ───────────────────────────────────────────────────────────────────────────
-- `track` هو «الشق»: الاجتماع بيتقرا على جزئين — القطاعات الأول وبعدين
-- الأفراد. لكنه **مجرد تجميع للعرض**، مش كيان تاني: نفس الاجتماع ونفس
-- جدول البنود، والبند ممكن يفضل NULL يعني «مشترك» فيتعرض فوق الاتنين.
--
-- ⚠️ الشق **مابيحكمش** على المكلَّف: بند في شق القطاعات ممكن يطلع منه
--    تكليف على فرد والعكس. اللي بيحدد النقط هو `tl_assignments.assignee_kind`
--    لوحده، مش الشق.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_agenda_items (
  id         TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES tl_meetings(id) ON DELETE CASCADE,
  track      TEXT CHECK (track IN ('قطاعات','أفراد')),  -- NULL = مشترك
  "order"    INTEGER NOT NULL DEFAULT 1,
  title      TEXT NOT NULL,
  discussion TEXT,
  discussed  INTEGER NOT NULL DEFAULT 0 CHECK (discussed IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tl_items_meeting ON tl_agenda_items(meeting_id, "order");

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_assignments — التكليفات
-- ───────────────────────────────────────────────────────────────────────────
-- ده الجدول اللي فيه كل الفرق عن Meeting May.
--
-- `assignee_kind` بيقول التكليف راح لمين:
--     'فرد'    → `assignee_id` مليان و `sector_id` فاضي   → نقط في لوحة الأفراد
--     'قطاع'   → `sector_id` مليان و `assignee_id` فاضي   → نقط في لوحة القطاعات
--     'اسم حر' → الاتنين فاضيين، الاسم في `assignee_name` → **مفيش نقط**
--
-- والـ CHECK المركّب تحت هو اللي بيفرض ده من القاعدة، مش من الكود — يعني
-- مستحيل يتكتب صف راح لفرد وقطاع في نفس الوقت، ولا صف نوعه 'قطاع' من غير قطاع.
--
-- ⚠️ التكليف لأكتر من مكلَّف = **صف مستقل لكل واحد** بنفس النص والموعد،
--    زي Meeting May بالظبط. القاعدة دي بقت ألزم هنا: القطاع والفرد ليهم
--    لوحتان مختلفتان، فصف واحد بقائمة مكلَّفين كان هيخلّي النقط غير قابلة
--    للحساب أصلًا.
--
-- `item_id ON DELETE SET NULL` — حذف البند بيحوّل تكليفاته لتكليفات عامة
-- على الاجتماع، مابيحذفهاش. سلوك مقصود ومنقول كما هو.
--
-- `remind_every_days`: NULL = العام · 0 = سكوت · N = كل N يوم (زي 0002_push).
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_assignments (
  id                TEXT PRIMARY KEY,
  meeting_id        TEXT NOT NULL REFERENCES tl_meetings(id)     ON DELETE CASCADE,
  item_id           TEXT          REFERENCES tl_agenda_items(id) ON DELETE SET NULL,
  text              TEXT NOT NULL,
  assignee_kind     TEXT NOT NULL DEFAULT 'فرد' CHECK (assignee_kind IN ('فرد','قطاع','اسم حر')),
  assignee_id       TEXT          REFERENCES tl_users(id)   ON DELETE SET NULL,
  sector_id         TEXT          REFERENCES tl_sectors(id) ON DELETE SET NULL,
  assignee_name     TEXT NOT NULL,                -- اسم الفرد أو القطاع وقت الإسناد
  deadline          TEXT,                         -- yyyy-MM-dd أو NULL
  status            TEXT NOT NULL DEFAULT 'معلق' CHECK (status IN ('معلق','منفذ','ملغي')),
  done_at           TEXT,                         -- NULL = ما اتنفذش
  remind_every_days INTEGER,
  created_by        TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,

  CHECK (
    (assignee_kind = 'فرد'    AND assignee_id IS NOT NULL AND sector_id IS     NULL) OR
    (assignee_kind = 'قطاع'   AND assignee_id IS     NULL AND sector_id IS NOT NULL) OR
    (assignee_kind = 'اسم حر' AND assignee_id IS     NULL AND sector_id IS     NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_tl_asg_meeting  ON tl_assignments(meeting_id);
CREATE INDEX IF NOT EXISTS idx_tl_asg_assignee ON tl_assignments(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tl_asg_sector   ON tl_assignments(sector_id);
CREATE INDEX IF NOT EXISTS idx_tl_asg_item     ON tl_assignments(item_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_comments
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_comments (
  id            TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES tl_assignments(id) ON DELETE CASCADE,
  author_id     TEXT,
  author_name   TEXT NOT NULL,
  body          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tl_comments_asg ON tl_comments(assignment_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_push_subscriptions — اشتراكات Web Push
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_push_subscriptions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES tl_users(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  ua         TEXT,
  created_at TEXT NOT NULL,
  last_ok    TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_tl_push_user ON tl_push_subscriptions(user_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_notif_outbox — الصندوق الصادر
-- ───────────────────────────────────────────────────────────────────────────
-- `dedupe_key` فريد = الـ Cron يقدر يدق كل 5 دقايق من غير تكرار.
-- تكليف القطاع بيتبعت لكل أفراد القطاع، فالمفتاح بياخد الـ user_id كمان:
--     new:<assignment_id>:<user_id>
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_notif_outbox (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES tl_users(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL UNIQUE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  url        TEXT,
  tag        TEXT,
  created_at TEXT NOT NULL,
  send_after TEXT NOT NULL,
  sent_at    TEXT,
  attempts   INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_tl_outbox_pending
  ON tl_notif_outbox(sent_at, send_after);

-- ═══════════════════════════════════════════════════════════════════════════
-- tl_settings — إعدادات مستقلة عن Meeting May
-- ───────────────────────────────────────────────────────────────────────────
-- نفس مفاتيح النقط والإشعارات، **زايد تلاتة للقطاعات**. القطاع مابيحضرش
-- فمالوش مفاتيح حضور — تنفيذ بس.
--
-- القيم كلها INTEGER لأن عمود `value` معرَّف كده.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS tl_settings (
  key        TEXT PRIMARY KEY,
  value      INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

INSERT OR IGNORE INTO tl_settings (key, value, updated_at, updated_by) VALUES
  -- حضور الأفراد
  ('pts_attend_first',         3, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_attend_top',           2, '1970-01-01T00:00:00.000Z', 'setup'),
  ('attend_top_size',          3, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_attend_present',       1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_attend_absent',        0, '1970-01-01T00:00:00.000Z', 'setup'),
  -- تنفيذ تكليفات الأفراد
  ('pts_task_ontime',          2, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_task_late',            1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_task_missed',         -1, '1970-01-01T00:00:00.000Z', 'setup'),
  -- تنفيذ تكليفات القطاعات — لوحة ترتيب منفصلة
  ('pts_sector_task_ontime',   2, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_sector_task_late',     1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_sector_task_missed',  -1, '1970-01-01T00:00:00.000Z', 'setup'),
  -- الإشعارات
  ('notif_enabled',            1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_hour',               8, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_before_days',        3, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_every_days',         1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_overdue_every_days', 1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_on_new',             1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_on_due',             1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('notif_on_comment',         1, '1970-01-01T00:00:00.000Z', 'setup');
