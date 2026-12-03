-- Additive migration: Personal Attendance Punch by Campus IP + Geolocation
-- Backward-compatible with existing attendance_records history.
-- Includes idempotent RBAC permission backfill for existing databases.

-- ============================================================================
-- 1. ENUMS (Idempotent creation)
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AttendancePunchAction') THEN
    CREATE TYPE "AttendancePunchAction" AS ENUM ('IN', 'OUT');
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AttendancePunchOutcome') THEN
    CREATE TYPE "AttendancePunchOutcome" AS ENUM ('RECORDED', 'ALREADY_RECORDED');
  END IF;
END
$$;

-- ============================================================================
-- 2. TABLES (Additive)
-- ============================================================================

-- 37. attendance_sites
CREATE TABLE IF NOT EXISTS "attendance_sites" (
    "id" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "activePolicyVersionId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_sites_pkey" PRIMARY KEY ("id")
);

-- 38. attendance_policy_versions (Immutable policy snapshots)
CREATE TABLE IF NOT EXISTS "attendance_policy_versions" (
    "id" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radiusMeters" INTEGER NOT NULL,
    "allowedCidrs" TEXT[] NOT NULL,
    "maxAccuracyMeters" INTEGER NOT NULL DEFAULT 50,
    "maxLocationAgeSeconds" INTEGER NOT NULL DEFAULT 30,
    "maxClockSkewSeconds" INTEGER NOT NULL DEFAULT 60,
    "effectiveAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,
    "note" VARCHAR(500),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_policy_versions_pkey" PRIMARY KEY ("id")
);

-- 39. attendance_punch_events (Canonical IN/OUT punch events)
CREATE TABLE IF NOT EXISTS "attendance_punch_events" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "attendanceRecordId" UUID NOT NULL,
    "workDate" DATE NOT NULL,
    "action" "AttendancePunchAction" NOT NULL,
    "occurredAt" TIMESTAMPTZ NOT NULL,
    "siteId" UUID NOT NULL,
    "policyVersionId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_punch_events_pkey" PRIMARY KEY ("id")
);

-- 40. attendance_punch_evidence (1-1 sensitive IP + GPS evidence for retention cleanup)
CREATE TABLE IF NOT EXISTS "attendance_punch_evidence" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "normalizedClientIp" VARCHAR(45) NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracyMeters" DOUBLE PRECISION NOT NULL,
    "sampledAtClient" TIMESTAMPTZ NOT NULL,
    "distanceMeters" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purgedAt" TIMESTAMPTZ,

    CONSTRAINT "attendance_punch_evidence_pkey" PRIMARY KEY ("id")
);

-- 41. attendance_punch_requests (Idempotency receipts & exact replay cache)
CREATE TABLE IF NOT EXISTS "attendance_punch_requests" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "action" "AttendancePunchAction" NOT NULL,
    "canonicalPayloadHash" VARCHAR(64) NOT NULL,
    "eventId" UUID,
    "attendanceRecordId" UUID,
    "outcome" "AttendancePunchOutcome" NOT NULL,
    "source" VARCHAR(100) NOT NULL DEFAULT 'WEB_IP_GEO',
    "responseJson" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_punch_requests_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- 3. INDEXES & UNIQUE CONSTRAINTS
-- ============================================================================

-- attendance_sites
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_sites_code_key" ON "attendance_sites"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_sites_activePolicyVersionId_key" ON "attendance_sites"("activePolicyVersionId");
CREATE INDEX IF NOT EXISTS "attendance_sites_isActive_idx" ON "attendance_sites"("isActive");

-- attendance_policy_versions
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_policy_versions_siteId_version_key" ON "attendance_policy_versions"("siteId", "version");
CREATE INDEX IF NOT EXISTS "attendance_policy_versions_siteId_effectiveAt_idx" ON "attendance_policy_versions"("siteId", "effectiveAt");
CREATE INDEX IF NOT EXISTS "attendance_policy_versions_createdById_idx" ON "attendance_policy_versions"("createdById");

-- attendance_punch_events
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_punch_events_attendanceRecordId_action_key" ON "attendance_punch_events"("attendanceRecordId", "action");
CREATE INDEX IF NOT EXISTS "attendance_punch_events_employeeId_workDate_idx" ON "attendance_punch_events"("employeeId", "workDate");
CREATE INDEX IF NOT EXISTS "attendance_punch_events_siteId_idx" ON "attendance_punch_events"("siteId");
CREATE INDEX IF NOT EXISTS "attendance_punch_events_policyVersionId_idx" ON "attendance_punch_events"("policyVersionId");
CREATE INDEX IF NOT EXISTS "attendance_punch_events_occurredAt_idx" ON "attendance_punch_events"("occurredAt");

-- attendance_punch_evidence
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_punch_evidence_eventId_key" ON "attendance_punch_evidence"("eventId");
CREATE INDEX IF NOT EXISTS "attendance_punch_evidence_createdAt_idx" ON "attendance_punch_evidence"("createdAt");
CREATE INDEX IF NOT EXISTS "attendance_punch_evidence_purgedAt_idx" ON "attendance_punch_evidence"("purgedAt");

