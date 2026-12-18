import { Router } from "express";
import mongoose, { type Types } from "mongoose";
import { z } from "zod";
import { recordAudit } from "../audit.js";
import {
  AcademicYear,
  ProgramConfigSnapshot,
  ScholarshipCategory,
  ScholarshipProgram,
  TuitionFeeConfig,
} from "../models.js";
import { createProgramSnapshot, programSnapshotResponse } from "../program-snapshots.js";
import { requireCsrf, requireRole } from "../http.js";

const router = Router();
router.use(requireRole("host_admin"));
router.use((req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    requireCsrf(req, res, next);
    return;
  }
  next();
});

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD dates")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Enter a valid calendar date");
const codeSchema = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, "Use letters, numbers, dashes, or underscores");
const positiveMoneySchema = z
  .number()
  .finite()
  .positive()
  .max(100_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-7, {
    message: "Use no more than two decimal places",
  });
const percentageSchema = z
  .number()
  .finite()
  .min(0)
  .max(100)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-7, {
    message: "Use no more than two decimal places",
  });

const createYearSchema = z
  .object({
    name: z.string().trim().min(4).max(80),
    startsAt: dateSchema,
    endsAt: dateSchema,
    status: z.enum(["active", "inactive"]).default("active"),
  })
  .refine((value) => value.startsAt < value.endsAt, {
    message: "End date must be after start date",
    path: ["endsAt"],
  });
