import { Router } from "express";
import mongoose from "mongoose";
import { recordAudit } from "../audit.js";
import { requireCsrf, requireRole } from "../http.js";
import { StudentRegistration, Voucher } from "../models.js";
import { z } from "zod";

const router = Router();
router.use(requireRole("host_admin"));

const redemptionQueueQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

type RedemptionResult =
  | { kind: "not_found" }
  | { kind: "conflict" }
  | { kind: "redeemed"; id: string; serial: string; redeemedAt: Date };

router.get("/vouchers/ready-for-redemption", async (req, res) => {
  const parsed = redemptionQueueQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid redemption queue filters" });
    return;
  }

  const approvedVoucherIds = await StudentRegistration.distinct("voucherId", { status: "approved" });
  const filter = {
    _id: { $in: approvedVoucherIds },
    status: "verified",
    expiresAt: { $gt: new Date() },
  };
  const [vouchers, total] = await Promise.all([
    Voucher.find(filter)
      .select("serial programNameSnapshot categoryNameSnapshot expiresAt")
      .sort({ createdAt: -1, _id: -1 })
      .skip((parsed.data.page - 1) * parsed.data.limit)
      .limit(parsed.data.limit),
    Voucher.countDocuments(filter),
  ]);
  const registrations = await StudentRegistration.find({
    voucherId: { $in: vouchers.map((voucher) => voucher._id) },
    status: "approved",
  }).select("voucherId beneficiaryName schoolName");
  const registrationByVoucherId = new Map(
    registrations.map((registration) => [registration.voucherId.toString(), registration]),
  );

  res.json({
    vouchers: vouchers.flatMap((voucher) => {
      const registration = registrationByVoucherId.get(voucher.id);
      if (!registration) return [];
      return [{
        id: voucher.id,
        serial: voucher.serial,
        beneficiaryName: registration.beneficiaryName,
        schoolName: registration.schoolName,
        programName: voucher.programNameSnapshot,
        categoryName: voucher.categoryNameSnapshot,
        expiresAt: voucher.expiresAt,
      }];
    }),
    pagination: {
      page: parsed.data.page,
      limit: parsed.data.limit,
      total,
    },
  });
});

router.post("/vouchers/:voucherId/redeem", requireCsrf, async (req, res) => {
  const voucherId = req.params.voucherId;
  if (typeof voucherId !== "string" || !mongoose.isValidObjectId(voucherId)) {
    res.status(400).json({ error: "Invalid voucher identifier" });
    return;
  }

  const session = await mongoose.startSession();
  let result: RedemptionResult | undefined;
  try {
    result = await session.withTransaction(async () => {
      const voucher = await Voucher.findById(voucherId).session(session);
      if (!voucher) {
        return { kind: "not_found" };
      }
      if (voucher.status !== "verified" || voucher.expiresAt <= new Date()) {
        return { kind: "conflict" };
      }
      const approvedRegistration = await StudentRegistration.exists({
        voucherId: voucher._id,
        status: "approved",
      }).session(session);
      if (!approvedRegistration) {
        return { kind: "conflict" };
      }

      const redeemedAt = new Date();
      voucher.status = "redeemed";
      voucher.redeemedAt = redeemedAt;
      voucher.redeemedBy = new mongoose.Types.ObjectId(req.auth!.userId);
      await voucher.save({ session });
      await recordAudit({
        actorId: req.auth!.userId,
        action: "voucher.redeemed",
        resourceType: "voucher",
        resourceId: voucher.id,
        details: { schoolId: voucher.schoolId.toString() },
        session,
      });
      return {
        kind: "redeemed",
        id: voucher.id,
        serial: voucher.serial,
        redeemedAt,
      };
    });
  } finally {
    await session.endSession();
  }

  if (!result) throw new Error("Voucher redemption transaction returned no result");
  if (result.kind === "not_found") {
    res.status(404).json({ error: "Voucher not found" });
    return;
  }
  if (result.kind === "conflict") {
    res.status(409).json({
      error: "Only an unexpired voucher with an approved student application can be redeemed",
    });
    return;
  }
  res.json({
    voucher: {
      id: result.id,
      serial: result.serial,
      status: "redeemed",
      redeemedAt: result.redeemedAt,
    },
  });
});

export default router;
