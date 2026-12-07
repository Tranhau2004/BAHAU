/**
 * Static verification for Wave 1 CRITICAL fixes (no DB required).
 * Exit 0 = all assertions pass.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const checks = [];
function assert(name, cond, detail = "") {
  checks.push({ name, ok: Boolean(cond), detail });
}

const auth = read("apps/api/src/services/auth.service.ts");
assert(
  "Auth mock admin is ROLE_SYSADMIN only",
  /roles:\s*\["ROLE_SYSADMIN"\]/.test(auth) &&
    !/roles:\s*\["ROLE_SYSADMIN",\s*"ROLE_HR_OFFICER",\s*"ROLE_RECTOR"\]/.test(auth)
);
assert(
  "AuthService no longer auto-inherits ROLE_RECTOR for SysAdmin",
  /ROLE_SYSADMIN no longer inherits ROLE_RECTOR/.test(auth)
);

const authCtx = read("apps/web/src/context/AuthContext.tsx");
assert("AuthContext maps ROLE_RECTOR → RECTOR", /ROLE_RECTOR:\s*"RECTOR"/.test(authCtx));
assert("AuthContext maps ROLE_UNIT_HEAD → UNIT_HEAD", /ROLE_UNIT_HEAD:\s*"UNIT_HEAD"/.test(authCtx));
assert(
  "AuthContext ROLE_PRIORITY keeps 5 distinct roles",
  /"SYSTEM_ADMIN"[\s\S]*"RECTOR"[\s\S]*"HR_SPECIALIST"[\s\S]*"UNIT_HEAD"[\s\S]*"LECTURER"/.test(
    authCtx
  )
);

const leaveUi = read("apps/web/src/components/Leave.tsx");
assert(
  "Leave UI does not treat SYSTEM_ADMIN as Rector approver",
  !/\(role === 'RECTOR' \|\| role === 'SYSTEM_ADMIN'\)/.test(leaveUi)
);
assert(
  "Leave UI prefers business roles over SysAdmin",
  /Prefer business roles over technical SysAdmin/.test(leaveUi)
);

const login = read("apps/web/src/components/Login.tsx");
assert("Login mapToUiRole handles UNIT_HEAD", /case 'UNIT_HEAD':/.test(login));
assert("Login mapToUiRole handles SYSTEM_ADMIN", /case 'SYSTEM_ADMIN':/.test(login));

const schema = read("packages/database/prisma/schema.prisma");
assert("Prisma LeaveLedgerAction includes REVERSAL", /enum LeaveLedgerAction[\s\S]*REVERSAL/.test(schema));

const contracts = read("packages/contracts/src/leave/index.ts");
assert("Contracts LeaveLedgerActionEnum includes REVERSAL", /"REVERSAL"/.test(contracts));

const ledger = read("apps/api/src/services/leave-ledger.service.ts");
assert("Ledger balance handles REVERSAL", /case "REVERSAL"/.test(ledger));
assert('reverseApprovedUse writes action: "REVERSAL"', /action:\s*"REVERSAL"/.test(ledger));

const leaveSvc = read("apps/api/src/services/leave.service.ts");
assert("cancelLeaveRequest calls reverseApprovedUse", /reverseApprovedUse\(/.test(leaveSvc));
assert("Leave cancel guards PERIOD_LOCKED", /PERIOD_LOCKED/.test(leaveSvc));

const payroll = read("apps/api/src/services/payroll.service.ts");
assert("Payroll includes ON_LEAVE employmentStatus", /"ON_LEAVE"/.test(payroll));
assert(
  "Payroll missing timesheet defaults actualWorkDays to 0 (single)",
  /Missing timesheet must NOT default to full-month pay[\s\S]{0,120}actualWorkDays = timesheet[\s\S]{0,120}: 0/.test(
    payroll
  )
);
assert(
  "Payroll missing timesheet is 0 only after attendance initialized (snapshot)",
  /missing timesheet = 0 payable days/i.test(payroll) &&
    /attendancePeriodInitialized\s*\?\s*0\s*:\s*standardWorkDays/.test(payroll)
);

const payUi = read("apps/web/src/app/payroll/page.tsx");
assert(
  "Payroll UI shows LOCKED → PAID confirm button",
  /period\?\.status === 'LOCKED'/.test(payUi) && /handlePayPeriod/.test(payUi)
);

const rewards = read("apps/api/src/services/rewards-overtime.service.ts");
assert("Rewards resolveAllowedUnitIds scopes UNIT_HEAD", /resolveAllowedUnitIds/.test(rewards));
assert("Rewards autoApprove blocked for self", /!isSelfTarget/.test(rewards));
assert("OT approve anti-self", /ANTI_SELF_APPROVAL/.test(rewards));
assert("OT approve respects PAYROLL_PERIOD_LOCKED", /PAYROLL_PERIOD_LOCKED/.test(rewards));

const outbox = read("apps/api/src/services/outbox.service.ts");
assert("Outbox has resolveNotificationRecipients", /resolveNotificationRecipients/.test(outbox));
assert(
  "LEAVE_REQUEST_APPROVED resolves employee.userId",
  /LEAVE_REQUEST_APPROVED[\s\S]{0,900}lr\?\.employee\?\.userId/.test(outbox)
);
assert(
  "TENURE_APPOINTED prefers payload.userId before aggregateId",
  /TENURE_APPOINTED[\s\S]{0,200}payload\.userId[\s\S]{0,80}payload\.employeeId[\s\S]{0,80}event\.aggregateId/.test(
    outbox
  )
);

const seed = read("packages/database/prisma/seed.ts");
assert(
  "Seed ROLE_SYSADMIN lacks leave:approve_hr / trip:approve",
  /ROLE_SYSADMIN:\s*\[[^\]]+\]/s.test(seed) &&
    (() => {
      const m = seed.match(/ROLE_SYSADMIN:\s*\[([\s\S]*?)\],\s*ROLE_RECTOR:/);
      if (!m) return false;
      return !m[1].includes("leave:approve") && !m[1].includes("trip:approve");
    })()
);

const shell = read("apps/web/src/components/Shell.tsx");
assert("Shell nav has distinct SYSTEM_ADMIN + UNIT_HEAD groups", /SYSTEM_ADMIN:/.test(shell) && /UNIT_HEAD:/.test(shell));

const failed = checks.filter((c) => !c.ok);
console.log("Wave 1 static verification");
console.log("=".repeat(60));
for (const c of checks) {
  console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
}
console.log("=".repeat(60));
console.log(`${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) {
  console.error("FAILED:", failed.map((f) => f.name).join("; "));
  process.exit(1);
}
console.log("ALL STATIC CHECKS PASSED");
