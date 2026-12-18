import { randomBytes } from "node:crypto";
import { Router } from "express";
import mongoose, { type ClientSession } from "mongoose";
import QRCode from "qrcode";
import { z } from "zod";
import { recordAudit } from "../audit.js";
import { config } from "../config.js";
import { requireCsrf, requireRole } from "../http.js";
import {
  AcademicYear,
  BeneficiarySchool,
  ProgramConfigSnapshot,
  ScholarshipCategory,
  ScholarshipProgram,
  SchoolAllocation,
  Voucher,
  VoucherBatch,
  VoucherSerialCounter,
} from "../models.js";
import {
  encryptRegistrationKey,
  hashSessionToken,
  newRegistrationKey,
} from "../security.js";

const router = Router();
router.use(requireRole("host_admin"));
router.use((req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    requireCsrf(req, res, next);
    return;
  }
  next();
});

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  });
const batchRequestSchema = z.object({
  schoolId: objectIdSchema,
  programId: objectIdSchema,
  categoryId: objectIdSchema,
  quantity: z.number().int().min(1).max(500),
  expiresAt: dateSchema,
});
const batchQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  schoolId: objectIdSchema.optional(),
});
const voucherQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  schoolId: objectIdSchema.optional(),
  batchId: objectIdSchema.optional(),
  status: z.enum(["issued", "registered", "verified", "redeemed", "cancelled"]).optional(),
  search: z.string().trim().max(100).default(""),
});

interface BatchContext {
  school: {
    _id: mongoose.Types.ObjectId;
    name: string;
    status: string;
  };
  program: {
    _id: mongoose.Types.ObjectId;
    code: string;
    name: string;
    status: string;
    academicYearId: mongoose.Types.ObjectId;
    currentSnapshotId?: mongoose.Types.ObjectId | null;
  };
  year: {
    _id: mongoose.Types.ObjectId;
    name: string;
    startsAt: Date;
    endsAt: Date;
    status: string;
  };
  snapshot: {
    _id: mongoose.Types.ObjectId;
    version: number;
    readyForVoucherGeneration: boolean;
    academicYearSnapshot?: {
      academicYearId: mongoose.Types.ObjectId;
      name: string;
      startsAt: Date;
      endsAt: Date;
      status: string;
    } | null;
    programSnapshot?: {
      code: string;
      name: string;
      status: string;
    } | null;
    categories?: Array<{
      categoryId: mongoose.Types.ObjectId;
      code: string;
      name: string;
      discountBasisPoints: number;
      status: string;
    }> | null;
    tuitionFee?: {
      mode: string;
      commonTuitionFeeCentavos?: number | null;
      categoryFees: Array<{
        categoryId: mongoose.Types.ObjectId;
        tuitionFeeCentavos: number;
      }>;
    } | null;
  };
  category: {
    _id: mongoose.Types.ObjectId;
    code: string;
    name: string;
    discountBasisPoints: number;
    status: string;
  };
  allocation: {
    _id: mongoose.Types.ObjectId;
    allocatedQuantity: number;
    generatedQuantity: number;
    revision: number;
  } | null;
  tuitionFeeCentavos: number;
}

interface PrintableVoucher {
  id: string;
  serial: string;
  schoolId: mongoose.Types.ObjectId;
  academicYearNameSnapshot: string;
  programCodeSnapshot: string;
  programNameSnapshot: string;
  categoryCodeSnapshot: string;
  categoryNameSnapshot: string;
  discountBasisPointsSnapshot: number;
  tuitionFeeCentavosSnapshot: number;
  expiresAt: Date;
  secretRevision: number;
  qrToken: string;
  registrationKey: string;
}

function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

function expirationValue(dateText: string): Date {
  const [year, month, day] = dateText.split("-").map(Number);
  // Expiration is the end of the selected calendar date in Asia/Manila (UTC+8).
  return new Date(Date.UTC(year!, month! - 1, day!, 15, 59, 59, 999));
}

