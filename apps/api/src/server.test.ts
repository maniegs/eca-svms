import { MongoMemoryReplSet } from "mongodb-memory-server";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Express } from "express";
import request from "supertest";

let replicaSet: MongoMemoryReplSet;
let app: Express;
let User: (typeof import("./models.js"))["User"];
let connectDatabase: (typeof import("./db.js"))["connectDatabase"];
let disconnectDatabase: (typeof import("./db.js"))["disconnectDatabase"];

before(async () => {
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGODB_URI = replicaSet.getUri();
  process.env.MONGODB_DB_NAME = "eca_svms_test";
  process.env.AUTH_SECRET = "test-only-auth-secret-with-more-than-32-bytes";
  process.env.WEB_ORIGIN = "http://127.0.0.1:5173";
  Reflect.set(process.env, "NODE_ENV", "test");

  const [serverModule, dbModule, modelModule, securityModule] = await Promise.all([
    import("./server.js"),
    import("./db.js"),
    import("./models.js"),
    import("./security.js"),
  ]);
  app = serverModule.createApp();
  connectDatabase = dbModule.connectDatabase;
  disconnectDatabase = dbModule.disconnectDatabase;
  User = modelModule.User;

  await connectDatabase();
  await User.create({
    role: "host_admin",
    email: "admin@example.org",
    passwordHash: await securityModule.hashPassword("Admin-password-123"),
    status: "active",
    mustChangePassword: false,
  });
});

after(async () => {
  await disconnectDatabase();
  await replicaSet.stop();
});

