import { Router } from "express";
import mongoose from "mongoose";
import { RateLimiterMongo, RateLimiterRes } from "rate-limiter-flexible";
import { z } from "zod";
import { recordAudit } from "../audit.js";
import { config } from "../config.js";
import { requireCsrf, requireRole } from "../http.js";
import { BeneficiarySchool, StudentRegistration, Voucher } from "../models.js";
import { hashSessionToken, newRegistrationKey, safeEqual } from "../security.js";

const publicRouter = Router();
const schoolRouter = Router();
const adminRouter = Router();
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const readableRegistrationKeyPattern = /^[ABCDEFGHJKMNOPQRSTUVWXYZ123456789]{4}-[ABCDEFGHJKMNOPQRSTUVWXYZ123456789]{4}$/;
const legacyRegistrationKeyPattern = /^[A-Za-z0-9_-]{43}$/;
const registrationKeySchema = z
  .string()
  .trim()
  .max(100)
  .transform((value) =>
    readableRegistrationKeyPattern.test(value.toUpperCase()) ? value.toUpperCase() : value,
  )
  .refine(
    (value) =>
      readableRegistrationKeyPattern.test(value) || legacyRegistrationKeyPattern.test(value),
  );
const dateOfBirthSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value &&
      date.getTime() < Date.now();
  });
const submissionSchema = z.object({
  registrationKey: registrationKeySchema,
  dateOfBirth: dateOfBirthSchema,
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  mobileNumber: z.string().trim().min(7).max(20).regex(/^\+?[0-9\s()-]+$/),
  courseOrYearLevel: z.string().trim().min(2).max(160),
  consent: z.literal(true),
});

let registrationIpLimiter: RateLimiterMongo | undefined;
let registrationVoucherIpLimiter: RateLimiterMongo | undefined;

function registrationLimiters(): {
  byIp: RateLimiterMongo;
  byVoucherAndIp: RateLimiterMongo;
} {
  const storeClient = mongoose.connection.db;
  if (!storeClient) {
    throw new Error("MongoDB must be connected before registration rate limiting is used");
  }
  registrationIpLimiter ??= new RateLimiterMongo({
    storeClient,
    keyPrefix: "registration_ip",
    points: config.loginAttempts * 5,
    duration: config.loginWindowSeconds,
    blockDuration: config.loginBlockSeconds,
  });
  registrationVoucherIpLimiter ??= new RateLimiterMongo({
    storeClient,
    keyPrefix: "registration_voucher_ip",
    points: config.loginAttempts,
    duration: config.loginWindowSeconds,
    blockDuration: config.loginBlockSeconds,
  });
  return { byIp: registrationIpLimiter, byVoucherAndIp: registrationVoucherIpLimiter };
}
const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum([
    "pending_school_review",
    "pending_admin_review",
    "approved",
    "rejected",
  ]).optional(),
});
const reviewSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(1000).optional().default(""),
}).superRefine((value, context) => {
  if (value.decision === "reject" && value.note.length < 4) {
    context.addIssue({
      code: "custom",
      path: ["note"],
      message: "A rejection reason of at least four characters is required",
    });
  }
});