function dateText(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function validateId(
  value: string | undefined,
  res: { status(code: number): { json(body: unknown): void } },
  label: string,
): value is string {
  if (!value || !mongoose.isValidObjectId(value)) {
    res.status(400).json({ error: `Invalid ${label} identifier` });
    return false;
  }
  return true;
}

async function loadBatchContext(
  input: z.infer<typeof batchRequestSchema>,
  session?: ClientSession,
): Promise<BatchContext> {
  const schoolQuery = BeneficiarySchool.findById(input.schoolId);
  const programQuery = ScholarshipProgram.findById(input.programId);
  if (session) {
    schoolQuery.session(session);
    programQuery.session(session);
  }
  const [school, program] = await Promise.all([schoolQuery, programQuery]);
  if (!school || school.status !== "active") {
    throw new BatchValidationError("Select an active beneficiary school");
  }
  if (!program || program.status !== "active") {
    throw new BatchValidationError("Select an active scholarship program");
  }

  const yearQuery = AcademicYear.findById(program.academicYearId);
  const snapshotQuery = program.currentSnapshotId
    ? ProgramConfigSnapshot.findById(program.currentSnapshotId)
    : null;
  const allocationQuery = SchoolAllocation.findOne({ schoolId: school._id });
  const categoryQuery = ScholarshipCategory.findOne({
    _id: input.categoryId,
    programId: program._id,
    status: "active",
  });
  if (session) {
    yearQuery.session(session);
    snapshotQuery?.session(session);
    allocationQuery.session(session);
    categoryQuery.session(session);
  }
  const [year, snapshot, allocation, category] = await Promise.all([
    yearQuery,
    snapshotQuery,
    allocationQuery,
    categoryQuery,
  ]);
  if (!year || year.status !== "active") {
    throw new BatchValidationError("The program's academic year is not active");
  }
  if (!snapshot?.readyForVoucherGeneration || !snapshot.academicYearSnapshot || !snapshot.programSnapshot) {
    throw new BatchValidationError("Complete the program configuration before generating vouchers");
  }
  if (
    snapshot.academicYearSnapshot.status !== "active" ||
    snapshot.programSnapshot.status !== "active"
  ) {
    throw new BatchValidationError("The current program configuration is not active");
  }
  if (!category) {
    throw new BatchValidationError("Select an active category in the selected program");
  }
  const categorySnapshot = snapshot.categories?.find(
    (item) => item.categoryId.toString() === category.id,
  );
  if (!categorySnapshot || categorySnapshot.status !== "active") {
    throw new BatchValidationError("The selected category is not active in the current configuration");
  }
  const tuitionFeeCentavos =
    snapshot.tuitionFee?.mode === "common"
      ? snapshot.tuitionFee.commonTuitionFeeCentavos
      : snapshot.tuitionFee?.categoryFees.find(
          (fee) => fee.categoryId.toString() === category.id,
        )?.tuitionFeeCentavos;
  if (!tuitionFeeCentavos || tuitionFeeCentavos < 1) {
    throw new BatchValidationError("The selected category has no configured tuition fee");
  }

  return {
    school,
    program,
    year,
    snapshot,
    category,
    allocation,
    tuitionFeeCentavos,
  };
}

function validateRequestedBatch(
  input: z.infer<typeof batchRequestSchema>,
  context: BatchContext,
  now: Date,
): Date {
  const requestedExpiration = expirationValue(input.expiresAt);
  const expirationDateText = dateText(requestedExpiration);
  if (requestedExpiration <= now) {
    throw new BatchValidationError("Voucher expiration must be a future date");
  }
  if (
    expirationDateText < dateText(context.year.startsAt) ||
    expirationDateText > dateText(context.year.endsAt)
  ) {
    throw new BatchValidationError("Voucher expiration must fall within the academic year");
  }
  if (!context.allocation) {
    throw new BatchValidationError("Assign an allocation to this school before generating vouchers");
  }
  const available = context.allocation.allocatedQuantity - context.allocation.generatedQuantity;
  if (input.quantity > available) {
    throw new BatchValidationError(`Only ${Math.max(0, available)} ungenerated allocation units remain`);
  }
  return requestedExpiration;
}

function previewResponse(
  input: z.infer<typeof batchRequestSchema>,
  context: BatchContext,
  expiresAt: Date,
) {
  const generatedQuantity = context.allocation?.generatedQuantity ?? 0;
  const allocatedQuantity = context.allocation?.allocatedQuantity ?? 0;
  return {
    school: { id: context.school._id.toString(), name: context.school.name },
    academicYear: {
      id: context.year._id.toString(),
      name: context.year.name,
      endsAt: dateText(context.year.endsAt),
    },
    program: {
      id: context.program._id.toString(),
      code: context.snapshot.programSnapshot?.code,
      name: context.snapshot.programSnapshot?.name,
      configVersion: context.snapshot.version,
    },
    category: {
      id: context.category._id.toString(),
      code: context.category.code,
      name: context.category.name,
      discountPercentage: context.category.discountBasisPoints / 100,
    },
    tuitionFee: context.tuitionFeeCentavos / 100,
    allocation: {
      allocatedQuantity,
      generatedQuantity,
      availableQuantity: Math.max(0, allocatedQuantity - generatedQuantity),
      revision: context.allocation?.revision ?? null,
    },
    quantity: input.quantity,
    expiresAt: expiresAt.toISOString(),
  };
}

function batchResponse(batch: {
  _id: mongoose.Types.ObjectId;
  schoolId: mongoose.Types.ObjectId;
  academicYearId: mongoose.Types.ObjectId;
  programId: mongoose.Types.ObjectId;
  categoryId: mongoose.Types.ObjectId;
  configVersion: number;
  quantity: number;
  expiresAt: Date;
  createdAt: Date;
}) {
  return {
    id: batch._id.toString(),
    schoolId: batch.schoolId.toString(),
    academicYearId: batch.academicYearId.toString(),
    programId: batch.programId.toString(),
    categoryId: batch.categoryId.toString(),
    configVersion: batch.configVersion,
    quantity: batch.quantity,
    expiresAt: batch.expiresAt,
    createdAt: batch.createdAt,
  };
}

router.post("/voucher-batches/preview", async (req, res) => {
  const parsed = batchRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the school, program, category, quantity, and expiration date" });
    return;
  }
  try {
    const context = await loadBatchContext(parsed.data);
    const expiresAt = validateRequestedBatch(parsed.data, context, new Date());
    res.json({ preview: previewResponse(parsed.data, context, expiresAt) });
  } catch (error) {
    if (error instanceof BatchValidationError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  }
});

router.post("/voucher-batches", async (req, res) => {
  const parsed = batchRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Check the school, program, category, quantity, and expiration date" });
    return;
  }
  const session = await mongoose.startSession();
  let batchId: string | null = null;
  try {
    await session.withTransaction(async () => {
      const context = await loadBatchContext(parsed.data, session);
      const expiresAt = validateRequestedBatch(parsed.data, context, new Date());
      const allocation = context.allocation!;
      const updatedAllocation = await SchoolAllocation.findOneAndUpdate(
        {
          _id: allocation._id,
          revision: allocation.revision,
          allocatedQuantity: allocation.allocatedQuantity,
          $or: [
            { generatedQuantity: allocation.generatedQuantity },
            { generatedQuantity: { $exists: false } },
          ],
          $expr: {
            $gte: [
              "$allocatedQuantity",
              {
                $add: [
                  { $ifNull: ["$generatedQuantity", 0] },
                  parsed.data.quantity,
                ],
              },
            ],
          },
        },
        { $inc: { generatedQuantity: parsed.data.quantity } },
        { new: true, session },
      );
      if (!updatedAllocation) {
        throw new BatchValidationError("The school allocation changed or no longer has enough units");
      }

      const lastCounter = await VoucherSerialCounter.findOneAndUpdate(
        { key: "global" },
        { $inc: { sequence: parsed.data.quantity } },
        { upsert: true, new: true, session, setDefaultsOnInsert: true },
      );
      if (!lastCounter) throw new Error("Voucher serial sequence could not be reserved");
      const firstSerialNumber = lastCounter.sequence - parsed.data.quantity + 1;
      const batch = new VoucherBatch({
        schoolId: context.school._id,
        academicYearId: context.year._id,
        programId: context.program._id,
        categoryId: context.category._id,
        configSnapshotId: context.snapshot._id,
        configVersion: context.snapshot.version,
        allocationRevision: allocation.revision,
        quantity: parsed.data.quantity,
        expiresAt,
        createdBy: req.auth!.userId,
      });
      await batch.save({ session });

      const qrTokens = Array.from({ length: parsed.data.quantity }, () => randomToken());
      const vouchers = qrTokens.map((qrToken, offset) => ({
        serial: `ECA-${context.year.startsAt.getUTCFullYear()}-${String(firstSerialNumber + offset).padStart(8, "0")}`,
        batchId: batch._id,
        schoolId: context.school._id,
        academicYearId: context.year._id,
        programId: context.program._id,
        categoryId: context.category._id,
        configSnapshotId: context.snapshot._id,
        configVersion: context.snapshot.version,
        programCodeSnapshot: context.snapshot.programSnapshot!.code,
        programNameSnapshot: context.snapshot.programSnapshot!.name,
        academicYearNameSnapshot: context.snapshot.academicYearSnapshot!.name,
        categoryCodeSnapshot: context.category.code,
        categoryNameSnapshot: context.category.name,
        discountBasisPointsSnapshot: context.category.discountBasisPoints,
        tuitionFeeCentavosSnapshot: context.tuitionFeeCentavos,
        status: "issued" as const,
        expiresAt,
        qrTokenHash: hashSessionToken(qrToken),
        registrationKeyHash: hashSessionToken(newRegistrationKey()),
        secretRevision: 1,
      }));
      await Voucher.insertMany(vouchers, { session });
      await recordAudit({
        actorId: req.auth!.userId,
        action: "voucher_batch.generated",
        resourceType: "voucher_batch",
        resourceId: batch._id.toString(),
        details: {
          schoolId: context.school._id.toString(),
          programId: context.program._id.toString(),
          categoryId: context.category._id.toString(),
          quantity: parsed.data.quantity,
          configVersion: context.snapshot.version,
          allocationRevision: allocation.revision,
        },
        session,
      });
      batchId = batch._id.toString();
    });
  } catch (error) {
    if (error instanceof BatchValidationError) {
      res.status(409).json({ error: error.message });
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }
  const batch = batchId ? await VoucherBatch.findById(batchId) : null;
  if (!batch) throw new Error("Generated voucher batch was not available after commit");
  res.status(201).json({ batch: batchResponse(batch) });
});

router.get("/voucher-batches", async (req, res) => {
  const parsed = batchQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid voucher batch filters" });
    return;
  }
  const filter = parsed.data.schoolId ? { schoolId: parsed.data.schoolId } : {};
  const [batches, total] = await Promise.all([
    VoucherBatch.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((parsed.data.page - 1) * parsed.data.limit)
      .limit(parsed.data.limit),
    VoucherBatch.countDocuments(filter),
  ]);
  const results = await Promise.all(
    batches.map(async (batch) => {
      const [school, program, category, voucherCount] = await Promise.all([
        BeneficiarySchool.findById(batch.schoolId).select("name"),
        ScholarshipProgram.findById(batch.programId).select("code name"),
        ScholarshipCategory.findById(batch.categoryId).select("code name"),
        Voucher.countDocuments({ batchId: batch._id }),
      ]);
      return {
        ...batchResponse(batch),
        schoolName: school?.name ?? "Unknown school",
        programCode: program?.code ?? "Unknown program",
        programName: program?.name ?? "Unknown program",
        categoryCode: category?.code ?? "Unknown category",
        categoryName: category?.name ?? "Unknown category",
        voucherCount,
      };
    }),
  );
  res.json({
    batches: results,
    pagination: { page: parsed.data.page, limit: parsed.data.limit, total },
  });
});