describe("Phase 1 authentication and school access", () => {
  it("rejects unauthenticated API requests", async () => {
    const response = await request(app).get("/api/v1/admin/schools");
    assert.equal(response.status, 401);
  });

  it("creates a forced-change school account and blocks school access to admin routes", async () => {
    const admin = request.agent(app);
    const login = await admin
      .post("/api/v1/auth/login")
      .set("Origin", "http://127.0.0.1:5173")
      .send({ email: "admin@example.org", password: "Admin-password-123" });

    assert.equal(login.status, 200);
    assert.equal(login.body.user.role, "host_admin");

    const createSchool = await admin
      .post("/api/v1/admin/schools")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", login.body.csrfToken)
      .send({
        name: "North School",
        address: "100 Main Street",
        contactPerson: "School Contact",
        contactNumber: "+63 900 000 0000",
        email: "north@example.org",
      });

    assert.equal(createSchool.status, 201);
    assert.equal(typeof createSchool.body.temporaryPassword, "string");

    const secondSchool = await admin
      .post("/api/v1/admin/schools")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", login.body.csrfToken)
      .send({
        name: "South School",
        address: "200 Main Street",
        contactPerson: "Second Contact",
        contactNumber: "+63 900 000 0002",
        email: "south@example.org",
      });
    assert.equal(secondSchool.status, 201);

    const school = request.agent(app);
    const schoolLogin = await school
      .post("/api/v1/auth/login")
      .set("Origin", "http://127.0.0.1:5173")
      .send({
        email: "north@example.org",
        password: createSchool.body.temporaryPassword,
      });

    assert.equal(schoolLogin.status, 200);
    assert.equal(schoolLogin.body.user.mustChangePassword, true);

    const blockedAdminRoute = await school
      .get("/api/v1/admin/schools")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(blockedAdminRoute.status, 403);
    const forcedChange = await school
      .get("/api/v1/school/profile")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(forcedChange.status, 403);
    assert.equal(forcedChange.body.code, "PASSWORD_CHANGE_REQUIRED");

    const changePassword = await school
      .post("/api/v1/auth/password/change")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", schoolLogin.body.csrfToken)
      .send({
        currentPassword: createSchool.body.temporaryPassword,
        newPassword: "School-password-456",
      });
    assert.equal(changePassword.status, 200);
    assert.equal(changePassword.body.user.mustChangePassword, false);

    const ownProfile = await school
      .get(`/api/v1/school/profile?schoolId=${secondSchool.body.school.id}`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(ownProfile.status, 200);
    assert.equal(ownProfile.body.school.email, "north@example.org");

    const auditLogs = await admin
      .get("/api/v1/admin/audit-logs?action=school.created")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(auditLogs.status, 200);
    assert.equal(auditLogs.body.pagination.total, 2);

    const stillBlockedAdminRoute = await school
      .get("/api/v1/admin/schools")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(stillBlockedAdminRoute.status, 403);
    const anotherSchoolRecord = await school
      .get(`/api/v1/admin/schools/${createSchool.body.school.id}`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(anotherSchoolRecord.status, 403);

    const deactivated = await admin
      .patch(`/api/v1/admin/schools/${createSchool.body.school.id}/status`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", login.body.csrfToken)
      .send({ status: "inactive" });
    assert.equal(deactivated.status, 200);
    const revokedSession = await school
      .get("/api/v1/school/profile")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(revokedSession.status, 401);
  });

  it("rejects state-changing requests without a valid CSRF token", async () => {
    const admin = request.agent(app);
    await admin
      .post("/api/v1/auth/login")
      .set("Origin", "http://127.0.0.1:5173")
      .send({ email: "admin@example.org", password: "Admin-password-123" });

    const response = await admin
      .post("/api/v1/admin/schools")
      .set("Origin", "http://127.0.0.1:5173")
      .send({
        name: "Blocked School",
        address: "100 Main Street",
        contactPerson: "School Contact",
        contactNumber: "+63 900 000 0001",
        email: "blocked@example.org",
      });
    assert.equal(response.status, 403);
  });
});

describe("Phase 2 academic and scholarship configuration", () => {
  it("keeps academic years independent and creates immutable complete snapshots", async () => {
    const admin = request.agent(app);
    const login = await admin
      .post("/api/v1/auth/login")
      .set("Origin", "http://127.0.0.1:5173")
      .send({ email: "admin@example.org", password: "Admin-password-123" });
    assert.equal(login.status, 200);
    const csrfToken = login.body.csrfToken as string;

    const firstYear = await admin
      .post("/api/v1/admin/academic-years")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        name: "2026-2027",
        startsAt: "2026-08-01",
        endsAt: "2027-07-31",
      });
    assert.equal(firstYear.status, 201);

    const secondYear = await admin
      .post("/api/v1/admin/academic-years")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        name: "2027-2028",
        startsAt: "2027-08-01",
        endsAt: "2028-07-31",
      });
    assert.equal(secondYear.status, 201);

    const firstProgram = await admin
      .post(`/api/v1/admin/academic-years/${firstYear.body.academicYear.id}/programs`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ code: "ECA-Athlete-1", name: "ECA Scholars", description: "" });
    const secondProgram = await admin
      .post(`/api/v1/admin/academic-years/${secondYear.body.academicYear.id}/programs`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ code: "ECA-Athlete-1", name: "ECA Scholars Next Year", description: "" });
    const anotherProgramSameYear = await admin
      .post(`/api/v1/admin/academic-years/${firstYear.body.academicYear.id}/programs`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ code: "ECA-Athlete-2", name: "ECA Scholars Athlete 2", description: "" });
    assert.equal(firstProgram.status, 201, JSON.stringify(firstProgram.body));
    assert.equal(secondProgram.status, 201, JSON.stringify(secondProgram.body));
    assert.equal(anotherProgramSameYear.status, 201, JSON.stringify(anotherProgramSameYear.body));
    assert.notEqual(firstProgram.body.program.id, secondProgram.body.program.id);
    assert.notEqual(firstProgram.body.program.id, anotherProgramSameYear.body.program.id);

    const repeatedProgramCode = await admin
      .post(`/api/v1/admin/academic-years/${firstYear.body.academicYear.id}/programs`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ code: "ECA-Athlete-1", name: "Duplicate Code", description: "" });
    assert.equal(repeatedProgramCode.status, 409);

    const firstCategory = await admin
      .post(`/api/v1/admin/programs/${firstProgram.body.program.id}/categories`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ code: "V-HONOR-1", name: "Honor 1", discountPercentage: 50 });
    const secondCategory = await admin
      .post(`/api/v1/admin/programs/${firstProgram.body.program.id}/categories`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ code: "V-HONOR-2", name: "Honor 2", discountPercentage: 25 });
    assert.equal(firstCategory.status, 201);
    assert.equal(secondCategory.status, 201);

    const incompleteFee = await admin
      .put(`/api/v1/admin/programs/${firstProgram.body.program.id}/tuition-fee-config`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        mode: "category_specific",
        categoryFees: [{ categoryId: firstCategory.body.category.id, tuitionFee: 20000 }],
      });
    assert.equal(incompleteFee.status, 200);
    assert.equal(incompleteFee.body.config.readyForVoucherGeneration, false);

    const commonFee = await admin
      .put(`/api/v1/admin/programs/${firstProgram.body.program.id}/tuition-fee-config`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ mode: "common", commonTuitionFee: 20000, categoryFees: [] });
    assert.equal(commonFee.status, 200);
    assert.equal(commonFee.body.config.readyForVoucherGeneration, true);

    const discountUpdate = await admin
      .patch(`/api/v1/admin/categories/${firstCategory.body.category.id}`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ discountPercentage: 40 });
    assert.equal(discountUpdate.status, 200);

    const history = await admin
      .get(`/api/v1/admin/programs/${firstProgram.body.program.id}/config-snapshots`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(history.status, 200);
    const completeSnapshot = (history.body.snapshots as Array<{
      version: number;
      categories: Array<{ id: string; discountPercentage: number }>;
      tuitionFee: { commonTuitionFee: number } | null;
      readyForVoucherGeneration: boolean;
    }>).find((snapshot) =>
      snapshot.categories.some(
        (category) =>
          category.id === firstCategory.body.category.id &&
          category.discountPercentage === 50,
      ) &&
      snapshot.tuitionFee?.commonTuitionFee === 20000,
    );
    assert.ok(completeSnapshot);
    assert.equal(completeSnapshot.categories[0]?.discountPercentage, 50);
    assert.equal(completeSnapshot.readyForVoucherGeneration, true);
    assert.ok(
      (history.body.snapshots as Array<{ version: number }>).some(
        (snapshot) => snapshot.version > completeSnapshot.version,
      ),
    );
  });
});

