-- المساعد الذكي — حد الاستخدام
-- =============================================================================
-- لحماية كوتا Gemini API. الحد بيتحسب بالطلب، لكل مستخدم في اليوم.
--
-- للتطبيق:
--   npx wrangler d1 execute meeting-may --local --file=./migrations/0003_ai.sql
--   npx wrangler d1 execute meeting-may --remote --file=./migrations/0003_ai.sql
-- =============================================================================

CREATE TABLE IF NOT EXISTS ai_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
