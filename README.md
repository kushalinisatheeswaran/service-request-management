# Customer and Service Request Management

Internal customer and service request management application built with
**Next.js 16 (App Router)**, **React 19**, **TypeScript**, **Tailwind
CSS v4**, **Prisma 7** (`@prisma/adapter-pg`), **PostgreSQL**, **Zod**,
**bcryptjs**, **jose**, **libphonenumber-js**, and **Vitest**.

> \[!NOTE\] The current implementation covers **Days 1--5**:
> authentication, customers/locations/contacts, Stage A and Stage B
> seeds and guards, service requests, SLA calculation, idempotency,
> sequential lifecycle transitions, progress notes, queue/technician
> APIs, request UI pages, Warm Earthy UI-1 chrome updates, targeted UI
> display polish, and the gated Demo Clock API/UI.
>
> The final unit and integration test runs have been completed. The AI
> assistance and verification disclosure is included in
> [`docs/AI_DISCLOSURE.md`](docs/AI_DISCLOSURE.md), and the
> demonstration video has been recorded and completed. See
> [`docs/TEST_EVIDENCE.md`](docs/TEST_EVIDENCE.md) for the detailed
> automated and manual verification evidence; its manual-check table is
> the source of truth for individual `PASS`, `PARTIAL`, and
> `NOT VERIFIED` statuses.

------------------------------------------------------------------------

## Key Versions & Runtime Requirements

-   **Package Metadata:** `package.json` specifies no `"engines"` field,
    `.nvmrc` is absent, and `package-lock.json` (`lockfileVersion: 3`)
    specifies no Node.js or npm version constraint.
-   **Verified Local Runtime (observed via `node -v` / `npm -v`):**
    Node.js `v20.20.0`, npm `10.8.2`. These are the versions used for
    local verification; compatibility with other runtime versions has
    not been independently verified.
-   **Next.js / React:** `16.5.1` (`react` / `react-dom` `19.3.1`)
-   **Tailwind CSS / `@tailwindcss/turbopack`:** `4.3.3`
-   **Prisma / `@prisma/client` / `@prisma/adapter-pg`:** `7.10.1`
-   **pg:** `^8.23.1`
-   **Zod:** `^4.6.7`
-   **bcryptjs:** `^3.0.3` \| **jose:** `^6.3.1` \|
    **libphonenumber-js:** `^1.13.18`
-   **Vitest:** `^4.1.12`

------------------------------------------------------------------------

## 1. Environment Configuration

Copy `.env.example` to `.env` (development/demo) and `.env.test`
(isolated test database/branch):

``` powershell
Copy-Item .env.example .env
Copy-Item .env.example .env.test
```

Configure these variables without committing `.env` or `.env.test`:

  ------------------------------------------------------------------------
  Variable                 Required                Description
  ------------------------ ----------------------- -----------------------
  `DB_ENV`                 Yes                     Database environment
                                                   guard. Set to
                                                   `"development"` in
                                                   `.env` and `"test"` in
                                                   `.env.test`.

  `DATABASE_URL`           Yes                     PostgreSQL connection
                                                   string (Neon pooled URL
                                                   or local PostgreSQL
                                                   URL).

  `DIRECT_URL`             No                      Direct/unpooled URL for
                                                   Prisma CLI migrations
                                                   (`prisma.config.ts`
                                                   falls back to
                                                   `DATABASE_URL`).

  `AUTH_SECRET`            Yes                     Secret (32+ random
                                                   characters) used by
                                                   `jose` to sign/verify
                                                   `srm_session` JWT
                                                   cookies. Use different
                                                   values for development
                                                   and test.

  `DEMO_MODE`              No                      Set to `"true"`
                                                   **only** in local/demo
                                                   `.env` environments to
                                                   enable `DbDemoClock`,
                                                   `/api/demo/clock`, and
                                                   dev seed/reset scripts;
                                                   keep it `"false"` in
                                                   test and production
                                                   environments.

  `DEFAULT_PHONE_REGION`   No                      ISO 3166-1 alpha-2
                                                   region for
                                                   `libphonenumber-js`
                                                   (configured as `"LK"`).

  `ALLOW_DESTRUCTIVE_DB`   No                      Must be `"true"` when
                                                   running destructive
                                                   reset or integration
                                                   test suites.
  ------------------------------------------------------------------------

Install dependencies before running the environment-check scripts:

