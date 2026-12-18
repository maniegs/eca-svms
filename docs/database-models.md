# ECA-SVMS database models

All records are stored in MongoDB through Mongoose. Phase 1 collections use Mongoose's default collection names (for example `beneficiaryschools` and `usersessions`). Phase 2 and Phase 3 collections use explicit snake-case names. Voucher and student models are deferred to their respective phases.

## `users`

Stores authenticated identities only.

- `role`: `host_admin` or `beneficiary_school`.
- `email`: trimmed and normalized lowercase.
- `passwordHash`: bcrypt hash, excluded from normal queries.
- `status`: active or inactive.
- `mustChangePassword`: forces a school account to replace its temporary password.
- `schoolId`: set only for a Beneficiary School account.
- `passwordChangedAt`, timestamps.

Indexes:

- Unique `email`.
- Unique partial `role` for `host_admin`, enforcing a single Host Admin.
- Unique partial `schoolId` for `beneficiary_school`, enforcing one account per school.

## `beneficiary_schools`

Stores school profile/contact information, status, linked `accountId`, and creator/updater user references. Account email is also the linked user’s normalized login email; edits update both records in one transaction.

Indexes:

- Unique `accountId`.
- `{ status: 1, name: 1 }` for administrative directory filtering.

## `user_sessions`

Stores `userId`, a SHA-256 hash of a random 256-bit session token, `expiresAt`, and `lastSeenAt`. The raw token exists only in the HttpOnly cookie. Session expiry is backed by a TTL index, and session records are explicitly deleted when a password changes or an account is deactivated.

Indexes:

- Unique `tokenHash`.
- TTL index on `expiresAt`.
- `{ userId: 1 }` for session invalidation.

## `audit_logs`

Append-oriented records contain actor reference, action, resource type/ID, minimized details, and event time. Normal application routes provide no update or delete operation for audit records. Login failures use a keyed email digest rather than storing the attempted email.

Indexes:

- `{ occurredAt: -1 }`
- `{ actorId: 1, occurredAt: -1 }`
- `{ resourceType: 1, resourceId: 1, occurredAt: -1 }`

## `system_settings`

Stores uniquely keyed system configuration. No client-facing CRUD endpoint is exposed in Phase 1.

## `academic_years`

Stores a unique normalized year name, inclusive start/end dates, active/inactive status, and creator/updater IDs. Academic years have independent program configurations.

Indexes:

- Unique `nameKey`.

## `scholarship_programs`

Stores a program code/name/description/status scoped to one academic year, plus a pointer to the current immutable configuration snapshot and its version number.

Indexes:

- Unique `{ academicYearId: 1, codeKey: 1 }`, allowing the same program code in another year.
- `{ academicYearId: 1, status: 1 }`.

## `scholarship_categories`

Stores a category code/name, active/inactive status, and discount rate as integer basis points (`5000` = `50.00%`) for one program.

Indexes:

- Unique `{ programId: 1, codeKey: 1 }`.
- `{ programId: 1, status: 1 }`.

## `tuition_fee_configs`

Immutable fee revisions store either a common fee or category-specific fees as integer centavos. A current marker selects the latest revision; the previous revision's fee data remains unchanged.

Indexes:

- Unique `{ programId: 1, revision: 1 }`.
- Unique partial `{ programId: 1, isCurrent: 1 }` where `isCurrent` is true.

## `program_config_snapshots`

Append-only snapshots copy the academic year, program, category discount, and tuition-fee configuration at each relevant change. A snapshot is marked ready for voucher generation only when the year/program are active, at least one category is active, and the selected tuition-fee mode has all required amounts. These documents are never updated or deleted by application routes.

Indexes:

- Unique `{ programId: 1, version: 1 }`.
- `{ academicYearSnapshot.academicYearId: 1 }`.

## `school_allocations`

Stores the current voucher allocation for one beneficiary school, including allocated quantity, generated quantity, monotonically increasing revision, and last updater. Generated quantity is increased atomically with voucher generation and is the floor for future allocation reductions. No document exists until a Host Admin assigns an allocation; this differs from an explicitly assigned quantity of zero.

Indexes:

- Unique `{ schoolId: 1 }`.

## `allocation_events`

Append-only record of each allocation change, including the school, revision, previous and new quantities, actor, reason, and creation time. The first event has a null previous quantity. Allocation changes and their event/audit records are committed in one transaction.

Indexes:

- Unique `{ schoolId: 1, revision: -1 }`.

Allocation changes are concurrency-checked against the current revision. Reductions are allowed but must remain at or above the number of vouchers already generated. Allocations are not transferable between schools.

## `voucher_serial_counters`

Stores the global monotonically increasing serial number. Batch generation reserves a contiguous range in the same transaction that reserves allocation and writes vouchers.

Indexes:

- Unique `key`.

## `voucher_batches`

One batch belongs to one school and contains a selected academic year, program, category, quantity, expiry, configuration snapshot/version, allocation revision, and creator.

