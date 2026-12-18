# ECA Scholarship Voucher Management System

Phase 1–6 foundation for a separate ECA-SVMS application. The existing EvalMS application is not part of this workspace. The app provides secure sign-in, Host Admin-created Beneficiary School accounts, role-based access, academic-year scholarship configuration, immutable configuration history, per-school voucher allocations, voucher batch generation/printing, student voucher registration with two-stage review, voucher redemption, and role-scoped reports.

## Stack

- React, TypeScript, and Vite frontend.
- Express 5 API with TypeScript and Mongoose.
- MongoDB Atlas (or a local replica set for development and tests).
- Argon2id or bcrypt-compatible password hashing; Phase 1 uses bcryptjs.
- MongoDB-backed sessions and shared login rate limiting.

## Requirements

- Node.js 20.19 or later.
- MongoDB Atlas configured as a replica set, or a local MongoDB replica set. School account, voucher, and registration workflows use multi-document transactions.

## Local setup

1. Copy `.env.example` to `.env` in this directory.
2. Set `MONGODB_URI`, `MONGODB_DB_NAME`, `AUTH_SECRET` (at least 32 characters), and the one-time bootstrap email/password. Do not commit `.env`.
3. Install dependencies:

   ```powershell
   npm install
   ```

4. Create the single Host Admin account:

   ```powershell
   npm run bootstrap:admin
   ```

   The command refuses to overwrite an existing Host Admin. Remove the bootstrap password from `.env` after the account has been created.

5. Start the API and frontend in separate terminals from this directory:

   ```powershell
   npm run dev:api
   npm run dev:web
   ```

6. Open `http://127.0.0.1:5173`.

The API listens on port 4000. Vite proxies `/api` requests to it. In production, serve the frontend and API on the same origin over HTTPS, and set `WEB_ORIGIN` to that exact origin. The production session cookie is Secure, HttpOnly, SameSite=Lax, and uses the `__Host-` prefix.

If Node reports `querySrv ECONNREFUSED` while your system uses a local DNS resolver, you may set `DNS_SERVERS=1.1.1.1,1.0.0.1` in `.env`, but only if your network permits sending DNS queries to Cloudflare. The setting is optional and applies to the API/bootstrap process; unset it to use the system-configured resolver.

## Phase 1 functionality

- One preconfigured Host Admin account; no public administrator signup.
- Host Admin sign-in and password change.
- Host Admin creates, edits, activates/deactivates, and resets Beneficiary School accounts.
- Temporary school passwords are returned once to the authenticated Host Admin; deliver them through a secure channel. First sign-in requires a password change.
- School accounts can access only their own profile endpoint; administrative endpoints reject school-role accounts.
- Password hashes, session tokens, and login attempt limits are stored/checked server-side.
- Password changes and account deactivation invalidate existing sessions.
- Account and authentication actions are recorded in `audit_logs`.

## Phase 2 functionality

- Host Admin creates, edits, and activates/deactivates academic years.
- Scholarship programs are scoped to one academic year; program codes may be reused in another year.
- Programs have categories with configurable tuition discount percentages (up to two decimal places).
- Each program uses either one common tuition fee or category-specific fees, stored as integer centavos.
- Every program/category/fee/year change creates an immutable full-program configuration snapshot.
- A configuration is marked ready only when its year and program are active, it has at least one active category, and the tuition fee configuration covers the active categories.
- Missing category-specific fees leave the configuration incomplete and unsuitable for voucher generation.
- Discount percentages apply to tuition fees only; miscellaneous and laboratory fees are not configured here.

## Phase 3 functionality

- Host Admin assigns or revises a voucher allocation for each beneficiary school.
- Each change requires a reason, increments the allocation revision, and is recorded in append-only allocation history and audit logs.
- Allocation updates use expected revisions to reject stale concurrent edits.
- Beneficiary Schools can view only their own allocation and dashboard summary; school identity is derived from the signed-in session.
- Reductions are allowed but must not fall below vouchers already generated.
- Allocations cannot be transferred between schools.

