# ECA-SVMS REST API

Base path: `/api/v1`. Responses are JSON. Browser mutations require an allowed `Origin` and a session-bound `X-CSRF-Token`. Authentication uses an HttpOnly session cookie; raw session IDs are never returned in JSON.

## Authentication

| Method | Path | Access | Behavior |
|---|---|---|---|
| `POST` | `/auth/login` | Public, rate-limited | Validates credentials, creates a server-side session, returns the user summary and CSRF token. |
| `GET` | `/auth/me` | Authenticated | Returns the current account and CSRF token. |
| `GET` | `/auth/csrf` | Authenticated | Returns the CSRF token for the current session. |
| `POST` | `/auth/logout` | Authenticated + CSRF | Revokes the session and clears the cookie. |
| `POST` | `/auth/password/change` | Authenticated + CSRF | Changes the password, clears prior sessions, and rotates the current session. |

Failed login responses do not disclose whether an email exists or whether an account is inactive. Login throttling is stored in MongoDB so it is shared across API instances.

## Host Admin school management

All routes below require an active Host Admin account, completed password setup, and CSRF protection for mutations.

| Method | Path | Behavior |
|---|---|---|
| `GET` | `/admin/schools?page=&limit=&search=` | Returns paginated school records. |
| `POST` | `/admin/schools` | Creates a school and its account atomically; returns the temporary password once. |
| `GET` | `/admin/schools/:schoolId` | Returns one school profile. |
| `PATCH` | `/admin/schools/:schoolId` | Edits contact/profile information; email updates the linked account in the same transaction. |
| `PATCH` | `/admin/schools/:schoolId/status` | Activates/deactivates the school and linked account; deactivation revokes sessions. |
| `POST` | `/admin/schools/:schoolId/credentials/reset` | Issues a new temporary password, forces a change, and revokes existing sessions. |
| `GET` | `/admin/audit-logs?page=&limit=&action=` | Returns a paginated, read-only audit history. |

## Beneficiary School

| Method | Path | Access | Behavior |
|---|---|---|---|
| `GET` | `/school/profile` | Own active school account | Returns the profile associated with the authenticated account. The caller cannot select a school ID. |
| `GET` | `/school/dashboard` | Own active school account | Returns the school identity and its current allocation summary. |
| `GET` | `/school/inventory` | Own active school account | Returns only the allocation associated with the authenticated school; caller-supplied school IDs are ignored. |

School accounts receive `403` for all `/admin/*` routes. Unauthenticated requests receive `401`. An account that must change its temporary password receives `403` with code `PASSWORD_CHANGE_REQUIRED` for protected role routes until the password-change endpoint succeeds.

## Phase 2 configuration

Every endpoint below is Host Admin-only; mutating requests additionally require CSRF.

| Method | Path | Behavior |
|---|---|---|
| `GET` / `POST` | `/admin/academic-years` | List or create academic-year records. |
| `PATCH` | `/admin/academic-years/:academicYearId` | Update year label, date range, or status. Program snapshots for that year are refreshed atomically. |
| `GET` / `POST` | `/admin/academic-years/:academicYearId/programs` | List or create programs scoped to the selected year. |
| `PATCH` | `/admin/programs/:programId` | Update program identity, description, or status. |
| `GET` / `POST` | `/admin/programs/:programId/categories` | List or create program categories and tuition discount percentages. |
| `PATCH` | `/admin/categories/:categoryId` | Update category code/name/discount/status. |
| `GET` / `PUT` | `/admin/programs/:programId/tuition-fee-config` | Read or create a new common/category-specific tuition fee revision. Amounts are supplied in PHP and stored in centavos. |
| `GET` | `/admin/programs/:programId/config-snapshots` | Return immutable program configuration history, newest first. |

Program/category/fee/year changes append a full configuration snapshot. `readyForVoucherGeneration` is false if the academic year or program is inactive, no category is active, or the selected tuition mode has missing fees. Common mode takes one positive tuition fee and no category fee list; category-specific mode takes category/fee pairs and requires a fee for every active category to become ready. Fees are tuition-only.

## Phase 3 school allocations and inventory

These endpoints require an active Host Admin or Beneficiary School account as indicated. State-changing requests require CSRF.

| Method | Path | Access | Behavior |
|---|---|---|---|
| `GET` | `/admin/schools/:schoolId/allocation` | Host Admin | Returns the school's current allocation (or `null`) and its change history. |
| `PATCH` | `/admin/schools/:schoolId/allocation` | Host Admin + CSRF | Sets/revises the allocation and appends an allocation event and audit record atomically. |
| `GET` | `/school/inventory` | Beneficiary School | Returns only the signed-in school's allocation, voucher counts, and latest serials; there is no school-ID parameter. |
| `PATCH` | `/school/vouchers/:voucherId/beneficiary` | Beneficiary School + CSRF | Assigns/updates a name on an issued, unexpired voucher owned by the signed-in school; records an audit event. |
| `GET` | `/school/dashboard` | Beneficiary School | Returns the signed-in school's identity, allocation, and voucher status counts. |

Allocation updates require `{ allocatedQuantity, expectedRevision, reason }`. Quantity must be a non-negative whole number. Use revision `0` when no allocation exists; otherwise submit the current revision. A stale revision receives `409`. Every actual change requires a reason and creates a new revision; a no-op does not add a history event. Reductions are allowed but must not fall below vouchers already generated. Allocations cannot be transferred between schools.

## Phase 4 voucher generation and printing

Every endpoint below is Host Admin-only; mutating requests additionally require CSRF.

