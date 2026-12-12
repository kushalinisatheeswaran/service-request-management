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
