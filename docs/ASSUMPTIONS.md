# Assumptions

This document records explicit implementation assumptions made where the assessment brief leaves room for interpretation.

## 1. API Route Prefix (`/api`)
- All backend endpoints are mounted under the `/api` prefix in Next.js App Router (e.g., `/api/auth/login`, `/api/customers`, `/api/requests`, `/api/users`, `/api/demo/clock`), whereas the brief lists those endpoint paths without the `/api` prefix (same paths otherwise).
- This cleanly separates JSON API route handlers from frontend page routes (`/login`, `/customers`, `/requests`, etc.) while preserving a 1:1 path mapping to the brief.

## 2. Environment Variables & Database Fallback
- `AUTH_SECRET` is used consistently as the environment variable for signing and verifying `jose` JWT session cookies.
- `DIRECT_URL` is optional: `prisma.config.ts` resolves `DIRECT_URL` when non-empty and falls back to `DATABASE_URL` when unset or blank. This supports both Neon (separate pooled `DATABASE_URL` and direct `DIRECT_URL`) and standard PostgreSQL / Docker instances with a single `DATABASE_URL`.
- `DEFAULT_PHONE_REGION` defaults to `"LK"` when configured in `.env` / `.env.example` (falling back to `"LK"` if unset or unsupported) so Sri Lankan local formats (`0771234567`, `077-123-4567`) and `+94` numbers normalize consistently to E.164 (`+94771234567`), while preserving the trimmed original value in `phone`.

## 3. Reference Number Format
- `Customer.reference` uses PostgreSQL sequence `customer_reference_seq` formatted as `CUST-000001` (`'CUST-' || lpad(nextval('customer_reference_seq')::text, 6, '0')`).
- `Request.reference` uses PostgreSQL sequence `request_reference_seq` formatted as `REQ-000001` (`'REQ-' || lpad(nextval('request_reference_seq')::text, 6, '0')`).
- Sequences are queried via `SELECT nextval(...)` inside the creation transaction so references are atomic, monotonic, and free of `count + 1` race conditions.

## 4. SLA `DUE_NOW` Boundary Interpretation
- Under the brief's exact comparison rules:
  - `now < dueAt` -> `ON_TRACK`
  - `now == dueAt` (millisecond-level equality of UTC timestamps) -> `DUE_NOW` (not `OVERDUE`)
  - `now > dueAt` -> `OVERDUE`
  - `RESOLVED` or `CLOSED` -> `COMPLETED` (never `OVERDUE`), with `resolvedLate = resolvedAt > dueAt`.
- Because `DUE_NOW` occurs only at the exact timestamp `now == dueAt`, the SQL overdue filter strictly uses `due_at < now AND status NOT IN ('RESOLVED', 'CLOSED')`.

## 5. IDs and User Passwords
- Primary keys for `User`, `Customer`, `ServiceLocation`, `Contact`, and `Request` use UUID (`uuid()`), while `RequestEvent.id` uses an auto-incrementing integer (`autoincrement()`) so event ordering by `id` is strictly deterministic even when multiple events share a millisecond timestamp.
- `User.email` is normalized to trimmed lowercase on creation and login lookup.

## 6. Customer Lifecycle, Inactive Customers, and Deletion Policy
- **Non-deletion policy**: Customers are never hard-deleted. `DELETE /api/customers/[id]` checks if the customer has any service requests (`Request` rows):
  - If one or more requests exist, it returns `409 CUSTOMER_HAS_HISTORY` and leaves all rows intact.
  - If no requests exist, it returns `409 CUSTOMER_DELETION_NOT_SUPPORTED` instructing callers to deactivate the customer via `PATCH /api/customers/[id]` with `{ "status": "INACTIVE" }`.
- **Inactive customer rules**:
  - Setting a customer to `INACTIVE` via `PATCH /api/customers/[id]` blocks new service requests, new service locations, and new location contacts with `422 CUSTOMER_INACTIVE`.
  - Existing service requests and historical data remain readable and unaffected.
  - Reactivating an `INACTIVE` customer back to `ACTIVE` via `PATCH /api/customers/[id]` is permitted.
- **Locations and Contacts hierarchy**:
  - In `prisma/schema.prisma`, `Contact` belongs to `ServiceLocation` (`locationId`), not directly to `Customer`. Initial contacts created alongside a new customer are therefore supplied inside an optional `locations` array on `POST /api/customers`, all persisted atomically in one transaction.
  - Location labels must be unique (case-insensitively) within the same customer (`422 VALIDATION_ERROR` on duplicate label).
  - Status updates use `PATCH /api/customers/[id]` (no separate `/status` endpoint).