| Method | Path | Behavior |
|---|---|---|
| `POST` | `/admin/voucher-batches/preview` | Revalidates school, current program snapshot/category, allocation, quantity, and expiration; returns a preview without reserving inventory. |
| `POST` | `/admin/voucher-batches` | Transactionally reserves allocation and serials, creates a batch and its vouchers, and copies immutable configuration snapshots. Maximum 500 vouchers per batch. |
| `GET` | `/admin/voucher-batches?page=&limit=&schoolId=` | Returns paginated batch history. |
| `GET` | `/admin/vouchers?page=&limit=&schoolId=&batchId=&status=&search=` | Returns paginated voucher serials and immutable display values; never returns secret hashes. |
| `POST` | `/admin/voucher-batches/:batchId/print` | Rotates each eligible voucher’s QR and registration-key hashes, audits the action, and returns a printable batch with QR images and keys once. |
| `POST` | `/admin/vouchers/:voucherId/original-print` | Rotates the voucher’s QR and registration-key hashes, audits the action, and returns one printable voucher once. |
| `GET` | `/public/vouchers/:token` | Public QR lookup | Returns the voucher serial, assigned beneficiary name, school, academic year, expiry, program/category, and applied percentage-discount amount; no session is required. |
| `GET` | `/public/vouchers/:token/registration-key` | Public QR token | Reveals the encrypted key for an assigned, active, unexpired, unregistered voucher; response is `no-store`. Anyone with the QR link can access it. |

Batch requests contain `{ schoolId, programId, categoryId, quantity, expiresAt }`. Expiration is a date within the program's academic year and is interpreted through the `Asia/Manila` calendar (UTC+8). Preview requires enough remaining allocation and an active, ready configuration. Batch creation repeats all checks transactionally and returns `409` if the allocation/configuration has changed or no longer permits the requested quantity. Generated voucher quantities are reserved from the school allocation and cannot be reclaimed through allocation edits.

Printing is permitted only for unregistered and unexpired vouchers. Each print rotates both one-time secrets; earlier paper copies will no longer validate. The QR token is embedded in the QR image and the registration key is returned in the print response. The key is stored as a hash and as AES-256-GCM ciphertext encrypted with a key derived from `AUTH_SECRET`, so it can be revealed on the QR page without storing it in plaintext. New registration keys contain eight uppercase alphanumeric characters, displayed as `XXXX-XXXX`, and omit `I`, `L`, and `0`. Previously printed 43-character keys remain valid for older vouchers. Registration submissions are rate limited. Reprint and batch-print actions are audited. Voucher serials use a global sequence in the format `ECA-{academic-year-start}-{sequence}`.

School-assigned beneficiary names are public to anyone with the QR link. When no name is assigned, the QR page displays `Voucher NOT allocated - please contact your School for Details`. School inventory is paginated so all generated voucher records can be assigned.

## Phase 5 student registration and review

The public registration request contains `{ registrationKey, dateOfBirth, email, mobileNumber, courseOrYearLevel, consent: true }`. The beneficiary name is copied from the voucher assignment and cannot be changed by the applicant. Supporting-document uploads are not part of this phase. A successful submission consumes the one-time key and changes the voucher from `issued` to `registered` in one transaction.

| Method | Path | Access | Behavior |
|---|---|---|---|
| `POST` | `/public/vouchers/:token/registrations` | Public, QR token + registration key | Submits an application for an assigned, issued, unexpired voucher. |
| `GET` | `/school/registrations?page=&limit=` | Beneficiary School | Returns only that school's applications awaiting school review. |
| `PATCH` | `/school/registrations/:registrationId/review` | Beneficiary School + CSRF | Approves to forward to Host Admin, or rejects with a required reason and cancels the voucher. |
| `GET` | `/admin/registrations?page=&limit=` | Host Admin | Returns applications awaiting final review. |
| `PATCH` | `/admin/registrations/:registrationId/review` | Host Admin + CSRF | Approves and marks the voucher verified, or rejects with a required reason and cancels the voucher. |

Student contact and date-of-birth details are visible only to the associated Beneficiary School and Host Admin reviewers. Audit events exclude those personal details.

## Phase 6 voucher redemption and reports

| Method | Path | Access | Behavior |
|---|---|---|---|
| `GET` | `/admin/vouchers/ready-for-redemption?page=&limit=` | Host Admin | Returns a paginated queue of approved, verified, unexpired vouchers with voucher code, beneficiary, school, and program/category details. |
| `POST` | `/admin/vouchers/:voucherId/redeem` | Host Admin + CSRF | Redeems an unexpired, verified voucher with an approved registration; records actor/time and audit event in one transaction. Duplicate and ineligible attempts receive `409`. |
| `GET` | `/admin/reports/vouchers?school=&academicYear=&program=&category=&status=&from=&to=` | Host Admin | Returns status totals and grouped counts across schools. Filters use school-name substring, academic year, program, category, voucher status, and voucher creation dates in `Asia/Manila`. |
| `GET` | `/school/reports/vouchers?academicYear=&program=&category=&status=&from=&to=` | Beneficiary School | Returns the same aggregate report, strictly scoped to the authenticated school's records. |

Report totals remain aggregated. Issued and redeemed voucher details also include the voucher code, beneficiary name (or `Unassigned`), and program/category type for CSV and PDF exports. School reports remain restricted to the authenticated school's records, and student contact details are not included.

## Health

| Method | Path | Behavior |
|---|---|---|
| `GET` | `/health` | Returns `200` when MongoDB is connected, otherwise `503`. |