``` powershell
npm install
npm run env:check
npm run env:check -- --test
```

### Database Setup Options (Neon or Local PostgreSQL Without Neon)

#### Option A: Two Separate Local PostgreSQL Databases (No Neon Account Required)

1.  **Install PostgreSQL locally** (PostgreSQL 15+ or Docker Postgres)
    and verify `psql` is available.

2.  **Create two distinct databases** so development/demo data and
    destructive integration tests never share the same database
    endpoint:

    ``` sql
    CREATE DATABASE srm_dev;
    CREATE DATABASE srm_test;
    ```

    *(Or via CLI: `createdb srm_dev` and `createdb srm_test`.)*

3.  **Configure `.env` (Development / Demo)** using placeholder
    credentials only:

    ``` env
    DB_ENV="development"
    DATABASE_URL="postgresql://postgres:CHANGE_ME@localhost:5432/srm_dev"
    DIRECT_URL=""
    AUTH_SECRET="replace-with-a-random-32-plus-char-secret"
    DEMO_MODE="true"
    DEFAULT_PHONE_REGION="LK"
    ALLOW_DESTRUCTIVE_DB="false"
    ```

4.  **Configure `.env.test` (Integration Test Isolation)** pointing
    strictly to `srm_test`:

    ``` env
    DB_ENV="test"
    DATABASE_URL="postgresql://postgres:CHANGE_ME@localhost:5432/srm_test"
    DIRECT_URL=""
    AUTH_SECRET="replace-with-a-different-32-plus-char-test-secret"
    DEMO_MODE="false"
    DEFAULT_PHONE_REGION="LK"
    ALLOW_DESTRUCTIVE_DB="false"
    ```

    -   `DIRECT_URL` is optional (`prisma.config.ts` falls back to
        `DATABASE_URL` when unset or empty).
    -   **Why development and test endpoints must differ:**
        `assertTestDatabaseSafety()` in `tests/helpers/db.ts` hashes
        both `hostname + pathname` and raw `DATABASE_URL` (plus
        `DIRECT_URL` when both exist) between `.env` and `.env.test`,
        refusing integration tests if both point to the same database;
        `src/server/seed-guard.ts` enforces the symmetric block so
        `db:seed` / `db:reset` can never target `.env.test`.

#### Option B: Neon PostgreSQL (Separate Development & Testing Branches)

-   Use two distinct Neon branches: development/demo in `.env`
    (`DATABASE_URL` pooled + optional `DIRECT_URL` unpooled) and testing
    in `.env.test`.

#### Safe Reviewer Setup Order

1.  Copy `.env.example` to `.env` and `.env.test`, then populate
    separate development and test database URLs and distinct
    `AUTH_SECRET` values.
2.  Run `npm install`.
3.  Run `npm run env:check` and `npm run env:check -- --test` to confirm
    required keys without printing secrets.
4.  Run `npm run db:generate` and apply migrations to both databases
    (Section 2 below).
5.  Set `DEMO_MODE="true"` and `DB_ENV="development"` in `.env`, then
    run `npm run db:seed` (or guarded `db:reset` on a fresh development
    database) to load Stage A + Stage B demo data.
6.  Switch `DEMO_MODE="false"` outside demo/evaluation runs (disables
    `/api/demo/clock` with `404` before auth and prevents dev seed/reset
    execution).

------------------------------------------------------------------------

## 2. Install, Generate & Migrate

``` powershell
npm install
npm run db:generate
npx prisma migrate deploy
```

For the test database/branch (only if migrations have not yet been
applied there):

``` powershell
npx dotenv-cli -e .env.test -- npx prisma migrate deploy
```

*(Or temporarily export `DATABASE_URL`/`DIRECT_URL` for your test DB and
run `npx prisma migrate deploy`.)*

------------------------------------------------------------------------

## 3. Seed & Guarded Reset (Development Only)

Prisma 7 configures seeding in `prisma.config.ts`
(`migrations.seed: "tsx prisma/seed.ts"`) and does **not** automatically
seed after `prisma migrate reset`.

-   **Seed Stage A + Stage B demo data (idempotent):**

    ``` powershell
    npm run db:seed
    ```

