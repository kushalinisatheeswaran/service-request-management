# Customer and Service Request Management

Internal customer and service request management application built with **Next.js 16 (App Router)**, **React 19**, **TypeScript**, **Tailwind CSS v4**, **Prisma 7** (`@prisma/adapter-pg`), **PostgreSQL**, **Zod**, **bcryptjs**, **jose**, **libphonenumber-js**, and **Vitest**.

> [!NOTE]
> Current implementation covers **Days 1–4 and Day 5 Stage 1** (authentication, customers/locations/contacts, Stage A seed/guards, service requests, SLA calculation, idempotency, sequential lifecycle transitions, progress notes, queue/technician APIs, request UI pages, and the gated Demo Clock API/UI). Stage B request seed fixtures, final manual rehearsal, and walkthrough video remain pending.

---

## Key Versions

- **Node.js**: `>= 20.19.0` (verified on `20.20.0`)
- **Next.js**: `16.5.1` (`react` / `react-dom` `19.3.1`)
- **Prisma / Client / `@prisma/adapter-pg`**: `7.10.1`
- **Zod**: `4.6.7`
- **Vitest**: `4.1.12`

---

## 1. Environment Configuration

Copy `.env.example` to `.env` (development/demo) and `.env.test` (isolated test database/branch):

```powershell
Copy-Item .env.example .env
Copy-Item .env.example .env.test
```

Configure these variables without committing `.env` or `.env.test`:

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string (Neon pooled URL or local PostgreSQL URL). |
| `DIRECT_URL` | No | Direct/unpooled URL for Prisma CLI migrations (`prisma.config.ts` falls back to `DATABASE_URL`). |
| `AUTH_SECRET` | Yes | Secret (32+ random characters) used by `jose` to sign/verify `srm_session` JWT cookies. |
| `DEMO_MODE` | No | Set `"true"` **only** in local/demo `.env` environments to enable `DbDemoClock`, `/api/demo/clock`, and dev seed/reset scripts; must remain `"false"` in production and test environments. |
| `DEFAULT_PHONE_REGION` | No | ISO 3166-1 alpha-2 region for `libphonenumber-js` (configured as `"LK"`). |
| `ALLOW_DESTRUCTIVE_DB` | No | Must be `"true"` when running destructive reset or integration test suites. |

Verify which variables are set (without printing secret values):

```powershell
npm run env:check
npm run env:check -- --test
```

### Database Options

- **Neon PostgreSQL (Recommended)**: Use two separate branches — development/demo in `.env` and testing in `.env.test`.
- **Any Local PostgreSQL**: Set `DATABASE_URL` (for example `postgresql://postgres:postgres@localhost:5432/srm_dev`) in `.env` and a separate database (`srm_test`) in `.env.test`. Leave `DIRECT_URL=""`.

---

## 2. Install, Generate & Migrate

```powershell
npm install
npm run db:generate
npx prisma migrate deploy
```

For the test database/branch (only if migrations have not yet been applied there):

```powershell
npx dotenv-cli -e .env.test -- npx prisma migrate deploy
```
*(Or temporarily export `DATABASE_URL`/`DIRECT_URL` for your test DB and run `npx prisma migrate deploy`.)*

---

## 3. Seed & Guarded Reset (Development Only)

Prisma 7 configures seeding in `prisma.config.ts` (`migrations.seed: "tsx prisma/seed.ts"`) and does **not** automatically seed after `prisma migrate reset`.

- **Seed Stage A demo data (idempotent):**
  ```powershell
  npm run db:seed
  ```
- **Reset development tables + restart sequences + run Stage A seed:**
  ```powershell
  $env:ALLOW_DESTRUCTIVE_DB="true"; $env:DEMO_MODE="true"; npm run db:reset -- --confirm-dev-reset
  ```

Both commands refuse to run if `DB_ENV=test`, `NODE_ENV=production`, `DEMO_MODE` is not `"true"`, or the target database endpoint matches `.env.test`. Reset additionally requires `ALLOW_DESTRUCTIVE_DB="true"` and `--confirm-dev-reset`.

---

## 4. Demo Login Accounts

See [docs/DEMO.md](docs/DEMO.md) for full details and duplicate-warning test fixtures. All credentials below are strictly **development/demo only**:

| Role | Email | Active | Password |
| --- | --- | --- | --- |
| `INTAKE` | `intake@service-demo.example` | `true` | `IntakeDemo@2026!` |
| `COORDINATOR` | `coordinator@service-demo.example` | `true` | `CoordDemo@2026!` |
| `TECHNICIAN` | `technician1@service-demo.example` | `true` | `TechOneDemo@2026!` |
| `TECHNICIAN` | `technician2@service-demo.example` | `true` | `TechTwoDemo@2026!` |
| `TECHNICIAN` | `inactive.tech@service-demo.example` | `false` | `InactiveDemo@2026!` |

---

## 5. Running the App & Verification Suite

Start the development server:

```powershell
npm run dev
```

Run checks and tests:

```powershell
npm run typecheck
npm run lint
npm run test:unit
$env:DB_ENV="test"; $env:ALLOW_DESTRUCTIVE_DB="true"; npm run test:integration
```

---

## Documentation Index

- [docs/DEMO.md](docs/DEMO.md) — Demo credentials, clock details, duplicate test data, seed/reset usage
- [docs/API.md](docs/API.md) — API endpoints, examples, and error envelopes
- [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) — Explicit architectural & domain assumptions
- [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) — Trade-offs and known limitations
- [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md) — Automated verification summary & manual test checklist
