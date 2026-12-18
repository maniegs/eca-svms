import { Schema, model, type InferSchemaType } from "mongoose";

const userSchema = new Schema(
  {
    role: { type: String, enum: ["host_admin", "beneficiary_school"], required: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    passwordHash: { type: String, required: true, select: false },
    status: { type: String, enum: ["active", "inactive"], required: true, default: "active" },
    mustChangePassword: { type: Boolean, required: true, default: false },
    schoolId: { type: Schema.Types.ObjectId, ref: "BeneficiarySchool" },
    passwordChangedAt: { type: Date },
  },
  { timestamps: true, versionKey: false },
);
userSchema.index({ email: 1 }, { unique: true });
userSchema.index(
  { role: 1 },
  { unique: true, partialFilterExpression: { role: "host_admin" } },
);
userSchema.index(
  { schoolId: 1 },
  { unique: true, partialFilterExpression: { role: "beneficiary_school" } },
);

const beneficiarySchoolSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    address: { type: String, required: true, trim: true, maxlength: 500 },
    contactPerson: { type: String, required: true, trim: true, maxlength: 160 },
    contactNumber: { type: String, required: true, trim: true, maxlength: 40 },
    email: { type: String, required: true, trim: true, lowercase: true },
    status: { type: String, enum: ["active", "inactive"], required: true, default: "active" },
    accountId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, versionKey: false },
);
beneficiarySchoolSchema.index({ accountId: 1 }, { unique: true });
beneficiarySchoolSchema.index({ status: 1, name: 1 });

const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    tokenHash: { type: String, required: true, unique: true, select: false },
    expiresAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ userId: 1 });

const auditLogSchema = new Schema(
  {
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String },
    details: { type: Schema.Types.Mixed },
    occurredAt: { type: Date, required: true, default: Date.now },
  },
  { versionKey: false },
);
auditLogSchema.index({ occurredAt: -1 });
auditLogSchema.index({ actorId: 1, occurredAt: -1 });
auditLogSchema.index({ resourceType: 1, resourceId: 1, occurredAt: -1 });

const systemSettingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed, required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, versionKey: false },
);

const schoolAllocationSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: "BeneficiarySchool", required: true },
    allocatedQuantity: { type: Number, required: true, min: 0, max: Number.MAX_SAFE_INTEGER },
    generatedQuantity: { type: Number, required: true, min: 0, default: 0 },
    revision: { type: Number, required: true, min: 1 },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, versionKey: false, collection: "school_allocations" },
);
schoolAllocationSchema.index({ schoolId: 1 }, { unique: true });

const allocationEventSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: "BeneficiarySchool", required: true },
    revision: { type: Number, required: true, min: 1 },
    previousQuantity: { type: Number, min: 0, default: null },
    newQuantity: { type: Number, required: true, min: 0 },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    collection: "allocation_events",
  },
);
allocationEventSchema.index({ schoolId: 1, revision: -1 }, { unique: true });

const voucherSerialCounterSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    sequence: { type: Number, required: true, min: 0, default: 0 },
  },
  { versionKey: false, collection: "voucher_serial_counters" },
);

const academicYearSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    nameKey: { type: String, required: true, trim: true, lowercase: true },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    status: { type: String, enum: ["active", "inactive"], required: true, default: "active" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, versionKey: false, collection: "academic_years" },
);
academicYearSchema.index({ nameKey: 1 }, { unique: true });

const scholarshipProgramSchema = new Schema(
  {
    academicYearId: {
      type: Schema.Types.ObjectId,
      ref: "AcademicYear",
      required: true,
    },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    codeKey: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 1000, default: "" },
    status: { type: String, enum: ["active", "inactive"], required: true, default: "active" },
    currentConfigVersion: { type: Number, required: true, default: 0 },
    currentSnapshotId: { type: Schema.Types.ObjectId, ref: "ProgramConfigSnapshot" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, versionKey: false, collection: "scholarship_programs" },
);
scholarshipProgramSchema.index({ academicYearId: 1, codeKey: 1 }, { unique: true });
scholarshipProgramSchema.index({ academicYearId: 1, status: 1 });

