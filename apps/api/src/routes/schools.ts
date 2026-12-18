import { Router } from "express";
import mongoose, { type Types } from "mongoose";
import { z } from "zod";
import { recordAudit } from "../audit.js";
import { BeneficiarySchool, User, UserSession } from "../models.js";
import { hashPassword, normalizeEmail, newSessionToken } from "../security.js";
import { requireCsrf, requireRole } from "../http.js";

const adminRouter = Router();
const schoolRouter = Router();
adminRouter.use(requireRole("host_admin"));
adminRouter.use((req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    requireCsrf(req, res, next);
    return;
  }
  next();
});
schoolRouter.use(requireRole("beneficiary_school"));

const schoolFields = {
  name: z.string().trim().min(2).max(160),
  address: z.string().trim().min(3).max(500),
  contactPerson: z.string().trim().min(2).max(160),
  contactNumber: z.string().trim().min(5).max(40),
  email: z.string().trim().email().max(254).transform(normalizeEmail),
};

const createSchoolSchema = z.object(schoolFields);
const updateSchoolSchema = z
  .object({
    name: schoolFields.name.optional(),
    address: schoolFields.address.optional(),
    contactPerson: schoolFields.contactPerson.optional(),
    contactNumber: schoolFields.contactNumber.optional(),
    email: schoolFields.email.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");

const statusSchema = z.object({ status: z.enum(["active", "inactive"]) });

function temporaryPassword(): string {
  return newSessionToken();
}

function schoolResponse(school: {
  _id: Types.ObjectId;
  name: string;
  address: string;
  contactPerson: string;
  contactNumber: string;
  email: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: school._id.toString(),
    name: school.name,
    address: school.address,
    contactPerson: school.contactPerson,
    contactNumber: school.contactNumber,
    email: school.email,
    status: school.status,
    createdAt: school.createdAt,
    updatedAt: school.updatedAt,
  };
}

adminRouter.get("/", async (req, res) => {
  const parsedPage = z.coerce.number().int().min(1).safeParse(req.query.page ?? "1");
  const parsedLimit = z.coerce.number().int().min(1).max(100).safeParse(req.query.limit ?? "20");
  const parsedSearch = z.string().trim().max(100).safeParse(req.query.search ?? "");
  if (!parsedPage.success || !parsedLimit.success || !parsedSearch.success) {
    res.status(400).json({ error: "Invalid pagination or search parameters" });
    return;
  }

  const filter = parsedSearch.data
    ? {
        $or: [
          { name: { $regex: escapeRegex(parsedSearch.data), $options: "i" } },
          { email: { $regex: escapeRegex(parsedSearch.data), $options: "i" } },
        ],
      }
    : {};
  const [schools, total] = await Promise.all([
    BeneficiarySchool.find(filter)
      .sort({ createdAt: -1, _id: 1 })
      .skip((parsedPage.data - 1) * parsedLimit.data)
      .limit(parsedLimit.data),
    BeneficiarySchool.countDocuments(filter),
  ]);
  res.json({
    schools: schools.map(schoolResponse),
    pagination: { page: parsedPage.data, limit: parsedLimit.data, total },
  });
});

adminRouter.post("/", async (req, res) => {
  const parsed = createSchoolSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the school information and try again" });
    return;
  }

  const initialPassword = temporaryPassword();
  const passwordHash = await hashPassword(initialPassword);
  const session = await mongoose.startSession();
  let createdSchoolId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const school = new BeneficiarySchool({
        ...parsed.data,
        status: "active",
        accountId: new mongoose.Types.ObjectId(),
        createdBy: req.auth!.userId,
        updatedBy: req.auth!.userId,
      });
      const account = new User({
        role: "beneficiary_school",
        email: parsed.data.email,
        passwordHash,
        status: "active",
        mustChangePassword: true,
        schoolId: school._id,
      });
      school.accountId = account._id;
      await school.save({ session });
      await account.save({ session });
      await recordAudit({
        actorId: req.auth!.userId,
        action: "school.created",
        resourceType: "beneficiary_school",
        resourceId: school.id,
        details: { name: school.name, email: school.email },
        session,
      });
      createdSchoolId = school.id;
    });
  } finally {
    await session.endSession();
  }

  if (!createdSchoolId) {
    res.status(500).json({ error: "School account could not be created" });
    return;
  }
  const createdSchool = await BeneficiarySchool.findById(createdSchoolId);
  if (!createdSchool) {
    throw new Error("Created school could not be read after transaction commit");
  }

  res.status(201).json({
    school: schoolResponse(createdSchool),
    temporaryPassword: initialPassword,
  });
});