publicRouter.post("/vouchers/:token/registrations", async (req, res) => {
  const parsedToken = tokenSchema.safeParse(req.params.token);
  const parsedBody = submissionSchema.safeParse(req.body);
  if (!parsedToken.success || !parsedBody.success) {
    res.status(400).json({ error: "Check the voucher registration details and try again" });
    return;
  }

  const limiters = registrationLimiters();
  const ipKey = req.ip ?? "unknown";
  const voucherKey = hashSessionToken(parsedToken.data);
  try {
    await Promise.all([
      limiters.byIp.consume(ipKey),
      limiters.byVoucherAndIp.consume(`${voucherKey}:${ipKey}`),
    ]);
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      res.status(429).json({ error: "Too many registration attempts. Try again later." });
      return;
    }
    throw error;
  }

  const session = await mongoose.startSession();
  let submittedId = "";
  try {
    await session.withTransaction(async () => {
      const voucher = await Voucher.findOne({
        qrTokenHash: voucherKey,
      })
        .select("+registrationKeyHash")
        .session(session);
      if (!voucher) {
        throw new RegistrationConflictError("Voucher or registration key is invalid");
      }
      if (
        voucher.status !== "issued" ||
        voucher.expiresAt <= new Date() ||
        !voucher.beneficiaryName
      ) {
        throw new RegistrationConflictError("This voucher is not available for registration");
      }
      if (!safeEqual(hashSessionToken(parsedBody.data.registrationKey), voucher.registrationKeyHash)) {
        throw new RegistrationConflictError("Voucher or registration key is invalid");
      }
      const school = await BeneficiarySchool.findOne({
        _id: voucher.schoolId,
        status: "active",
      }).session(session);
      if (!school) {
        throw new RegistrationConflictError("This voucher is not available for registration");
      }

      const registration = new StudentRegistration({
        voucherId: voucher._id,
        schoolId: school._id,
        voucherSerial: voucher.serial,
        beneficiaryName: voucher.beneficiaryName,
        schoolName: school.name,
        dateOfBirth: new Date(`${parsedBody.data.dateOfBirth}T00:00:00.000Z`),
        email: parsedBody.data.email,
        mobileNumber: parsedBody.data.mobileNumber,
        courseOrYearLevel: parsedBody.data.courseOrYearLevel,
        consentAt: new Date(),
        status: "pending_school_review",
        submittedAt: new Date(),
      });
      await registration.save({ session });

      voucher.status = "registered";
      voucher.registrationKeyHash = hashSessionToken(newRegistrationKey());
      voucher.registrationKeyEncrypted = undefined;
      await voucher.save({ session });

      await recordAudit({
        action: "student_registration.submitted",
        resourceType: "student_registration",
        resourceId: registration.id,
        details: { schoolId: school.id, voucherId: voucher.id },
        session,
      });
      submittedId = registration.id;
    });
  } catch (error) {
    if (error instanceof RegistrationConflictError) {
      res.status(409).json({ error: error.message });
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }

  const registration = await StudentRegistration.findById(submittedId);
  if (!registration) throw new Error("Submitted student registration was not available after commit");
  res.status(201).json({
    registration: {
      id: registration.id,
      voucherSerial: registration.voucherSerial,
      status: registration.status,
      submittedAt: registration.submittedAt,
    },
  });
});

schoolRouter.use(requireRole("beneficiary_school"));
schoolRouter.get("/registrations", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid student registration filters" });
    return;
  }
  if (!req.auth?.schoolId) {
    res.status(403).json({ error: "School account is not associated with a school" });
    return;
  }
  const filter = {
    schoolId: req.auth.schoolId,
    status: parsed.data.status ?? "pending_school_review",
  };
  const [registrations, total] = await Promise.all([
    StudentRegistration.find(filter)
      .sort({ submittedAt: -1, _id: -1 })
      .skip((parsed.data.page - 1) * parsed.data.limit)
      .limit(parsed.data.limit),
    StudentRegistration.countDocuments(filter),
  ]);
  res.json({
    registrations: registrations.map(registrationResponse),
    pagination: { page: parsed.data.page, limit: parsed.data.limit, total },
  });
});
schoolRouter.patch("/registrations/:registrationId/review", requireCsrf, async (req, res) => {
  const registrationId = req.params.registrationId;
  if (typeof registrationId !== "string" || !mongoose.isValidObjectId(registrationId)) {
    res.status(400).json({ error: "Invalid student registration identifier" });
    return;
  }
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a valid review decision and a reason when rejecting" });
    return;
  }
  if (!req.auth?.schoolId) {
    res.status(403).json({ error: "School account is not associated with a school" });
    return;
  }
  const result = await applyReview({
    registrationId,
    schoolId: req.auth.schoolId,
    expectedStatus: "pending_school_review",
    reviewer: "school",
    actorId: req.auth.userId,
    ...parsed.data,
  });
  if (result === "not_found") {
    res.status(404).json({ error: "Student registration not found" });
    return;
  }
  if (result === "conflict") {
    res.status(409).json({ error: "This student registration is no longer awaiting school review" });
    return;
  }
  res.json({ registration: result });
});

adminRouter.use(requireRole("host_admin"));
adminRouter.get("/registrations", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid student registration filters" });
    return;
  }
  const filter = { status: parsed.data.status ?? "pending_admin_review" };
  const [registrations, total] = await Promise.all([
    StudentRegistration.find(filter)
      .sort({ submittedAt: -1, _id: -1 })
      .skip((parsed.data.page - 1) * parsed.data.limit)
      .limit(parsed.data.limit),
    StudentRegistration.countDocuments(filter),
  ]);
  res.json({
    registrations: registrations.map(registrationResponse),
    pagination: { page: parsed.data.page, limit: parsed.data.limit, total },
  });
});
adminRouter.patch("/registrations/:registrationId/review", requireCsrf, async (req, res) => {
  const registrationId = req.params.registrationId;
  if (typeof registrationId !== "string" || !mongoose.isValidObjectId(registrationId)) {
    res.status(400).json({ error: "Invalid student registration identifier" });
    return;
  }
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a valid review decision and a reason when rejecting" });
    return;
  }
  const result = await applyReview({
    registrationId,
    expectedStatus: "pending_admin_review",
    reviewer: "admin",
    actorId: req.auth!.userId,
    ...parsed.data,
  });
  if (result === "not_found") {
    res.status(404).json({ error: "Student registration not found" });
    return;
  }
  if (result === "conflict") {
    res.status(409).json({ error: "This student registration is no longer awaiting Host Admin review" });
    return;
  }
  res.json({ registration: result });
});

