import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { tsImport } from "tsx/esm/api";
import { CreateEmployeeSchema } from "@bahau/contracts";

// Run after building contracts. Set BAHAU_EMPLOYEE_QA_DATABASE_URL to a disposable
// loopback database named bahau_employee_qa with the Prisma schema applied to enable HTTP tests.
const isolatedDatabaseUrl = process.env.BAHAU_EMPLOYEE_QA_DATABASE_URL;
if (isolatedDatabaseUrl) {
  const url = new URL(isolatedDatabaseUrl);
  assert.ok(["postgresql:", "postgres:"].includes(url.protocol), "Use PostgreSQL for integration tests.");
  assert.equal(url.hostname, "127.0.0.1", "Use a loopback-only database.");
  assert.equal(url.pathname, "/bahau_employee_qa", "Use the dedicated disposable database.");
  assert.ok([...url.searchParams.keys()].every((key) => ["schema", "connect_timeout"].includes(key)));
  process.env.DATABASE_URL = isolatedDatabaseUrl;
  process.env.NODE_ENV = "test";
}

const validInput = {
  fullName: "  Nguyễn Kiểm Thử  ",
  gender: "FEMALE",
  dateOfBirth: "2000-02-29",
  idCardNumber: "091234567890",
  idCardIssueDate: "2018-03-14",
  idCardIssuePlace: "Cục Cảnh sát QLHC",
  workEmail: "  QA.EMPLOYEE@DAU.EDU.VN  ",
  personalEmail: "  QA.PERSONAL@EXAMPLE.COM  ",
  hireDate: "2034-04-15",
  initialUnitId: "7fca2f4d-0734-4a7a-b07c-ec48759d67f0",
  initialPositionId: "75f6865a-c8ad-4fa3-bac5-d8468e42a789",
};

test("employee contract normalizes input and defaults to creating an account", () => {
  const result = CreateEmployeeSchema.parse(validInput);
  assert.equal(result.fullName, "Nguyễn Kiểm Thử");
  assert.equal(result.workEmail, "qa.employee@dau.edu.vn");
  assert.equal(result.personalEmail, "qa.personal@example.com");
  assert.equal(result.hireDate, validInput.hireDate);
  assert.equal(result.employeeCode, undefined);
  assert.equal(result.createUserAccount, true);
  assert.equal(result.employmentStatus, "ACTIVE");
});

test("employee contract reports invalid fields and date relationships", () => {
  const cases = [
    [{ hireDate: "2034-02-30" }, "hireDate"],
    [{ hireDate: "2000-02-29" }, "hireDate"],
    [{ idCardIssueDate: "1999-08-01" }, "idCardIssueDate"],
    [{ idCardNumber: "AB1234567890" }, "idCardNumber"],
    [{ idCardNumber: "1234567890" }, "idCardNumber"],
    [{ workEmail: "not-an-email" }, "workEmail"],
    [{ phoneNumber: "abc123456" }, "phoneNumber"],
    [{ initialUnitId: "missing-unit-id" }, "initialUnitId"],
    [{ initialPositionId: undefined }, "initialPositionId"],
    [{ employmentStatus: "RETIRED" }, "createUserAccount"],
  ];
  for (const [overrides, field] of cases) {
    const result = CreateEmployeeSchema.safeParse({ ...validInput, ...overrides });
    assert.equal(result.success, false, `${field} should fail for ${JSON.stringify(overrides)}`);
    assert.ok(result.error.issues.some((issue) => issue.path.join(".") === field));
  }
  assert.equal(CreateEmployeeSchema.safeParse({
    ...validInput, employmentStatus: "RETIRED", createUserAccount: false,
    idCardNumber: "123456789", idCardIssueDate: "2034-04-16",
  }).success, true);
});

test("employee code sequence uses hire year and skips custom codes", async () => {
  const { EmployeeService } = await tsImport("../apps/api/src/services/employee.service.ts", import.meta.url);
  const source = ["DAU340003", "DAU340041", "DAU34421A", "DAU3499990", "DAU34TEMP", "DAU359999"];
  const tx = { employee: { findMany: ({ where, select }) => {
    assert.deepEqual(select, { employeeCode: true });
    return source.filter((code) => code.startsWith(where.employeeCode.startsWith))
      .map((employeeCode) => ({ employeeCode }));
  } } };
  assert.equal(await EmployeeService.generateEmployeeCode("2034-04-15", tx), "DAU340042");
  assert.equal(await EmployeeService.generateEmployeeCode("2036-01-01", tx), "DAU360001");
  await assert.rejects(EmployeeService.generateEmployeeCode("2035-12-31", tx), {
    statusCode: 409, code: "CONFLICT_STATE",
  });
});