## Phase 4 functionality

- Host Admin previews and generates batches for one active school, academic year/program configuration, and category.
- Generation rechecks the current ready configuration and available allocation in a transaction; it reserves allocation units, snapshots the configuration on each voucher, and assigns globally unique serials.
- Each batch is limited to 500 vouchers. Voucher expiration must fall within the academic year.
- Voucher serials can be listed and filtered; batches and original vouchers have audited print actions.
- Print sheets contain a QR code and an eight-character uppercase alphanumeric registration key, displayed as `XXXX-XXXX` and excluding `I`, `L`, and `0`. QR verification pages can reveal the current key on request; the key is stored encrypted and hashed, never in plaintext. Anyone with the QR link can reveal it.
- Each Admin print rotates both secrets. Reprinting invalidates previous copies; only unregistered, unexpired vouchers can be printed.
- Beneficiary Schools can assign or update the name on each issued voucher from their inventory; updates are audited.
- The QR code opens a public certificate-style voucher verification page showing the beneficiary, school, academic year, expiry, program/category, and applied scholarship benefit. It shows the assigned beneficiary name or, if unassigned, `Voucher NOT allocated - please contact your School for Details`.
- Names assigned by a school are visible to anyone with the voucher QR link. Inventory is paginated so schools can reach all generated vouchers.
- Schools can view allocation totals, generated/remaining quantities, voucher status counts, and assign beneficiary names to vouchers.

## Phase 5 functionality

- Students open registration from an assigned, unexpired voucher QR page and submit the one-time registration key printed on the voucher or revealed on that page.
- The beneficiary name is read-only and comes from the school's voucher assignment. Students submit date of birth, email, mobile number, and course/program or year level.
- Students must affirm their information is accurate and consent to its use for application review.
- Registration keys are invalidated after successful submission; a voucher can have only one registration.
- Beneficiary Schools review applications for their own vouchers and either forward them to the Host Admin or reject them with a reason.
- Host Admins make the final approval or rejection. Approval marks the voucher verified; rejection cancels it. Review actions and submissions are audited.
- Student details are stored in the `student_registrations` collection. Document uploads are not included in this phase.

## Phase 6 functionality

- Host Admin redeems only unexpired vouchers that are verified and linked to an approved student application. Redemption is transactional, audited, and cannot be repeated.
- Redemption records the acting Host Admin and redemption time.
- Host Admin reports aggregate voucher totals across schools; Beneficiary Schools receive only their own totals.
- Reports can be filtered by school, academic year, program, category, status, and voucher-generation date range.
- Reports contain no student application PII and can be exported as CSV or printed/saved as PDF.
- Production readiness includes production configuration checks, a same-origin production server for the built web app and API, a Docker image with health check, and GitHub Actions validation.

## Validation

```powershell
npm run lint
npm run build
npm test
```

Integration tests start a temporary MongoDB replica set, so MongoDB's transaction behavior is covered without using production data. Tests cover Phase 2 configuration snapshots; Phase 3 allocation revisions, stale updates, and school-only inventory; Phase 4 allocation limits, configuration snapshots, secret rotation, QR printing, and role access; Phase 5 registration-key use, school review, and final Host Admin approval; and Phase 6 redemption, audit history, and school-scoped aggregate reports.

## Phase 1 database models and indexes

See [docs/database-models.md](docs/database-models.md). The API plan and access policy are in [docs/api-phase1.md](docs/api-phase1.md).

## Operational notes

- Keep all server secrets in environment configuration, never frontend variables.
- Use a least-privilege Atlas database user and restrict network access.
- Do not use a standalone MongoDB deployment for environments that need Phase 1 school-account transactions.
- Configure HTTPS and production `WEB_ORIGIN` before accepting credentials.
- Temporary credentials are intentionally not recoverable from the database; an Admin reset issues a new temporary password.
- Phase 5 does not include supporting-document uploads. See [docs/deployment.md](docs/deployment.md) for container-based production setup and CI details.
#   e c a - s v m s  
 