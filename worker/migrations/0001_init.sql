-- Meeting May — هيكل D1
-- =============================================================================
-- ترجمة التبويبات السبعة لجداول بأنواع حقيقية. الفروق المقصودة عن الشيت:
--
--   • التليفون TEXT — الشيت كان بيحوّله رقم وياكل الصفر البادئ.
--   • التواريخ TEXT بصيغة yyyy-MM-dd — الشيت كان بيحوّلها كائن Date،
--     و String(cell) كانت بتطلع «Sat Aug 01 2026…» فالمقارنة تنعكس.
--   • «نعم/لا» بقت INTEGER 0/1.
--   • الفاضي بقى NULL — يعني «مافيش قيمة»، مش نص فاضي ولا صفر.
--   • attendees_json اتفكّك لجدول attendance بقيد UNIQUE(meeting_id,user_id).
--
-- والقيود من القاعدة مش من الكود: UNIQUE على التليفون، و ON DELETE CASCADE
-- بدل حلقات الحذف اللي ممكن تنسى جدول.
-- =============================================================================

PRAGMA foreign_keys = ON;

-- ═══════════════════════════════════════════════════════════════════════════
-- users — المعلمون وحساباتهم وصلاحياتهم
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS users (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  phone                  TEXT NOT NULL UNIQUE,     -- 11 رقم يبدأوا 01، مطبَّعين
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

-- ═══════════════════════════════════════════════════════════════════════════
-- meetings
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS meetings (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  date       TEXT NOT NULL,                        -- yyyy-MM-dd
  status     TEXT NOT NULL DEFAULT 'مسودة' CHECK (status IN ('مسودة','منعقد','مغلق')),
  location   TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meetings_date ON meetings(date);

-- ═══════════════════════════════════════════════════════════════════════════
-- attendance — كان عمود attendees_json
-- rank = 0 معناها «حاضر من غير ترتيب». اللي مش في الجدول = غايب.
-- الـ UNIQUE هو اللي بيمنع التكرار، بدل حلقة seen[] اللي كانت في الكود.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS attendance (
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  rank       INTEGER NOT NULL DEFAULT 0 CHECK (rank >= 0),
  PRIMARY KEY (meeting_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_attendance_user ON attendance(user_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- agenda_items
-- "order" بين علامتين لأنها كلمة محجوزة في SQL
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS agenda_items (
  id         TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  "order"    INTEGER NOT NULL DEFAULT 1,
  title      TEXT NOT NULL,
  discussion TEXT,
  discussed  INTEGER NOT NULL DEFAULT 0 CHECK (discussed IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_meeting ON agenda_items(meeting_id, "order");

-- ═══════════════════════════════════════════════════════════════════════════
-- assignments
-- item_id ON DELETE SET NULL — ده **سلوك مقصود**: حذف البند بيحوّل تكليفاته
-- لتكليفات عامة على الاجتماع، مابيحذفهاش.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS assignments (
  id            TEXT PRIMARY KEY,
  meeting_id    TEXT NOT NULL REFERENCES meetings(id)     ON DELETE CASCADE,
  item_id       TEXT          REFERENCES agenda_items(id) ON DELETE SET NULL,
  text          TEXT NOT NULL,
  assignee_type TEXT NOT NULL DEFAULT 'معلم' CHECK (assignee_type IN ('معلم','اسم حر')),
  assignee_id   TEXT,                                     -- NULL للاسم الحر
  assignee_name TEXT NOT NULL,
  deadline      TEXT,                                     -- yyyy-MM-dd أو NULL
  status        TEXT NOT NULL DEFAULT 'معلق' CHECK (status IN ('معلق','منفذ','ملغي')),
  done_at       TEXT,                                     -- NULL = ما اتنفذش
  created_by    TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asg_meeting  ON assignments(meeting_id);
CREATE INDEX IF NOT EXISTS idx_asg_assignee ON assignments(assignee_id);
CREATE INDEX IF NOT EXISTS idx_asg_item     ON assignments(item_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- comments
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS comments (
  id            TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  author_id     TEXT,
  author_name   TEXT NOT NULL,
  body          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_asg ON comments(assignment_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- sessions — التوكن نفسه لا يُخزَّن أبدًا، الـ hash بتاعه بس
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen  TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp  ON sessions(expires_at);

-- ═══════════════════════════════════════════════════════════════════════════
-- settings — إعدادات النقط
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

-- القيم الافتراضية — نفس DEFAULT_SETTINGS في 00-setup.gs
INSERT OR IGNORE INTO settings (key, value, updated_at, updated_by) VALUES
  ('pts_attend_first',    3, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_attend_top',      2, '1970-01-01T00:00:00.000Z', 'setup'),
  ('attend_top_size',     3, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_attend_present',  1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_attend_absent',   0, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_task_ontime',     2, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_task_late',       1, '1970-01-01T00:00:00.000Z', 'setup'),
  ('pts_task_missed',    -1, '1970-01-01T00:00:00.000Z', 'setup');