describe("Phase 3 school allocations and inventory", () => {
  it("tracks allocation revisions and exposes only the signed-in school's inventory", async () => {
    const admin = request.agent(app);
    const login = await admin
      .post("/api/v1/auth/login")
      .set("Origin", "http://127.0.0.1:5173")
      .send({ email: "admin@example.org", password: "Admin-password-123" });
    assert.equal(login.status, 200);
    const csrfToken = login.body.csrfToken as string;

    const createSchool = await admin
      .post("/api/v1/admin/schools")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        name: "Allocation School",
        address: "300 Main Street",
        contactPerson: "Allocation Contact",
        contactNumber: "+63 900 000 0003",
        email: "allocation@example.org",
      });
    assert.equal(createSchool.status, 201);

    const createOtherSchool = await admin
      .post("/api/v1/admin/schools")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        name: "Other Allocation School",
        address: "400 Main Street",
        contactPerson: "Other Contact",
        contactNumber: "+63 900 000 0004",
        email: "other-allocation@example.org",
      });
    assert.equal(createOtherSchool.status, 201);

    const schoolId = createSchool.body.school.id as string;
    const unassigned = await admin
      .get(`/api/v1/admin/schools/${schoolId}/allocation`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(unassigned.status, 200);
    assert.equal(unassigned.body.allocation, null);
    assert.equal(unassigned.body.events.length, 0);

    const initial = await admin
      .patch(`/api/v1/admin/schools/${schoolId}/allocation`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        allocatedQuantity: 40,
        expectedRevision: 0,
        reason: "Initial allocation",
      });
    assert.equal(initial.status, 200, JSON.stringify(initial.body));
    assert.equal(initial.body.allocation.revision, 1);
    assert.equal(initial.body.events[0].previousQuantity, null);

    const reduced = await admin
      .patch(`/api/v1/admin/schools/${schoolId}/allocation`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        allocatedQuantity: 30,
        expectedRevision: 1,
        reason: "Revised school allocation",
      });
    assert.equal(reduced.status, 200, JSON.stringify(reduced.body));
    assert.equal(reduced.body.allocation.allocatedQuantity, 30);
    assert.equal(reduced.body.allocation.revision, 2);
    assert.equal(reduced.body.events.length, 2);

    const noChange = await admin
      .patch(`/api/v1/admin/schools/${schoolId}/allocation`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        allocatedQuantity: 30,
        expectedRevision: 2,
        reason: "Confirm current allocation",
      });
    assert.equal(noChange.status, 200);
    assert.equal(noChange.body.events.length, 2);

    const staleUpdate = await admin
      .patch(`/api/v1/admin/schools/${schoolId}/allocation`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        allocatedQuantity: 20,
        expectedRevision: 1,
        reason: "Stale allocation update",
      });
    assert.equal(staleUpdate.status, 409);

    const school = request.agent(app);
    const schoolLogin = await school
      .post("/api/v1/auth/login")
      .set("Origin", "http://127.0.0.1:5173")
      .send({
        email: "allocation@example.org",
        password: createSchool.body.temporaryPassword,
      });
    assert.equal(schoolLogin.status, 200);
    const passwordChange = await school
      .post("/api/v1/auth/password/change")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", schoolLogin.body.csrfToken)
      .send({
        currentPassword: createSchool.body.temporaryPassword,
        newPassword: "Allocation-school-password-123",
      });
    assert.equal(passwordChange.status, 200);

    const inventory = await school
      .get(`/api/v1/school/inventory?schoolId=${createOtherSchool.body.school.id}`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(inventory.status, 200);
    assert.equal(inventory.body.allocation.allocatedQuantity, 30);

    const dashboard = await school
      .get("/api/v1/school/dashboard")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(dashboard.status, 200);
    assert.equal(dashboard.body.school.id, schoolId);
    assert.equal(dashboard.body.allocation.allocatedQuantity, 30);

    const schoolAdminAccess = await school
      .get(`/api/v1/admin/schools/${schoolId}/allocation`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(schoolAdminAccess.status, 403);
  });
});