adminRouter.get("/:schoolId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.schoolId)) {
    res.status(400).json({ error: "Invalid school identifier" });
    return;
  }
  const school = await BeneficiarySchool.findById(req.params.schoolId);
  if (!school) {
    res.status(404).json({ error: "School not found" });
    return;
  }
  res.json({ school: schoolResponse(school) });
});

adminRouter.patch("/:schoolId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.schoolId)) {
    res.status(400).json({ error: "Invalid school identifier" });
    return;
  }
  const parsed = updateSchoolSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the school information and try again" });
    return;
  }

  const session = await mongoose.startSession();
  let updatedSchoolId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const school = await BeneficiarySchool.findById(req.params.schoolId).session(session);
      if (!school) {
        return;
      }
      const updates = parsed.data;
      Object.assign(school, updates, { updatedBy: req.auth!.userId });
      await school.save({ session });
      if (updates.email) {
        await User.updateOne(
          { _id: school.accountId },
          { $set: { email: updates.email } },
          { session, runValidators: true },
        );
      }
      await recordAudit({
        actorId: req.auth!.userId,
        action: "school.updated",
        resourceType: "beneficiary_school",
        resourceId: school.id,
        details: { changedFields: Object.keys(updates) },
        session,
      });
      updatedSchoolId = school.id;
    });
  } finally {
    await session.endSession();
  }

  if (!updatedSchoolId) {
    res.status(404).json({ error: "School not found" });
    return;
  }
  const updatedSchool = await BeneficiarySchool.findById(updatedSchoolId);
  if (!updatedSchool) {
    throw new Error("Updated school could not be read after transaction commit");
  }
  res.json({ school: schoolResponse(updatedSchool) });
});

adminRouter.patch("/:schoolId/status", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.schoolId)) {
    res.status(400).json({ error: "Invalid school identifier" });
    return;
  }
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Status must be active or inactive" });
    return;
  }

  const session = await mongoose.startSession();
  let changed = false;
  try {
    await session.withTransaction(async () => {
      const school = await BeneficiarySchool.findById(req.params.schoolId).session(session);
      if (!school) {
        return;
      }
      const previousStatus = school.status;
      school.status = parsed.data.status;
      school.updatedBy = new mongoose.Types.ObjectId(req.auth!.userId);
      await school.save({ session });
      await User.updateOne(
        { _id: school.accountId },
        { $set: { status: parsed.data.status } },
        { session },
      );
      if (parsed.data.status === "inactive") {
        await UserSession.deleteMany({ userId: school.accountId }, { session });
      }
      await recordAudit({
        actorId: req.auth!.userId,
        action: "school.status_changed",
        resourceType: "beneficiary_school",
        resourceId: school.id,
        details: { from: previousStatus, to: parsed.data.status },
        session,
      });
      changed = true;
    });
  } finally {
    await session.endSession();
  }
  if (!changed) {
    res.status(404).json({ error: "School not found" });
    return;
  }
  res.json({ status: parsed.data.status });
});

adminRouter.post("/:schoolId/credentials/reset", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.schoolId)) {
    res.status(400).json({ error: "Invalid school identifier" });
    return;
  }
  const initialPassword = temporaryPassword();
  const passwordHash = await hashPassword(initialPassword);
  const session = await mongoose.startSession();
  let accountId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const school = await BeneficiarySchool.findById(req.params.schoolId).session(session);
      if (!school) {
        return;
      }
      const account = await User.findById(school.accountId).session(session);
      if (!account) {
        throw new Error("School account is missing; reset was not completed");
      }
      account.passwordHash = passwordHash;
      account.mustChangePassword = true;
      account.passwordChangedAt = undefined;
      await account.save({ session });
      await UserSession.deleteMany({ userId: account._id }, { session });
      await recordAudit({
        actorId: req.auth!.userId,
        action: "school.credentials_reset",
        resourceType: "beneficiary_school",
        resourceId: school.id,
        session,
      });
      accountId = account.id;
    });
  } finally {
    await session.endSession();
  }
  if (!accountId) {
    res.status(404).json({ error: "School not found" });
    return;
  }
  res.json({ temporaryPassword: initialPassword });
});

schoolRouter.get("/profile", async (req, res) => {
  if (!req.auth!.schoolId) {
    res.status(403).json({ error: "School account is not associated with a school" });
    return;
  }
  const school = await BeneficiarySchool.findById(req.auth!.schoolId);
  if (!school || school.status !== "active") {
    res.status(403).json({ error: "School account is inactive" });
    return;
  }
  res.json({ school: schoolResponse(school) });
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export { adminRouter, schoolRouter };