const updateYearSchema = z
  .object({
    name: z.string().trim().min(4).max(80).optional(),
    startsAt: dateSchema.optional(),
    endsAt: dateSchema.optional(),
    status: z.enum(["active", "inactive"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");
const createProgramSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).default(""),
  status: z.enum(["active", "inactive"]).default("active"),
});
const updateProgramSchema = z
  .object({
    code: codeSchema.optional(),
    name: z.string().trim().min(2).max(160).optional(),
    description: z.string().trim().max(1000).optional(),
    status: z.enum(["active", "inactive"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");
const createCategorySchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(2).max(120),
  discountPercentage: percentageSchema,
  status: z.enum(["active", "inactive"]).default("active"),
});
const updateCategorySchema = z
  .object({
    code: codeSchema.optional(),
    name: z.string().trim().min(2).max(120).optional(),
    discountPercentage: percentageSchema.optional(),
    status: z.enum(["active", "inactive"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");
const feeSchema = z.object({
  mode: z.enum(["common", "category_specific"]),
  commonTuitionFee: positiveMoneySchema.optional(),
  categoryFees: z
    .array(
      z.object({
        categoryId: z.string().regex(/^[a-f\d]{24}$/i),
        tuitionFee: positiveMoneySchema,
      }),
    )
    .default([]),
});

function normalizedCode(value: string): string {
  return value.trim().toUpperCase();
}

function dateValue(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function dateText(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function validateId(value: string | undefined, res: { status(code: number): { json(body: unknown): void } }, name: string): boolean {
  if (!value || !mongoose.isValidObjectId(value)) {
    res.status(400).json({ error: `Invalid ${name} identifier` });
    return false;
  }
  return true;
}

function yearResponse(year: {
  _id: Types.ObjectId;
  name: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: year._id.toString(),
    name: year.name,
    startsAt: dateText(year.startsAt),
    endsAt: dateText(year.endsAt),
    status: year.status,
    createdAt: year.createdAt,
    updatedAt: year.updatedAt,
  };
}

function programResponse(program: {
  _id: Types.ObjectId;
  academicYearId: Types.ObjectId;
  code: string;
  name: string;
  description: string;
  status: string;
  currentConfigVersion: number;
  currentSnapshotId?: Types.ObjectId | null;
}) {
  return {
    id: program._id.toString(),
    academicYearId: program.academicYearId.toString(),
    code: program.code,
    name: program.name,
    description: program.description,
    status: program.status,
    currentConfigVersion: program.currentConfigVersion,
    currentSnapshotId: program.currentSnapshotId?.toString() ?? null,
  };
}

function categoryResponse(category: {
  _id: Types.ObjectId;
  programId: Types.ObjectId;
  code: string;
  name: string;
  discountBasisPoints: number;
  status: string;
}) {
  return {
    id: category._id.toString(),
    programId: category.programId.toString(),
    code: category.code,
    name: category.name,
    discountPercentage: category.discountBasisPoints / 100,
    status: category.status,
  };
}

async function getProgram(programId: string, session?: mongoose.ClientSession) {
  const query = ScholarshipProgram.findById(programId);
  if (session) query.session(session);
  return query;
}

router.get("/academic-years", async (_req, res) => {
  const years = await AcademicYear.find().sort({ startsAt: -1, _id: 1 });
  const results = await Promise.all(
    years.map(async (year) => ({
      ...yearResponse(year),
      programCount: await ScholarshipProgram.countDocuments({ academicYearId: year._id }),
    })),
  );
  res.json({ academicYears: results });
});

router.post("/academic-years", async (req, res) => {
  const parsed = createYearSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the academic year details and date range" });
    return;
  }

  const session = await mongoose.startSession();
  let yearId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const year = new AcademicYear({
        name: parsed.data.name,
        nameKey: parsed.data.name.toLowerCase(),
        startsAt: dateValue(parsed.data.startsAt),
        endsAt: dateValue(parsed.data.endsAt),
        status: parsed.data.status,
        createdBy: req.auth!.userId,
        updatedBy: req.auth!.userId,
      });
      await year.save({ session });
      await recordAudit({
        actorId: req.auth!.userId,
        action: "academic_year.created",
        resourceType: "academic_year",
        resourceId: year.id,
        details: { name: year.name, status: year.status },
        session,
      });
      yearId = year.id;
    });
  } finally {
    await session.endSession();
  }
  const year = yearId ? await AcademicYear.findById(yearId) : null;
  if (!year) {
    throw new Error("Academic year was not available after the create transaction");
  }
  res.status(201).json({ academicYear: yearResponse(year) });
});

router.patch("/academic-years/:academicYearId", async (req, res) => {
  if (!validateId(req.params.academicYearId, res, "academic year")) return;
  const parsed = updateYearSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the academic year details" });
    return;
  }

  const session = await mongoose.startSession();
  let yearId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const year = await AcademicYear.findById(req.params.academicYearId).session(session);
      if (!year) return;
      const nextStartsAt = parsed.data.startsAt ? dateValue(parsed.data.startsAt) : year.startsAt;
      const nextEndsAt = parsed.data.endsAt ? dateValue(parsed.data.endsAt) : year.endsAt;
      if (nextStartsAt >= nextEndsAt) {
        throw new ConfigurationValidationError("End date must be after start date");
      }
      if (parsed.data.name) {
        year.name = parsed.data.name;
        year.nameKey = parsed.data.name.toLowerCase();
      }
      year.startsAt = nextStartsAt;
      year.endsAt = nextEndsAt;
      if (parsed.data.status) year.status = parsed.data.status;
      year.updatedBy = new mongoose.Types.ObjectId(req.auth!.userId);
      await year.save({ session });

      const programs = await ScholarshipProgram.find({ academicYearId: year._id }).session(session);
      for (const program of programs) {
        await createProgramSnapshot(program._id, new mongoose.Types.ObjectId(req.auth!.userId), session);
      }
      await recordAudit({
        actorId: req.auth!.userId,
        action: "academic_year.updated",
        resourceType: "academic_year",
        resourceId: year.id,
        details: { changedFields: Object.keys(parsed.data) },
        session,
      });
      yearId = year.id;
    });
  } catch (error) {
    if (error instanceof ConfigurationValidationError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }
  const year = yearId ? await AcademicYear.findById(yearId) : null;
  if (!year) {
    res.status(404).json({ error: "Academic year not found" });
    return;
  }
  res.json({ academicYear: yearResponse(year) });
});

router.get("/academic-years/:academicYearId/programs", async (req, res) => {
  if (!validateId(req.params.academicYearId, res, "academic year")) return;
  const yearExists = await AcademicYear.exists({ _id: req.params.academicYearId });
  if (!yearExists) {
    res.status(404).json({ error: "Academic year not found" });
    return;
  }
  const programs = await ScholarshipProgram.find({
    academicYearId: req.params.academicYearId,
  }).sort({ name: 1, _id: 1 });
  const results = await Promise.all(
    programs.map(async (program) => {
      const snapshot = program.currentSnapshotId
        ? await ProgramConfigSnapshot.findById(program.currentSnapshotId)
        : null;
      return {
        ...programResponse(program),
        readyForVoucherGeneration: snapshot?.readyForVoucherGeneration ?? false,
      };
    }),
  );
  res.json({ programs: results });
});

router.post("/academic-years/:academicYearId/programs", async (req, res) => {
  if (!validateId(req.params.academicYearId, res, "academic year")) return;
  const parsed = createProgramSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the scholarship program details" });
    return;
  }

  const session = await mongoose.startSession();
  let programId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const year = await AcademicYear.findById(req.params.academicYearId).session(session);
      if (!year) return;
      const program = new ScholarshipProgram({
        academicYearId: year._id,
        code: normalizedCode(parsed.data.code),
        codeKey: normalizedCode(parsed.data.code),
        name: parsed.data.name,
        description: parsed.data.description,
        status: parsed.data.status,
        createdBy: req.auth!.userId,
        updatedBy: req.auth!.userId,
      });
      await program.save({ session });
      await createProgramSnapshot(
        program._id,
        new mongoose.Types.ObjectId(req.auth!.userId),
        session,
      );
      await recordAudit({
        actorId: req.auth!.userId,
        action: "scholarship_program.created",
        resourceType: "scholarship_program",
        resourceId: program.id,
        details: { academicYearId: year.id, code: program.code, name: program.name },
        session,
      });
      programId = program.id;
    });
  } finally {
    await session.endSession();
  }
  const program = programId ? await ScholarshipProgram.findById(programId) : null;
  if (!program) {
    res.status(404).json({ error: "Academic year not found" });
    return;
  }
  res.status(201).json({ program: programResponse(program) });
});

