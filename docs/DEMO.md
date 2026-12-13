# Demo Environment & Seed Data (Stages A & B)

> [!WARNING]
> **Development / Demo Only**
> The accounts, passwords, and seed data documented below are strictly fictional and intended **only** for local or development-branch evaluation. Never deploy these accounts or credentials to production, and never run demo seed or reset scripts against a production or test database.

---

## 1. Demo Accounts

All five demo accounts are seeded by `prisma/seed.ts` using `bcryptjs` password hashing (`hashPassword` in `src/server/auth.ts`). Re-running the seed updates user metadata (`name`, `role`, `isActive`) without overwriting existing `passwordHash` values.

| Name | Email | Role | Active | Password |
| --- | --- | --- | --- | --- |
| Demo Intake | `intake@service-demo.example` | `INTAKE` | `true` | `IntakeDemo@2026!` |
| Demo Coordinator | `coordinator@service-demo.example` | `COORDINATOR` | `true` | `CoordDemo@2026!` |
| Demo Technician 1 | `technician1@service-demo.example` | `TECHNICIAN` | `true` | `TechOneDemo@2026!` |
| Demo Technician 2 | `technician2@service-demo.example` | `TECHNICIAN` | `true` | `TechTwoDemo@2026!` |
| Demo Technician Inactive | `inactive.tech@service-demo.example` | `TECHNICIAN` | `false` | `InactiveDemo@2026!` |

- Signing in as `inactive.tech@service-demo.example` is rejected with `401 Invalid email or password.` because `isActive` is `false`.

---

## 2. Duplicate Warning Demo Customer Data

Stage A seeds three fictional Sri Lankan customers (`Serendib Textiles Ltd` with two locations, `Ceylon Cold Logistics (Pvt) Ltd`, and `Lanka Harbor Marine Services`), each with normalized E.164 Sri Lankan phone numbers (`DEFAULT_PHONE_REGION="LK"`).

To demonstrate the `409 DUPLICATE_WARNING` flow in the UI (`/customers/new`, `/customers/[id]`, or contact creation):

- **Existing customer email**: `operations@serendib-textiles.example`
- **Existing customer phone**: `011-269-4100` (also matches `0112694100` or `+94 11 269 4100`, all normalizing to `+94112694100`)

Submitting either value opens the duplicate-warning dialog showing `Serendib Textiles Ltd`, its sequence-assigned `customerReference`, matched field, and source.

---

## 3. Development Seed Instructions

Seeding uses Prisma 7's `migrations.seed` configuration in `prisma.config.ts` (`seed: "tsx prisma/seed.ts"`). In Prisma 7, `migrate reset` does **not** run seeding automatically, so `npm run db:seed` (`prisma db seed`) is invoked explicitly.

Ensure `.env` points to your **development** database with `DB_ENV="development"` and `DEMO_MODE="true"`, then run:

```powershell
npm run db:seed
```

**Seed safety guard checks (run before any DB connection):**
- Requires `DB_ENV=development` in `.env` (normalized with trim + lowercase) and refuses `DB_ENV=test` or any non-development value.
- Refuses when `NODE_ENV=production`.
- Refuses when `DEMO_MODE` is not `"true"`.
- Verifies active `DATABASE_URL` matches `.env`'s `DATABASE_URL` (endpoint hash including port + raw hash), verifies `DIRECT_URL` matches `.env`'s `DIRECT_URL` when either is set (never cross-comparing pooled and direct), and refuses if either matches `.env.test`.
- Idempotent re-runs reuse existing users, customers, locations, and contacts without consuming additional `customer_reference_seq` values.

> [!NOTE]
> **Seeded-Customer Email-Edit Limitation & Recovery**
> Stage A matches existing customers by `emailNormalized`. If you edit a seeded customer's email address in the UI and later re-run `npm run db:seed`, the seed will no longer match that edited record and will create another customer row with the original seed email. To recover a clean baseline (which **deletes ALL development data**), run:
> ```powershell
> $env:ALLOW_DESTRUCTIVE_DB="true"; $env:DEMO_MODE="true"; npm run db:reset -- --confirm-dev-reset
> ```

---

## 4. Guarded Development Reset Instructions

> [!WARNING]
> `npm run db:reset` **deletes ALL development data** in the seven application tables (`"RequestEvent"`, `"Request"`, `"Contact"`, `"ServiceLocation"`, `"Customer"`, `"User"`, `"AppSetting"`), preserves `"_prisma_migrations"`, restarts `customer_reference_seq`, `request_reference_seq`, and `"RequestEvent_id_seq"` back to `1`, and immediately runs Stage A seeding.

All safeguards must be satisfied simultaneously:

```powershell
$env:ALLOW_DESTRUCTIVE_DB="true"; $env:DEMO_MODE="true"; npm run db:reset -- --confirm-dev-reset
```