router.get("/vouchers", async (req, res) => {
  const parsed = voucherQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid voucher filters" });
    return;
  }
  const filter: Record<string, unknown> = {};
  if (parsed.data.schoolId) filter.schoolId = parsed.data.schoolId;
  if (parsed.data.batchId) filter.batchId = parsed.data.batchId;
  if (parsed.data.status) filter.status = parsed.data.status;
  if (parsed.data.search) filter.serial = { $regex: escapeRegex(parsed.data.search), $options: "i" };
  const [vouchers, total] = await Promise.all([
    Voucher.find(filter)
      .select("-qrTokenHash -registrationKeyHash")
      .sort({ createdAt: -1, _id: -1 })
      .skip((parsed.data.page - 1) * parsed.data.limit)
      .limit(parsed.data.limit),
    Voucher.countDocuments(filter),
  ]);
  res.json({
    vouchers: vouchers.map((voucher) => ({
      id: voucher.id,
      serial: voucher.serial,
      batchId: voucher.batchId.toString(),
      schoolId: voucher.schoolId.toString(),
      programId: voucher.programId.toString(),
      categoryId: voucher.categoryId.toString(),
      programCode: voucher.programCodeSnapshot,
      programName: voucher.programNameSnapshot,
      academicYear: voucher.academicYearNameSnapshot,
      categoryCode: voucher.categoryCodeSnapshot,
      categoryName: voucher.categoryNameSnapshot,
      discountPercentage: voucher.discountBasisPointsSnapshot / 100,
      tuitionFee: voucher.tuitionFeeCentavosSnapshot / 100,
      status: voucher.status,
      expiresAt: voucher.expiresAt,
      createdAt: voucher.createdAt,
    })),
    pagination: { page: parsed.data.page, limit: parsed.data.limit, total },
  });
});