router.patch("/programs/:programId", async (req, res) => {
  if (!validateId(req.params.programId, res, "program")) return;
  const parsed = updateProgramSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the scholarship program details" });
    return;
  }
  const session = await mongoose.startSession();
  let programId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const program = await getProgram(req.params.programId!, session);
      if (!program) return;
      if (parsed.data.code) {
        program.code = normalizedCode(parsed.data.code);
        program.codeKey = normalizedCode(parsed.data.code);
      }
      if (parsed.data.name) program.name = parsed.data.name;
      if (parsed.data.description !== undefined) program.description = parsed.data.description;
      if (parsed.data.status) program.status = parsed.data.status;
      program.updatedBy = new mongoose.Types.ObjectId(req.auth!.userId);
      await program.save({ session });
      await createProgramSnapshot(
        program._id,
        new mongoose.Types.ObjectId(req.auth!.userId),
        session,
      );
      await recordAudit({
        actorId: req.auth!.userId,
        action: "scholarship_program.updated",
        resourceType: "scholarship_program",
        resourceId: program.id,
        details: { changedFields: Object.keys(parsed.data) },
        session,
      });
      programId = program.id;
    });
  } finally {
    await session.endSession();
  }
  const program = programId ? await ScholarshipProgram.findById(programId) : null;
  if (!program) {
    res.status(404).json({ error: "Scholarship program not found" });
    return;
  }
  res.json({ program: programResponse(program) });
});

router.get("/programs/:programId/categories", async (req, res) => {
  if (!validateId(req.params.programId, res, "program")) return;
  if (!(await ScholarshipProgram.exists({ _id: req.params.programId }))) {
    res.status(404).json({ error: "Scholarship program not found" });
    return;
  }
  const categories = await ScholarshipCategory.find({ programId: req.params.programId }).sort({
    name: 1,
    _id: 1,
  });
  res.json({ categories: categories.map(categoryResponse) });
});

