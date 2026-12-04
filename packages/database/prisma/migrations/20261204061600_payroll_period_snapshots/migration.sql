CREATE TABLE IF NOT EXISTS "payroll_periods" (
  "month" INTEGER NOT NULL,
  "year" INTEGER NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
  "revision" INTEGER NOT NULL DEFAULT 0,
  "snapshot" JSONB,
  "updatedAt" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "payroll_periods_pkey" PRIMARY KEY ("month", "year")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"payroll_periods"'::regclass AND conname = 'payroll_periods_month_check') THEN
    ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_month_check" CHECK ("month" BETWEEN 1 AND 12);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"payroll_periods"'::regclass AND conname = 'payroll_periods_year_check') THEN
    ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_year_check" CHECK ("year" BETWEEN 2000 AND 2100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"payroll_periods"'::regclass AND conname = 'payroll_periods_status_check') THEN
    ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_status_check"
      CHECK ("status" IN ('DRAFT', 'CALCULATED', 'SUBMITTED', 'APPROVED', 'LOCKED', 'PAID'));
  END IF;
END $$;