function registrationResponse(registration: {
  _id: mongoose.Types.ObjectId;
  voucherSerial: string;
  beneficiaryName: string;
  schoolName: string;
  dateOfBirth: Date;
  email: string;
  mobileNumber: string;
  courseOrYearLevel: string;
  status: string;
  schoolReviewNote?: string | null;
  adminReviewNote?: string | null;
  submittedAt: Date;
}) {
  return {
    id: registration._id.toString(),
    voucherSerial: registration.voucherSerial,
    beneficiaryName: registration.beneficiaryName,
    schoolName: registration.schoolName,
    dateOfBirth: registration.dateOfBirth,
    email: registration.email,
    mobileNumber: registration.mobileNumber,
    courseOrYearLevel: registration.courseOrYearLevel,
    status: registration.status,
    schoolReviewNote: registration.schoolReviewNote ?? null,
    adminReviewNote: registration.adminReviewNote ?? null,
    submittedAt: registration.submittedAt,
  };
}

async function applyReview(input: {
  registrationId: string;
  schoolId?: string;
  expectedStatus: "pending_school_review" | "pending_admin_review";
  reviewer: "school" | "admin";
  actorId: string;
  decision: "approve" | "reject";
  note: string;
}) {
  const session = await mongoose.startSession();
  let found = false;
  try {
    await session.withTransaction(async () => {
      const filter: Record<string, unknown> = { _id: input.registrationId };
      if (input.schoolId) filter.schoolId = input.schoolId;
      const registration = await StudentRegistration.findOne(filter).session(session);
      if (!registration) return;
      found = true;
      if (registration.status !== input.expectedStatus) {
        throw new RegistrationReviewConflictError();
      }

      const now = new Date();
      const approved = input.decision === "approve";
      if (input.reviewer === "school") {
        registration.schoolReviewedBy = new mongoose.Types.ObjectId(input.actorId);
        registration.schoolReviewedAt = now;
        registration.schoolDecision = approved ? "approved" : "rejected";
        registration.schoolReviewNote = input.note || undefined;
        registration.status = approved ? "pending_admin_review" : "rejected";
      } else {
        registration.adminReviewedBy = new mongoose.Types.ObjectId(input.actorId);
        registration.adminReviewedAt = now;
        registration.adminDecision = approved ? "approved" : "rejected";
        registration.adminReviewNote = input.note || undefined;
        registration.status = approved ? "approved" : "rejected";
      }

      if (input.decision === "reject" || input.reviewer === "admin") {
        const voucherStatus = approved ? "verified" : "cancelled";
        const voucherResult = await Voucher.updateOne(
          { _id: registration.voucherId, schoolId: registration.schoolId, status: "registered" },
          { $set: { status: voucherStatus } },
          { session },
        );
        if (voucherResult.modifiedCount !== 1) {
          throw new RegistrationReviewConflictError();
        }
      }
      await registration.save({ session });
      await recordAudit({
        actorId: input.actorId,
        action: `student_registration.${input.reviewer}_reviewed`,
        resourceType: "student_registration",
        resourceId: registration.id,
        details: { decision: input.decision, schoolId: registration.schoolId.toString() },
        session,
      });
    });
  } catch (error) {
    if (error instanceof RegistrationReviewConflictError) return "conflict" as const;
    throw error;
  } finally {
    await session.endSession();
  }
  if (!found) return "not_found" as const;
  const registration = await StudentRegistration.findById(input.registrationId);
  if (!registration) throw new Error("Reviewed student registration was not available after commit");
  return registrationResponse(registration);
}

class RegistrationConflictError extends Error {}
class RegistrationReviewConflictError extends Error {}

export {
  adminRouter as adminRegistrationRouter,
  publicRouter as publicRegistrationRouter,
  schoolRouter as schoolRegistrationRouter,
};
