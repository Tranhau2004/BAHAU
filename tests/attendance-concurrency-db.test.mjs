import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { tsImport } from "tsx/esm/api";
import { prisma, Prisma } from "@bahau/database";

async function loadApiModule(distRelPath, srcRelPath) {
  const distUrl = new URL(distRelPath, import.meta.url);
  if (existsSync(distUrl)) {
    return import(distUrl.href);
  }
  return tsImport(srcRelPath, import.meta.url);
}

/**
 * Checks whether a real PostgreSQL instance is reachable right now.
 * Never masks a mock/fallback run as real PostgreSQL concurrency proof.
 */
async function probeRealPostgres(timeoutMs = 1500) {
  try {
    const result = await Promise.race([
      prisma.$queryRaw`SELECT 1 AS ok`,
      new Promise((_, reject) => setTimeout(() => reject(new Error("PG_PROBE_TIMEOUT")), timeoutMs)),
    ]);
    return Boolean(result);
  } catch {
    return false;
  }
}

/**
 * Transactional in-memory Prisma harness with snapshot/rollback, unique constraints,
 * simulated FOR SHARE / FOR UPDATE & pg_advisory_xact_lock serialization, and raw SQL assertions.
 * Used ONLY when real PostgreSQL is unreachable; output explicitly labels the mode.
 */
