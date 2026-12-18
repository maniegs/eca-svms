import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAudit } from "../audit.js";
import { requireCsrf, requireRole } from "../http.js";
import { BeneficiarySchool, Voucher } from "../models.js";
import { decryptRegistrationKey, hashSessionToken } from "../security.js";

const publicRouter = Router();
const schoolRouter = Router();
const beneficiaryNameSchema = z.object({
  beneficiaryName: z.string().trim().min(1).max(160),
});
const publicTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const unassignedMessage = "Voucher NOT allocated - please contact your School for Details";

publicRouter.get("/vouchers/:token/registration-key", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const parsedToken = publicTokenSchema.safeParse(req.params.token);
  if (!parsedToken.success) {
    res.status(404).json({ error: "Voucher not found" });
    return;
  }
  const voucher = await Voucher.findOne({
    qrTokenHash: hashSessionToken(parsedToken.data),
  }).select("+registrationKeyEncrypted");
  if (!voucher) {
    res.status(404).json({ error: "Voucher not found" });
    return;
  }
  const school = await BeneficiarySchool.findOne({
    _id: voucher.schoolId,
    status: "active",
  }).select("_id");
  if (
    !voucher.beneficiaryName?.trim() ||
    voucher.status !== "issued" ||
    voucher.expiresAt <= new Date() ||
    !school
  ) {
    res.status(409).json({ error: "This voucher is not available for registration" });
    return;
  }
  if (!voucher.registrationKeyEncrypted) {
    res.status(409).json({
      error: "This voucher key cannot be shown. Please ask your school to reprint the voucher.",
    });
    return;
  }
  res.json({ registrationKey: decryptRegistrationKey(voucher.registrationKeyEncrypted) });
});

publicRouter.get("/vouchers/:token", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const parsedToken = publicTokenSchema.safeParse(req.params.token);
  if (!parsedToken.success) {
    res.status(404).json({ error: "Voucher not found" });
    return;
  }
  const voucher = await Voucher.findOne({
    qrTokenHash: hashSessionToken(parsedToken.data),
  }).select(
    "serial beneficiaryName schoolId academicYearNameSnapshot programNameSnapshot categoryNameSnapshot discountBasisPointsSnapshot tuitionFeeCentavosSnapshot expiresAt status",
  );
  if (!voucher) {
    res.status(404).json({ error: "Voucher not found" });
    return;
  }
  const school = await BeneficiarySchool.findById(voucher.schoolId).select("name status");
  if (!school) {
    res.status(404).json({ error: "Voucher not found" });
    return;
  }
  const beneficiaryName = voucher.beneficiaryName?.trim() || null;
  const discountCentavos = Math.round(
    (voucher.tuitionFeeCentavosSnapshot * voucher.discountBasisPointsSnapshot) / 10_000,
  );
  res.json({
    serial: voucher.serial,
    beneficiaryName,
    schoolName: school.name,
    academicYear: voucher.academicYearNameSnapshot,
    programName: voucher.programNameSnapshot,
    categoryName: voucher.categoryNameSnapshot,
    expiresAt: voucher.expiresAt,
    scholarshipBenefit: {
      type: "percentage_discount",
      discountPercentage: voucher.discountBasisPointsSnapshot / 100,
      tuitionFee: voucher.tuitionFeeCentavosSnapshot / 100,
      discountAmount: discountCentavos / 100,
    },
    canRegister:
      Boolean(beneficiaryName) &&
      school.status === "active" &&
      voucher.status === "issued" &&
      voucher.expiresAt > new Date(),
    message: beneficiaryName ? null : unassignedMessage,
  });
});

schoolRouter.use(requireRole("beneficiary_school"));
schoolRouter.patch(
  "/vouchers/:voucherId/beneficiary",
  requireCsrf,
  async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.voucherId)) {
      res.status(400).json({ error: "Invalid voucher identifier" });
      return;
    }
    const parsed = beneficiaryNameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Enter a beneficiary name of up to 160 characters" });
      return;
    }
    if (!req.auth?.schoolId) {
      res.status(403).json({ error: "School account is not associated with a school" });
      return;
    }
    const school = await BeneficiarySchool.findOne({
      _id: req.auth.schoolId,
      status: "active",
    });
    if (!school) {
      res.status(403).json({ error: "School account is inactive" });
      return;
    }

    const session = await mongoose.startSession();
    let updatedVoucher: { id: string; serial: string; beneficiaryName: string } | null = null;
    try {
      await session.withTransaction(async () => {
        const voucher = await Voucher.findOne({
          _id: req.params.voucherId,
          schoolId: school._id,
        }).session(session);
        if (!voucher) return;
        if (voucher.status !== "issued" || voucher.expiresAt <= new Date()) {
          throw new VoucherAssignmentConflictError("Only issued, unexpired vouchers can be assigned");
        }
        voucher.beneficiaryName = parsed.data.beneficiaryName;
        await voucher.save({ session });
        await recordAudit({
          actorId: req.auth!.userId,
          action: "voucher.beneficiary_assigned",
          resourceType: "voucher",
          resourceId: voucher.id,
          details: { schoolId: school.id },
          session,
        });
        updatedVoucher = {
          id: voucher.id,
          serial: voucher.serial,
          beneficiaryName: voucher.beneficiaryName,
        };
      });
    } catch (error) {
      if (error instanceof VoucherAssignmentConflictError) {
        res.status(409).json({ error: error.message });
        return;
      }
      throw error;
    } finally {
      await session.endSession();
    }
    if (!updatedVoucher) {
      res.status(404).json({ error: "Voucher not found" });
      return;
    }
    res.json({ voucher: updatedVoucher });
  },
);

class VoucherAssignmentConflictError extends Error {}

export { publicRouter as publicVoucherRouter, schoolRouter as schoolVoucherRouter };
