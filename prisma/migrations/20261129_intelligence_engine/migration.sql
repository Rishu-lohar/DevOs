-- AddIntelligenceFields: Task timing + ForecastSnapshot table
-- Migration: 20261129_intelligence_engine
-- ADDITIVE ONLY — no columns dropped, no data deleted

-- Task timing fields for calibration
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "startedAt" TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3);

-- Forecast snapshot table for historical tracking
CREATE TABLE IF NOT EXISTS "ForecastSnapshot" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "p50" TIMESTAMP(3),
  "p80" TIMESTAMP(3),
  "p90" TIMESTAMP(3),
  "onTimeProb" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "readiness" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "details" JSONB,
  CONSTRAINT "ForecastSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ForecastSnapshot_projectId_createdAt_idx"
  ON "ForecastSnapshot"("projectId", "createdAt");

ALTER TABLE "ForecastSnapshot"
  ADD CONSTRAINT "ForecastSnapshot_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE;