const scholarshipCategorySchema = new Schema(
  {
    programId: { type: Schema.Types.ObjectId, ref: "ScholarshipProgram", required: true },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    codeKey: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    discountBasisPoints: { type: Number, required: true, min: 0, max: 10_000 },
    status: { type: String, enum: ["active", "inactive"], required: true, default: "active" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, versionKey: false, collection: "scholarship_categories" },
);
scholarshipCategorySchema.index({ programId: 1, codeKey: 1 }, { unique: true });
scholarshipCategorySchema.index({ programId: 1, status: 1 });

const tuitionCategoryFeeSchema = new Schema(
  {
    categoryId: { type: Schema.Types.ObjectId, ref: "ScholarshipCategory", required: true },
    tuitionFeeCentavos: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

const tuitionFeeConfigSchema = new Schema(
  {
    programId: { type: Schema.Types.ObjectId, ref: "ScholarshipProgram", required: true },
    revision: { type: Number, required: true, min: 1 },
    mode: { type: String, enum: ["common", "category_specific"], required: true },
    commonTuitionFeeCentavos: { type: Number, min: 1 },
    categoryFees: { type: [tuitionCategoryFeeSchema], default: [] },
    isCurrent: { type: Boolean, required: true, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    collection: "tuition_fee_configs",
  },
);
tuitionFeeConfigSchema.index({ programId: 1, revision: 1 }, { unique: true });
tuitionFeeConfigSchema.index(
  { programId: 1, isCurrent: 1 },
  { unique: true, partialFilterExpression: { isCurrent: true } },
);

const categorySnapshotSchema = new Schema(
  {
    categoryId: { type: Schema.Types.ObjectId, required: true },
    code: { type: String, required: true },
    name: { type: String, required: true },
    discountBasisPoints: { type: Number, required: true },
    status: { type: String, enum: ["active", "inactive"], required: true },
  },
  { _id: false },
);
const snapshotTuitionFeeSchema = new Schema(
  {
    mode: { type: String, enum: ["common", "category_specific"], required: true },
    commonTuitionFeeCentavos: { type: Number },
    categoryFees: { type: [tuitionCategoryFeeSchema], default: [] },
  },
  { _id: false },
);

const programConfigSnapshotSchema = new Schema(
  {
    programId: { type: Schema.Types.ObjectId, ref: "ScholarshipProgram", required: true },
    version: { type: Number, required: true, min: 1 },
    academicYearSnapshot: {
      academicYearId: { type: Schema.Types.ObjectId, required: true },
      name: { type: String, required: true },
      startsAt: { type: Date, required: true },
      endsAt: { type: Date, required: true },
      status: { type: String, enum: ["active", "inactive"], required: true },
    },
    programSnapshot: {
      code: { type: String, required: true },
      name: { type: String, required: true },
      description: { type: String, default: "" },
      status: { type: String, enum: ["active", "inactive"], required: true },
    },
    categories: { type: [categorySnapshotSchema], required: true },
    tuitionFee: { type: snapshotTuitionFeeSchema },
    readyForVoucherGeneration: { type: Boolean, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    collection: "program_config_snapshots",
  },
);
programConfigSnapshotSchema.index({ programId: 1, version: 1 }, { unique: true });
programConfigSnapshotSchema.index({ "academicYearSnapshot.academicYearId": 1 });

const voucherBatchSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: "BeneficiarySchool", required: true },
    academicYearId: { type: Schema.Types.ObjectId, ref: "AcademicYear", required: true },
    programId: { type: Schema.Types.ObjectId, ref: "ScholarshipProgram", required: true },
    categoryId: { type: Schema.Types.ObjectId, ref: "ScholarshipCategory", required: true },
    configSnapshotId: { type: Schema.Types.ObjectId, ref: "ProgramConfigSnapshot", required: true },
    configVersion: { type: Number, required: true, min: 1 },
    allocationRevision: { type: Number, required: true, min: 1 },
    quantity: { type: Number, required: true, min: 1 },
    expiresAt: { type: Date, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    collection: "voucher_batches",
  },
);
voucherBatchSchema.index({ schoolId: 1, createdAt: -1 });
voucherBatchSchema.index({ programId: 1, createdAt: -1 });

const voucherSchema = new Schema(
  {
    serial: { type: String, required: true, unique: true },
    batchId: { type: Schema.Types.ObjectId, ref: "VoucherBatch", required: true },
    schoolId: { type: Schema.Types.ObjectId, ref: "BeneficiarySchool", required: true },
    academicYearId: { type: Schema.Types.ObjectId, ref: "AcademicYear", required: true },
    programId: { type: Schema.Types.ObjectId, ref: "ScholarshipProgram", required: true },
    categoryId: { type: Schema.Types.ObjectId, ref: "ScholarshipCategory", required: true },
    configSnapshotId: { type: Schema.Types.ObjectId, ref: "ProgramConfigSnapshot", required: true },
    configVersion: { type: Number, required: true, min: 1 },
    programCodeSnapshot: { type: String, required: true },
    programNameSnapshot: { type: String, required: true },
    academicYearNameSnapshot: { type: String, required: true },
    categoryCodeSnapshot: { type: String, required: true },
    categoryNameSnapshot: { type: String, required: true },
    discountBasisPointsSnapshot: { type: Number, required: true, min: 0, max: 10_000 },
    tuitionFeeCentavosSnapshot: { type: Number, required: true, min: 1 },
    beneficiaryName: { type: String, trim: true, maxlength: 160 },
    status: {
      type: String,
      enum: ["issued", "registered", "verified", "redeemed", "cancelled"],
      required: true,
      default: "issued",
    },
    expiresAt: { type: Date, required: true },
    qrTokenHash: { type: String, required: true, unique: true, select: false },
    registrationKeyHash: { type: String, required: true, select: false },
    registrationKeyEncrypted: { type: String, select: false },
    redeemedAt: { type: Date },
    redeemedBy: { type: Schema.Types.ObjectId, ref: "User", select: false },
    secretRevision: { type: Number, required: true, min: 1, default: 1 },
  },
  { timestamps: true, versionKey: false, collection: "vouchers" },
);
voucherSchema.index({ batchId: 1 });
voucherSchema.index({ schoolId: 1, status: 1 });
voucherSchema.index({ schoolId: 1, createdAt: -1, _id: -1 });
voucherSchema.index({ academicYearId: 1, programId: 1, categoryId: 1 });
voucherSchema.index({ expiresAt: 1, status: 1 });
voucherSchema.index({ createdAt: 1 });

const studentRegistrationSchema = new Schema(
  {
    voucherId: { type: Schema.Types.ObjectId, ref: "Voucher", required: true, unique: true },
    schoolId: { type: Schema.Types.ObjectId, ref: "BeneficiarySchool", required: true },
    voucherSerial: { type: String, required: true },
    beneficiaryName: { type: String, required: true, trim: true, maxlength: 160 },
    schoolName: { type: String, required: true },
    dateOfBirth: { type: Date, required: true },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    mobileNumber: { type: String, required: true, trim: true, maxlength: 20 },
    courseOrYearLevel: { type: String, required: true, trim: true, maxlength: 160 },
    consentAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ["pending_school_review", "pending_admin_review", "approved", "rejected"],
      required: true,
      default: "pending_school_review",
    },
    schoolReviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
    schoolReviewedAt: { type: Date },
    schoolDecision: { type: String, enum: ["approved", "rejected"] },
    schoolReviewNote: { type: String, trim: true, maxlength: 1000 },
    adminReviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
    adminReviewedAt: { type: Date },
    adminDecision: { type: String, enum: ["approved", "rejected"] },
    adminReviewNote: { type: String, trim: true, maxlength: 1000 },
    submittedAt: { type: Date, required: true },
  },
  { timestamps: true, versionKey: false, collection: "student_registrations" },
);
studentRegistrationSchema.index({ schoolId: 1, status: 1, submittedAt: -1 });
studentRegistrationSchema.index({ status: 1, submittedAt: -1 });

export const User = model<InferSchemaType<typeof userSchema>>("User", userSchema);
export const BeneficiarySchool = model<InferSchemaType<typeof beneficiarySchoolSchema>>(
  "BeneficiarySchool",
  beneficiarySchoolSchema,
);
export const UserSession = model<InferSchemaType<typeof sessionSchema>>(
  "UserSession",
  sessionSchema,
);
export const AuditLog = model<InferSchemaType<typeof auditLogSchema>>("AuditLog", auditLogSchema);
export const SystemSetting = model<InferSchemaType<typeof systemSettingSchema>>(
  "SystemSetting",
  systemSettingSchema,
);
export const SchoolAllocation = model<InferSchemaType<typeof schoolAllocationSchema>>(
  "SchoolAllocation",
  schoolAllocationSchema,
);
export const AllocationEvent = model<InferSchemaType<typeof allocationEventSchema>>(
  "AllocationEvent",
  allocationEventSchema,
);
export const VoucherSerialCounter = model<InferSchemaType<typeof voucherSerialCounterSchema>>(
  "VoucherSerialCounter",
  voucherSerialCounterSchema,
);
export const AcademicYear = model<InferSchemaType<typeof academicYearSchema>>(
  "AcademicYear",
  academicYearSchema,
);
export const ScholarshipProgram = model<InferSchemaType<typeof scholarshipProgramSchema>>(
  "ScholarshipProgram",
  scholarshipProgramSchema,
);
export const ScholarshipCategory = model<InferSchemaType<typeof scholarshipCategorySchema>>(
  "ScholarshipCategory",
  scholarshipCategorySchema,
);
export const TuitionFeeConfig = model<InferSchemaType<typeof tuitionFeeConfigSchema>>(
  "TuitionFeeConfig",
  tuitionFeeConfigSchema,
);
export const ProgramConfigSnapshot = model<InferSchemaType<typeof programConfigSnapshotSchema>>(
  "ProgramConfigSnapshot",
  programConfigSnapshotSchema,
);
export const VoucherBatch = model<InferSchemaType<typeof voucherBatchSchema>>(
  "VoucherBatch",
  voucherBatchSchema,
);
export const Voucher = model<InferSchemaType<typeof voucherSchema>>("Voucher", voucherSchema);
export const StudentRegistration = model<InferSchemaType<typeof studentRegistrationSchema>>(
  "StudentRegistration",
  studentRegistrationSchema,
);

export const models = {
  User,
  BeneficiarySchool,
  UserSession,
  AuditLog,
  SystemSetting,
  SchoolAllocation,
  AllocationEvent,
  VoucherSerialCounter,
  AcademicYear,
  ScholarshipProgram,
  ScholarshipCategory,
  TuitionFeeConfig,
  ProgramConfigSnapshot,
  VoucherBatch,
  Voucher,
  StudentRegistration,
};