-   **Reset development tables + restart sequences + run Stage A + Stage
    B seed (`DESTRUCTIVE`):**

    > **Warning:** `npm run db:reset` runs
    > `TRUNCATE TABLE ... RESTART IDENTITY CASCADE` across all 7
    > application tables (`_prisma_migrations` is preserved) and resets
    > all reference/event sequences back to `1`, permanently erasing all
    > non-seed records in the development database.

    ``` powershell
    $env:ALLOW_DESTRUCTIVE_DB="true"; $env:DEMO_MODE="true"; npm run db:reset -- --confirm-dev-reset
    ```

Both commands enforce `src/server/seed-guard.ts` before opening a
database connection: they require `DB_ENV="development"` (refusing
`"test"`), `NODE_ENV !== "production"`, `DEMO_MODE === "true"`, and
matching `.env` endpoint hashes while refusing any `.env.test` endpoint.
Reset additionally requires `ALLOW_DESTRUCTIVE_DB="true"` and
`--confirm-dev-reset`.

------------------------------------------------------------------------

## 4. Demo Login Accounts

See [docs/DEMO.md](docs/DEMO.md) for full details and duplicate-warning
test fixtures. All credentials below are strictly **development/demo
only**:

  -------------------------------------------------------------------------------------------------
  Role              Email                                  Active            Password
  ----------------- -------------------------------------- ----------------- ----------------------
  `INTAKE`          `intake@service-demo.example`          `true`            `IntakeDemo@2026!`

  `COORDINATOR`     `coordinator@service-demo.example`     `true`            `CoordDemo@2026!`

  `TECHNICIAN`      `technician1@service-demo.example`     `true`            `TechOneDemo@2026!`

  `TECHNICIAN`      `technician2@service-demo.example`     `true`            `TechTwoDemo@2026!`

  `TECHNICIAN`      `inactive.tech@service-demo.example`   `false`           `InactiveDemo@2026!`
  -------------------------------------------------------------------------------------------------

------------------------------------------------------------------------

## 5. Running the App & Verification Suite

Start the development server:

``` powershell
npm run dev
```

Run checks and tests:

``` powershell
npm run typecheck
npm run lint
npm run test:unit
npm run build
$env:ALLOW_DESTRUCTIVE_DB="true"
try {
    npm run test:integration
}
finally {
    Remove-Item Env:ALLOW_DESTRUCTIVE_DB -ErrorAction SilentlyContinue
}
```

The integration test setup loads `.env.test` and validates that it
points to the isolated test database/branch before running. The recorded
integration run on **2026-12-14** passed **92 tests across 5 files** and
took **920.03 seconds** (about 15 minutes 20 seconds) against the Neon
testing branch. The run used the command above; `DB_ENV="test"` was
loaded from `.env.test` by the test setup rather than explicitly set in
the PowerShell command.

The recorded unit test run on **2026-12-14** passed **190 tests across
12 files**.

-   **Integration Suite Timing & Timeouts:** The integration project
    runs sequentially (`fileParallelism: false`, `maxWorkers: 1`). In
    `vitest.config.ts`, it uses `testTimeout: 60000` and
    `hookTimeout: 45000` to tolerate remote Neon round-trip latency
    without changing test assertions.

------------------------------------------------------------------------

## Known Limitations & Intentional Design Decisions

1.  **Demo Clock Access Across All Authenticated Roles
    (`Intentional Demo Design`):** When `DEMO_MODE="true"`, `GET` and
    `POST /api/demo/clock` allow all three active roles (`INTAKE`,
    `COORDINATOR`, `TECHNICIAN`) so evaluators can test SLA boundary
    changes under any role without switching sessions. Setting
    `DEMO_MODE="false"` disables both routes (`404` before auth).
2.  **Frozen Development Clock (`Intentional Demo Design`):** Stage
    A/Stage B seeds freeze `AppSetting.demo_clock` at
    `2026-01-15T12:00:00.000Z` when `DEMO_MODE="true"` so seeded SLA
    boundaries (`OVERDUE`, `DUE_NOW`, `ON_TRACK`) remain deterministic.
    Any newly created records in demo mode inherit that frozen timestamp
    until advanced or switched to realtime (session JWT lifetimes always
    use real system time).
3.  **Non-Atomic Queue Queries (`Known Technical Limitation`):**
    `GET /api/requests` executes `count`, paginated `findMany`, and
    `groupBy` (`statusCounts`) separately under PostgreSQL default
    `READ COMMITTED` isolation. Under concurrent writes between
    statements, `total`, `items`, and `statusCounts` can briefly reflect
    adjacent snapshots (the shared clock reading prevents SLA boundary
    drift between the three queries, not snapshot differences; see
    [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md)).
