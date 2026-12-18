import { Router, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { requireRole } from "../http.js";
import { BeneficiarySchool, Voucher } from "../models.js";

const adminRouter = Router();
const schoolRouter = Router();
const voucherStatuses = ["issued", "registered", "verified", "redeemed", "cancelled"] as const;
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  });
const reportQuerySchema = z.object({
  school: z.string().trim().max(160).optional(),
  academicYear: z.string().trim().max(40).optional(),
  program: z.string().trim().max(160).optional(),
  category: z.string().trim().max(160).optional(),
  status: z.enum(voucherStatuses).optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
}).superRefine((query, context) => {
  if (query.from && query.to && query.from > query.to) {
    context.addIssue({
      code: "custom",
      path: ["to"],
      message: "End date must be on or after start date",
    });
  }
});

adminRouter.use(requireRole("host_admin"));
adminRouter.get("/reports/vouchers", async (req, res) => {
  const parsed = reportQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid voucher report filters" });
    return;
  }
  await sendVoucherReport(res, parsed.data);
});

schoolRouter.use(requireRole("beneficiary_school"));
schoolRouter.get("/reports/vouchers", async (req, res) => {
  const parsed = reportQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid voucher report filters" });
    return;
  }
  const schoolId = req.auth!.schoolId;
  if (!schoolId || !mongoose.isValidObjectId(schoolId)) {
    res.status(403).json({ error: "School account is not associated with a school" });
    return;
  }
  const school = await BeneficiarySchool.findOne({ _id: schoolId, status: "active" }).select("_id");
  if (!school) {
    res.status(403).json({ error: "School account is inactive" });
    return;
  }
  await sendVoucherReport(res, parsed.data, school._id);
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function sendVoucherReport(
  res: Response,
  filters: z.infer<typeof reportQuerySchema>,
  schoolId?: mongoose.Types.ObjectId,
): Promise<void> {
  const match: Record<string, unknown> = {};
  if (schoolId) match.schoolId = schoolId;
  if (filters.school) {
    const matchingSchools = await BeneficiarySchool.find({
      name: { $regex: escapeRegex(filters.school), $options: "i" },
      ...(schoolId ? { _id: schoolId } : {}),
    }).select("_id");
    if (matchingSchools.length === 0) {
      res.json(emptyReport());
      return;
    }
    match.schoolId = { $in: matchingSchools.map((school) => school._id) };
  }
  if (filters.academicYear) {
    match.academicYearNameSnapshot = { $regex: escapeRegex(filters.academicYear), $options: "i" };
  }
  if (filters.program) {
    match.programNameSnapshot = { $regex: escapeRegex(filters.program), $options: "i" };
  }
  if (filters.category) {
    match.categoryNameSnapshot = { $regex: escapeRegex(filters.category), $options: "i" };
  }
  if (filters.status) match.status = filters.status;
  if (filters.from || filters.to) {
    const createdAt: Record<string, Date> = {};
    if (filters.from) createdAt.$gte = new Date(`${filters.from}T00:00:00.000+08:00`);
    if (filters.to) {
      createdAt.$lt = new Date(new Date(`${filters.to}T00:00:00.000+08:00`).getTime() + 86_400_000);
    }
    match.createdAt = createdAt;
  }

  const [report] = await Voucher.aggregate([
    { $match: match },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              issued: { $sum: { $cond: [{ $eq: ["$status", "issued"] }, 1, 0] } },
              registered: { $sum: { $cond: [{ $eq: ["$status", "registered"] }, 1, 0] } },
              verified: { $sum: { $cond: [{ $eq: ["$status", "verified"] }, 1, 0] } },
              redeemed: { $sum: { $cond: [{ $eq: ["$status", "redeemed"] }, 1, 0] } },
              cancelled: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] } },
            },
          },
        ],
        groups: [
          {
            $group: {
              _id: {
                schoolId: "$schoolId",
                academicYear: "$academicYearNameSnapshot",
                program: "$programNameSnapshot",
                category: "$categoryNameSnapshot",
                status: "$status",
              },
              count: { $sum: 1 },
            },
          },
          {
            $sort: {
              "_id.academicYear": 1,
              "_id.schoolId": 1,
              "_id.program": 1,
              "_id.category": 1,
              "_id.status": 1,
            },
          },
        ],
      },
    },
  ]);
  const groupRows = (report?.groups ?? []) as Array<{
    _id: {
      schoolId: mongoose.Types.ObjectId;
      academicYear: string;
      program: string;
      category: string;
      status: (typeof voucherStatuses)[number];
    };
    count: number;
  }>;
  const schools = await BeneficiarySchool.find({
    _id: { $in: [...new Set(groupRows.map((row) => row._id.schoolId.toString()))] },
  }).select("name");
  const schoolNames = new Map(schools.map((school) => [school.id, school.name]));
  const totals = (report?.summary?.[0] ?? {}) as Partial<Record<"total" | (typeof voucherStatuses)[number], number>>;
  const detailStatuses = (["issued", "redeemed"] as const).filter(
    (status) => !filters.status || filters.status === status,
  );
  const voucherRows = detailStatuses.length
    ? await Voucher.find({ ...match, status: { $in: detailStatuses } })
        .select("schoolId academicYearNameSnapshot programNameSnapshot categoryNameSnapshot status serial beneficiaryName")
        .sort({
          schoolId: 1,
          academicYearNameSnapshot: 1,
          programNameSnapshot: 1,
          categoryNameSnapshot: 1,
          serial: 1,
        })
    : [];

  res.json({
    total: totals.total ?? 0,
    statusCounts: Object.fromEntries(voucherStatuses.map((status) => [status, totals[status] ?? 0])),
    groups: groupRows.map((row) => ({
      schoolId: row._id.schoolId.toString(),
      schoolName: schoolNames.get(row._id.schoolId.toString()) ?? "Unknown school",
      academicYear: row._id.academicYear,
      program: row._id.program,
      category: row._id.category,
      status: row._id.status,
      count: row.count,
    })),
    voucherDetails: voucherRows.map((voucher) => ({
      schoolId: voucher.schoolId.toString(),
      academicYear: voucher.academicYearNameSnapshot,
      program: voucher.programNameSnapshot,
      category: voucher.categoryNameSnapshot,
      status: voucher.status,
      voucherCode: voucher.serial,
      beneficiaryName: voucher.beneficiaryName?.trim() || "Unassigned",
      voucherType: `${voucher.programNameSnapshot} - ${voucher.categoryNameSnapshot}`,
    })),
    generatedAt: new Date(),
  });
}

function emptyReport() {
  return {
    total: 0,
    statusCounts: Object.fromEntries(voucherStatuses.map((status) => [status, 0])),
    groups: [],
    voucherDetails: [],
    generatedAt: new Date(),
  };
}

export { adminRouter as adminReportsRouter, schoolRouter as schoolReportsRouter };
