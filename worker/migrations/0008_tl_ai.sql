-- المساعد الذكي — حد الاستخدام لأفراد لجنة الطلائع
-- =============================================================================
-- جدول مستقل لحساب حد الاستخدام اليومي للمساعد الذكي لكل مستخدم في لجنة الطلائع.
-- معزول بالبادئة tl_ ومربوط بمستخدمي الطلائع (tl_users) بدلاً من users،
-- لحماية كوتا النماذج وتفادي كسر المفتاح الأجنبي مع الحفاظ على عزل البيانات.
--
-- للتطبيق:
--   npx wrangler d1 execute meeting-talae3 --local --file=./migrations/0008_tl_ai.sql
--   npx wrangler d1 execute meeting-talae3 --remote --file=./migrations/0008_tl_ai.sql
-- =============================================================================

CREATE TABLE IF NOT EXISTS tl_ai_usage (
  user_id TEXT NOT NULL REFERENCES tl_users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
