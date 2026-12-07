-- Wave 2: persist Executive / Tenure / Recruitment / R&D / Postgrad / Teaching + KPI council signature

ALTER TABLE "kpi_periods"
  ADD COLUMN IF NOT EXISTS "councilSignature" TEXT,
  ADD COLUMN IF NOT EXISTS "councilSignedAt" TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS "executive_resolutions" (
  "id" UUID NOT NULL,
  "resolutionNumber" VARCHAR(100) NOT NULL,
  "signature" TEXT NOT NULL,
  "verificationUrl" VARCHAR(500) NOT NULL,
  "qrCodeDataUrl" TEXT,
  "document" JSONB NOT NULL,
  "meta" JSONB,
  "signedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "executive_resolutions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "executive_resolutions_resolutionNumber_key"
  ON "executive_resolutions"("resolutionNumber");
CREATE INDEX IF NOT EXISTS "executive_resolutions_signedAt_idx"
  ON "executive_resolutions"("signedAt");

CREATE TABLE IF NOT EXISTS "tenure_applications" (
  "id" VARCHAR(64) NOT NULL,
  "employeeId" UUID,
  "status" VARCHAR(50) NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tenure_applications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "tenure_applications_employeeId_idx" ON "tenure_applications"("employeeId");
CREATE INDEX IF NOT EXISTS "tenure_applications_status_idx" ON "tenure_applications"("status");
CREATE INDEX IF NOT EXISTS "tenure_applications_createdAt_idx" ON "tenure_applications"("createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tenure_applications_employeeId_fkey'
  ) THEN
    ALTER TABLE "tenure_applications"
      ADD CONSTRAINT "tenure_applications_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "recruitment_candidates" (
  "id" VARCHAR(64) NOT NULL,
  "status" VARCHAR(50) NOT NULL,
  "appointedEmployeeCode" VARCHAR(50),
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recruitment_candidates_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "recruitment_candidates_status_idx" ON "recruitment_candidates"("status");
CREATE INDEX IF NOT EXISTS "recruitment_candidates_appointedEmployeeCode_idx"
  ON "recruitment_candidates"("appointedEmployeeCode");
CREATE INDEX IF NOT EXISTS "recruitment_candidates_createdAt_idx" ON "recruitment_candidates"("createdAt");

CREATE TABLE IF NOT EXISTS "rd_projects" (
  "id" VARCHAR(64) NOT NULL,
  "status" VARCHAR(50) NOT NULL,
  "payoutStatus" VARCHAR(50) NOT NULL,
  "principalInvestigatorId" UUID,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rd_projects_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "rd_projects_status_idx" ON "rd_projects"("status");
CREATE INDEX IF NOT EXISTS "rd_projects_payoutStatus_idx" ON "rd_projects"("payoutStatus");
CREATE INDEX IF NOT EXISTS "rd_projects_principalInvestigatorId_idx" ON "rd_projects"("principalInvestigatorId");
CREATE INDEX IF NOT EXISTS "rd_projects_createdAt_idx" ON "rd_projects"("createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'rd_projects_principalInvestigatorId_fkey'
  ) THEN
    ALTER TABLE "rd_projects"
      ADD CONSTRAINT "rd_projects_principalInvestigatorId_fkey"
      FOREIGN KEY ("principalInvestigatorId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "postgrad_students" (
  "id" VARCHAR(64) NOT NULL,
  "employeeId" UUID,
  "status" VARCHAR(50) NOT NULL,
  "degreeLevel" VARCHAR(50) NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "postgrad_students_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "postgrad_students_employeeId_idx" ON "postgrad_students"("employeeId");
CREATE INDEX IF NOT EXISTS "postgrad_students_status_idx" ON "postgrad_students"("status");
CREATE INDEX IF NOT EXISTS "postgrad_students_degreeLevel_idx" ON "postgrad_students"("degreeLevel");
CREATE INDEX IF NOT EXISTS "postgrad_students_createdAt_idx" ON "postgrad_students"("createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'postgrad_students_employeeId_fkey'
  ) THEN
    ALTER TABLE "postgrad_students"
      ADD CONSTRAINT "postgrad_students_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "teaching_assignments" (
  "id" UUID NOT NULL,
  "employeeId" UUID NOT NULL,
  "academicYear" VARCHAR(20) NOT NULL,
  "source" VARCHAR(50) NOT NULL,
  "title" VARCHAR(255) NOT NULL DEFAULT '',
  "rawHours" DECIMAL(8,2) NOT NULL DEFAULT 0,
  "convertedHours" DECIMAL(8,2) NOT NULL DEFAULT 0,
  "payload" JSONB,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "teaching_assignments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "teaching_assignments_employeeId_academicYear_source_title_key"
  ON "teaching_assignments"("employeeId", "academicYear", "source", "title");
CREATE INDEX IF NOT EXISTS "teaching_assignments_employeeId_academicYear_idx"
  ON "teaching_assignments"("employeeId", "academicYear");
CREATE INDEX IF NOT EXISTS "teaching_assignments_source_idx" ON "teaching_assignments"("source");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'teaching_assignments_employeeId_fkey'
  ) THEN
    ALTER TABLE "teaching_assignments"
      ADD CONSTRAINT "teaching_assignments_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
