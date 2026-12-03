import type { PrismaClient } from "@prisma/client";

/**
 * Recommended pilot thresholds per docs/plan/2026-12-03-attendance-ip-location/agent-handoff.md §3.
 * Must be calibrated against field measurements before production rollout.
 */
export const DEFAULT_ATTENDANCE_POLICY_THRESHOLDS = {
  maxAccuracyMeters: 50,
  maxLocationAgeSeconds: 30,
  maxClockSkewSeconds: 60,
} as const;

export interface AttendanceSiteFixtureInput {
  code: string;
  name: string;
  isActive: boolean;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  allowedCidrs: string[];
  maxAccuracyMeters: number;
  maxLocationAgeSeconds: number;
  maxClockSkewSeconds: number;
  note: string;
}

/**
 * Synthetic DEV/TEST-ONLY site fixtures using RFC 5737 (TEST-NET-2 / TEST-NET-3)
 * and RFC 3849 (2001:db8::/32) documentation CIDR blocks plus local loopback for dev.
 *
 * IMPORTANT: Never hardcode real production campus public IPs or real campus GPS
 * coordinates here. Production sites must be configured by HR/IT after field survey.
 */
export const DEV_ATTENDANCE_SITE_FIXTURES: ReadonlyArray<AttendanceSiteFixtureInput> = [
  {
    code: "TEST_SITE_A",
    name: "Cơ sở thử nghiệm A (Dev/Test Fixture)",
    isActive: true,
    latitude: 16.0,
    longitude: 108.0,
    radiusMeters: 150,
    allowedCidrs: ["127.0.0.1/32", "::1/128", "203.0.113.0/24", "2001:db8:100::/48"],
    maxAccuracyMeters: DEFAULT_ATTENDANCE_POLICY_THRESHOLDS.maxAccuracyMeters,
    maxLocationAgeSeconds: DEFAULT_ATTENDANCE_POLICY_THRESHOLDS.maxLocationAgeSeconds,
    maxClockSkewSeconds: DEFAULT_ATTENDANCE_POLICY_THRESHOLDS.maxClockSkewSeconds,
    note: "Synthetic development/test fixture site A (RFC 5737/3849 ranges only).",
  },
  {
    code: "TEST_SITE_B",
    name: "Cơ sở thử nghiệm B (Dev/Test Fixture)",
    isActive: true,
    latitude: 16.05,
    longitude: 108.25,
    radiusMeters: 150,
    allowedCidrs: ["198.51.100.0/24", "2001:db8:200::/48"],
    maxAccuracyMeters: DEFAULT_ATTENDANCE_POLICY_THRESHOLDS.maxAccuracyMeters,
    maxLocationAgeSeconds: DEFAULT_ATTENDANCE_POLICY_THRESHOLDS.maxLocationAgeSeconds,
    maxClockSkewSeconds: DEFAULT_ATTENDANCE_POLICY_THRESHOLDS.maxClockSkewSeconds,
    note: "Synthetic development/test fixture site B for multi-site / cross-site testing.",
  },
];

export interface SeedAttendanceSiteFixturesOptions {
  createdById?: string | null;
  fixtures?: ReadonlyArray<AttendanceSiteFixtureInput>;
  forceInactive?: boolean;
}

/**
 * Idempotently seeds test/dev AttendanceSite + version 1 AttendancePolicyVersion rows.
 * Safe to invoke multiple times; existing sites with an active policy version are preserved.
 */
export async function seedAttendanceSiteFixtures(
  client: PrismaClient,
  options: SeedAttendanceSiteFixturesOptions = {}
): Promise<Array<{ siteId: string; code: string; policyVersionId: string; version: number }>> {
  const fixtures = options.fixtures ?? DEV_ATTENDANCE_SITE_FIXTURES;
  const createdById = options.createdById ?? null;
  const results: Array<{ siteId: string; code: string; policyVersionId: string; version: number }> = [];

  for (const fixture of fixtures) {
    const seeded = await client.$transaction(async (tx) => {
      const existing = await tx.attendanceSite.findUnique({
        where: { code: fixture.code },
        include: { activePolicyVersion: true },
      });

      if (existing && existing.activePolicyVersion) {
        return {
          siteId: existing.id,
          code: existing.code,
          policyVersionId: existing.activePolicyVersion.id,
          version: existing.activePolicyVersion.version,
        };
      }

      const site =
        existing ??
        (await tx.attendanceSite.create({
          data: {
            code: fixture.code,
            name: fixture.name,
            isActive: options.forceInactive ? false : fixture.isActive,
          },
        }));

      const policyV1 = await tx.attendancePolicyVersion.upsert({
        where: {
          siteId_version: {
            siteId: site.id,
            version: 1,
          },
        },
        update: {},
        create: {
          siteId: site.id,
          version: 1,
          latitude: fixture.latitude,
          longitude: fixture.longitude,
          radiusMeters: fixture.radiusMeters,
          allowedCidrs: [...fixture.allowedCidrs],
          maxAccuracyMeters: fixture.maxAccuracyMeters,
          maxLocationAgeSeconds: fixture.maxLocationAgeSeconds,
          maxClockSkewSeconds: fixture.maxClockSkewSeconds,
          effectiveAt: new Date(),
          createdById,
          note: fixture.note,
        },
      });

      await tx.attendanceSite.update({
        where: { id: site.id },
        data: {
          activePolicyVersionId: policyV1.id,
          isActive: options.forceInactive ? false : fixture.isActive,
        },
      });

      return {
        siteId: site.id,
        code: site.code,
        policyVersionId: policyV1.id,
        version: policyV1.version,
      };
    });

    results.push(seeded);
  }

  return results;
}