4.  **Warn-Only Duplicate Detection Race
    (`Known Technical Limitation`):** Customer and contact email/phone
    uniqueness is intentionally warn-only (`409 DUPLICATE_WARNING`
    unless `allowDuplicate: true`) with non-unique normalized indexes
    (`DB05`), so two concurrent identical creates can both pass
    duplicate checks before commit. Customer `reference` stays race-free
    via `customer_reference_seq`.
5.  **Customer Deletion Restricted (`Intentional Design Decision`):**
    Hard deletion is disabled (`DELETE /api/customers/[id]` always
    returns `409 CUSTOMER_HAS_HISTORY` or
    `409 CUSTOMER_DELETION_NOT_SUPPORTED`) to preserve audit history;
    deactivation uses `PATCH /api/customers/[id]` with
    `{ "status": "INACTIVE" }`.
6.  **API `/api` Route Prefix (`Intentional Design Decision`):** All
    backend endpoints use the `/api` prefix (e.g., `/api/customers`,
    `/api/requests`) to separate Next.js JSON route handlers from
    frontend App Router page routes cleanly (documented in
    [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md)).
7.  **PostgreSQL `sslmode=require` Notice (`.env.example` / `pg` Driver
    Note):** `.env.example` shows `?sslmode=require` as a Neon
    placeholder; with `pg` `8.x`, `sslmode=require` / `prefer` /
    `verify-ca` behavior can trigger driver `sslmode` deprecation
    warnings unless configured with `verify-full` for remote TLS hosts
    (local Postgres typically omits `sslmode` or disables TLS). Not
    re-verified at runtime in this documentation pass.
8.  **Build-Time `[UnhandledError] Error` Logs
    (`Observed Next.js 16 Prerender Output`):** During recorded
    `npm run build` execution under Next.js `16.5.1`
    (`cacheComponents: true`), static page generation printed
    `[UnhandledError] Error` lines while still exiting `0` (`19/19`
    static pages generated). Root-cause re-investigation was not
    performed in this documentation pass.
9.  **Manual Verification Statuses:** Individual manual-check outcomes,
    including `PASS`, `PARTIAL`, and `NOT VERIFIED`, are recorded in
    [`docs/TEST_EVIDENCE.md`](docs/TEST_EVIDENCE.md). Refer to that file
    for the current check-by-check status; this README intentionally
    does not duplicate the counts so the two documents cannot drift out
    of sync.
10. **No Automated Browser/React Component Test Runner
    (`Testing Scope Limitation`):** Frontend unit coverage exercises
    pure helper modules (`frontend-helpers.test.ts`,
    `request-frontend-helpers.test.ts`,
    `request-detail-helpers.test.ts`) in Vitest `node` environment;
    React UI components have no automated Playwright/Testing-Library DOM
    suite and rely on manual browser checks.

------------------------------------------------------------------------

## Documentation Index

-   [docs/DEMO.md](docs/DEMO.md) --- Demo credentials, clock details,
    Stage A & Stage B seed fixtures, seed/reset usage
-   [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) --- Timestamped 4:30
    video demonstration script & pre-recording checklist
-   [docs/ER_DIAGRAM.md](docs/ER_DIAGRAM.md) --- Mermaid ER diagram, SQL
    CHECK constraints, composite FK, sequences
-   [docs/ASSESSMENT_DOCUMENTATION.md](docs/ASSESSMENT_DOCUMENTATION.md)
    --- API & UI permission matrices and requirement traceability matrix
-   [docs/API.md](docs/API.md) --- API endpoints, examples, and error
    envelopes
-   [docs/LIFECYCLE.md](docs/LIFECYCLE.md) --- Sequential status
    transitions, actors, and error precedence
-   [docs/SLA.md](docs/SLA.md) --- Priority SLA windows and exact
    boundary rules (`ON_TRACK`, `DUE_NOW`, `OVERDUE`, `COMPLETED`)
-   [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) --- Explicit
    architectural & domain assumptions
-   [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) --- Technical
    limitations and trade-offs
-   [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md) --- Automated
    verification summary, AC01--AC04 evidence, & manual test checklist
-   [docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md) --- AI assistance,
    candidate-directed decisions, and verification disclosure
