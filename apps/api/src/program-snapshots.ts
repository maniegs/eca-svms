import type { ClientSession, Types } from "mongoose";
import {
  AcademicYear,
  ProgramConfigSnapshot,
  ScholarshipCategory,
  ScholarshipProgram,
  TuitionFeeConfig,
} from "./models.js";

export async function createProgramSnapshot(
  programId: Types.ObjectId,
  actorId: Types.ObjectId,
  session: ClientSession,
) {
  const program = await ScholarshipProgram.findById(programId).session(session);
  if (!program) {
    throw new Error("Scholarship program disappeared during configuration transaction");
  }
  const year = await AcademicYear.findById(program.academicYearId).session(session);
  if (!year) {
    throw new Error("Academic year is missing for the scholarship program");
  }

  const [categories, tuitionFee] = await Promise.all([
    ScholarshipCategory.find({ programId }).sort({ codeKey: 1 }).session(session),
    TuitionFeeConfig.findOne({ programId, isCurrent: true }).session(session),
  ]);
  const activeCategories = categories.filter((category) => category.status === "active");
  const configuredCategoryIds = new Set(
    tuitionFee?.categoryFees.map((fee) => fee.categoryId.toString()) ?? [],
  );
  const tuitionIsComplete =
    tuitionFee?.mode === "common"
      ? typeof tuitionFee.commonTuitionFeeCentavos === "number" &&
        tuitionFee.commonTuitionFeeCentavos > 0
      : tuitionFee?.mode === "category_specific" &&
        activeCategories.length > 0 &&
        activeCategories.every((category) => configuredCategoryIds.has(category.id));
  const readyForVoucherGeneration =
    year.status === "active" &&
    program.status === "active" &&
    activeCategories.length > 0 &&
    tuitionIsComplete;
  const version = program.currentConfigVersion + 1;
  const snapshot = new ProgramConfigSnapshot({
    programId,
    version,
    academicYearSnapshot: {
      academicYearId: year._id,
      name: year.name,
      startsAt: year.startsAt,
      endsAt: year.endsAt,
      status: year.status,
    },
    programSnapshot: {
      code: program.code,
      name: program.name,
      description: program.description ?? "",
      status: program.status,
    },
    categories: categories.map((category) => ({
      categoryId: category._id,
      code: category.code,
      name: category.name,
      discountBasisPoints: category.discountBasisPoints,
      status: category.status,
    })),
    tuitionFee: tuitionFee
      ? {
          mode: tuitionFee.mode,
          commonTuitionFeeCentavos: tuitionFee.commonTuitionFeeCentavos,
          categoryFees: tuitionFee.categoryFees.map((fee) => ({
            categoryId: fee.categoryId,
            tuitionFeeCentavos: fee.tuitionFeeCentavos,
          })),
        }
      : undefined,
    readyForVoucherGeneration,
    createdBy: actorId,
  });
  await snapshot.save({ session });

  program.currentConfigVersion = version;
  program.currentSnapshotId = snapshot._id;
  program.updatedBy = actorId;
  await program.save({ session });
  return snapshot;
}

export function programSnapshotResponse(snapshot: {
  _id: Types.ObjectId;
  version: number;
  academicYearSnapshot?: {
    academicYearId: Types.ObjectId;
    name: string;
    startsAt: Date;
    endsAt: Date;
    status: string;
  } | null;
  programSnapshot?: {
    code: string;
    name: string;
    description: string;
    status: string;
  } | null;
  categories?: Array<{
    categoryId: Types.ObjectId;
    code: string;
    name: string;
    discountBasisPoints: number;
    status: string;
  }> | null;
  tuitionFee?: {
    mode: string;
    commonTuitionFeeCentavos?: number | null;
    categoryFees: Array<{ categoryId: Types.ObjectId; tuitionFeeCentavos: number }>;
  } | null;
  readyForVoucherGeneration?: boolean;
  createdAt?: Date;
}) {
  if (!snapshot.academicYearSnapshot || !snapshot.programSnapshot) {
    throw new Error("Configuration snapshot is missing required historical data");
  }
  return {
    id: snapshot._id.toString(),
    version: snapshot.version,
    academicYear: {
      id: snapshot.academicYearSnapshot.academicYearId.toString(),
      name: snapshot.academicYearSnapshot.name,
      startsAt: snapshot.academicYearSnapshot.startsAt,
      endsAt: snapshot.academicYearSnapshot.endsAt,
      status: snapshot.academicYearSnapshot.status,
    },
    program: snapshot.programSnapshot,
    categories: (snapshot.categories ?? []).map((category) => ({
      id: category.categoryId.toString(),
      code: category.code,
      name: category.name,
      discountPercentage: category.discountBasisPoints / 100,
      status: category.status,
    })),
    tuitionFee: snapshot.tuitionFee
      ? {
          mode: snapshot.tuitionFee.mode,
          commonTuitionFee:
            snapshot.tuitionFee.commonTuitionFeeCentavos == null
              ? null
              : snapshot.tuitionFee.commonTuitionFeeCentavos / 100,
          categoryFees: snapshot.tuitionFee.categoryFees.map((fee) => ({
            categoryId: fee.categoryId.toString(),
            tuitionFee: fee.tuitionFeeCentavos / 100,
          })),
        }
      : null,
    readyForVoucherGeneration: snapshot.readyForVoucherGeneration ?? false,
    createdAt: snapshot.createdAt,
  };
}