-- attendance_punch_requests
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_punch_requests_employeeId_idempotencyKey_key" ON "attendance_punch_requests"("employeeId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "attendance_punch_requests_employeeId_createdAt_idx" ON "attendance_punch_requests"("employeeId", "createdAt");
CREATE INDEX IF NOT EXISTS "attendance_punch_requests_eventId_idx" ON "attendance_punch_requests"("eventId");
CREATE INDEX IF NOT EXISTS "attendance_punch_requests_attendanceRecordId_idx" ON "attendance_punch_requests"("attendanceRecordId");

-- ============================================================================
-- 4. FOREIGN KEYS (Idempotent)
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_sites_activePolicyVersionId_fkey') THEN
    ALTER TABLE "attendance_sites"
      ADD CONSTRAINT "attendance_sites_activePolicyVersionId_fkey"
      FOREIGN KEY ("activePolicyVersionId") REFERENCES "attendance_policy_versions"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_policy_versions_siteId_fkey') THEN
    ALTER TABLE "attendance_policy_versions"
      ADD CONSTRAINT "attendance_policy_versions_siteId_fkey"
      FOREIGN KEY ("siteId") REFERENCES "attendance_sites"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_policy_versions_createdById_fkey') THEN
    ALTER TABLE "attendance_policy_versions"
      ADD CONSTRAINT "attendance_policy_versions_createdById_fkey"
      FOREIGN KEY ("createdById") REFERENCES "users"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_punch_events_employeeId_fkey') THEN
    ALTER TABLE "attendance_punch_events"
      ADD CONSTRAINT "attendance_punch_events_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_punch_events_attendanceRecordId_fkey') THEN
    ALTER TABLE "attendance_punch_events"
      ADD CONSTRAINT "attendance_punch_events_attendanceRecordId_fkey"
      FOREIGN KEY ("attendanceRecordId") REFERENCES "attendance_records"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_punch_events_siteId_fkey') THEN
    ALTER TABLE "attendance_punch_events"
      ADD CONSTRAINT "attendance_punch_events_siteId_fkey"
      FOREIGN KEY ("siteId") REFERENCES "attendance_sites"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_punch_events_policyVersionId_fkey') THEN
    ALTER TABLE "attendance_punch_events"
      ADD CONSTRAINT "attendance_punch_events_policyVersionId_fkey"
      FOREIGN KEY ("policyVersionId") REFERENCES "attendance_policy_versions"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_punch_evidence_eventId_fkey') THEN
    ALTER TABLE "attendance_punch_evidence"
      ADD CONSTRAINT "attendance_punch_evidence_eventId_fkey"
      FOREIGN KEY ("eventId") REFERENCES "attendance_punch_events"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_punch_requests_employeeId_fkey') THEN
    ALTER TABLE "attendance_punch_requests"
      ADD CONSTRAINT "attendance_punch_requests_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_punch_requests_eventId_fkey') THEN
    ALTER TABLE "attendance_punch_requests"
      ADD CONSTRAINT "attendance_punch_requests_eventId_fkey"
      FOREIGN KEY ("eventId") REFERENCES "attendance_punch_events"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_punch_requests_attendanceRecordId_fkey') THEN
    ALTER TABLE "attendance_punch_requests"
      ADD CONSTRAINT "attendance_punch_requests_attendanceRecordId_fkey"
      FOREIGN KEY ("attendanceRecordId") REFERENCES "attendance_records"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END
$$;

-- ============================================================================
-- 5. IDEMPOTENT RBAC PERMISSION BACKFILL FOR EXISTING DATABASES
-- ============================================================================

INSERT INTO "permissions" ("id", "code", "module", "action", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'attendance:punch_own', 'ATTENDANCE', 'CREATE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'attendance:manage_policy', 'ATTENDANCE', 'MANAGE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'attendance:view_evidence', 'ATTENDANCE', 'READ', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Grant attendance:punch_own to every role that already has attendance:view_own
INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT DISTINCT rp."roleId", p_new."id"
FROM "role_permissions" rp
INNER JOIN "permissions" p_old ON p_old."id" = rp."permissionId"
CROSS JOIN "permissions" p_new
WHERE p_old."code" = 'attendance:view_own'
  AND p_new."code" = 'attendance:punch_own'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Grant attendance:manage_policy to HR/admin roles (ROLE_SYSADMIN, ROLE_HR_OFFICER, or roles with attendance:import_raw)
INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT DISTINCT r."id", p_new."id"
FROM "roles" r
CROSS JOIN "permissions" p_new
LEFT JOIN "role_permissions" rp ON rp."roleId" = r."id"
LEFT JOIN "permissions" p_existing ON p_existing."id" = rp."permissionId"
WHERE p_new."code" = 'attendance:manage_policy'
  AND (
    r."code" IN ('ROLE_SYSADMIN', 'ROLE_HR_OFFICER')
    OR p_existing."code" = 'attendance:import_raw'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Grant attendance:view_evidence to HR/admin/rector/unit-manager roles (or any role with attendance:view_unit)
INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT DISTINCT r."id", p_new."id"
FROM "roles" r
CROSS JOIN "permissions" p_new
LEFT JOIN "role_permissions" rp ON rp."roleId" = r."id"
LEFT JOIN "permissions" p_existing ON p_existing."id" = rp."permissionId"
WHERE p_new."code" = 'attendance:view_evidence'
  AND (
    r."code" IN ('ROLE_SYSADMIN', 'ROLE_HR_OFFICER', 'ROLE_RECTOR', 'ROLE_UNIT_HEAD')
    OR p_existing."code" = 'attendance:view_unit'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