test("employee creation HTTP transaction on isolated PostgreSQL", {
  skip: !isolatedDatabaseUrl && "Set BAHAU_EMPLOYEE_QA_DATABASE_URL to run the PostgreSQL scenarios.",
}, async (t) => {
  const { prisma } = await import("@bahau/database");
  const { app } = await tsImport("../apps/api/src/app.ts", import.meta.url);
  const [database] = await prisma.$queryRaw`SELECT current_database() AS name`;
  assert.equal(database.name, "bahau_employee_qa");
  assert.equal(await prisma.role.count(), 0, "Integration requires a fresh disposable database.");

  const tag = `qa-employee-${randomUUID().slice(0, 8)}`;
  const email = (suffix) => `${tag}-${suffix}@dau.edu.vn`;
  const fixture = {};
  t.after(async () => {
    const employees = await prisma.employee.findMany({ where: { workEmail: { startsWith: tag } }, select: { id: true } });
    const employeeIds = employees.map(({ id }) => id);
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: employeeIds } } });
    await prisma.employmentEvent.deleteMany({ where: { employeeId: { in: employeeIds } } });
    await prisma.employmentAssignment.deleteMany({ where: { employeeId: { in: employeeIds } } });
    await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
    if (fixture.hrRole) await prisma.role.delete({ where: { id: fixture.hrRole.id } });
    if (fixture.employeeRole) await prisma.role.delete({ where: { id: fixture.employeeRole.id } });
    if (fixture.permission) await prisma.permission.delete({ where: { id: fixture.permission.id } });
    if (fixture.unit) await prisma.organizationalUnit.delete({ where: { id: fixture.unit.id } });
    if (fixture.position) await prisma.position.delete({ where: { id: fixture.position.id } });
    await prisma.$disconnect();
  });

  fixture.hrRole = await prisma.role.create({ data: { code: "ROLE_HR_OFFICER", name: "QA HR" } });
  fixture.permission = await prisma.permission.create({ data: { code: "employee:create", module: "EMPLOYEE", action: "CREATE" } });
  await prisma.rolePermission.create({ data: { roleId: fixture.hrRole.id, permissionId: fixture.permission.id } });
  const hr = await prisma.user.create({ data: { email: email("hr"), passwordHash: "fixture-unused" } });
  await prisma.roleAssignment.create({ data: { userId: hr.id, roleId: fixture.hrRole.id } });
  const hrSession = await prisma.session.create({ data: { userId: hr.id, expiresAt: new Date(Date.now() + 300_000) } });
  fixture.unit = await prisma.organizationalUnit.create({ data: { code: tag, name: "Khoa thử nghiệm", unitType: "FACULTY" } });
  fixture.position = await prisma.position.create({ data: { code: tag, name: "Giảng viên thử nghiệm", positionType: "ACADEMIC" } });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const api = `http://127.0.0.1:${server.address().port}/api/v1`;
  const payload = (suffix, sequence, overrides = {}) => ({
    ...validInput, workEmail: email(suffix), idCardNumber: `092000000${String(sequence).padStart(3, "0")}`,
    initialUnitId: fixture.unit.id, initialPositionId: fixture.position.id, ...overrides,
  });
  const post = async (path, data, token) => {
    const response = await fetch(`${api}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify(data),
    });
    return { status: response.status, cacheControl: response.headers.get("cache-control"), body: await response.json() };
  };
  const create = (input) => post("/employees", input, hrSession.id);

  await t.test("authorization, bad input and account setup failure leave no partial profile", async () => {
    const input = payload("rollback", 1);
    assert.equal((await post("/employees", input)).status, 401);
    assert.equal((await create({ ...input, hireDate: "2034-02-30" })).status, 422);
    assert.equal((await create({ ...input, initialUnitId: randomUUID() })).status, 404);
    await prisma.position.update({ where: { id: fixture.position.id }, data: { isActive: false } });
    try {
      assert.equal((await create(input)).status, 422);
    } finally {
      await prisma.position.update({ where: { id: fixture.position.id }, data: { isActive: true } });
    }
    await prisma.position.update({ where: { id: fixture.position.id }, data: { positionType: "MANAGEMENT" } });
    try {
      assert.equal((await create(input)).status, 422);
    } finally {
      await prisma.position.update({ where: { id: fixture.position.id }, data: { positionType: "ACADEMIC" } });
    }
    const result = await create(input);
    assert.equal(result.status, 503);
    assert.equal(result.body.error.code, "SYSTEM_NOT_READY");
    assert.equal(await prisma.user.count({ where: { email: input.workEmail } }), 0);
    assert.equal(await prisma.employee.count({ where: { workEmail: input.workEmail } }), 0);
  });

  fixture.employeeRole = await prisma.role.create({ data: { code: "ROLE_EMPLOYEE", name: "QA employee" } });
  let created;
  await t.test("creates account, primary assignment, hiring event and audit atomically", async () => {
    const prior = payload("legacy-code", 2, { employeeCode: "DAU340041", createUserAccount: false });
    const custom = payload("custom-code", 3, { employeeCode: "DAU34TEMP", createUserAccount: false });
    for (const input of [prior, custom]) {
      const result = await create(input);
      assert.equal(result.status, 201);
      assert.equal(result.body.data.employeeCode, input.employeeCode);
      assert.equal(result.body.data.userId, null);
      assert.equal(result.body.data.temporaryPassword, undefined);
      assert.equal(await prisma.user.count({ where: { email: input.workEmail } }), 0);
    }

    const result = await create(payload("with-account", 4, { workEmail: email("with-account").toUpperCase() }));
    assert.equal(result.status, 201);
    assert.match(result.cacheControl ?? "", /no-store/);
    created = result.body.data;
    assert.equal(created.employeeCode, "DAU340042");
    assert.equal(created.workEmail, email("with-account"));
    assert.equal(created.hireDate, validInput.hireDate);
    assert.ok(typeof created.temporaryPassword === "string" && created.temporaryPassword.length >= 16);
    const employee = await prisma.employee.findUniqueOrThrow({
      where: { id: created.id }, include: { assignments: true, user: { include: { roleAssignments: true } }, events: true },
    });
    assert.equal(employee.user.id, created.userId);
    assert.ok(employee.user.passwordHash.startsWith("$argon2id$") && employee.user.passwordHash !== created.temporaryPassword);
    assert.deepEqual(employee.user.roleAssignments.map(({ roleId }) => roleId), [fixture.employeeRole.id]);
    assert.equal(employee.assignments.length, 1);
    assert.equal(employee.assignments[0].assignmentType, "PRIMARY");
    assert.equal(employee.assignments[0].unitId, fixture.unit.id);
    assert.equal(employee.assignments[0].positionId, fixture.position.id);
    assert.equal(employee.assignments[0].startDate.toISOString().slice(0, 10), validInput.hireDate);
    assert.deepEqual(employee.events.map(({ eventType }) => eventType), ["HIRED"]);
    assert.equal(employee.events[0].effectiveDate.toISOString().slice(0, 10), validInput.hireDate);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: created.id, action: "EMPLOYEE_CREATED" } });
    assert.equal(audit.userId, hr.id);
    assert.equal(audit.diffData.after.employeeCode, created.employeeCode);
    assert.ok(!JSON.stringify(audit.diffData).includes(created.temporaryPassword), "Audit must omit the temporary password");

    const login = await post("/auth/login", { email: employee.workEmail, password: created.temporaryPassword });
    assert.equal(login.status, 200);
    assert.equal(login.body.data.user.employeeId, created.id);
    assert.equal((await post("/employees", payload("forbidden", 5), login.body.data.sessionId)).status, 403);
  });

  await t.test("duplicate code, identity number and email each fail without side effects", async () => {
    const attempts = [
      payload("duplicate-code", 6, { employeeCode: created.employeeCode }),
      payload("duplicate-id", 4),
      payload("duplicate-email", 7, { workEmail: created.workEmail.toUpperCase() }),
    ];
    for (const input of attempts) {
      const result = await create(input);
      assert.equal(result.status, 409);
      assert.equal(result.body.error.code, "CONFLICT_STATE");
    }
    assert.equal(await prisma.employee.count({ where: { workEmail: { startsWith: tag } } }), 3);
    assert.equal(await prisma.user.count({ where: { email: { startsWith: tag } } }), 2);
  });

  await t.test("competing creates with different identities get distinct sequential codes", async () => {
    const responses = await Promise.all([
      create(payload("concurrent-a", 8, { createUserAccount: false })),
      create(payload("concurrent-b", 9, { createUserAccount: false })),
    ]);
    assert.deepEqual(responses.map((result) => result.status), [201, 201]);
    assert.deepEqual(responses.map((result) => result.body.data.employeeCode).sort(), ["DAU340043", "DAU340044"]);
  });
});
