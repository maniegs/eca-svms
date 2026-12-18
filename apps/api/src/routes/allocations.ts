import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAudit } from "../audit.js";
import { requireCsrf, requireRole } from "../http.js";
import {
  AllocationEvent,
  BeneficiarySchool,
  SchoolAllocation,
  Voucher,
} from "../models.js";

const adminRouter = Router();
const schoolRouter = Router();
const allocationSchema = z.object({
  allocatedQuantity: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  reason: z.string().trim().min(4).max(500),
});
const inventoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(100),
});

adminRouter.use(requireRole("host_admin"));
adminRouter.use((req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    requireCsrf(req, res, next);
    return;
  }
  next();
});

function allocationResponse(allocation: {
  allocatedQuantity: number;
  generatedQuantity: number;
  revision: number;
  updatedAt: Date;
}) {
  return {
    allocatedQuantity: allocation.allocatedQuantity,
    generatedQuantity: allocation.generatedQuantity ?? 0,
    availableQuantity: Math.max(0, allocation.allocatedQuantity - (allocation.generatedQuantity ?? 0)),
    revision: allocation.revision,
    updatedAt: allocation.updatedAt,
  };
}

function validateSchoolId(
  value: string | undefined,
  res: { status(code: number): { json(body: unknown): void } },
): value is string {
  if (!value || !mongoose.isValidObjectId(value)) {
    res.status(400).json({ error: "Invalid school identifier" });
    return false;
  }
  return true;
}

async function loadActiveSchool(
  schoolId: string | undefined,
  res: { status(code: number): { json(body: unknown): void } },
) {
  if (!schoolId) {
    res.status(403).json({ error: "School account is not associated with a school" });
    return null;
  }
  const school = await BeneficiarySchool.findById(schoolId);
  if (!school || school.status !== "active") {
    res.status(403).json({ error: "School account is inactive" });
    return null;
  }
  return school;
}

adminRouter.get("/:schoolId/allocation", async (req, res) => {
  if (!validateSchoolId(req.params.schoolId, res)) return;
  const school = await BeneficiarySchool.findById(req.params.schoolId);
  if (!school) {
    res.status(404).json({ error: "School not found" });
    return;
  }
  const [allocation, events] = await Promise.all([
    SchoolAllocation.findOne({ schoolId: school._id }),
    AllocationEvent.find({ schoolId: school._id }).sort({ revision: -1 }),
  ]);
  res.json({
    school: { id: school.id, name: school.name, status: school.status },
    allocation: allocation ? allocationResponse(allocation) : null,
    events: events.map((event) => ({
      revision: event.revision,
      previousQuantity: event.previousQuantity ?? null,
      newQuantity: event.newQuantity,
      reason: event.reason,
      actorId: event.actorId.toString(),
      createdAt: event.createdAt,
    })),
  });
});

