/**
 * Static verification for Wave 2 Full-DB CRITICAL fixes (no DB required).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const checks = [];
function assert(name, cond) {
  checks.push({ name, ok: Boolean(cond) });
}

const schema = read("packages/database/prisma/schema.prisma");
assert("Schema has ExecutiveResolution", /model ExecutiveResolution/.test(schema));
assert("Schema has TenureApplication", /model TenureApplication/.test(schema));
assert("Schema has RecruitmentCandidate", /model RecruitmentCandidate/.test(schema));
assert("Schema has RdProject", /model RdProject /.test(schema) || /model RdProject\n/.test(schema));
assert("Schema has PostgradStudent", /model PostgradStudent/.test(schema));
assert("Schema has TeachingAssignment", /model TeachingAssignment/.test(schema));
assert("KpiPeriod has councilSignature", /councilSignature/.test(schema));

const mig = read(
  "packages/database/prisma/migrations/20260307100000_wave2_academic_persist/migration.sql"
);
assert("Migration creates executive_resolutions", /executive_resolutions/.test(mig));
assert("Migration creates teaching_assignments", /teaching_assignments/.test(mig));

const rbac = read("apps/api/src/lib/rbac.ts");
assert("rbac isBusinessGlobal exists", /export function isBusinessGlobal/.test(rbac));
assert("rbac isHrOrRector exists", /export function isHrOrRector/.test(rbac));

const leave = read("apps/api/src/services/leave.service.ts");
assert(
  "Leave global HR excludes SYSADMIN",
  !/\["ROLE_HR_OFFICER", "ROLE_RECTOR", "ROLE_SYSADMIN"\]/.test(leave)
);

const workflow = read("apps/api/src/services/workflow.service.ts");
assert(
  "Workflow global HR excludes SYSADMIN",
  !/\["ROLE_HR_OFFICER", "ROLE_RECTOR", "ROLE_SYSADMIN"\]/.test(workflow) &&
    !/ROLE_HR_OFFICER"\) \|\| currentUser\.roles\.includes\("ROLE_SYSADMIN"\)/.test(workflow)
);

const exec = read("apps/api/src/services/executive.service.ts");
assert("Executive uses executiveResolution", /prisma\.executiveResolution/.test(exec));
assert("Executive does not use auditLog", !/prisma\.auditLog/.test(exec));

const kpi = read("apps/api/src/services/kpi.service.ts");
assert(
  "KPI static seed removed",
  !/Khởi tạo các đánh giá mẫu đại học chuẩn DAU/.test(kpi) &&
    !/employeeId: "DAU260001-ID"/.test(kpi)
);
assert("KPI getUnitEvaluations reads prisma", /prisma\.kpiEvaluation\.findMany/.test(kpi));
assert("KPI finalize persists councilSignature", /councilSignature:\s*pkiResult\.signatureValue/.test(kpi));

const tenure = read("apps/api/src/services/tenure.service.ts");
const recruit = read("apps/api/src/services/recruitment.service.ts");
const rd = read("apps/api/src/services/rd.service.ts");
const postgrad = read("apps/api/src/services/postgrad.service.ts");
const workload = read("apps/api/src/services/workload.service.ts");

assert(
  "Tenure persists via prisma.tenureApplication",
  /prisma\.tenureApplication/.test(tenure)
);
assert(
  "Recruitment persists via prisma.recruitmentCandidate",
  /prisma\.recruitmentCandidate/.test(recruit)
);
assert("R&D persists via prisma.rdProject", /prisma\.rdProject/.test(rd));
assert("Postgrad persists via prisma.postgradStudent", /prisma\.postgradStudent/.test(postgrad));
assert(
  "Workload uses teachingAssignment",
  /prisma\.teachingAssignment/.test(workload)
);
assert(
  "R&D no hardcoded 218/QĐ default",
  !/218\/QĐ-ĐHKTĐN/.test(rd)
);
assert(
  "Postgrad no hardcoded 220/QĐ default",
  !/220\/QĐ-ĐHKTĐN/.test(postgrad)
);

const failed = checks.filter((c) => !c.ok);
console.log("Wave 2 static verification");
console.log("=".repeat(60));
for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.name}`);
console.log("=".repeat(60));
console.log(`${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) {
  console.error("FAILED:", failed.map((f) => f.name).join("; "));
  process.exit(1);
}
console.log("ALL WAVE2 STATIC CHECKS PASSED");
