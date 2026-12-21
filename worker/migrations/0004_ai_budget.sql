-- Meeting May — ميزانية Workers AI
-- =============================================================================
-- الحساب على خطة Workers المدفوعة، يعني أي استهلاك فوق الـ 10,000 neuron
-- المجانية في اليوم **بيتحاسب عليه**. الجدول ده بيعدّ استهلاك المساعد عشان
-- الكود يبطّل يستعمل Workers AI قبل ما يوصل للحد (WORKERS_AI_DAILY_NEURONS).
--
-- `day` بتوقيت **UTC** مش القاهرة — Cloudflare بتصفّر الحد الساعة 00:00 UTC.
-- `provider` موجود عشان لو اتضاف مزوّد تاني بحد مدفوع يتعدّ هنا برضه.
--
-- التشغيل:
--   npx wrangler d1 execute meeting-may --local  --file=./migrations/0004_ai_budget.sql
--   npx wrangler d1 execute meeting-may --remote --file=./migrations/0004_ai_budget.sql
-- =============================================================================

CREATE TABLE IF NOT EXISTS ai_budget (
  provider TEXT NOT NULL,
  day      TEXT NOT NULL,
  units    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, day)
);