adminRouter.patch("/:schoolId/allocation", async (req, res) => {
  if (!validateSchoolId(req.params.schoolId, res)) return;
  const parsed = allocationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a non-negative whole-number allocation, revision, and reason" });
    return;
  }

  const session = await mongoose.startSession();
  let schoolFound = false;
  try {
    await session.withTransaction(async () => {
      const school = await BeneficiarySchool.findById(req.params.schoolId).session(session);
      if (!school) return;
      schoolFound = true;

      const allocation = await SchoolAllocation.findOne({ schoolId: school._id }).session(session);
      const currentRevision = allocation?.revision ?? 0;
      if (currentRevision !== parsed.data.expectedRevision) {
        throw new AllocationConflictError("The allocation changed. Refresh and try again.");
      }

      const previousQuantity = allocation?.allocatedQuantity ?? null;
      if (previousQuantity === parsed.data.allocatedQuantity) return;
      const generatedQuantity = allocation?.generatedQuantity ?? 0;
      if (parsed.data.allocatedQuantity < generatedQuantity) {
        throw new AllocationConflictError(
          `Allocation cannot be lower than the ${generatedQuantity} vouchers already generated`,
        );
      }
      const revision = currentRevision + 1;
      if (allocation) {
        allocation.allocatedQuantity = parsed.data.allocatedQuantity;
        allocation.revision = revision;
        allocation.updatedBy = new mongoose.Types.ObjectId(req.auth!.userId);
        await allocation.save({ session });
      } else {
        const created = new SchoolAllocation({
          schoolId: school._id,
          allocatedQuantity: parsed.data.allocatedQuantity,
          revision,
          updatedBy: req.auth!.userId,
        });
        await created.save({ session });
      }

      const event = new AllocationEvent({
        schoolId: school._id,
        revision,
        previousQuantity,
        newQuantity: parsed.data.allocatedQuantity,
        actorId: req.auth!.userId,
        reason: parsed.data.reason,
      });
      await event.save({ session });
      await recordAudit({
        actorId: req.auth!.userId,
        action: "school.allocation_changed",
        resourceType: "school_allocation",
        resourceId: school.id,
        details: {
          revision,
          previousQuantity,
          newQuantity: parsed.data.allocatedQuantity,
          reason: parsed.data.reason,
        },
        session,
      });
    });
  } catch (error) {
    if (error instanceof AllocationConflictError) {
      res.status(409).json({ error: error.message });
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }

  if (!schoolFound) {
    res.status(404).json({ error: "School not found" });
    return;
  }
  const [allocation, events] = await Promise.all([
    SchoolAllocation.findOne({ schoolId: req.params.schoolId }),
    AllocationEvent.find({ schoolId: req.params.schoolId }).sort({ revision: -1 }),
  ]);
  res.json({
    allocation: allocation ? allocationResponse(allocation) : null,
    events: events.map((event) => ({
      revision: event.revision,
      previousQuantity: event.previousQuantity ?? null,
      newQuantity: event.newQuantity,
      reason: event.reason,
      actorId: event.actorId.toString(),
      createdAt: event.createdAt,
    })),
  });
});

schoolRouter.use(requireRole("beneficiary_school"));
schoolRouter.get("/inventory", async (req, res) => {
  const school = await loadActiveSchool(req.auth!.schoolId, res);
  if (!school) return;
  const parsed = inventoryQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid voucher inventory page" });
    return;
  }
  const { page, limit } = parsed.data;
  const [allocation, voucherStatuses, vouchers, total] = await Promise.all([
    SchoolAllocation.findOne({ schoolId: school._id }),
    Voucher.aggregate([
      { $match: { schoolId: school._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Voucher.find({ schoolId: school._id })
      .select("serial beneficiaryName status expiresAt createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Voucher.countDocuments({ schoolId: school._id }),
  ]);
  const counts = Object.fromEntries(
    voucherStatuses.map((status: { _id: string; count: number }) => [status._id, status.count]),
  );
  res.json({
    allocation: allocation ? allocationResponse(allocation) : null,
    voucherCounts: counts,
    vouchers: vouchers.map((voucher) => ({
      id: voucher.id,
      serial: voucher.serial,
      beneficiaryName: voucher.beneficiaryName ?? null,
      status: voucher.status,
      expiresAt: voucher.expiresAt,
      createdAt: voucher.createdAt,
    })),
    pagination: { page, limit, total },
  });
});

schoolRouter.get("/dashboard", async (req, res) => {
  const school = await loadActiveSchool(req.auth!.schoolId, res);
  if (!school) return;
  const [allocation, voucherStatuses] = await Promise.all([
    SchoolAllocation.findOne({ schoolId: school._id }),
    Voucher.aggregate([
      { $match: { schoolId: school._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);
  res.json({
    school: {
      id: school.id,
      name: school.name,
      status: school.status,
    },
    allocation: allocation ? allocationResponse(allocation) : null,
    voucherCounts: Object.fromEntries(
      voucherStatuses.map((status: { _id: string; count: number }) => [status._id, status.count]),
    ),
  });
});

class AllocationConflictError extends Error {}

export { adminRouter as adminAllocationRouter, schoolRouter as schoolAllocationRouter };