router.post("/voucher-batches/:batchId/print", async (req, res) => {
  if (!validateId(req.params.batchId, res, "voucher batch")) return;
  const session = await mongoose.startSession();
  let batchId: string | null = null;
  let printItems: PrintableVoucher[] = [];
  try {
    await session.withTransaction(async () => {
      const batch = await VoucherBatch.findById(req.params.batchId).session(session);
      if (!batch) return;
      batchId = batch._id.toString();
      const vouchers = await Voucher.find({ batchId: batch._id }).session(session);
      if (
        vouchers.length !== batch.quantity ||
        vouchers.some((voucher) => voucher.status !== "issued" || voucher.expiresAt <= new Date())
      ) {
        throw new BatchValidationError(
          "Only a complete batch of unregistered, unexpired vouchers can be printed",
        );
      }
      printItems = [];
      for (const voucher of vouchers) {
        const qrToken = randomToken();
        const registrationKey = newRegistrationKey();
        voucher.qrTokenHash = hashSessionToken(qrToken);
        voucher.registrationKeyHash = hashSessionToken(registrationKey);
        voucher.registrationKeyEncrypted = encryptRegistrationKey(registrationKey);
        voucher.secretRevision += 1;
        await voucher.save({ session });
        printItems.push({
          id: voucher.id,
          serial: voucher.serial,
          schoolId: voucher.schoolId,
          academicYearNameSnapshot: voucher.academicYearNameSnapshot,
          programCodeSnapshot: voucher.programCodeSnapshot,
          programNameSnapshot: voucher.programNameSnapshot,
          categoryCodeSnapshot: voucher.categoryCodeSnapshot,
          categoryNameSnapshot: voucher.categoryNameSnapshot,
          discountBasisPointsSnapshot: voucher.discountBasisPointsSnapshot,
          tuitionFeeCentavosSnapshot: voucher.tuitionFeeCentavosSnapshot,
          expiresAt: voucher.expiresAt,
          secretRevision: voucher.secretRevision,
          qrToken,
          registrationKey,
        });
      }
      await recordAudit({
        actorId: req.auth!.userId,
        action: "voucher_batch.printed",
        resourceType: "voucher_batch",
        resourceId: batch._id.toString(),
        details: { quantity: vouchers.length, secretsRotated: true },
        session,
      });
    });
  } catch (error) {
    if (error instanceof BatchValidationError) {
      res.status(409).json({ error: error.message });
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }
  const batch = batchId ? await VoucherBatch.findById(batchId) : null;
  if (!batch) {
    res.status(404).json({ error: "Voucher batch not found" });
    return;
  }
  res.json({
    batch: batchResponse(batch),
    vouchers: await Promise.all(printItems.map(printVoucherResponse)),
  });
});

router.post("/vouchers/:voucherId/original-print", async (req, res) => {
  if (!validateId(req.params.voucherId, res, "voucher")) return;
  const session = await mongoose.startSession();
  let printItem: PrintableVoucher | null = null;
  try {
    await session.withTransaction(async () => {
      const voucher = await Voucher.findById(req.params.voucherId).session(session);
      if (!voucher) return;
      if (voucher.status !== "issued" || voucher.expiresAt <= new Date()) {
        throw new BatchValidationError("Only an unregistered, unexpired voucher can be reprinted");
      }
      const qrToken = randomToken();
      const registrationKey = newRegistrationKey();
      voucher.qrTokenHash = hashSessionToken(qrToken);
      voucher.registrationKeyHash = hashSessionToken(registrationKey);
      voucher.registrationKeyEncrypted = encryptRegistrationKey(registrationKey);
      voucher.secretRevision += 1;
      await voucher.save({ session });
      await recordAudit({
        actorId: req.auth!.userId,
        action: "voucher.original_printed",
        resourceType: "voucher",
        resourceId: voucher.id,
        details: { batchId: voucher.batchId.toString(), secretsRotated: true },
        session,
      });
      printItem = {
        id: voucher.id,
        serial: voucher.serial,
        schoolId: voucher.schoolId,
        academicYearNameSnapshot: voucher.academicYearNameSnapshot,
        programCodeSnapshot: voucher.programCodeSnapshot,
        programNameSnapshot: voucher.programNameSnapshot,
        categoryCodeSnapshot: voucher.categoryCodeSnapshot,
        categoryNameSnapshot: voucher.categoryNameSnapshot,
        discountBasisPointsSnapshot: voucher.discountBasisPointsSnapshot,
        tuitionFeeCentavosSnapshot: voucher.tuitionFeeCentavosSnapshot,
        expiresAt: voucher.expiresAt,
        secretRevision: voucher.secretRevision,
        qrToken,
        registrationKey,
      };
    });
  } catch (error) {
    if (error instanceof BatchValidationError) {
      res.status(409).json({ error: error.message });
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (!printItem) {
    res.status(404).json({ error: "Voucher not found" });
    return;
  }
  res.json({ voucher: await printVoucherResponse(printItem) });
});

async function printVoucherResponse(item: PrintableVoucher) {
  const [school, qrCode] = await Promise.all([
    BeneficiarySchool.findById(item.schoolId).select("name"),
    QRCode.toDataURL(new URL(`/voucher/${item.qrToken}`, config.webOrigin).toString(), {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 180,
    }),
  ]);
  return {
    id: item.id,
    schoolName: school?.name ?? "Unknown school",
    academicYear: item.academicYearNameSnapshot,
    programCode: item.programCodeSnapshot,
    programName: item.programNameSnapshot,
    categoryCode: item.categoryCodeSnapshot,
    categoryName: item.categoryNameSnapshot,
    discountPercentage: item.discountBasisPointsSnapshot / 100,
    tuitionFee: item.tuitionFeeCentavosSnapshot / 100,
    expiresAt: item.expiresAt,
    qrCode,
    registrationKey: item.registrationKey,
    secretRevision: item.secretRevision,
  };
}

class BatchValidationError extends Error {}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export default router;