## 7. Service Request Categories, Idempotency & Intake Editing (Day 3)
- **Category allow-list (`src/server/domain/request-categories.ts`)**: `Request.category` is strictly validated against the canonical allow-list: `PLUMBING`, `ELECTRICAL`, `HVAC`, `NETWORK`, `INSTALLATION`, and `GENERAL`.
- **SLA boundary interpretation (`src/server/domain/sla.ts` & `docs/SLA.md`)**: At exactly `now == dueAt`, `slaState` is `DUE_NOW` (not overdue); `OVERDUE` applies only when `now > dueAt` (strictly greater). Completed requests (`RESOLVED`, `CLOSED`) always return `COMPLETED`.
- **Idempotency scope**: `clientRequestId` (`8–64` characters of `[A-Za-z0-9_-]`) is scoped **per creator** via `@@unique([createdById, clientRequestId])`. Two different `INTAKE` users submitting the same `clientRequestId` create independent requests. Replays by the same creator with an identical `(customerId, locationId, category, title, description, priority)` payload return `200 OK` with header `Idempotent-Replayed: true` even if the customer was later deactivated; differing payloads return `422 IDEMPOTENCY_KEY_REUSED`. Concurrent unique-constraint collisions (`P2002` specifically on `Request_createdById_clientRequestId_key`) are recovered outside the aborted transaction.
- **Request references & explicit clock**: `Request.reference` uses `nextval('request_reference_seq')` formatted as `REQ-000001`. Neither `Request.createdAt` nor `RequestEvent.createdAt` has a DB default; both are always passed explicitly from the injected `Clock`, and client-supplied `createdAt`/`dueAt` fields are rejected (`422 VALIDATION_ERROR`).
- **Intake edit rules (`PATCH /api/requests/[id]`)**:
  - Only `INTAKE` may edit, and only while status is `NEW` or `TRIAGED` (`409 REQUEST_NOT_EDITABLE` for `ASSIGNED`, `RESOLVED`, or `CLOSED`).
  - `customerId` can never change (rejected as an unknown field); a changed `locationId` must belong to the request's existing customer (`422 LOCATION_CUSTOMER_MISMATCH`).
  - Changing `priority` recalculates `dueAt` from the original `Request.createdAt` and records both old/new `priority` and `dueAt` in the `EDITED` event.
  - Optimistic concurrency checks optional `expectedVersion` and atomically updates `WHERE id = ? AND version = ? AND status = ?` (`409 VERSION_CONFLICT` if stale or lost a concurrent race). A no-op `PATCH` returns `200` unchanged with no version bump and no `EDITED` event; an empty body returns `422`.
- **Detail visibility (`GET /api/requests/[id]`)**: `INTAKE` and `COORDINATOR` can view any request; `TECHNICIAN` can view only requests assigned to them (`assignedStaffId === caller.id`), receiving `404 NOT_FOUND` (not `403`) otherwise.