router.post("/programs/:programId/categories", async (req, res) => {
  if (!validateId(req.params.programId, res, "program")) return;
  const parsed = createCategorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the category details and discount percentage" });
    return;
  }
  const session = await mongoose.startSession();
  let categoryId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const program = await getProgram(req.params.programId!, session);
      if (!program) return;
      const category = new ScholarshipCategory({
        programId: program._id,
        code: normalizedCode(parsed.data.code),
        codeKey: normalizedCode(parsed.data.code),
        name: parsed.data.name,
        discountBasisPoints: Math.round(parsed.data.discountPercentage * 100),
        status: parsed.data.status,
        createdBy: req.auth!.userId,
        updatedBy: req.auth!.userId,
      });
      await category.save({ session });
      await createProgramSnapshot(
        program._id,
        new mongoose.Types.ObjectId(req.auth!.userId),
        session,
      );
      await recordAudit({
        actorId: req.auth!.userId,
        action: "scholarship_category.created",
        resourceType: "scholarship_category",
        resourceId: category.id,
        details: {
          programId: program.id,
          code: category.code,
          discountPercentage: parsed.data.discountPercentage,
        },
        session,
      });
      categoryId = category.id;
    });
  } finally {
    await session.endSession();
  }
  const category = categoryId ? await ScholarshipCategory.findById(categoryId) : null;
  if (!category) {
    res.status(404).json({ error: "Scholarship program not found" });
    return;
  }
  res.status(201).json({ category: categoryResponse(category) });
});

router.patch("/categories/:categoryId", async (req, res) => {
  if (!validateId(req.params.categoryId, res, "category")) return;
  const parsed = updateCategorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the category details and discount percentage" });
    return;
  }
  const session = await mongoose.startSession();
  let categoryId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const category = await ScholarshipCategory.findById(req.params.categoryId).session(session);
      if (!category) return;
      if (parsed.data.code) {
        category.code = normalizedCode(parsed.data.code);
        category.codeKey = normalizedCode(parsed.data.code);
      }
      if (parsed.data.name) category.name = parsed.data.name;
      if (parsed.data.discountPercentage !== undefined) {
        category.discountBasisPoints = Math.round(parsed.data.discountPercentage * 100);
      }
      if (parsed.data.status) category.status = parsed.data.status;
      category.updatedBy = new mongoose.Types.ObjectId(req.auth!.userId);
      await category.save({ session });
      await createProgramSnapshot(
        category.programId,
        new mongoose.Types.ObjectId(req.auth!.userId),
        session,
      );
      await recordAudit({
        actorId: req.auth!.userId,
        action: "scholarship_category.updated",
        resourceType: "scholarship_category",
        resourceId: category.id,
        details: { changedFields: Object.keys(parsed.data) },
        session,
      });
      categoryId = category.id;
    });
  } finally {
    await session.endSession();
  }
  const category = categoryId ? await ScholarshipCategory.findById(categoryId) : null;
  if (!category) {
    res.status(404).json({ error: "Scholarship category not found" });
    return;
  }
  res.json({ category: categoryResponse(category) });
});

router.get("/programs/:programId/tuition-fee-config", async (req, res) => {
  if (!validateId(req.params.programId, res, "program")) return;
  const program = await ScholarshipProgram.findById(req.params.programId);
  if (!program) {
    res.status(404).json({ error: "Scholarship program not found" });
    return;
  }
  const [current, snapshot] = await Promise.all([
    TuitionFeeConfig.findOne({ programId: program._id, isCurrent: true }),
    program.currentSnapshotId
      ? ProgramConfigSnapshot.findById(program.currentSnapshotId)
      : null,
  ]);
  res.json({
    config: current
      ? {
          revision: current.revision,
          mode: current.mode,
          commonTuitionFee:
            current.commonTuitionFeeCentavos == null
              ? null
              : current.commonTuitionFeeCentavos / 100,
          categoryFees: current.categoryFees.map((fee) => ({
            categoryId: fee.categoryId.toString(),
            tuitionFee: fee.tuitionFeeCentavos / 100,
          })),
          readyForVoucherGeneration: snapshot?.readyForVoucherGeneration ?? false,
          createdAt: current.createdAt,
        }
      : null,
  });
});

