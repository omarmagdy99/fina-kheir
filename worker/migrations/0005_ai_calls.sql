-- Migration 0005: AI provider calls tracking
-- wrangler d1 execute mm-prod --remote --file=./migrations/0005_ai_calls.sql
-- wrangler d1 execute mm-dev --local --file=./migrations/0005_ai_calls.sql

CREATE TABLE IF NOT EXISTS ai_calls (
  day TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider, model)
);