## 8. Lifecycle Transitions & Progress Notes (Day 4 – Stage 1)
- **Transition rules (`PATCH /api/requests/[id]/status`, `src/server/domain/lifecycle.ts`, `docs/LIFECYCLE.md`)**:
  - Lifecycle transitions are strictly sequential: `NEW → TRIAGED → ASSIGNED (→ ASSIGNED) → RESOLVED → CLOSED`. Attempting `NEW → ASSIGNED` directly returns `409 INVALID_TRANSITION`.
  - `NEW → TRIAGED`: Allowed for **`INTAKE`** only; stamps `triagedAt` and appends a `TRIAGED` event.
  - `TRIAGED → ASSIGNED`: Allowed for **`COORDINATOR`** only; target `assignedStaffId` must reference an active `TECHNICIAN` (`422 TECHNICIAN_NOT_ELIGIBLE` otherwise).
  - `ASSIGNED → ASSIGNED` (`REASSIGNED`): Allowed for **`COORDINATOR`** only when changing to a different active technician (`oldValue` and `newValue` capture prior and new assignee). Reassigning to the same technician returns `422 VALIDATION_ERROR` with no version bump and no event.
  - `ASSIGNED → RESOLVED`: Allowed only for the **currently assigned `TECHNICIAN`** (`404 NOT_FOUND` if caller is a different `TECHNICIAN`; `403 FORBIDDEN` for `INTAKE` or `COORDINATOR`). Requires non-blank `resolutionNotes` (`422 RESOLUTION_NOTES_REQUIRED`), which is trimmed, persisted on the request, and recorded as `note` on the `RESOLVED` event.
  - `RESOLVED → CLOSED`: Allowed for **`COORDINATOR`** only. A defensive non-blank `resolutionNotes` check runs in `evaluateLifecycleTransition` (tested in unit/mocked tests alongside PostgreSQL's `Request_resolved_or_closed_requirements_check` constraint). Closing an unresolved or already-closed request returns `409 INVALID_TRANSITION` (AC02).
- **Deactivated technicians**: Because authentication checks `User.isActive` in PostgreSQL on every request, a technician deactivated after assignment receives `401`; a `COORDINATOR` can reassign their requests to another active technician.
- **Progress notes (`POST /api/requests/[id]/progress-notes`)**: Allowed only for the **assigned `TECHNICIAN`** while `status === "ASSIGNED"` (`403` for `INTAKE`/`COORDINATOR`, `404` for non-assignee technicians, `409 INVALID_TRANSITION` in other statuses). Requires a non-blank `note` (`1–2000` trimmed chars). Atomically increments `version` with `WHERE id = ? AND version = ? AND status = 'ASSIGNED' AND assignedStaffId = ?` (`409 VERSION_CONFLICT` on lost race), guaranteeing a `PROGRESS_NOTE` can never commit after concurrent resolution.
- **Single clock reading & concurrency**: Both transitions and progress notes read `await clock.now()` once per operation and reuse that timestamp for the request timestamp column, event `createdAt`, and SLA DTO calculation. Optional `expectedVersion` (`>= 1`) is checked against the loaded row and enforced atomically by `updateMany`.

## 9. Request Queue & Technician List (Day 4 – Stage 2)
- **Overdue filter semantics (`overdue=true` vs `overdue=false`)**:
  - `listRequests` reads `now = await clock.now()` once and uses that single timestamp for SQL filtering and every returned item's `slaState`.
  - `overdue=true` matches open work strictly past its deadline: `status NOT IN ('RESOLVED', 'CLOSED') AND dueAt < now` (rows at `dueAt == now` are `DUE_NOW` and excluded; completed rows are never overdue).
  - `overdue=false` is the exact SQL complement of `overdue=true`: `status IN ('RESOLVED', 'CLOSED') OR dueAt >= now` (includes `DUE_NOW`, `ON_TRACK`, and completed requests). Both filters run in PostgreSQL before pagination.
- **Deterministic queue sort**: Items are always ordered by `dueAt ASC, id ASC` so pagination pages never skip or repeat rows even when multiple requests share an identical deadline. `totalPages` uses `Math.ceil(total / pageSize)` (`0` when `total === 0`), matching the customer list.
- **Technician visibility scoping**: `INTAKE` and `COORDINATOR` see all requests; `TECHNICIAN` queue queries unconditionally `AND` `assignedStaffId = caller.id` across `count`, `findMany`, and `groupBy`. Passing a different `assignedStaffId` as a technician yields empty results (`0` items and all-zero `statusCounts`).
- **Search wildcard escaping**: Free-text `q` (trimmed, max `200` chars) escapes `\`, `%`, and `_` via `escapeLikeLiteral` before passing to Prisma `contains` (`mode: "insensitive"`), ensuring PostgreSQL `ILIKE ('%' || $1 || '%')` treats wildcard and escape characters literally across `reference`, `title`, `customer.name`, and `location.label`.
- **`statusCounts` semantics & non-atomic trade-off**: `statusCounts` includes all five `RequestStatus` keys (zero-filled), computed by one `groupBy` query with `q`, `priority`, `overdue`, `assignedStaffId`, and technician scoping applied, while **excluding** the `status` filter. Because `count`, `findMany`, and `groupBy` run as separate read queries rather than inside a `REPEATABLE READ` snapshot, `total`, `items`, and `statusCounts` can briefly differ if a concurrent write commits between them (also recorded in `docs/KNOWN_LIMITATIONS.md`).
- **Technician list (`GET /api/users?role=TECHNICIAN`)**: Restricted to `COORDINATOR` (`403` for other roles, `401` unauthenticated); `role=TECHNICIAN` is required (`422` otherwise); returns only active technicians (`{ id, name }`) ordered by `name ASC, id ASC`.

## 10. Demo Clock Safety & Access (Day 5 – Stage 1)
- **Demo-only `DEMO_MODE` gating**: `GET` and `POST /api/demo/clock` are active **only** when `DEMO_MODE === "true"`. The `DEMO_MODE` check runs **before** authentication so disabled deployments (`.env.example` defaults `DEMO_MODE="false"`) return `404 NOT_FOUND` to all callers, while demo deployments return `401 UNAUTHENTICATED` when signed out. `DEMO_MODE="true"` must only be used in local/demo environments and remain `"false"` everywhere else.
- **Role access for `/api/demo/clock`**: All three authenticated active roles (`INTAKE`, `COORDINATOR`, `TECHNICIAN`) are permitted to inspect and adjust the demo clock when `DEMO_MODE="true"` because the endpoint is strictly a demo/evaluation simulator (never active in production) and evaluators frequently test SLA boundary transitions while signed in as each role without switching sessions.
- **Validation & normalization**: `freeze` strictly requires an ISO-8601 timestamp with an explicit timezone (`Z` or `±HH:mm`) and normalizes stored values with `toISOString()`; `advance` accepts positive bounded integers in `seconds`, `minutes`, or `hours` (up to 10 years total).
- **Session independence**: JWT issuance, verification, and cookie expiration (`srm_session`) always use real system time (`new Date()` / `jose`), so freezing or jumping the demo clock cannot break or artificially extend logins.