Indexes:

- `{ schoolId: 1, createdAt: -1 }`.
- `{ programId: 1, createdAt: -1 }`.

## `vouchers`

Each voucher stores a globally unique serial, batch/school/program/category references, optional school-assigned beneficiary name, status, expiry, immutable configuration identifiers and copied program/category/discount/tuition values. Tuition stays in integer centavos; discount stays in basis points. The QR token is stored as a SHA-256 hash. The one-time registration key is stored as a SHA-256 hash and as an AES-256-GCM encrypted value so the verification page can reveal it; the encryption key is derived from `AUTH_SECRET`. New printed registration keys contain eight uppercase alphanumeric characters formatted `XXXX-XXXX`, omitting `I`, `L`, and `0`. Existing 43-character keys remain accepted for already printed vouchers. Each Admin print rotates both secrets and returns the newly generated print data once; previous physical copies are thereby invalidated. The public QR page reveals the assigned name, voucher terms, and current registration key to anyone with the link; an unassigned voucher shows the configured unassigned message.

The optional `redeemedAt` and `redeemedBy` fields record the redemption time and Host Admin actor. The actor identifier is excluded from default query projections.

Indexes:

- Unique `serial`.
- Unique `qrTokenHash`.
- `{ batchId: 1 }`.
- `{ schoolId: 1, status: 1 }`.
- `{ academicYearId: 1, programId: 1, categoryId: 1 }`.
- `{ expiresAt: 1, status: 1 }`.
- `{ schoolId: 1, createdAt: -1, _id: -1 }` supports paginated school inventory.
- `{ createdAt: 1 }` supports date-filtered voucher reports.

## `student_registrations`

Stores one student application per voucher. The assigned beneficiary name, voucher serial, and school name are copied at submission for a stable review record. Student-provided fields are date of birth, email, mobile number, and course/program or year level, with a timestamp recording consent to use the information for review. Supporting documents are not collected in Phase 5.

The workflow is `pending_school_review` → `pending_admin_review` → `approved`, or `rejected` at either review stage. School review is scoped to the authenticated school's records. Rejection requires a reason and cancels the associated voucher; final Host Admin approval marks it verified. Submission consumes the one-time registration key and changes the voucher to `registered`.

Indexes:

- Unique `voucherId`, preventing multiple applications for one voucher.
- `{ schoolId: 1, status: 1, submittedAt: -1 }` for school review queues.
- `{ status: 1, submittedAt: -1 }` for the Host Admin review queue.

The collection contains personal information and is returned only to the associated Beneficiary School and Host Admin review endpoints. Audit events record actions and identifiers, not the student's personal details.

## Allocation and generation invariants

- Voucher generation rechecks active school/year/program/category, current ready configuration, expiry, and available allocation inside a MongoDB transaction.
- `generatedQuantity` and serial sequence are reserved in that same transaction as the batch and voucher records. Concurrent requests cannot exceed the school allocation.
- A later allocation reduction cannot go below `generatedQuantity`.
- Batch generation copies the current configuration snapshot to each voucher so later configuration edits do not change existing voucher terms.
- Print actions are audited. Only unregistered, unexpired vouchers can be printed or reprinted.
- School name assignments are restricted to the authenticated school's issued, unexpired vouchers and are audited without copying the beneficiary name into the audit log.
- Public QR lookups use a hash of the unguessable token and expose voucher verification details, including the school-assigned beneficiary name and scholarship terms.
- Student registration requires the printed one-time key, an assigned unexpired voucher, and an active school. Successful submission consumes the key and changes the voucher status atomically.
- School review is constrained to the authenticated school's registrations. Final approval/rejection and associated voucher status changes are committed atomically.
- A Host Admin can redeem only an unexpired `verified` voucher with an approved student registration. Redemption records its timestamp and actor and is audited atomically; a voucher cannot be redeemed twice.

## Transaction boundaries

These Phase 1 operations use MongoDB transactions:

- Creating a Beneficiary School and its linked user account plus audit record.
- Editing school and login email together.
- Activating/deactivating a school and linked account; deactivation also removes sessions.
- Resetting a school password and removing its sessions.
- Changing a password, rotating the active session, revoking previous sessions, and recording the audit event.
- Creating/updating academic years, programs, categories, or tuition-fee revisions together with their immutable snapshots and audit events.
- Creating/updating a school allocation together with its append-only allocation event and audit record.
- Reserving school allocation and serial sequence, and creating a voucher batch and its vouchers.
- Rotating voucher QR/key hashes together with the Admin print audit event.
- Submitting a student registration, consuming its voucher key, and marking the voucher registered.
- Reviewing a registration and updating the linked voucher's verified/cancelled status.
- Redeeming an approved voucher and recording its redemption actor, timestamp, and audit event.

The API requires a transaction-capable MongoDB deployment for these operations. It does not silently fall back to non-atomic writes.