describe("Phase 4 voucher generation and printing", () => {
  it("generates within allocation, snapshots the configuration, and rotates printable secrets", async () => {
    const models = await import("./models.js");
    const security = await import("./security.js");
    const now = new Date();
    const academicStartYear = now.getUTCMonth() >= 7
      ? now.getUTCFullYear()
      : now.getUTCFullYear() - 1;
    const academicEndYear = academicStartYear + 1;

    const admin = request.agent(app);
    const login = await admin
      .post("/api/v1/auth/login")
      .set("Origin", "http://127.0.0.1:5173")
      .send({ email: "admin@example.org", password: "Admin-password-123" });
    assert.equal(login.status, 200);
    const csrfToken = login.body.csrfToken as string;

    const schoolResult = await admin
      .post("/api/v1/admin/schools")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        name: "Voucher Generation School",
        address: "500 Main Street",
        contactPerson: "Voucher Contact",
        contactNumber: "+63 900 000 0005",
        email: "voucher-generation@example.org",
      });
    assert.equal(schoolResult.status, 201);

    const yearResult = await admin
      .post("/api/v1/admin/academic-years")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        name: `${academicStartYear}-${academicEndYear} Voucher Test`,
        startsAt: `${academicStartYear}-08-01`,
        endsAt: `${academicEndYear}-07-31`,
      });
    assert.equal(yearResult.status, 201, JSON.stringify(yearResult.body));

    const programResult = await admin
      .post(`/api/v1/admin/academic-years/${yearResult.body.academicYear.id}/programs`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ code: "VOUCHER-TEST", name: "Voucher Test Program" });
    assert.equal(programResult.status, 201, JSON.stringify(programResult.body));

    const categoryResult = await admin
      .post(`/api/v1/admin/programs/${programResult.body.program.id}/categories`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ code: "HONOR", name: "Honor", discountPercentage: 50 });
    assert.equal(categoryResult.status, 201, JSON.stringify(categoryResult.body));

    const feeResult = await admin
      .put(`/api/v1/admin/programs/${programResult.body.program.id}/tuition-fee-config`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ mode: "common", commonTuitionFee: 20000, categoryFees: [] });
    assert.equal(feeResult.status, 200);
    assert.equal(feeResult.body.config.readyForVoucherGeneration, true);
    const programList = await admin
      .get(`/api/v1/admin/academic-years/${yearResult.body.academicYear.id}/programs`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(programList.status, 200);
    const currentProgram = programList.body.programs.find(
      (program: { id: string }) => program.id === programResult.body.program.id,
    ) as { currentConfigVersion: number };

    const allocationResult = await admin
      .patch(`/api/v1/admin/schools/${schoolResult.body.school.id}/allocation`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        allocatedQuantity: 3,
        expectedRevision: 0,
        reason: "Approved voucher test allocation",
      });
    assert.equal(allocationResult.status, 200, JSON.stringify(allocationResult.body));
    await models.SchoolAllocation.updateOne(
      { schoolId: schoolResult.body.school.id },
      { $unset: { generatedQuantity: 1 } },
    );

    const batchRequest = {
      schoolId: schoolResult.body.school.id as string,
      programId: programResult.body.program.id as string,
      categoryId: categoryResult.body.category.id as string,
      quantity: 2,
      expiresAt: `${academicEndYear}-07-31`,
    };
    const preview = await admin
      .post("/api/v1/admin/voucher-batches/preview")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send(batchRequest);
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.preview.allocation.availableQuantity, 3);
    assert.equal(preview.body.preview.program.configVersion, currentProgram.currentConfigVersion);

    const expiredPreview = await admin
      .post("/api/v1/admin/voucher-batches/preview")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ ...batchRequest, expiresAt: `${academicStartYear - 1}-09-01` });
    assert.equal(expiredPreview.status, 400);

    const generated = await admin
      .post("/api/v1/admin/voucher-batches")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send(batchRequest);
    assert.equal(generated.status, 201, JSON.stringify(generated.body));
    assert.equal(generated.body.batch.quantity, 2);

    const overAllocation = await admin
      .post("/api/v1/admin/voucher-batches")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send(batchRequest);
    assert.equal(overAllocation.status, 409);

    const firstVoucher = await models.Voucher.findOne({ batchId: generated.body.batch.id })
      .select("+qrTokenHash +registrationKeyHash");
    assert.ok(firstVoucher);
    assert.match(firstVoucher.serial, new RegExp(`^ECA-${academicStartYear}-\\d{8}$`));

    const reducedAllocation = await admin
      .patch(`/api/v1/admin/schools/${schoolResult.body.school.id}/allocation`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({
        allocatedQuantity: 1,
        expectedRevision: 1,
        reason: "Cannot reduce below generated vouchers",
      });
    assert.equal(reducedAllocation.status, 409);

    const batchPrint = await admin
      .post(`/api/v1/admin/voucher-batches/${generated.body.batch.id}/print`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken);
    assert.equal(batchPrint.status, 200, JSON.stringify(batchPrint.body));
    assert.equal(batchPrint.body.vouchers.length, 2);
    assert.match(batchPrint.body.vouchers[0].qrCode, /^data:image\/png;base64,/);
    assert.equal(typeof batchPrint.body.vouchers[0].registrationKey, "string");
    assert.match(batchPrint.body.vouchers[0].registrationKey, /^[ABCDEFGHJKMNOPQRSTUVWXYZ123456789]{4}-[ABCDEFGHJKMNOPQRSTUVWXYZ123456789]{4}$/);

    const firstPrintData = batchPrint.body.vouchers.find(
      (voucher: { id: string }) => voucher.id === firstVoucher.id,
    ) as { registrationKey: string };
    const afterBatchPrint = await models.Voucher.findById(firstVoucher.id)
      .select("+qrTokenHash +registrationKeyHash");
    assert.ok(afterBatchPrint);
    assert.notEqual(afterBatchPrint.qrTokenHash, firstVoucher.qrTokenHash);
    assert.notEqual(afterBatchPrint.registrationKeyHash, firstVoucher.registrationKeyHash);
    assert.match(afterBatchPrint.qrTokenHash ?? "", /^[a-f\d]{64}$/);
    assert.match(afterBatchPrint.registrationKeyHash ?? "", /^[a-f\d]{64}$/);
    assert.equal(firstPrintData.registrationKey.length, 9);
    assert.equal("qrToken" in batchPrint.body.vouchers[0], false);

    const originalPrint = await admin
      .post(`/api/v1/admin/vouchers/${firstVoucher.id}/original-print`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken);
    assert.equal(originalPrint.status, 200, JSON.stringify(originalPrint.body));
    assert.notEqual(originalPrint.body.voucher.registrationKey, firstPrintData.registrationKey);
    assert.match(originalPrint.body.voucher.registrationKey, /^[ABCDEFGHJKMNOPQRSTUVWXYZ123456789]{4}-[ABCDEFGHJKMNOPQRSTUVWXYZ123456789]{4}$/);
    assert.match(originalPrint.body.voucher.qrCode, /^data:image\/png;base64,/);

    const voucherList = await admin
      .get(`/api/v1/admin/vouchers?batchId=${generated.body.batch.id}`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(voucherList.status, 200);
    assert.equal(voucherList.body.vouchers.length, 2);
    assert.equal("registrationKeyHash" in voucherList.body.vouchers[0], false);
    assert.equal("qrTokenHash" in voucherList.body.vouchers[0], false);

    const publicQrToken = "Q".repeat(43);
    await models.Voucher.updateOne(
      { _id: firstVoucher.id },
      { $set: { qrTokenHash: security.hashSessionToken(publicQrToken) } },
    );
    const unassignedStatus = await request(app).get(`/api/v1/public/vouchers/${publicQrToken}`);
    assert.equal(unassignedStatus.status, 200);
    assert.equal(unassignedStatus.body.beneficiaryName, null);
    assert.equal(
      unassignedStatus.body.message,
      "Voucher NOT allocated - please contact your School for Details",
    );
    assert.equal(unassignedStatus.headers["cache-control"], "no-store");
    assert.equal(unassignedStatus.body.schoolName, "Voucher Generation School");
    assert.equal(unassignedStatus.body.academicYear, firstVoucher.academicYearNameSnapshot);
    assert.equal(unassignedStatus.body.programName, firstVoucher.programNameSnapshot);
    assert.equal(unassignedStatus.body.categoryName, firstVoucher.categoryNameSnapshot);
    assert.equal(
      new Date(unassignedStatus.body.expiresAt).toISOString(),
      firstVoucher.expiresAt.toISOString(),
    );
    assert.deepEqual(unassignedStatus.body.scholarshipBenefit, {
      type: "percentage_discount",
      discountPercentage: 50,
      tuitionFee: 20000,
      discountAmount: 10000,
    });
    const unassignedKey = await request(app)
      .get(`/api/v1/public/vouchers/${publicQrToken}/registration-key`);
    assert.equal(unassignedKey.status, 409);

    const schoolLogin = request.agent(app);
    const schoolSignIn = await schoolLogin
      .post("/api/v1/auth/login")
      .set("Origin", "http://127.0.0.1:5173")
      .send({
        email: "voucher-generation@example.org",
        password: schoolResult.body.temporaryPassword,
      });
    assert.equal(schoolSignIn.status, 200);
    const changedPassword = await schoolLogin
      .post("/api/v1/auth/password/change")
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", schoolSignIn.body.csrfToken)
      .send({
        currentPassword: schoolResult.body.temporaryPassword,
        newPassword: "Voucher-school-password-123",
      });
    assert.equal(changedPassword.status, 200);
    const missingCsrf = await schoolLogin
      .patch(`/api/v1/school/vouchers/${firstVoucher.id}/beneficiary`)
      .set("Origin", "http://127.0.0.1:5173")
      .send({ beneficiaryName: "Jordan Lee" });
    assert.equal(missingCsrf.status, 403);
    const assigned = await schoolLogin
      .patch(`/api/v1/school/vouchers/${firstVoucher.id}/beneficiary`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", changedPassword.body.csrfToken)
      .send({ beneficiaryName: "  Jordan Lee  " });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    assert.equal(assigned.body.voucher.beneficiaryName, "Jordan Lee");
    const assignedStatus = await request(app).get(`/api/v1/public/vouchers/${publicQrToken}`);
    assert.equal(assignedStatus.status, 200);
    assert.equal(assignedStatus.body.beneficiaryName, "Jordan Lee");
    assert.equal(assignedStatus.body.message, null);
    assert.equal("registrationKey" in assignedStatus.body, false);
    const revealedKey = await request(app)
      .get(`/api/v1/public/vouchers/${publicQrToken}/registration-key`);
    assert.equal(revealedKey.status, 200, JSON.stringify(revealedKey.body));
    assert.equal(revealedKey.body.registrationKey, originalPrint.body.voucher.registrationKey);
    assert.equal(revealedKey.headers["cache-control"], "no-store");
    const storedKey = await models.Voucher.findById(firstVoucher.id)
      .select("+registrationKeyEncrypted");
    assert.ok(storedKey?.registrationKeyEncrypted);
    assert.notEqual(storedKey.registrationKeyEncrypted, revealedKey.body.registrationKey);
    assert.equal(
      security.decryptRegistrationKey(storedKey.registrationKeyEncrypted),
      revealedKey.body.registrationKey,
    );

    const schoolInventory = await schoolLogin
      .get("/api/v1/school/inventory?schoolId=000000000000000000000001")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(schoolInventory.status, 200);
    assert.equal(schoolInventory.body.allocation.generatedQuantity, 2);
    assert.equal(schoolInventory.body.allocation.availableQuantity, 1);
    assert.equal(schoolInventory.body.voucherCounts.issued, 2);
    assert.equal(schoolInventory.body.vouchers.length, 2);
    assert.equal(schoolInventory.body.pagination.total, 2);
    assert.equal(
      schoolInventory.body.vouchers.find((voucher: { id: string }) => voucher.id === firstVoucher.id)
        .beneficiaryName,
      "Jordan Lee",
    );
    assert.equal("qrTokenHash" in schoolInventory.body.vouchers[0], false);
    assert.equal("registrationKeyHash" in schoolInventory.body.vouchers[0], false);
    const deniedBatchList = await schoolLogin
      .get("/api/v1/admin/voucher-batches")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(deniedBatchList.status, 403);

    const registrationPayload = {
      registrationKey: originalPrint.body.voucher.registrationKey as string,
      dateOfBirth: "2005-04-03",
      email: "jordan.lee@example.org",
      mobileNumber: "+63 912 345 6789",
      courseOrYearLevel: "BS Information Technology - Year 2",
      consent: true,
    };
    const noConsentSubmission = await request(app)
      .post(`/api/v1/public/vouchers/${publicQrToken}/registrations`)
      .set("Origin", "http://127.0.0.1:5173")
      .send({ ...registrationPayload, consent: false });
    assert.equal(noConsentSubmission.status, 400);
    const submission = await request(app)
      .post(`/api/v1/public/vouchers/${publicQrToken}/registrations`)
      .set("Origin", "http://127.0.0.1:5173")
      .send(registrationPayload);
    assert.equal(submission.status, 201, JSON.stringify(submission.body));
    assert.equal(submission.body.registration.status, "pending_school_review");
    assert.equal("registrationKey" in submission.body.registration, false);
    assert.equal(
      (await request(app).get(`/api/v1/public/vouchers/${publicQrToken}/registration-key`)).status,
      409,
    );

    const duplicateSubmission = await request(app)
      .post(`/api/v1/public/vouchers/${publicQrToken}/registrations`)
      .set("Origin", "http://127.0.0.1:5173")
      .send(registrationPayload);
    assert.equal(duplicateSubmission.status, 409);

    const schoolQueue = await schoolLogin
      .get("/api/v1/school/registrations")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(schoolQueue.status, 200);
    assert.equal(schoolQueue.body.registrations.length, 1);
    assert.equal(schoolQueue.body.registrations[0].beneficiaryName, "Jordan Lee");
    assert.equal(schoolQueue.body.registrations[0].email, "jordan.lee@example.org");
    const schoolApproval = await schoolLogin
      .patch(`/api/v1/school/registrations/${submission.body.registration.id}/review`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", changedPassword.body.csrfToken)
      .send({ decision: "approve", note: "School confirmed student details" });
    assert.equal(schoolApproval.status, 200, JSON.stringify(schoolApproval.body));
    assert.equal(schoolApproval.body.registration.status, "pending_admin_review");

    const adminQueue = await admin
      .get("/api/v1/admin/registrations")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(adminQueue.status, 200);
    assert.equal(adminQueue.body.registrations.length, 1);
    assert.equal(adminQueue.body.registrations[0].schoolReviewNote, "School confirmed student details");
    const adminApproval = await admin
      .patch(`/api/v1/admin/registrations/${submission.body.registration.id}/review`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ decision: "approve" });
    assert.equal(adminApproval.status, 200, JSON.stringify(adminApproval.body));
    assert.equal(adminApproval.body.registration.status, "approved");
    assert.equal((await models.Voucher.findById(firstVoucher.id))?.status, "verified");
    const redemptionQueue = await admin
      .get("/api/v1/admin/vouchers/ready-for-redemption")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(redemptionQueue.status, 200, JSON.stringify(redemptionQueue.body));
    assert.equal(redemptionQueue.body.pagination.total, 1);
    assert.deepEqual(
      {
        serial: redemptionQueue.body.vouchers[0].serial,
        beneficiaryName: redemptionQueue.body.vouchers[0].beneficiaryName,
        schoolName: redemptionQueue.body.vouchers[0].schoolName,
        programName: redemptionQueue.body.vouchers[0].programName,
        categoryName: redemptionQueue.body.vouchers[0].categoryName,
      },
      {
        serial: firstVoucher.serial,
        beneficiaryName: "Jordan Lee",
        schoolName: "Voucher Generation School",
        programName: firstVoucher.programNameSnapshot,
        categoryName: firstVoucher.categoryNameSnapshot,
      },
    );
    const deniedSchoolRedemptionQueue = await schoolLogin
      .get("/api/v1/admin/vouchers/ready-for-redemption")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(deniedSchoolRedemptionQueue.status, 403);
    const adminReport = await admin
      .get("/api/v1/admin/reports/vouchers?school=Voucher%20Generation%20School")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(adminReport.status, 200, JSON.stringify(adminReport.body));
    assert.equal(adminReport.body.total, 2);
    assert.deepEqual(adminReport.body.statusCounts, {
      issued: 1,
      registered: 0,
      verified: 1,
      redeemed: 0,
      cancelled: 0,
    });
    assert.equal("email" in adminReport.body.groups[0], false);
    const issuedVoucher = await models.Voucher.findOne({
      batchId: generated.body.batch.id,
      _id: { $ne: firstVoucher.id },
    });
    assert.ok(issuedVoucher);
    assert.equal(adminReport.body.voucherDetails.length, 1);
    assert.deepEqual(
      {
        status: adminReport.body.voucherDetails[0].status,
        voucherCode: adminReport.body.voucherDetails[0].voucherCode,
        beneficiaryName: adminReport.body.voucherDetails[0].beneficiaryName,
        voucherType: adminReport.body.voucherDetails[0].voucherType,
        hasEmail: "email" in adminReport.body.voucherDetails[0],
      },
      {
        status: "issued",
        voucherCode: issuedVoucher.serial,
        beneficiaryName: "Unassigned",
        voucherType: `${issuedVoucher.programNameSnapshot} - ${issuedVoucher.categoryNameSnapshot}`,
        hasEmail: false,
      },
    );
    const manilaToday = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const dateFilteredReport = await admin
      .get(`/api/v1/admin/reports/vouchers?from=${manilaToday}&to=${manilaToday}`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(dateFilteredReport.status, 200);
    assert.equal(dateFilteredReport.body.total, 2);
    const schoolReport = await schoolLogin
      .get("/api/v1/school/reports/vouchers")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(schoolReport.status, 200, JSON.stringify(schoolReport.body));
    assert.equal(schoolReport.body.total, 2);
    assert.deepEqual(
      schoolReport.body.voucherDetails.map((detail: { schoolId: string }) => detail.schoolId),
      [schoolResult.body.school.id],
    );
    const schoolFilteredElsewhere = await schoolLogin
      .get("/api/v1/school/reports/vouchers?school=North")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(schoolFilteredElsewhere.status, 200);
    assert.equal(schoolFilteredElsewhere.body.total, 0);
    const schoolDeniedAdminReport = await schoolLogin
      .get("/api/v1/admin/reports/vouchers")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(schoolDeniedAdminReport.status, 403);
    const closedVoucher = await request(app).get(`/api/v1/public/vouchers/${publicQrToken}`);
    assert.equal(closedVoucher.status, 200);
    assert.equal(closedVoucher.body.canRegister, false);
    const missingCsrfRedemption = await admin
      .post(`/api/v1/admin/vouchers/${firstVoucher.id}/redeem`)
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(missingCsrfRedemption.status, 403);
    const deniedSchoolRedemption = await schoolLogin
      .post(`/api/v1/admin/vouchers/${firstVoucher.id}/redeem`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", changedPassword.body.csrfToken)
      .send({});
    assert.equal(deniedSchoolRedemption.status, 403);
    const redeemed = await admin
      .post(`/api/v1/admin/vouchers/${firstVoucher.id}/redeem`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({});
    assert.equal(redeemed.status, 200, JSON.stringify(redeemed.body));
    assert.equal(redeemed.body.voucher.status, "redeemed");
    const refreshedRedemptionQueue = await admin
      .get("/api/v1/admin/vouchers/ready-for-redemption")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(refreshedRedemptionQueue.status, 200);
    assert.equal(refreshedRedemptionQueue.body.pagination.total, 0);
    assert.deepEqual(refreshedRedemptionQueue.body.vouchers, []);
    const redeemedVoucher = await models.Voucher.findById(firstVoucher.id)
      .select("+redeemedBy");
    assert.ok(redeemedVoucher?.redeemedAt);
    assert.equal(redeemedVoucher?.redeemedBy?.toString(), login.body.user.id);
    const redemptionAudit = await models.AuditLog.findOne({
      resourceId: firstVoucher.id,
      action: "voucher.redeemed",
    });
    assert.ok(redemptionAudit);
    const duplicateRedemption = await admin
      .post(`/api/v1/admin/vouchers/${firstVoucher.id}/redeem`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({});
    assert.equal(duplicateRedemption.status, 409);
    const redeemedReport = await admin
      .get("/api/v1/admin/reports/vouchers?status=redeemed")
      .set("Origin", "http://127.0.0.1:5173");
    assert.equal(redeemedReport.status, 200);
    assert.equal(redeemedReport.body.total, 1);
    assert.equal(redeemedReport.body.statusCounts.redeemed, 1);
    assert.equal(redeemedReport.body.voucherDetails.length, 1);
    assert.deepEqual(
      {
        status: redeemedReport.body.voucherDetails[0].status,
        voucherCode: redeemedReport.body.voucherDetails[0].voucherCode,
        beneficiaryName: redeemedReport.body.voucherDetails[0].beneficiaryName,
      },
      {
        status: "redeemed",
        voucherCode: firstVoucher.serial,
        beneficiaryName: "Jordan Lee",
      },
    );

    const secondVoucher = await models.Voucher.findOne({
      batchId: generated.body.batch.id,
      _id: { $ne: firstVoucher.id },
    });
    assert.ok(secondVoucher);
    const unverifiedRedemption = await admin
      .post(`/api/v1/admin/vouchers/${secondVoucher.id}/redeem`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({});
    assert.equal(unverifiedRedemption.status, 409);
    const rejectionToken = "R".repeat(43);
    await models.Voucher.updateOne(
      { _id: secondVoucher.id },
      { $set: { qrTokenHash: security.hashSessionToken(rejectionToken) } },
    );
    const secondPrintData = batchPrint.body.vouchers.find(
      (voucher: { id: string }) => voucher.id === secondVoucher.id,
    ) as { registrationKey: string };
    assert.match(secondPrintData.registrationKey, /^[ABCDEFGHJKMNOPQRSTUVWXYZ123456789]{4}-[ABCDEFGHJKMNOPQRSTUVWXYZ123456789]{4}$/);
    const legacyRegistrationKey = `${"A".repeat(42)}_`;
    await models.Voucher.updateOne(
      { _id: secondVoucher.id },
      { $set: { registrationKeyHash: security.hashSessionToken(legacyRegistrationKey) } },
    );
    const secondAssigned = await schoolLogin
      .patch(`/api/v1/school/vouchers/${secondVoucher.id}/beneficiary`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", changedPassword.body.csrfToken)
      .send({ beneficiaryName: "Avery Park" });
    assert.equal(secondAssigned.status, 200, JSON.stringify(secondAssigned.body));
    const rejectedSubmission = await request(app)
      .post(`/api/v1/public/vouchers/${rejectionToken}/registrations`)
      .set("Origin", "http://127.0.0.1:5173")
      .send({
        ...registrationPayload,
        registrationKey: legacyRegistrationKey,
        email: "avery.park@example.org",
      });
    assert.equal(rejectedSubmission.status, 201, JSON.stringify(rejectedSubmission.body));
    const missingRejectionReason = await schoolLogin
      .patch(`/api/v1/school/registrations/${rejectedSubmission.body.registration.id}/review`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", changedPassword.body.csrfToken)
      .send({ decision: "reject" });
    assert.equal(missingRejectionReason.status, 400);
    const schoolRejection = await schoolLogin
      .patch(`/api/v1/school/registrations/${rejectedSubmission.body.registration.id}/review`)
      .set("Origin", "http://127.0.0.1:5173")
      .set("X-CSRF-Token", changedPassword.body.csrfToken)
      .send({ decision: "reject", note: "Eligibility requirements not met" });
    assert.equal(schoolRejection.status, 200);
    assert.equal(schoolRejection.body.registration.status, "rejected");
    assert.equal((await models.Voucher.findById(secondVoucher.id))?.status, "cancelled");
  });
});
