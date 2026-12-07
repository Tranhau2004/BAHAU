import assert from "node:assert/strict";
import { httpRequest } from "./e2e/helpers/http.mjs";
import { ProcessManager, waitForPort } from "./e2e/helpers/process-manager.mjs";

async function loginAs(baseUrl, email) {
  const res = await httpRequest(`${baseUrl}/api/v1/auth/login`, "POST", {}, {
    email,
    password: "Admin@123456",
  });
  assert.strictEqual(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.bodyJson)}`);
  const token = res.bodyJson?.data?.sessionId;
  assert.ok(token, `Missing sessionId for ${email}`);
  return {
    token,
    user: res.bodyJson?.data?.user,
    headers: { Authorization: `Bearer ${token}` },
  };
}

async function runRewardsOvertimeTests() {
  console.log("================================================================================");
  console.log("  BAHAU Integration Test: Rewards (Achievements) & Overtime (BLLD 2019 + Payroll)");
  console.log("================================================================================");

  const pm = new ProcessManager();
  const testPort = "4029";
  const baseUrl = `http://127.0.0.1:${testPort}`;

  try {
    const entry = pm.spawn("api-rewards-test", "npm", ["run", "dev", "--workspace=apps/api"], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: testPort, NODE_ENV: "test" },
    });

    console.log(`\n[BOOT] Waiting for API server on port ${testPort}...`);
    const ready = await waitForPort(Number(testPort), "127.0.0.1", 30000, entry);
    assert.ok(ready, `API server must boot on port ${testPort}`);
    console.log(`[BOOT] API server ready on ${baseUrl}`);

    // --------------------------------------------------------------------------
    // TC-RO-01: Authentication Enforcement (401)
    // --------------------------------------------------------------------------
    console.log("\n-> TC-RO-01: Authentication enforcement on Rewards & Overtime endpoints (401)...");
    const guarded = [
      { method: "GET", path: "/api/v1/rewards/summary" },
      { method: "GET", path: "/api/v1/rewards" },
      { method: "POST", path: "/api/v1/rewards" },
      { method: "GET", path: "/api/v1/overtime" },
      { method: "POST", path: "/api/v1/overtime/estimate" },
      { method: "POST", path: "/api/v1/overtime" },
    ];
    for (const ep of guarded) {
      const res = await httpRequest(`${baseUrl}${ep.path}`, ep.method);
      assert.strictEqual(res.status, 401, `${ep.method} ${ep.path} must return 401`);
      assert.strictEqual(res.bodyJson?.error?.code, "UNAUTHENTICATED");
    }
    console.log("   ✓ Verified 6/6 endpoints strictly enforce 401 UNAUTHENTICATED");

    // --------------------------------------------------------------------------
    // Login 3 roles
    // --------------------------------------------------------------------------
    const empSession = await loginAs(baseUrl, "employee@dau.edu.vn");
    const hrSession = await loginAs(baseUrl, "hrspecialist@dau.edu.vn");
    // Reward approval is Rector-only (Wave1 stripped SYSADMIN from business approve paths)
    const adminSession = await loginAs(baseUrl, "rector@dau.edu.vn");
    const targetEmployeeId = empSession.user?.employeeId;
    assert.ok(targetEmployeeId, "Employee must have employeeId");
    console.log(`   ✓ Logged in 3 roles (target employeeId: ${targetEmployeeId})`);

    // --------------------------------------------------------------------------
    // TC-RO-02: RBAC Enforcement (403)
    // --------------------------------------------------------------------------
    console.log("\n-> TC-RO-02: RBAC enforcement (Lecturer cannot create/approve rewards)...");
    const forbiddenCreateReward = await httpRequest(
      `${baseUrl}/api/v1/rewards`,
      "POST",
      empSession.headers,
      {
        employeeId: targetEmployeeId,
        title: "Tự thưởng trái phép",
        category: "ACHIEVEMENT",
        amount: 1000000,
        month: 10,
        year: 2026,
        reason: "Kiểm thử phân quyền",
      }
    );
    assert.strictEqual(forbiddenCreateReward.status, 403, "Lecturer must get 403 on POST /rewards");

    // HR creates a PENDING reward for month 10/2026
    const hrCreateReward = await httpRequest(
      `${baseUrl}/api/v1/rewards`,
      "POST",
      hrSession.headers,
      {
        employeeId: targetEmployeeId,
        title: "Thưởng đạt 130% doanh số tuyển sinh tháng 10",
        category: "SALES_TARGET",
        amount: 3000000,
        month: 10,
        year: 2026,
        awardDate: "2026-10-15",
        achievementMetric: "130% chỉ tiêu (52/40 hồ sơ)",
        reason: "Hoàn thành vượt mức chỉ tiêu tư vấn tuyển sinh đợt bổ sung.",
      }
    );
    assert.strictEqual(
      hrCreateReward.status,
      201,
      `HR should create reward (got ${hrCreateReward.status}: ${JSON.stringify(hrCreateReward.bodyJson)})`
    );
    const createdRewardId = hrCreateReward.bodyJson?.data?.id;
    assert.ok(createdRewardId, "Created reward must return id");
    assert.strictEqual(hrCreateReward.bodyJson?.data?.status, "PENDING");

    // HR cannot approve reward (only RECTOR / SYSADMIN)
    const hrTryApprove = await httpRequest(
      `${baseUrl}/api/v1/rewards/${createdRewardId}/approve`,
      "POST",
      hrSession.headers,
      {}
    );
    assert.strictEqual(hrTryApprove.status, 403, "HR must get 403 trying to approve reward");
    console.log("   ✓ RBAC enforced for create/approve reward across all 3 roles");

    // --------------------------------------------------------------------------
    // TC-RO-03: Overtime Formula (150% / 200% / 300%) & Tax-Exempt Split
    // --------------------------------------------------------------------------
    console.log("\n-> TC-RO-03: Overtime formula (150%/200%/300%) & PIT tax-exempt split...");
    const estWeekday = await httpRequest(
      `${baseUrl}/api/v1/overtime/estimate`,
      "POST",
      empSession.headers,
      { hours: 4, dayType: "WEEKDAY" }
    );
    assert.strictEqual(estWeekday.status, 200);
    assert.strictEqual(estWeekday.bodyJson.data.multiplier, 1.5);
    assert.strictEqual(
      estWeekday.bodyJson.data.taxableAmount + estWeekday.bodyJson.data.taxExemptAmount,
      estWeekday.bodyJson.data.totalAmount
    );

    const estWeekend = await httpRequest(
      `${baseUrl}/api/v1/overtime/estimate`,
      "POST",
      empSession.headers,
      { hours: 4, dayType: "WEEKEND" }
    );
    assert.strictEqual(estWeekend.status, 200);
    assert.strictEqual(estWeekend.bodyJson.data.multiplier, 2.0);
    assert.strictEqual(
      estWeekend.bodyJson.data.taxExemptAmount,
      estWeekend.bodyJson.data.taxableAmount,
      "200% OT must split 50% taxable / 50% tax-exempt"
    );

    const estHoliday = await httpRequest(
      `${baseUrl}/api/v1/overtime/estimate`,
      "POST",
      empSession.headers,
      { hours: 2, dayType: "HOLIDAY" }
    );
    assert.strictEqual(estHoliday.status, 200);
    assert.strictEqual(estHoliday.bodyJson.data.multiplier, 3.0);
    assert.ok(
      estHoliday.bodyJson.data.taxExemptAmount > estHoliday.bodyJson.data.taxableAmount,
      "300% OT tax-exempt portion (200%) must exceed taxable portion (100%)"
    );
    console.log(
      `   ✓ Verified OT formulas: 150%=${estWeekday.bodyJson.data.totalAmount.toLocaleString("vi-VN")}đ, 200%=${estWeekend.bodyJson.data.totalAmount.toLocaleString("vi-VN")}đ, 300%=${estHoliday.bodyJson.data.totalAmount.toLocaleString("vi-VN")}đ`
    );

    // --------------------------------------------------------------------------
    // TC-RO-04: Overtime Submission + Monthly 40h Cap Enforcement
    // --------------------------------------------------------------------------
    console.log("\n-> TC-RO-04: Overtime submission & monthly 40-hour statutory limit...");
    // Keep OT inside Oct/2026 so TC-RO-05 payslip sync can observe the approval.
    // Clear leftover rows for this employee/day first to avoid 409 on re-runs.
    const uniqueOtDay = String(1 + (Date.now() % 28)).padStart(2, "0");
    const uniqueOtDate = `2026-10-${uniqueOtDay}`;
    try {
      const { prisma } = await import("@bahau/database");
      await prisma.overtimeRequest.deleteMany({
        where: {
          employeeId: targetEmployeeId,
          workDate: new Date(`${uniqueOtDate}T00:00:00.000Z`),
        },
      });
    } catch {
      // ignore cleanup failures
    }
    const otCreate = await httpRequest(
      `${baseUrl}/api/v1/overtime`,
      "POST",
      empSession.headers,
      {
        workDate: uniqueOtDate,
        startTime: "08:00",
        endTime: "13:00",
        hours: 5,
        dayType: "WEEKEND",
        reason: `Chấm đồ án tốt nghiệp và tổng hợp điểm cuối tuần (${uniqueOtDate}).`,
      }
    );
    assert.strictEqual(
      otCreate.status,
      201,
      `Lecturer OT create failed: ${JSON.stringify(otCreate.bodyJson)}`
    );
    const createdOt = otCreate.bodyJson.data;
    assert.strictEqual(createdOt.status, "PENDING");
    assert.strictEqual(createdOt.multiplier, 2);

    // Test 40h monthly limit in a unique future month (create 3x12h = 36h, then 5h must fail with 422)
    const limitMonth = String(1 + ((Date.now() >> 3) % 12)).padStart(2, "0");
    const limitYear = 2098;
    const limitDays = [`${limitYear}-${limitMonth}-05`, `${limitYear}-${limitMonth}-12`, `${limitYear}-${limitMonth}-19`];
    const tempOtIds = [];
    for (const day of limitDays) {
      const r = await httpRequest(
        `${baseUrl}/api/v1/overtime`,
        "POST",
        empSession.headers,
        {
          workDate: day,
          startTime: "08:00",
          endTime: "20:00",
          hours: 12,
          dayType: "WEEKDAY",
          reason: "Kiểm thử giới hạn trần làm thêm giờ tháng test",
        }
      );
      assert.strictEqual(r.status, 201, `OT create failed for ${day}: ${JSON.stringify(r.bodyJson)}`);
      tempOtIds.push(r.bodyJson.data.id);
    }
    const overLimitRes = await httpRequest(
      `${baseUrl}/api/v1/overtime`,
      "POST",
      empSession.headers,
      {
        workDate: `${limitYear}-${limitMonth}-26`,
        startTime: "17:30",
        endTime: "22:30",
        hours: 5,
        dayType: "WEEKDAY",
        reason: "Vượt quá 40 giờ trong tháng test",
      }
    );
    assert.strictEqual(overLimitRes.status, 422, "Exceeding 40h/month must return 422");
    assert.strictEqual(overLimitRes.bodyJson?.error?.code, "OVERTIME_MONTHLY_LIMIT_EXCEEDED");

    for (const tid of tempOtIds) {
      await httpRequest(`${baseUrl}/api/v1/overtime/${tid}`, "DELETE", empSession.headers);
    }
    console.log("   ✓ Enforced 40h/month OT limit (422 OVERTIME_MONTHLY_LIMIT_EXCEEDED) & cleaned up");

    // --------------------------------------------------------------------------
    // TC-RO-05: End-to-End Approval -> Payroll Engine Sync & PDF Export
    // --------------------------------------------------------------------------
    console.log("\n-> TC-RO-05: Approve Reward & OT -> Automatic Payroll & PIT Tax-Exempt Sync...");

    const beforePayRes = await httpRequest(
      `${baseUrl}/api/v1/payroll/my-payslip?month=10&year=2026`,
      "GET",
      empSession.headers
    );
    assert.strictEqual(beforePayRes.status, 200);
    const beforePayslip = beforePayRes.bodyJson.data;

    // Admin approves reward (+3,000,000đ)
    const approveRewardRes = await httpRequest(
      `${baseUrl}/api/v1/rewards/${createdRewardId}/approve`,
      "POST",
      adminSession.headers,
      { decisionNumber: "QĐ-KT/2026/TEST-10" }
    );
    assert.strictEqual(approveRewardRes.status, 200);
    assert.strictEqual(approveRewardRes.bodyJson.data.status, "APPROVED");

    // HR approves overtime (+5h WEEKEND)
    const approveOtRes = await httpRequest(
      `${baseUrl}/api/v1/overtime/${createdOt.id}/approve`,
      "POST",
      hrSession.headers,
      {}
    );
    assert.strictEqual(approveOtRes.status, 200);
    assert.strictEqual(approveOtRes.bodyJson.data.status, "APPROVED");

    // Re-fetch payslip for month 10/2026 AFTER approval
    const afterPayRes = await httpRequest(
      `${baseUrl}/api/v1/payroll/my-payslip?month=10&year=2026`,
      "GET",
      empSession.headers
    );
    assert.strictEqual(afterPayRes.status, 200);
    const afterPayslip = afterPayRes.bodyJson.data;

    const rewardDelta = afterPayslip.achievementBonus - (beforePayslip.achievementBonus || 0);
    const otPayDelta = afterPayslip.overtimeWorkPay - (beforePayslip.overtimeWorkPay || 0);
    const otHoursDelta = afterPayslip.overtimeWorkHours - (beforePayslip.overtimeWorkHours || 0);
    const grossDelta = afterPayslip.grossIncome - beforePayslip.grossIncome;

    assert.strictEqual(rewardDelta, 3000000, "Approved reward must add exact 3,000,000đ");
    assert.strictEqual(otHoursDelta, 5, "Approved OT must add exact 5 hours");
    assert.strictEqual(otPayDelta, createdOt.totalAmount, "Approved OT pay must match calculated amount");
    assert.strictEqual(
      grossDelta,
      3000000 + createdOt.totalAmount,
      "Gross income must increase by exact reward + OT amount"
    );
    assert.ok(
      afterPayslip.overtimeTaxExemptAmount >= createdOt.taxExemptAmount,
      "Payslip must carry OT tax-exempt deduction"
    );

    const pdfRes = await fetch(`${baseUrl}/api/v1/payroll/payslip/my/pdf?month=10&year=2026`, {
      headers: empSession.headers,
    });
    assert.strictEqual(pdfRes.status, 200, "Payslip PDF export must succeed");
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.ok(pdfBuf.subarray(0, 4).toString() === "%PDF", "Response must be valid PDF bytes");

    console.log(
      `   ✓ Verified Payroll sync: +${rewardDelta.toLocaleString("vi-VN")}đ reward, +${otPayDelta.toLocaleString("vi-VN")}đ OT (${otHoursDelta}h), PDF size=${pdfBuf.length} bytes`
    );

    console.log("\n================================================================================");
    console.log("  ALL REWARDS & OVERTIME INTEGRATION TESTS PASSED! (5/5)");
    console.log("================================================================================\n");
  } finally {
    await pm.stopAll();
  }
}

runRewardsOvertimeTests().catch((err) => {
  console.error("\n❌ Rewards & Overtime test failed:", err);
  process.exit(1);
});