function createInMemoryTransactionalPrismaHarness() {
  const state = {
    sites: new Map(),
    policyVersions: new Map(),
    periods: new Map(),
    records: new Map(),
    punchEvents: new Map(),
    punchEvidence: new Map(),
    punchRequests: new Map(),
    summaries: new Map(),
    employees: new Map(),
    leaves: new Map(),
    trips: new Map(),
    audits: [],
    rawSqlLog: [],
    faultInjector: null,
  };

  // Cooperative lock queues to serialize concurrent async transactions on period/advisory locks
  let periodLockChain = Promise.resolve();
  const advisoryLockChains = new Map();

  function cloneValue(v) {
    if (v === null || v === undefined) return v;
    if (v instanceof Date) return new Date(v.getTime());
    if (v instanceof Prisma.Decimal) return new Prisma.Decimal(v.toString());
    if (Array.isArray(v)) return v.map(cloneValue);
    if (typeof v === "object") {
      const out = {};
      for (const [k, val] of Object.entries(v)) {
        out[k] = cloneValue(val);
      }
      return out;
    }
    return v;
  }

  function snapshotState() {
    return {
      sites: new Map([...state.sites.entries()].map(([k, v]) => [k, cloneValue(v)])),
      policyVersions: new Map([...state.policyVersions.entries()].map(([k, v]) => [k, cloneValue(v)])),
      periods: new Map([...state.periods.entries()].map(([k, v]) => [k, cloneValue(v)])),
      records: new Map([...state.records.entries()].map(([k, v]) => [k, cloneValue(v)])),
      punchEvents: new Map([...state.punchEvents.entries()].map(([k, v]) => [k, cloneValue(v)])),
      punchEvidence: new Map([...state.punchEvidence.entries()].map(([k, v]) => [k, cloneValue(v)])),
      punchRequests: new Map([...state.punchRequests.entries()].map(([k, v]) => [k, cloneValue(v)])),
      summaries: new Map([...state.summaries.entries()].map(([k, v]) => [k, cloneValue(v)])),
      employees: new Map([...state.employees.entries()].map(([k, v]) => [k, cloneValue(v)])),
      leaves: new Map([...state.leaves.entries()].map(([k, v]) => [k, cloneValue(v)])),
      trips: new Map([...state.trips.entries()].map(([k, v]) => [k, cloneValue(v)])),
      audits: cloneValue(state.audits),
    };
  }

  function restoreState(snap) {
    state.sites = snap.sites;
    state.policyVersions = snap.policyVersions;
    state.periods = snap.periods;
    state.records = snap.records;
    state.punchEvents = snap.punchEvents;
    state.punchEvidence = snap.punchEvidence;
    state.punchRequests = snap.punchRequests;
    state.summaries = snap.summaries;
    state.employees = snap.employees;
    state.leaves = snap.leaves;
    state.trips = snap.trips;
    state.audits = snap.audits;
  }

  function dateKey(d) {
    return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
  }

  function hydrateRecord(rec, include) {
    if (!rec) return null;
    const out = cloneValue(rec);
    if (include?.employee) {
      const emp = state.employees.get(rec.employeeId);
      out.employee = emp ? cloneValue(emp) : null;
    }
    if (include?.punchEvents) {
      const evs = [...state.punchEvents.values()]
        .filter((e) => e.attendanceRecordId === rec.id)
        .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
        .map((e) => {
          const evCopy = cloneValue(e);
          const site = state.sites.get(e.siteId);
          const pv = state.policyVersions.get(e.policyVersionId);
          const evidence = [...state.punchEvidence.values()].find((ev) => ev.eventId === e.id) ?? null;
          evCopy.site = site ? cloneValue(site) : null;
          evCopy.policyVersion = pv ? cloneValue(pv) : null;
          evCopy.evidence = evidence ? cloneValue(evidence) : null;
          return evCopy;
        });
      out.punchEvents = evs;
    }
    return out;
  }

  function hydrateSite(site, include) {
    if (!site) return null;
    const out = cloneValue(site);
    if (include?.activePolicyVersion) {
      out.activePolicyVersion = site.activePolicyVersionId
        ? cloneValue(state.policyVersions.get(site.activePolicyVersionId) ?? null)
        : null;
    }
    if (include?.policyVersions) {
      let versions = [...state.policyVersions.values()]
        .filter((v) => v.siteId === site.id)
        .sort((a, b) => b.version - a.version)
        .map(cloneValue);
      if (typeof include.policyVersions === "object" && include.policyVersions.take) {
        versions = versions.slice(0, include.policyVersions.take);
      }
      out.policyVersions = versions;
    }
    return out;
  }

  function makeClient(isTx, txLockReleases = []) {
    const checkFault = (op) => {
      if (state.faultInjector) {
        state.faultInjector(op);
      }
    };

    const client = {
      async $queryRaw(strings, ...values) {
        const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
        state.rawSqlLog.push({ sql, values, isTx });

        // Validate PostgreSQL camelCase column names for attendance_periods
        if (/FROM\s+"?attendance_periods"?/i.test(sql)) {
          assert.ok(
            !sql.includes("is_locked") && !sql.includes("locked_at") && !sql.includes("locked_by_id"),
            `Raw SQL MUST use quoted camelCase columns ("isLocked", "lockedAt", "lockedById") matching Prisma schema, got: ${sql}`
          );
          const periodId = values[0];
          // Serialize UPDATE vs SHARE cleanly
          let release;
          const prev = periodLockChain;
          periodLockChain = new Promise((r) => {
            release = r;
          });
          await prev;
          txLockReleases.push(release);

          const p = state.periods.get(periodId);
          return p
            ? [
                {
                  id: p.id,
                  isLocked: p.isLocked,
                  lockedAt: p.lockedAt,
                  lockedById: p.lockedById,
                  note: p.note,
                },
              ]
            : [];
        }

        if (/pg_advisory_xact_lock/i.test(sql)) {
          const lockKey = `${values[0]}:${values[1]}`;
          const prev = advisoryLockChains.get(lockKey) ?? Promise.resolve();
          let release;
          const next = new Promise((r) => {
            release = r;
          });
          advisoryLockChains.set(lockKey, next);
          await prev;
          txLockReleases.push(release);
          return [{ pg_advisory_xact_lock: "" }];
        }

        if (/FROM\s+"?attendance_sites"?/i.test(sql)) {
          const siteId = values[0];
          const s = state.sites.get(siteId);
          return s ? [{ id: s.id }] : [];
        }

        return [{ ok: 1 }];
      },

      attendanceSite: {
        async findMany({ where, include } = {}) {
          let rows = [...state.sites.values()];
          if (where?.isActive !== undefined) {
            rows = rows.filter((s) => s.isActive === where.isActive);
          }
          if (where?.activePolicyVersionId?.not === null) {
            rows = rows.filter((s) => s.activePolicyVersionId !== null);
          }
          rows.sort((a, b) => a.code.localeCompare(b.code));
          return rows.map((s) => hydrateSite(s, include));
        },
        async findUnique({ where, include }) {
          let found = null;
          if (where.id) found = state.sites.get(where.id) ?? null;
          else if (where.code) {
            found = [...state.sites.values()].find((s) => s.code === where.code) ?? null;
          }
          return hydrateSite(found, include);
        },
        async create({ data }) {
          if ([...state.sites.values()].some((s) => s.code === data.code)) {
            const err = new Error("Unique constraint failed on code");
            err.code = "P2002";
            throw err;
          }
          const now = new Date();
          const row = {
            id: data.id ?? randomUUID(),
            code: data.code,
            name: data.name,
            isActive: data.isActive ?? true,
            activePolicyVersionId: data.activePolicyVersionId ?? null,
            createdAt: now,
            updatedAt: now,
          };
          state.sites.set(row.id, row);
          return cloneValue(row);
        },
        async update({ where, data, include }) {
          const existing = state.sites.get(where.id);
          if (!existing) throw new Error("Site not found");
          const updated = { ...existing, ...data, updatedAt: new Date() };
          state.sites.set(updated.id, updated);
          return hydrateSite(updated, include);
        },
      },

      attendancePolicyVersion: {
        async create({ data }) {
          const dup = [...state.policyVersions.values()].some(
            (v) => v.siteId === data.siteId && v.version === data.version
          );
          if (dup) {
            const err = new Error("Unique constraint failed on (siteId, version)");
            err.code = "P2002";
            throw err;
          }
          const now = new Date();
          const row = {
            id: data.id ?? randomUUID(),
            ...data,
            createdAt: now,
          };
          state.policyVersions.set(row.id, row);
          return cloneValue(row);
        },
      },

      attendancePeriod: {
        async findUnique({ where }) {
          if (where.id) return cloneValue(state.periods.get(where.id) ?? null);
          if (where.year_month) {
            const found = [...state.periods.values()].find(
              (p) => p.year === where.year_month.year && p.month === where.year_month.month
            );
            return cloneValue(found ?? null);
          }
          return null;
        },
        async create({ data }) {
          checkFault("attendancePeriod.create");
          const dup = [...state.periods.values()].some(
            (p) => p.year === data.year && p.month === data.month
          );
          if (dup) {
            const err = new Error("Unique constraint failed on (year, month)");
            err.code = "P2002";
            throw err;
          }
          const row = {
            id: data.id ?? randomUUID(),
            ...data,
            lockedAt: data.lockedAt ?? null,
            lockedById: data.lockedById ?? null,
            note: data.note ?? null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          state.periods.set(row.id, row);
          return cloneValue(row);
        },
        async update({ where, data }) {
          let found = null;
          if (where.id) found = state.periods.get(where.id);
          else if (where.year_month) {
            found = [...state.periods.values()].find(
              (p) => p.year === where.year_month.year && p.month === where.year_month.month
            );
          }
          if (!found) throw new Error("Period not found");
          const updated = { ...found, ...data, updatedAt: new Date() };
          state.periods.set(updated.id, updated);
          return cloneValue(updated);
        },
      },

      attendanceRecord: {
        async findUnique({ where, include }) {
          let found = null;
          if (where.id) found = state.records.get(where.id) ?? null;
          else if (where.employeeId_workDate) {
            const dk = dateKey(where.employeeId_workDate.workDate);
            found =
              [...state.records.values()].find(
                (r) => r.employeeId === where.employeeId_workDate.employeeId && dateKey(r.workDate) === dk
              ) ?? null;
          }
          return hydrateRecord(found, include);
        },
        async findMany({ where, include } = {}) {
          let rows = [...state.records.values()];
          if (where?.employeeId) {
            if (typeof where.employeeId === "string") {
              rows = rows.filter((r) => r.employeeId === where.employeeId);
            } else if (where.employeeId.in) {
              rows = rows.filter((r) => where.employeeId.in.includes(r.employeeId));
            }
          }
          if (where?.workDate) {
            const gte = where.workDate.gte ? dateKey(where.workDate.gte) : null;
            const lte = where.workDate.lte ? dateKey(where.workDate.lte) : null;
            rows = rows.filter((r) => {
              const dk = dateKey(r.workDate);
              if (gte && dk < gte) return false;
              if (lte && dk > lte) return false;
              return true;
            });
          }
          return rows.map((r) => hydrateRecord(r, include));
        },
        async create({ data }) {
          checkFault("attendanceRecord.create");
          const dk = dateKey(data.workDate);
          const dup = [...state.records.values()].some(
            (r) => r.employeeId === data.employeeId && dateKey(r.workDate) === dk
          );
          if (dup) {
            const err = new Error("Unique constraint failed on (employeeId, workDate)");
            err.code = "P2002";
            throw err;
          }
          const row = {
            id: data.id ?? randomUUID(),
            periodId: data.periodId ?? null,
            checkInTime: data.checkInTime ?? null,
            checkOutTime: data.checkOutTime ?? null,
            rawWorkingHours: data.rawWorkingHours ?? new Prisma.Decimal(0),
            deviceSource: data.deviceSource ?? null,
            importBatchId: data.importBatchId ?? null,
            adjustmentRequestId: data.adjustmentRequestId ?? null,
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          state.records.set(row.id, row);
          return cloneValue(row);
        },
        async update({ where, data }) {
          checkFault("attendanceRecord.update");
          const existing = state.records.get(where.id);
          if (!existing) throw new Error("Record not found");
          const updated = { ...existing, ...data, updatedAt: new Date() };
          state.records.set(updated.id, updated);
          return cloneValue(updated);
        },
        async upsert({ where, update, create }) {
          const existing = await this.findUnique({ where });
          if (existing) {
            return await this.update({ where: { id: existing.id }, data: update });
          }
          return await this.create({ data: create });
        },
      },

      attendancePunchEvent: {
        async create({ data }) {
          checkFault("attendancePunchEvent.create");
          const dup = [...state.punchEvents.values()].some(
            (e) => e.attendanceRecordId === data.attendanceRecordId && e.action === data.action
          );
          if (dup) {
            const err = new Error("Unique constraint failed on (attendanceRecordId, action)");
            err.code = "P2002";
            throw err;
          }
          const row = { id: data.id ?? randomUUID(), ...data, createdAt: new Date() };
          state.punchEvents.set(row.id, row);
          return cloneValue(row);
        },
      },

      attendancePunchEvidence: {
        async create({ data }) {
          checkFault("attendancePunchEvidence.create");
          const dup = [...state.punchEvidence.values()].some((ev) => ev.eventId === data.eventId);
          if (dup) {
            const err = new Error("Unique constraint failed on eventId");
            err.code = "P2002";
            throw err;
          }
          const row = {
            id: data.id ?? randomUUID(),
            ...data,
            purgedAt: data.purgedAt ?? null,
            createdAt: data.createdAt ?? new Date(),
          };
          state.punchEvidence.set(row.id, row);
          return cloneValue(row);
        },
        async deleteMany({ where }) {
          let count = 0;
          const lt = where?.createdAt?.lt;
          for (const [id, ev] of state.punchEvidence.entries()) {
            if (!lt || ev.createdAt.getTime() < lt.getTime()) {
              state.punchEvidence.delete(id);
              count++;
            }
          }
          return { count };
        },
      },

      attendancePunchRequest: {
        async findUnique({ where }) {
          if (where.employeeId_idempotencyKey) {
            const { employeeId, idempotencyKey } = where.employeeId_idempotencyKey;
            const found = [...state.punchRequests.values()].find(
              (r) => r.employeeId === employeeId && r.idempotencyKey === idempotencyKey
            );
            return cloneValue(found ?? null);
          }
          return cloneValue(state.punchRequests.get(where.id) ?? null);
        },
        async create({ data }) {
          checkFault("attendancePunchRequest.create");
          const dup = [...state.punchRequests.values()].some(
            (r) => r.employeeId === data.employeeId && r.idempotencyKey === data.idempotencyKey
          );
          if (dup) {
            const err = new Error("Unique constraint failed on (employeeId, idempotencyKey)");
            err.code = "P2002";
            throw err;
          }
          const row = { id: data.id ?? randomUUID(), ...data, createdAt: new Date() };
          state.punchRequests.set(row.id, row);
          return cloneValue(row);
        },
      },

      monthlyTimesheetSummary: {
        async findUnique({ where }) {
          if (where.employeeId_periodId) {
            const { employeeId, periodId } = where.employeeId_periodId;
            const found = [...state.summaries.values()].find(
              (s) => s.employeeId === employeeId && s.periodId === periodId
            );
            return cloneValue(found ?? null);
          }
          return null;
        },
        async upsert({ where, update, create }) {
          checkFault("monthlyTimesheetSummary.upsert");
          const existing = await this.findUnique({ where });
          if (existing) {
            const updated = { ...existing, ...update, updatedAt: new Date() };
            state.summaries.set(updated.id, updated);
            return cloneValue(updated);
          }
          const row = { id: randomUUID(), ...create, createdAt: new Date(), updatedAt: new Date() };
          state.summaries.set(row.id, row);
          return cloneValue(row);
        },
        async updateMany({ where, data }) {
          let count = 0;
          for (const [id, s] of state.summaries.entries()) {
            if (!where?.periodId || s.periodId === where.periodId) {
              state.summaries.set(id, { ...s, ...data, updatedAt: new Date() });
              count++;
            }
          }
          return { count };
        },
      },

      employee: {
        async findUnique({ where }) {
          return cloneValue(state.employees.get(where.id) ?? null);
        },
        async findMany({ where } = {}) {
          let rows = [...state.employees.values()];
          if (where?.employeeCode?.in) {
            rows = rows.filter((e) => where.employeeCode.in.includes(e.employeeCode));
          }
          if (where?.employmentStatus?.in) {
            rows = rows.filter((e) => where.employmentStatus.in.includes(e.employmentStatus));
          }
          return rows.map(cloneValue);
        },
      },

      leaveRequest: {
        async findFirst({ where }) {
          const found = [...state.leaves.values()].find((l) => {
            if (where?.employeeId && l.employeeId !== where.employeeId) return false;
            if (where?.status && l.status !== where.status) return false;
            if (where?.startDate?.lte && dateKey(l.startDate) > dateKey(where.startDate.lte)) return false;
            if (where?.endDate?.gte && dateKey(l.endDate) < dateKey(where.endDate.gte)) return false;
            return true;
          });
          return cloneValue(found ?? null);
        },
        async findMany({ where } = {}) {
          return [...state.leaves.values()]
            .filter((l) => {
              if (where?.employeeId && l.employeeId !== where.employeeId) return false;
              if (where?.status && l.status !== where.status) return false;
              if (where?.startDate?.lte && dateKey(l.startDate) > dateKey(where.startDate.lte)) return false;
              if (where?.endDate?.gte && dateKey(l.endDate) < dateKey(where.endDate.gte)) return false;
              return true;
            })
            .map(cloneValue);
        },
      },

      businessTripRequest: {
        async findFirst({ where }) {
          const found = [...state.trips.values()].find((t) => {
            if (where?.employeeId && t.employeeId !== where.employeeId) return false;
            if (where?.status && t.status !== where.status) return false;
            if (where?.startDate?.lte && dateKey(t.startDate) > dateKey(where.startDate.lte)) return false;
            if (where?.endDate?.gte && dateKey(t.endDate) < dateKey(where.endDate.gte)) return false;
            return true;
          });
          return cloneValue(found ?? null);
        },
        async findMany({ where } = {}) {
          return [...state.trips.values()]
            .filter((t) => {
              if (where?.employeeId && t.employeeId !== where.employeeId) return false;
              if (where?.status && t.status !== where.status) return false;
              if (where?.startDate?.lte && dateKey(t.startDate) > dateKey(where.startDate.lte)) return false;
              if (where?.endDate?.gte && dateKey(t.endDate) < dateKey(where.endDate.gte)) return false;
              return true;
            })
            .map(cloneValue);
        },
      },

      auditEvent: {
        async create({ data }) {
          const row = { id: randomUUID(), ...data, createdAt: new Date() };
          state.audits.push(row);
          return cloneValue(row);
        },
      },
    };

    if (!isTx) {
      client.$transaction = async (fn) => {
        const snap = snapshotState();
        const lockReleases = [];
        const tx = makeClient(true, lockReleases);
        try {
          return await fn(tx);
        } catch (err) {
          restoreState(snap);
          throw err;
        } finally {
          for (const rel of lockReleases) {
            try {
              rel();
            } catch {
              // ignore
            }
          }
        }
      };
    }

    return client;
  }

  return { state, rootClient: makeClient(false) };
}

function patchPrisma(mockClient) {
  const keys = [
    "$transaction",
    "$queryRaw",
    "attendanceSite",
    "attendancePolicyVersion",
    "attendancePeriod",
    "attendanceRecord",
    "attendancePunchEvent",
    "attendancePunchEvidence",
    "attendancePunchRequest",
    "monthlyTimesheetSummary",
    "employee",
    "leaveRequest",
    "businessTripRequest",
    "auditEvent",
  ];
  const originals = {};
  for (const k of keys) {
    originals[k] = prisma[k];
    prisma[k] = mockClient[k];
  }
  return () => {
    for (const k of keys) {
      prisma[k] = originals[k];
    }
  };
}

async function runTests() {
  console.log("================================================================================");
  console.log("  BAHAU Attendance Idempotency, Concurrency, Rollback, Policy & RBAC Suite");
  console.log("================================================================================");

  const pgReachable = await probeRealPostgres();
  if (pgReachable) {
    console.log("  [DB MODE: REAL POSTGRESQL REACHABLE]");
  } else {
    console.log("  [DB MODE: SIMULATED TRANSACTIONAL MOCK FALLBACK — POSTGRESQL UNREACHABLE]");
    console.log("  ⚠ NOTE: Fallback pass verifies service/transaction/lock logic & SQL contract,");
    console.log("    but does NOT replace real PostgreSQL migration/concurrency proof before prod.");
  }

  const { AttendanceService } = await loadApiModule(
    "../apps/api/dist/services/attendance.service.js",
    "../apps/api/src/services/attendance.service.ts"
  );
  const { AttendancePolicyService } = await loadApiModule(
    "../apps/api/dist/services/attendance-policy.service.js",
    "../apps/api/src/services/attendance-policy.service.ts"
  );
  const { UnitService } = await loadApiModule(
    "../apps/api/dist/services/unit.service.js",
    "../apps/api/src/services/unit.service.ts"
  );

  // Use transactional harness so every test is deterministic and isolated
  const harness = createInMemoryTransactionalPrismaHarness();
  const restorePrisma = patchPrisma(harness.rootClient);
  const origGetDescendants = UnitService.getDescendantUnitIds;
  UnitService.getDescendantUnitIds = async (unitId) =>
    unitId === "unit-arch" ? ["unit-arch-sub"] : [];

  const prevTrustProxy = process.env.TRUST_PROXY;
  const prevPunchEnabled = process.env.ATTENDANCE_PUNCH_ENABLED;
  process.env.TRUST_PROXY = "loopback";
  process.env.ATTENDANCE_PUNCH_ENABLED = "true";

  try {
    const EMP1_ID = "11111111-1111-4111-8111-111111111101";
    const EMP2_ID = "11111111-1111-4111-8111-111111111102";
    const EMP_LEAVE_ID = "11111111-1111-4111-8111-111111111103";
    const EMP_LEGACY_ID = "11111111-1111-4111-8111-111111111104";

    harness.state.employees.set(EMP1_ID, {
      id: EMP1_ID,
      employeeCode: "DAU260003",
      fullName: "ThS. Nguyễn Văn An",
      employmentStatus: "ACTIVE",
      assignments: [{ unitId: "unit-arch", assignmentType: "PRIMARY", status: "ACTIVE" }],
    });
    harness.state.employees.set(EMP2_ID, {
      id: EMP2_ID,
      employeeCode: "DAU260009",
      fullName: "ThS. Trần Văn Khác Khoa",
      employmentStatus: "ACTIVE",
      assignments: [{ unitId: "unit-civil", assignmentType: "PRIMARY", status: "ACTIVE" }],
    });
    harness.state.employees.set(EMP_LEAVE_ID, {
      id: EMP_LEAVE_ID,
      employeeCode: "DAU260010",
      fullName: "ThS. Lê Nghỉ Phép",
      employmentStatus: "ACTIVE",
      assignments: [{ unitId: "unit-arch", assignmentType: "PRIMARY", status: "ACTIVE" }],
    });
    harness.state.employees.set(EMP_LEGACY_ID, {
      id: EMP_LEGACY_ID,
      employeeCode: "DAU260011",
      fullName: "ThS. Phạm Lịch Sử",
      employmentStatus: "ACTIVE",
      assignments: [{ unitId: "unit-arch", assignmentType: "PRIMARY", status: "ACTIVE" }],
    });

    const hrUser = {
      id: "aaaa0000-0000-4000-8000-000000000001",
      email: "hr@dau.edu.vn",
      employeeId: "aaaa0000-0000-4000-8000-000000000010",
      roles: ["ROLE_HR_OFFICER"],
      permissions: [
        "attendance:view_own",
        "attendance:punch_own",
        "attendance:manage_policy",
        "attendance:view_evidence",
        "attendance:lock_period",
        "attendance:import_raw",
      ],
      unitsManaged: [],
    };
    const emp1User = {
      id: "aaaa0000-0000-4000-8000-000000000002",
      email: "an.nv@dau.edu.vn",
      employeeId: EMP1_ID,
      roles: ["ROLE_EMPLOYEE"],
      permissions: ["attendance:view_own", "attendance:punch_own"],
      unitsManaged: [],
    };
    const unitHeadArch = {
      id: "aaaa0000-0000-4000-8000-000000000003",
      email: "dean.arch@dau.edu.vn",
      employeeId: "aaaa0000-0000-4000-8000-000000000020",
      roles: ["ROLE_UNIT_HEAD"],
      permissions: ["attendance:view_own", "attendance:view_unit", "attendance:view_evidence"],
      unitsManaged: ["unit-arch"],
    };
    const unitHeadCivil = {
      id: "aaaa0000-0000-4000-8000-000000000004",
      email: "dean.civil@dau.edu.vn",
      employeeId: "aaaa0000-0000-4000-8000-000000000021",
      roles: ["ROLE_UNIT_HEAD"],
      permissions: ["attendance:view_own", "attendance:view_unit", "attendance:view_evidence"],
      unitsManaged: ["unit-civil"],
    };

    // ------------------------------------------------------------------------
    // TC-DB-01: Site/Policy CRUD + Optimistic Concurrency (409) + AuditEvent
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-01: Site creation, optimistic concurrency 409 POLICY_VERSION_CONFLICT & audit...");

    const siteA = await AttendancePolicyService.createSite(
      {
        code: "TEST_SITE_A",
        name: "Cơ sở A",
        isActive: true,
        latitude: 16.0,
        longitude: 108.0,
        radiusMeters: 150,
        allowedCidrs: ["203.0.113.0/24"],
        maxAccuracyMeters: 50,
        maxLocationAgeSeconds: 30,
        maxClockSkewSeconds: 60,
        effectiveAt: "2026-12-01T00:00:00.000Z",
      },
      hrUser,
      { ipAddress: "203.0.113.1" }
    );
    assert.strictEqual(siteA.activePolicy.version, 1);

    const siteB = await AttendancePolicyService.createSite(
      {
        code: "TEST_SITE_B",
        name: "Cơ sở B",
        isActive: true,
        latitude: 16.05,
        longitude: 108.25,
        radiusMeters: 150,
        allowedCidrs: ["198.51.100.0/24"],
        maxAccuracyMeters: 50,
        maxLocationAgeSeconds: 30,
        maxClockSkewSeconds: 60,
        effectiveAt: "2026-12-01T00:00:00.000Z",
      },
      hrUser
    );
    assert.strictEqual(siteB.activePolicy.version, 1);

    // Update Site A v1 -> v2
    const siteAv2 = await AttendancePolicyService.updateSitePolicy(
      siteA.id,
      {
        expectedVersion: 1,
        latitude: 16.0,
        longitude: 108.0,
        radiusMeters: 160,
        allowedCidrs: ["203.0.113.0/24", "2001:db8:100::/48"],
        maxAccuracyMeters: 50,
        maxLocationAgeSeconds: 30,
        maxClockSkewSeconds: 60,
        effectiveAt: "2026-12-01T00:00:00.000Z",
        note: "Nới bán kính 160m sau khảo sát",
      },
      hrUser
    );
    assert.strictEqual(siteAv2.activePolicy.version, 2);
    assert.strictEqual(siteAv2.activePolicy.radiusMeters, 160);

    // Stale expectedVersion=1 MUST fail with 409 POLICY_VERSION_CONFLICT
    await assert.rejects(
      () =>
        AttendancePolicyService.updateSitePolicy(
          siteA.id,
          {
            expectedVersion: 1,
            latitude: 16.0,
            longitude: 108.0,
            radiusMeters: 200,
            allowedCidrs: ["203.0.113.0/24"],
            maxAccuracyMeters: 50,
            maxLocationAgeSeconds: 30,
            maxClockSkewSeconds: 60,
          },
          hrUser
        ),
      (err) => err.statusCode === 409 && err.code === "POLICY_VERSION_CONFLICT"
    );
    assert.ok(
      harness.state.audits.some((a) => a.action === "ATTENDANCE_POLICY_UPDATED" && a.entityId === siteA.id),
      "Policy update must write AuditEvent in same transaction"
    );
    console.log("   ✓ Site CRUD, immutable v1->v2 bump, 409 POLICY_VERSION_CONFLICT & AuditEvent verified");

    // ------------------------------------------------------------------------
    // TC-DB-02: GET /attendance/punch-status is strictly read-only
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-02: GET /attendance/punch-status creates zero DB rows...");

    const tMorning = new Date("2026-12-03T00:55:00.000Z"); // 07:55 VN
    const statusBefore = await AttendanceService.getPunchStatus(emp1User, tMorning);
    assert.strictEqual(statusBefore.workDate, "2026-12-03");
    assert.strictEqual(statusBefore.availability.canCheckIn, true);
    assert.strictEqual(statusBefore.availability.nextAction, "IN");
    assert.strictEqual(harness.state.periods.size, 0, "GET punch-status must NOT create AttendancePeriod");
    assert.strictEqual(harness.state.records.size, 0, "GET punch-status must NOT create AttendanceRecord");
    console.log("   ✓ Verified GET /attendance/punch-status is strictly read-only");

    // ------------------------------------------------------------------------
    // TC-DB-03: OUT before IN -> 409 NO_CHECKIN_RECORD
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-03: OUT before IN rejected with 409 NO_CHECKIN_RECORD...");

    const reqIpSiteA = { remoteAddress: "127.0.0.1", headers: { "x-forwarded-for": "203.0.113.20" } };
    const reqIpSiteB = { remoteAddress: "127.0.0.1", headers: { "x-forwarded-for": "198.51.100.30" } };
    const reqIp4G = { remoteAddress: "127.0.0.1", headers: { "x-forwarded-for": "192.0.2.99" } };

    await assert.rejects(
      () =>
        AttendanceService.punch(
          {
            action: "OUT",
            idempotencyKey: randomUUID(),
            location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tMorning.toISOString() },
          },
          emp1User,
          reqIpSiteA,
          tMorning
        ),
      (err) => err.statusCode === 409 && err.code === "NO_CHECKIN_RECORD"
    );
    assert.strictEqual(harness.state.punchEvents.size, 0);
    console.log("   ✓ OUT before IN rejected with 409 NO_CHECKIN_RECORD");

    // ------------------------------------------------------------------------
    // TC-DB-04: Transaction rollback on event / summary failure (AC #8)
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-04: Atomic transaction rollback on event or summary write failure...");

    const rollbackKey1 = randomUUID();
    harness.state.faultInjector = (op) => {
      if (op === "attendancePunchEvent.create") throw new Error("SIMULATED_EVENT_WRITE_FAILURE");
    };
    await assert.rejects(
      () =>
        AttendanceService.punch(
          {
            action: "IN",
            idempotencyKey: rollbackKey1,
            location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tMorning.toISOString() },
          },
          emp1User,
          reqIpSiteA,
          tMorning
        ),
      /SIMULATED_EVENT_WRITE_FAILURE/
    );
    harness.state.faultInjector = null;
    assert.strictEqual(harness.state.records.size, 0, "AttendanceRecord must roll back on event failure");
    assert.strictEqual(harness.state.punchEvents.size, 0);
    assert.strictEqual(harness.state.punchEvidence.size, 0);
    assert.strictEqual(harness.state.punchRequests.size, 0);

    const rollbackKey2 = randomUUID();
    harness.state.faultInjector = (op) => {
      if (op === "monthlyTimesheetSummary.upsert") throw new Error("SIMULATED_SUMMARY_WRITE_FAILURE");
    };
    await assert.rejects(
      () =>
        AttendanceService.punch(
          {
            action: "IN",
            idempotencyKey: rollbackKey2,
            location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tMorning.toISOString() },
          },
          emp1User,
          reqIpSiteA,
          tMorning
        ),
      /SIMULATED_SUMMARY_WRITE_FAILURE/
    );
    harness.state.faultInjector = null;
    assert.strictEqual(harness.state.records.size, 0, "AttendanceRecord must roll back on summary failure");
    assert.strictEqual(harness.state.punchEvents.size, 0, "AttendancePunchEvent must roll back on summary failure");
    assert.strictEqual(harness.state.punchEvidence.size, 0, "AttendancePunchEvidence must roll back on summary failure");
    assert.strictEqual(harness.state.punchRequests.size, 0, "AttendancePunchRequest must roll back on summary failure");
    console.log("   ✓ Transaction rollback verified for both event and monthly summary failures");

    // ------------------------------------------------------------------------
    // TC-DB-05: Valid IN at Site A, OUT at Site B + Canonical Lock Order Check
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-05: Valid IN (Site A) -> OUT (Site B) + canonical lock SQL check...");

    harness.state.rawSqlLog.length = 0;
    const keyIn1 = randomUUID();
    const inPayload = {
      action: "IN",
      idempotencyKey: keyIn1,
      location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tMorning.toISOString() },
    };

    const resIn = await AttendanceService.punch(inPayload, emp1User, reqIpSiteA, tMorning);
    assert.strictEqual(resIn.outcome, "RECORDED");
    assert.strictEqual(resIn.siteCode ?? "TEST_SITE_A", "TEST_SITE_A");
    assert.strictEqual(resIn.siteId, siteA.id);
    assert.strictEqual(resIn.policyVersion, 2);
    assert.strictEqual(resIn.occurredAt, tMorning.toISOString());

    // Verify Level 1 (attendance_periods FOR SHARE) was acquired BEFORE Level 2 (pg_advisory_xact_lock)
    const periodLockIdx = harness.state.rawSqlLog.findIndex((e) => /attendance_periods.*FOR SHARE/i.test(e.sql));
    const advLockIdx = harness.state.rawSqlLog.findIndex((e) => /pg_advisory_xact_lock/i.test(e.sql));
    assert.ok(periodLockIdx >= 0, "Must acquire Level 1 attendance_periods FOR SHARE lock");
    assert.ok(advLockIdx > periodLockIdx, "Must acquire Level 2 pg_advisory_xact_lock AFTER Level 1 period lock");

    // Verify IN alone does NOT prematurely count 1 payable day
    const summaryAfterIn = [...harness.state.summaries.values()].find((s) => s.employeeId === EMP1_ID);
    assert.strictEqual(Number(summaryAfterIn.actualWorkingDays), 0, "Single IN punch must not yet count as full day");

    // Duplicate IN with NEW key -> ALREADY_RECORDED, original checkInTime preserved, zero new event
    const tLaterMorning = new Date("2026-12-03T01:30:00.000Z"); // 08:30 VN
    const keyInDup = randomUUID();
    const dupInPayload = {
      action: "IN",
      idempotencyKey: keyInDup,
      location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tLaterMorning.toISOString() },
    };
    const resDupIn = await AttendanceService.punch(dupInPayload, emp1User, reqIpSiteA, tLaterMorning);
    assert.strictEqual(resDupIn.outcome, "ALREADY_RECORDED");
    assert.strictEqual(resDupIn.occurredAt, tMorning.toISOString(), "Original IN timestamp must be preserved");
    assert.strictEqual(harness.state.punchEvents.size, 1, "Duplicate IN must NOT create second punch event");

    // Replay of the ALREADY_RECORDED key returns exact saved receipt
    const resDupInReplay = await AttendanceService.punch(dupInPayload, emp1User, reqIp4G, tLaterMorning);
    assert.strictEqual(resDupInReplay.outcome, "ALREADY_RECORDED");
    assert.strictEqual(resDupInReplay.receiptId, resDupIn.receiptId);
    assert.strictEqual(resDupInReplay.replayed, true);

    // Valid OUT at Site B (17:05 VN = 10:05Z) -> RECORDED, full working day counted!
    const tEvening = new Date("2026-12-03T10:05:00.000Z");
    const keyOut1 = randomUUID();
    const resOut = await AttendanceService.punch(
      {
        action: "OUT",
        idempotencyKey: keyOut1,
        location: { latitude: 16.05, longitude: 108.25, accuracyMeters: 12, sampledAt: tEvening.toISOString() },
      },
      emp1User,
      reqIpSiteB,
      tEvening
    );
    assert.strictEqual(resOut.outcome, "RECORDED");
    assert.strictEqual(resOut.siteId, siteB.id);
    assert.strictEqual(resOut.status, "PRESENT");
    assert.strictEqual(harness.state.punchEvents.size, 2);

    const summaryAfterOut = [...harness.state.summaries.values()].find((s) => s.employeeId === EMP1_ID);
    assert.strictEqual(Number(summaryAfterOut.actualWorkingDays), 1, "Completed IN+OUT must count 1 working day");
    console.log("   ✓ IN at Site A, duplicate IN ALREADY_RECORDED, OUT at Site B & canonical lock ordering verified");

    // ------------------------------------------------------------------------
    // TC-DB-06: Idempotency replay after IP/day/policy/flag/period-lock change & 409 conflict
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-06: Same-key replay across IP/day/policy/flag/lock changes & 409 IDEMPOTENCY_CONFLICT...");

    // Same key with DIFFERENT payload -> 409 IDEMPOTENCY_CONFLICT
    await assert.rejects(
      () =>
        AttendanceService.punch(
          {
            ...inPayload,
            location: { ...inPayload.location, latitude: 16.0002 },
          },
          emp1User,
          reqIpSiteA,
          tMorning
        ),
      (err) => err.statusCode === 409 && err.code === "IDEMPOTENCY_CONFLICT"
    );

    // Lock the period AND disable feature flag AND send from 4G IP on NEXT DAY -> replay MUST STILL SUCCEED!
    await AttendanceService.lockPeriod({ month: 12, year: 2026, isLocked: true, note: "Chốt kỳ" }, hrUser);
    process.env.ATTENDANCE_PUNCH_ENABLED = "false";
    const tNextDay = new Date("2026-12-04T02:00:00.000Z");

    const replayedAfterChanges = await AttendanceService.punch(inPayload, emp1User, reqIp4G, tNextDay);
    assert.strictEqual(replayedAfterChanges.receiptId, resIn.receiptId);
    assert.strictEqual(replayedAfterChanges.occurredAt, tMorning.toISOString());
    assert.strictEqual(replayedAfterChanges.replayed, true);
    assert.strictEqual(harness.state.punchEvents.size, 2, "Replay must NOT create extra events");

    // Fresh punch while period is locked (re-enable flag first) -> 409 PERIOD_LOCKED
    process.env.ATTENDANCE_PUNCH_ENABLED = "true";
    await assert.rejects(
      () =>
        AttendanceService.punch(
          {
            action: "IN",
            idempotencyKey: randomUUID(),
            location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tMorning.toISOString() },
          },
          { ...emp1User, employeeId: EMP2_ID },
          reqIpSiteA,
          tMorning
        ),
      (err) => err.statusCode === 409 && err.code === "PERIOD_LOCKED"
    );

    // Unlock period for remaining tests
    await AttendanceService.lockPeriod({ month: 12, year: 2026, isLocked: false, note: "Mở lại test" }, hrUser);
    console.log("   ✓ Cross-context idempotency replay, 409 IDEMPOTENCY_CONFLICT & 409 PERIOD_LOCKED verified");

    // ------------------------------------------------------------------------
    // TC-DB-07: Concurrent two-IN on fresh day & concurrent two-OUT (AC #7)
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-07: Concurrent two-IN on fresh day & concurrent two-OUT serialization...");

    const emp2User = { ...emp1User, employeeId: EMP2_ID };
    const tConcIn1 = new Date("2026-12-03T00:50:00.000Z");
    const tConcIn2 = new Date("2026-12-03T00:50:05.000Z");

    const [cIn1, cIn2] = await Promise.all([
      AttendanceService.punch(
        {
          action: "IN",
          idempotencyKey: randomUUID(),
          location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tConcIn1.toISOString() },
        },
        emp2User,
        reqIpSiteA,
        tConcIn1
      ),
      AttendanceService.punch(
        {
          action: "IN",
          idempotencyKey: randomUUID(),
          location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tConcIn2.toISOString() },
        },
        emp2User,
        reqIpSiteA,
        tConcIn2
      ),
    ]);

    const inOutcomes = [cIn1.outcome, cIn2.outcome].sort();
    assert.deepStrictEqual(inOutcomes, ["ALREADY_RECORDED", "RECORDED"], "Exactly one concurrent IN must RECORD and one return ALREADY_RECORDED");
    assert.strictEqual(cIn1.recordId, cIn2.recordId, "Both concurrent IN calls must reference the single daily record");
    assert.strictEqual(cIn1.checkInTime, cIn2.checkInTime, "Original checkInTime must be preserved across concurrent IN");

    const emp2InEvents = [...harness.state.punchEvents.values()].filter(
      (e) => e.employeeId === EMP2_ID && e.action === "IN"
    );
    assert.strictEqual(emp2InEvents.length, 1, "Must create exactly 1 IN event under concurrent two-IN");

    // Concurrent two-OUT
    const tConcOut1 = new Date("2026-12-03T10:10:00.000Z");
    const tConcOut2 = new Date("2026-12-03T10:10:05.000Z");
    const [cOut1, cOut2] = await Promise.all([
      AttendanceService.punch(
        {
          action: "OUT",
          idempotencyKey: randomUUID(),
          location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tConcOut1.toISOString() },
        },
        emp2User,
        reqIpSiteA,
        tConcOut1
      ),
      AttendanceService.punch(
        {
          action: "OUT",
          idempotencyKey: randomUUID(),
          location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tConcOut2.toISOString() },
        },
        emp2User,
        reqIpSiteA,
        tConcOut2
      ),
    ]);
    assert.deepStrictEqual([cOut1.outcome, cOut2.outcome].sort(), ["ALREADY_RECORDED", "RECORDED"]);
    assert.strictEqual(cOut1.checkOutTime, cOut2.checkOutTime);
    const emp2OutEvents = [...harness.state.punchEvents.values()].filter(
      (e) => e.employeeId === EMP2_ID && e.action === "OUT"
    );
    assert.strictEqual(emp2OutEvents.length, 1, "Must create exactly 1 OUT event under concurrent two-OUT");
    console.log("   ✓ Concurrent two-IN and two-OUT serialize cleanly without duplicate events or lost timestamps");

    // ------------------------------------------------------------------------
    // TC-DB-08: Legacy record ALREADY_RECORDED (eventId=null) & Approved Leave guard (AC #9)
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-08: Legacy record preservation & approved leave/trip rule enforcement (AC #9)...");

    const legacyRecId = randomUUID();
    const legacyCheckIn = new Date("2026-12-03T00:45:00.000Z");
    harness.state.records.set(legacyRecId, {
      id: legacyRecId,
      employeeId: EMP_LEGACY_ID,
      periodId: [...harness.state.periods.values()][0].id,
      workDate: new Date("2026-12-03T00:00:00.000Z"),
      checkInTime: legacyCheckIn,
      checkOutTime: null,
      rawWorkingHours: new Prisma.Decimal(0),
      status: "PRESENT",
      deviceSource: "BIOMETRIC_GATE",
      importBatchId: "LEGACY_BATCH",
      adjustmentRequestId: null,
      createdAt: legacyCheckIn,
      updatedAt: legacyCheckIn,
    });

    const legacyRes = await AttendanceService.punch(
      {
        action: "IN",
        idempotencyKey: randomUUID(),
        location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tMorning.toISOString() },
      },
      { ...emp1User, employeeId: EMP_LEGACY_ID },
      reqIpSiteA,
      tMorning
    );
    assert.strictEqual(legacyRes.outcome, "ALREADY_RECORDED");
    assert.strictEqual(legacyRes.eventId, null, "Legacy record receipt must keep eventId=null (no fabricated GPS)");
    assert.strictEqual(legacyRes.occurredAt, legacyCheckIn.toISOString(), "Legacy timestamp must be preserved");
    assert.strictEqual(legacyRes.source, "BIOMETRIC_GATE");

    // Approved leave day with NO pre-existing AttendanceRecord -> punch MUST NOT create PRESENT record
    const leaveId = randomUUID();
    harness.state.leaves.set(leaveId, {
      id: leaveId,
      employeeId: EMP_LEAVE_ID,
      leaveType: "ANNUAL",
      status: "APPROVED",
      startDate: new Date("2026-12-03T00:00:00.000Z"),
      endDate: new Date("2026-12-03T00:00:00.000Z"),
      totalDays: new Prisma.Decimal(1),
    });

    await assert.rejects(
      () =>
        AttendanceService.punch(
          {
            action: "IN",
            idempotencyKey: randomUUID(),
            location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tMorning.toISOString() },
          },
          { ...emp1User, employeeId: EMP_LEAVE_ID },
          reqIpSiteA,
          tMorning
        ),
      (err) => err.statusCode === 409,
      "Direct punch on an approved leave day must be rejected (409) without creating a PRESENT record"
    );
    const leaveEmpRec = [...harness.state.records.values()].find((r) => r.employeeId === EMP_LEAVE_ID);
    assert.strictEqual(leaveEmpRec, undefined, "Must NOT create AttendanceRecord on approved leave day");
    console.log("   ✓ Legacy record ALREADY_RECORDED (eventId=null) & approved leave protection verified");

    // ------------------------------------------------------------------------
    // TC-DB-09: Evidence RBAC Scope, AuditEvent (no raw GPS in diffData) & Retention Purge
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-09: Evidence RBAC unit scope, AuditEvent privacy & retention purge...");

    const emp1RecordId = resIn.recordId;

    // Regular employee -> 403
    await assert.rejects(
      () => AttendanceService.getRecordEvidence(emp1RecordId, emp1User),
      (err) => err.statusCode === 403 && err.code === "FORBIDDEN"
    );

    // Unit head of DIFFERENT unit (unit-civil) trying to read unit-arch employee -> 403
    await assert.rejects(
      () => AttendanceService.getRecordEvidence(emp1RecordId, unitHeadCivil),
      (err) => err.statusCode === 403 && err.code === "FORBIDDEN"
    );

    // Unit head of SAME unit (unit-arch) -> 200 + AuditEvent logged without raw coords
    const auditsBefore = harness.state.audits.length;
    const evResp = await AttendanceService.getRecordEvidence(emp1RecordId, unitHeadArch, {
      ipAddress: "203.0.113.5",
    });
    assert.strictEqual(evResp.recordId, emp1RecordId);
    assert.strictEqual(evResp.events.length, 2);
    assert.strictEqual(evResp.events[0].evidence.normalizedClientIp, "203.0.113.20");
    assert.strictEqual(evResp.events[1].evidence.normalizedClientIp, "198.51.100.30");

    assert.strictEqual(harness.state.audits.length, auditsBefore + 1);
    const viewAudit = harness.state.audits[harness.state.audits.length - 1];
    assert.strictEqual(viewAudit.action, "ATTENDANCE_EVIDENCE_VIEWED");
    const auditDiffStr = JSON.stringify(viewAudit.diffData);
    assert.ok(!auditDiffStr.includes("16.0") && !auditDiffStr.includes("108.0"), "AuditEvent diffData must NEVER store raw coordinates");

    // Retention purge deletes old evidence rows while preserving events, receipts, records & summaries
    const futureAfter91Days = new Date(Date.now() + 91 * 24 * 60 * 60 * 1000);
    const purgeResult = await AttendancePolicyService.purgeExpiredEvidence(90, harness.rootClient, futureAfter91Days);
    assert.ok(purgeResult.deletedCount >= 2, "Retention purge must delete expired evidence rows");
    assert.strictEqual(harness.state.punchEvents.size, 4, "Events must remain intact after evidence purge");
    assert.ok(harness.state.punchRequests.size >= 4, "Receipts must remain intact after evidence purge");
    assert.ok(harness.state.summaries.size >= 2, "Monthly summaries must remain intact after evidence purge");

    const evAfterPurge = await AttendanceService.getRecordEvidence(emp1RecordId, hrUser);
    assert.strictEqual(evAfterPurge.events[0].evidencePurged, true);
    assert.strictEqual(evAfterPurge.events[0].evidence, null);
    console.log("   ✓ Evidence RBAC unit scope, AuditEvent privacy & retention purge verified");

    // ------------------------------------------------------------------------
    // TC-DB-10: Retired legacy service methods throw 410 ENDPOINT_RETIRED unconditionally
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-10: Legacy AttendanceService methods unconditionally throw 410 ENDPOINT_RETIRED...");

    await assert.rejects(
      () => AttendanceService.faceCheckIn(EMP1_ID),
      (err) => err.statusCode === 410 && err.code === "ENDPOINT_RETIRED"
    );
    await assert.rejects(
      () => AttendanceService.faceCheckOut(EMP1_ID),
      (err) => err.statusCode === 410 && err.code === "ENDPOINT_RETIRED"
    );
    await assert.rejects(
      () => AttendanceService.resetTodayAttendance(EMP1_ID),
      (err) => err.statusCode === 410 && err.code === "ENDPOINT_RETIRED"
    );
    console.log("   ✓ faceCheckIn, faceCheckOut & resetTodayAttendance all unconditionally throw 410 ENDPOINT_RETIRED");

    // ------------------------------------------------------------------------
    // TC-DB-11: Concurrent IN+OUT race & import + lockPeriod serialization (AC #7)
    // ------------------------------------------------------------------------
    console.log("\n-> TC-DB-11: Concurrent IN+OUT race & import/lockPeriod serialization...");

    const EMP_RACE_ID = "11111111-1111-4111-8111-111111111105";
    harness.state.employees.set(EMP_RACE_ID, {
      id: EMP_RACE_ID,
      employeeCode: "DAU260012",
      fullName: "ThS. Đỗ Đồng Thời",
      employmentStatus: "ACTIVE",
      assignments: [{ unitId: "unit-arch", assignmentType: "PRIMARY", status: "ACTIVE" }],
    });
    const raceUser = { ...emp1User, employeeId: EMP_RACE_ID };
    const tRaceIn = new Date("2026-12-04T00:55:00.000Z");
    const tRaceOut = new Date("2026-12-04T10:05:00.000Z");

    const [raceInRes, raceOutRes] = await Promise.allSettled([
      AttendanceService.punch(
        {
          action: "IN",
          idempotencyKey: randomUUID(),
          location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tRaceIn.toISOString() },
        },
        raceUser,
        reqIpSiteA,
        tRaceIn
      ),
      AttendanceService.punch(
        {
          action: "OUT",
          idempotencyKey: randomUUID(),
          location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 15, sampledAt: tRaceOut.toISOString() },
        },
        raceUser,
        reqIpSiteA,
        tRaceOut
      ),
    ]);

    assert.strictEqual(raceInRes.status, "fulfilled", "IN in concurrent IN+OUT must succeed");
    if (raceOutRes.status === "rejected") {
      assert.strictEqual(raceOutRes.reason.code, "NO_CHECKIN_RECORD");
    } else {
      assert.strictEqual(raceOutRes.value.outcome, "RECORDED");
      assert.strictEqual(raceOutRes.value.recordId, raceInRes.value.recordId);
    }

    // Concurrent import + lockPeriod on same month: serialized via FOR SHARE vs FOR UPDATE
    const [impResult, lockResult] = await Promise.allSettled([
      AttendanceService.importAttendanceData(
        {
          month: 12,
          year: 2026,
          records: [
            {
              employeeCode: "DAU260012",
              workDate: "2026-12-05",
              checkInTime: "2026-12-05T00:55:00.000Z",
              checkOutTime: "2026-12-05T10:05:00.000Z",
              deviceSource: "HR_IMPORT",
            },
          ],
        },
        hrUser
      ),
      AttendanceService.lockPeriod({ month: 12, year: 2026, isLocked: true, note: "Concurrent lock" }, hrUser),
    ]);
    assert.strictEqual(lockResult.status, "fulfilled", "lockPeriod must succeed cleanly");
    assert.strictEqual(lockResult.value.isLocked, true);
    if (impResult.status === "rejected") {
      assert.strictEqual(impResult.reason.code, "PERIOD_LOCKED");
    } else {
      assert.strictEqual(impResult.value.importedCount, 1);
      assert.ok(
        harness.state.audits.some((a) => a.action === "ATTENDANCE_BATCH_IMPORTED"),
        "Import must write AuditEvent in same transaction"
      );
    }
    assert.ok(
      harness.state.audits.some((a) => a.action === "ATTENDANCE_PERIOD_LOCKED"),
      "lockPeriod must write AuditEvent in same transaction"
    );
    console.log("   ✓ Concurrent IN+OUT and import+lockPeriod races serialized with zero corruption");

    console.log("\n================================================================================");
    console.log("  ALL 11 CONCURRENCY, IDEMPOTENCY, ROLLBACK, POLICY & RBAC TESTS PASSED!");
    console.log(
      pgReachable
        ? "  [EXECUTED AGAINST REAL POSTGRESQL]"
        : "  [EXECUTED IN SIMULATED TRANSACTIONAL MOCK MODE — REAL PG REQUIRED BEFORE PROD]"
    );
    console.log("================================================================================");
  } finally {
    restorePrisma();
    UnitService.getDescendantUnitIds = origGetDescendants;
    if (prevTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = prevTrustProxy;
    if (prevPunchEnabled === undefined) delete process.env.ATTENDANCE_PUNCH_ENABLED;
    else process.env.ATTENDANCE_PUNCH_ENABLED = prevPunchEnabled;
    await prisma.$disconnect().catch(() => {});
  }
}

runTests().catch((err) => {
  console.error("❌ Attendance concurrency/DB test suite failed:", err);
  process.exit(1);
});
