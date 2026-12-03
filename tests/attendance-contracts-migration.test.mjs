import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ATTENDANCE_ERROR_CODES,
  AttendanceErrorCodeEnum,
  AttendancePunchRequestSchema,
  AttendancePunchResponseDtoSchema,
  AttendancePunchStatusDtoSchema,
  AttendanceRecordEvidenceDtoSchema,
  CreateAttendanceSiteSchema,
  UpdateAttendanceSitePolicySchema,
} from "@bahau/contracts";
import {
  DEFAULT_ATTENDANCE_POLICY_THRESHOLDS,
  DEV_ATTENDANCE_SITE_FIXTURES,
} from "@bahau/database";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

async function runTests() {
  console.log("================================================================================");
  console.log("  BAHAU Contract, Fixture & Additive Migration Verification Suite");
  console.log("================================================================================");

  // --------------------------------------------------------------------------
  // TC-CON-01: Strict POST /attendance/punch request schema
  // --------------------------------------------------------------------------
  console.log("\n-> TC-CON-01: Strict AttendancePunchRequestSchema validation...");

  const validPayload = {
    action: "IN",
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
    location: {
      latitude: 16.0,
      longitude: 108.0,
      accuracyMeters: 20,
      sampledAt: "2026-12-03T01:00:00.000Z",
    },
  };

  assert.strictEqual(AttendancePunchRequestSchema.safeParse(validPayload).success, true);
  assert.strictEqual(
    AttendancePunchRequestSchema.safeParse({
      ...validPayload,
      action: "OUT",
      location: { ...validPayload.location, sampledAt: "2026-12-03T08:00:00+07:00" },
    }).success,
    true,
    "ISO 8601 with +07:00 timezone offset must be accepted"
  );

  // Strict rejection of spoofable fields (acceptance item #2)
  const forbiddenRootExtras = [
    { employeeId: "22222222-2222-4222-8222-222222222222" },
    { occurredAt: "2026-12-03T01:00:00.000Z" },
    { timestamp: "2026-12-03T01:00:00.000Z" },
    { clientIp: "203.0.113.10" },
    { siteId: "33333333-3333-4333-8333-333333333333" },
    { workDate: "2026-12-03" },
  ];

  for (const extra of forbiddenRootExtras) {
    const res = AttendancePunchRequestSchema.safeParse({ ...validPayload, ...extra });
    assert.strictEqual(
      res.success,
      false,
      `Strict punch schema must reject root extra field: ${Object.keys(extra).join(",")}`
    );
  }

  // Strict rejection of extra fields inside location
  const extraLocRes = AttendancePunchRequestSchema.safeParse({
    ...validPayload,
    location: { ...validPayload.location, clientIp: "203.0.113.10" },
  });
  assert.strictEqual(extraLocRes.success, false, "Strict location schema must reject unknown fields");

  // Invalid coordinates / accuracy / sampledAt / idempotencyKey
  const invalidCases = [
    ["NaN latitude", { ...validPayload, location: { ...validPayload.location, latitude: Number.NaN } }],
    ["Infinity latitude", { ...validPayload, location: { ...validPayload.location, latitude: Number.POSITIVE_INFINITY } }],
    ["-Infinity longitude", { ...validPayload, location: { ...validPayload.location, longitude: Number.NEGATIVE_INFINITY } }],
    ["latitude > 90", { ...validPayload, location: { ...validPayload.location, latitude: 90.0001 } }],
    ["latitude < -90", { ...validPayload, location: { ...validPayload.location, latitude: -90.0001 } }],
    ["longitude > 180", { ...validPayload, location: { ...validPayload.location, longitude: 180.0001 } }],
    ["longitude < -180", { ...validPayload, location: { ...validPayload.location, longitude: -180.0001 } }],
    ["zero accuracy", { ...validPayload, location: { ...validPayload.location, accuracyMeters: 0 } }],
    ["negative accuracy", { ...validPayload, location: { ...validPayload.location, accuracyMeters: -5 } }],
    ["NaN accuracy", { ...validPayload, location: { ...validPayload.location, accuracyMeters: Number.NaN } }],
    ["Infinity accuracy", { ...validPayload, location: { ...validPayload.location, accuracyMeters: Number.POSITIVE_INFINITY } }],
    ["naive sampledAt (no timezone)", { ...validPayload, location: { ...validPayload.location, sampledAt: "2026-12-03T08:00:00" } }],
    ["garbage sampledAt", { ...validPayload, location: { ...validPayload.location, sampledAt: "not-a-date" } }],
    ["non-UUID idempotencyKey", { ...validPayload, idempotencyKey: "not-a-uuid" }],
    ["invalid action", { ...validPayload, action: "RESET" }],
  ];

  for (const [label, payload] of invalidCases) {
    const parsed = AttendancePunchRequestSchema.safeParse(payload);
    assert.strictEqual(parsed.success, false, `Schema must reject: ${label}`);
  }

  // Boundary coordinates [-90, 90] and [-180, 180] are valid at schema level
  assert.strictEqual(
    AttendancePunchRequestSchema.safeParse({
      ...validPayload,
      location: { ...validPayload.location, latitude: -90, longitude: -180, accuracyMeters: 0.1 },
    }).success,
    true
  );
  assert.strictEqual(
    AttendancePunchRequestSchema.safeParse({
      ...validPayload,
      location: { ...validPayload.location, latitude: 90, longitude: 180, accuracyMeters: 0.1 },
    }).success,
    true
  );
  console.log("   ✓ Strict punch request schema verified (rejects spoofed fields, NaN/Inf, out-of-range, bad timestamps)");

  // --------------------------------------------------------------------------
  // TC-CON-02: Site & Policy schemas (Create + Optimistic Concurrency Update)
  // --------------------------------------------------------------------------
  console.log("\n-> TC-CON-02: CreateAttendanceSiteSchema & UpdateAttendanceSitePolicySchema...");

  const validSiteCreate = CreateAttendanceSiteSchema.safeParse({
    code: "TEST_SITE_C",
    name: "Cơ sở thử nghiệm C",
    latitude: 16.03,
    longitude: 108.22,
    radiusMeters: 120,
    allowedCidrs: ["203.0.113.0/24"],
  });
  assert.strictEqual(validSiteCreate.success, true);
  assert.strictEqual(validSiteCreate.data.maxAccuracyMeters, 50);
  assert.strictEqual(validSiteCreate.data.maxLocationAgeSeconds, 30);
  assert.strictEqual(validSiteCreate.data.maxClockSkewSeconds, 60);

  // Update policy requires positive integer expectedVersion
  assert.strictEqual(
    UpdateAttendanceSitePolicySchema.safeParse({
      latitude: 16.03,
      longitude: 108.22,
      radiusMeters: 120,
      allowedCidrs: ["203.0.113.0/24"],
    }).success,
    false,
    "UpdateAttendanceSitePolicySchema must require expectedVersion"
  );
  assert.strictEqual(
    UpdateAttendanceSitePolicySchema.safeParse({
      expectedVersion: 0,
      latitude: 16.03,
      longitude: 108.22,
      radiusMeters: 120,
      allowedCidrs: ["203.0.113.0/24"],
    }).success,
    false,
    "expectedVersion=0 must be rejected"
  );
  assert.strictEqual(
    UpdateAttendanceSitePolicySchema.safeParse({
      expectedVersion: 1,
      latitude: 16.03,
      longitude: 108.22,
      radiusMeters: 120,
      allowedCidrs: ["203.0.113.0/24"],
    }).success,
    true
  );
  console.log("   ✓ Site & policy schemas verified including defaults and expectedVersion requirement");

  // --------------------------------------------------------------------------
  // TC-CON-03: Required stable error codes & response DTO contracts
  // --------------------------------------------------------------------------
  console.log("\n-> TC-CON-03: Required stable error codes & response DTOs...");

  const requiredErrorCodes = [
    "UNAUTHENTICATED",
    "FORBIDDEN",
    "NETWORK_NOT_ALLOWED",
    "LOCATION_OUTSIDE_SITE",
    "LOCATION_TOO_INACCURATE",
    "LOCATION_STALE",
    "LOCATION_TIME_INVALID",
    "PERIOD_LOCKED",
    "NO_CHECKIN_RECORD",
    "IDEMPOTENCY_CONFLICT",
    "POLICY_VERSION_CONFLICT",
    "RATE_LIMIT_EXCEEDED",
    "ATTENDANCE_POLICY_UNAVAILABLE",
    "DATABASE_UNAVAILABLE",
    "ENDPOINT_RETIRED",
  ];

  for (const code of requiredErrorCodes) {
    assert.strictEqual(ATTENDANCE_ERROR_CODES[code], code, `Missing error code constant: ${code}`);
    assert.strictEqual(AttendanceErrorCodeEnum.safeParse(code).success, true, `Enum missing: ${code}`);
  }

  // Verify response DTO contract matches agent-handoff.md §5
  const samplePunchResp = {
    receiptId: "11111111-1111-4111-8111-111111111111",
    eventId: "22222222-2222-4222-8222-222222222222",
    recordId: "33333333-3333-4333-8333-333333333333",
    action: "IN",
    occurredAt: "2026-12-03T00:55:00.000Z",
    workDate: "2026-12-03",
    siteId: "44444444-4444-4444-8444-444444444444",
    siteName: "Cơ sở thử nghiệm A",
    checkInTime: "2026-12-03T00:55:00.000Z",
    checkOutTime: null,
    status: "PRESENT",
    outcome: "RECORDED",
  };
  assert.strictEqual(AttendancePunchResponseDtoSchema.safeParse(samplePunchResp).success, true);

  const sampleStatusResp = {
    serverTime: "2026-12-03T00:55:00.000Z",
    timezone: "Asia/Ho_Chi_Minh",
    workDate: "2026-12-03",
    recordId: null,
    checkInTime: null,
    checkOutTime: null,
    status: null,
    periodLocked: false,
    availability: { canCheckIn: true, canCheckOut: false, nextAction: "IN" },
    reasonCode: "READY_CHECK_IN",
  };
  assert.strictEqual(AttendancePunchStatusDtoSchema.safeParse(sampleStatusResp).success, true);

  const sampleEvidenceResp = {
    recordId: "33333333-3333-4333-8333-333333333333",
    employeeId: "55555555-5555-4555-8555-555555555555",
    workDate: "2026-12-03",
    status: "PRESENT",
    checkInTime: "2026-12-03T00:55:00.000Z",
    checkOutTime: null,
    deviceSource: "WEB_IP_GEO",
    isLegacySource: false,
    events: [
      {
        eventId: "22222222-2222-4222-8222-222222222222",
        action: "IN",
        occurredAt: "2026-12-03T00:55:00.000Z",
        siteId: "44444444-4444-4444-8444-444444444444",
        siteCode: "TEST_SITE_A",
        siteName: "Cơ sở thử nghiệm A",
        policyVersionId: "66666666-6666-4666-8666-666666666666",
        policyVersion: 1,
        evidencePurged: false,
        evidence: {
          normalizedClientIp: "203.0.113.10",
          latitude: 16.0,
          longitude: 108.0,
          accuracyMeters: 15,
          sampledAtClient: "2026-12-03T00:54:55.000Z",
          distanceMeters: 0,
          capturedAt: "2026-12-03T00:55:00.000Z",
        },
      },
    ],
  };
  assert.strictEqual(AttendanceRecordEvidenceDtoSchema.safeParse(sampleEvidenceResp).success, true);
  console.log("   ✓ All 15 required error codes and punch/status/evidence response DTOs verified");

  // --------------------------------------------------------------------------
  // TC-CON-04: Dev fixtures safety (RFC 5737 / RFC 3849 / loopback only)
  // --------------------------------------------------------------------------
  console.log("\n-> TC-CON-04: Synthetic fixture hygiene & pilot default thresholds...");

  assert.strictEqual(DEFAULT_ATTENDANCE_POLICY_THRESHOLDS.maxAccuracyMeters, 50);
  assert.strictEqual(DEFAULT_ATTENDANCE_POLICY_THRESHOLDS.maxLocationAgeSeconds, 30);
  assert.ok(DEV_ATTENDANCE_SITE_FIXTURES.length >= 2, "Must provide at least 2 fixture sites for cross-site testing");

  const safeCidrPrefixes = ["127.", "::1", "192.0.2.", "198.51.100.", "203.0.113.", "2001:db8:"];
  for (const fixture of DEV_ATTENDANCE_SITE_FIXTURES) {
    assert.ok(fixture.code.startsWith("TEST_"), `Fixture code must be clearly test-only: ${fixture.code}`);
    for (const cidr of fixture.allowedCidrs) {
      assert.ok(
        safeCidrPrefixes.some((p) => cidr.toLowerCase().startsWith(p)),
        `Fixture CIDR must use RFC 5737/3849 or loopback only (never real campus public IP): ${cidr}`
      );
    }
  }
  console.log("   ✓ Dev fixtures use only RFC 5737/3849/loopback CIDRs and recommended pilot defaults");

  // --------------------------------------------------------------------------
  // TC-CON-05: Static audit of additive migration SQL & idempotent RBAC backfill
  // --------------------------------------------------------------------------
  console.log("\n-> TC-CON-05: Additive SQL migration & idempotent RBAC backfill check...");

  const migrationPath = path.join(
    REPO_ROOT,
    "packages/database/prisma/migrations/20261203090000_attendance_ip_location_policy/migration.sql"
  );
  assert.ok(fs.existsSync(migrationPath), "Migration SQL must exist");
  const sql = fs.readFileSync(migrationPath, "utf8");

  // Must be strictly additive (no DROP TABLE / DROP COLUMN / TRUNCATE on existing attendance_records)
  assert.ok(!/\bDROP\s+TABLE\b/i.test(sql), "Migration must be additive (no DROP TABLE)");
  assert.ok(!/\bDROP\s+COLUMN\b/i.test(sql), "Migration must be additive (no DROP COLUMN)");
  assert.ok(!/\bTRUNCATE\b/i.test(sql), "Migration must not truncate existing tables");
  assert.ok(!/\bALTER\s+TABLE\s+"attendance_records"\b/i.test(sql), "Existing attendance_records must remain untouched");

  // Required additive tables & unique constraints
  const requiredSqlFragments = [
    'CREATE TABLE IF NOT EXISTS "attendance_sites"',
    'CREATE TABLE IF NOT EXISTS "attendance_policy_versions"',
    'CREATE TABLE IF NOT EXISTS "attendance_punch_events"',
    'CREATE TABLE IF NOT EXISTS "attendance_punch_evidence"',
    'CREATE TABLE IF NOT EXISTS "attendance_punch_requests"',
    '"attendance_policy_versions_siteId_version_key"',
    '"attendance_punch_events_attendanceRecordId_action_key"',
    '"attendance_punch_evidence_eventId_key"',
    '"attendance_punch_requests_employeeId_idempotencyKey_key"',
    "'attendance:punch_own'",
    "'attendance:manage_policy'",
    "'attendance:view_evidence'",
    'ON CONFLICT ("code") DO NOTHING',
    'ON CONFLICT ("roleId", "permissionId") DO NOTHING',
  ];
  for (const frag of requiredSqlFragments) {
    assert.ok(sql.includes(frag), `Migration SQL missing expected fragment: ${frag}`);
  }
  console.log("   ✓ Additive migration SQL verified (no destructive DDL, all unique constraints & idempotent RBAC backfill present)");

  console.log("\n================================================================================");
  console.log("  ALL 5 CONTRACT, FIXTURE & MIGRATION CHECKS PASSED!");
  console.log("================================================================================");
}

runTests().catch((err) => {
  console.error("❌ Contract/migration verification failed:", err);
  process.exit(1);
});