router.put("/programs/:programId/tuition-fee-config", async (req, res) => {
  if (!validateId(req.params.programId, res, "program")) return;
  const parsed = feeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the tuition fee mode and fee amounts" });
    return;
  }
  if (
    (parsed.data.mode === "common" &&
      (parsed.data.commonTuitionFee === undefined || parsed.data.categoryFees.length > 0)) ||
    (parsed.data.mode === "category_specific" && parsed.data.commonTuitionFee !== undefined)
  ) {
    res.status(400).json({ error: "The fee fields do not match the selected configuration mode" });
    return;
  }
  const categoryIds = parsed.data.categoryFees.map((fee) => fee.categoryId);
  if (new Set(categoryIds).size !== categoryIds.length) {
    res.status(400).json({ error: "A category may only have one tuition fee" });
    return;
  }

  const session = await mongoose.startSession();
  let programId: string | null = null;
  let revision = 0;
  try {
    await session.withTransaction(async () => {
      const program = await getProgram(req.params.programId!, session);
      if (!program) return;
      if (categoryIds.length > 0) {
        const validCategories = await ScholarshipCategory.countDocuments({
          _id: { $in: categoryIds },
          programId: program._id,
        }).session(session);
        if (validCategories !== categoryIds.length) {
          throw new ConfigurationValidationError(
            "Tuition fees can only reference categories in this program",
          );
        }
      }

      const previous = await TuitionFeeConfig.findOne({
        programId: program._id,
        isCurrent: true,
      }).session(session);
      revision = (previous?.revision ?? 0) + 1;
      if (previous) {
        previous.isCurrent = false;
        await previous.save({ session });
      }
      const config = new TuitionFeeConfig({
        programId: program._id,
        revision,
        mode: parsed.data.mode,
        commonTuitionFeeCentavos:
          parsed.data.mode === "common" && parsed.data.commonTuitionFee !== undefined
            ? Math.round(parsed.data.commonTuitionFee * 100)
            : undefined,
        categoryFees: parsed.data.categoryFees.map((fee) => ({
          categoryId: new mongoose.Types.ObjectId(fee.categoryId),
          tuitionFeeCentavos: Math.round(fee.tuitionFee * 100),
        })),
        isCurrent: true,
        createdBy: req.auth!.userId,
      });
      await config.save({ session });
      await createProgramSnapshot(
        program._id,
        new mongoose.Types.ObjectId(req.auth!.userId),
        session,
      );
      await recordAudit({
        actorId: req.auth!.userId,
        action: "tuition_fee_config.updated",
        resourceType: "scholarship_program",
        resourceId: program.id,
        details: { revision, mode: config.mode },
        session,
      });
      programId = program.id;
    });
  } catch (error) {
    if (error instanceof ConfigurationValidationError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (!programId) {
    res.status(404).json({ error: "Scholarship program not found" });
    return;
  }
  const current = await TuitionFeeConfig.findOne({ programId, isCurrent: true });
  const snapshot = await ProgramConfigSnapshot.findOne({ programId, version: { $gt: 0 } })
    .sort({ version: -1 });
  res.json({
    config: current
      ? {
          revision: current.revision,
          mode: current.mode,
          commonTuitionFee:
            current.commonTuitionFeeCentavos == null
              ? null
              : current.commonTuitionFeeCentavos / 100,
          categoryFees: current.categoryFees.map((fee) => ({
            categoryId: fee.categoryId.toString(),
            tuitionFee: fee.tuitionFeeCentavos / 100,
          })),
          readyForVoucherGeneration: snapshot?.readyForVoucherGeneration ?? false,
          createdAt: current.createdAt,
        }
      : null,
  });
});

router.get("/programs/:programId/config-snapshots", async (req, res) => {
  if (!validateId(req.params.programId, res, "program")) return;
  if (!(await ScholarshipProgram.exists({ _id: req.params.programId }))) {
    res.status(404).json({ error: "Scholarship program not found" });
    return;
  }
  const snapshots = await ProgramConfigSnapshot.find({ programId: req.params.programId })
    .sort({ version: -1 });
  res.json({ snapshots: snapshots.map(programSnapshotResponse) });
});

class ConfigurationValidationError extends Error {}

export default router;
