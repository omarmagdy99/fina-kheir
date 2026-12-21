-- الميزانية لـ Workers AI على مستوى الحساب كله
-- npx wrangler d1 migrations apply mm-db --local
-- npx wrangler d1 migrations apply mm-db --remote

CREATE TABLE IF NOT EXISTS ai_account_usage (
  day TEXT PRIMARY KEY,        -- UTC
  neurons INTEGER NOT NULL DEFAULT 0,   -- الحساب كله وقت آخر قراءة
  our_units INTEGER NOT NULL DEFAULT 0, -- رصيدنا إحنا وقت نفس القراءة
  fetched_at TEXT NOT NULL              -- ISO
);