*(If `DEMO_MODE="true"` and `DB_ENV="development"` are already set in `.env`, `$env:ALLOW_DESTRUCTIVE_DB="true"; npm run db:reset -- --confirm-dev-reset` is sufficient.)*

`scripts/db-reset.ts` refuses unless:
1. `DB_ENV === "development"` (in `.env` and active environment; `test` or other values refused)
2. `NODE_ENV !== "production"`
3. `DEMO_MODE === "true"`
4. `ALLOW_DESTRUCTIVE_DB === "true"`
5. `--confirm-dev-reset` is passed as a CLI argument
6. Active `DATABASE_URL` (and `DIRECT_URL` when configured) matches `.env` and does not match `.env.test`.

---

## 5. Demo Clock Explanation

- Stage A upserts `AppSetting` row `key = "demo_clock"` to:
  ```json
  {
    "mode": "frozen",
    "frozenAt": "2026-01-15T12:00:00.000Z"
  }
  ```
- When `DEMO_MODE="true"`, `createAppClock(prisma)` in `src/server/clock.ts` returns `DbDemoClock`. While the clock is frozen at `2026-01-15T12:00:00Z` (`2026-01-15T12:00:00.000Z`), new records created through services using the injected `Clock` (such as `Customer.createdAt`, and later Stage B requests/events) receive that frozen timestamp.
- **Returning to realtime**:
  - Update `AppSetting` (`key = "demo_clock"`) to `{"mode":"realtime"}` (or delete that row, since `parseDemoClockSetting()` defaults to `{ mode: "realtime" }`), **or** set `DEMO_MODE="false"` in `.env` so `createAppClock(prisma)` uses `SystemClock`.
  - *(Note: The UI clock bar and `POST /api/demo/clock` endpoint for toggling realtime/frozen mode from the browser are scheduled for Day 5.)*
- **Session security**: JWT issuance (`signSessionToken`), JWT verification (`verifySessionToken`), and cookie expiration (`Max-Age=28800`) in `src/server/auth.ts` always use real system time so freezing the demo clock never affects login sessions.

---

## 6. Stage B Seeded Requests (`T = 2026-01-15T12:00:00.000Z`)

`prisma/seed.ts` and `scripts/db-reset.ts` execute `seedStageA` first and then `seedStageB` (`src/server/seed-stage-b.ts`) using production services (`createRequest`, `transitionRequestStatus`, `addProgressNote`) with explicit `FixedClock` instances, always restoring `demo_clock` to `frozen@2026-01-15T12:00:00.000Z` in a `finally` block before running final verification:

| Ref (after `db:reset`) | Title | Priority | Status | SLA State at `T` | Key Demo Purpose |
| --- | --- | --- | --- | --- | --- |
| `REQ-000001` | `[SEED] Overdue urgent chiller panel trip` | `URGENT` | `ASSIGNED` (Tech 1) | `OVERDUE` (`T - 1 s`) | Open overdue request with `PROGRESS_NOTE` |
| `REQ-000002` | `[SEED] Due-now normal HVAC airflow check` | `NORMAL` | `TRIAGED` | `DUE_NOW` (`T` exact) | `DUE_NOW` boundary + `Serendib` location 2 (`Biyagama Plant`) |
| `REQ-000003` | `[SEED] On-track low plumbing valve inspect` | `LOW` | `ASSIGNED` (Tech 2) | `ON_TRACK` (`T + 1 s`) | `T + 1 s` boundary assigned to Technician 2 |
| `REQ-000004` | `[SEED] Closed late urgent dock network outage` | `URGENT` | `CLOSED` | `COMPLETED` (`resolvedLate: true`) | Resolved past deadline and closed; never shown overdue |
| `REQ-000005` | `[SEED] Resolved awaiting closure bay sensor install` | `NORMAL` | `RESOLVED` | `COMPLETED` (`resolvedLate: false`) | Ready for Coordinator closure |
| `REQ-000006` | `[SEED] Replay demo intake inspection request` | `NORMAL` | `NEW` | `ON_TRACK` | Fixed `clientRequestId` (`demo-replay-req-0001`) for replay demo |
| `REQ-000007` | `[SEED] New low Biyagama generator maintenance` | `LOW` | `NEW` | `ON_TRACK` | Second `Biyagama Plant` fixture for triage demo |

- **Deterministic references & recovery**: Deterministic references (`REQ-000001`–`REQ-000007`) are verified strictly on `db:reset` (`assertExpectedReferences: true`); incremental `db:seed` (`assertExpectedReferences: false`) warns instead of failing if prior non-seed records shifted sequence numbers. If a seeded request was modified externally or is inconsistent during `db:seed`, recover cleanly using the guarded reset command in Section 4:
  ```powershell
  $env:ALLOW_DESTRUCTIVE_DB="true"; $env:DEMO_MODE="true"; npm run db:reset -- --confirm-dev-reset
  ```
