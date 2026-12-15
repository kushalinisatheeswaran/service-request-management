# AI Assistance & Verification Disclosure

This document discloses the AI tools used during the planning, implementation, testing, documentation, and review of this assessment repository. It distinguishes AI-generated work, candidate-directed decisions, and verification that was actually performed.

---

## 1. Tools Used

| Tool / Platform | Primary Role |
| --- | --- |
| **ChatGPT (OpenAI)** | Project planning, task decomposition, technical explanations, prompt drafting, debugging discussions, documentation review, and assessment preparation. |
| **Claude (Anthropic)** | Technical discussions, reviewing implementation approaches, development assistance, and documentation review. |
| **Antigravity Coding Agent** | Repository-level code generation and modification, test authoring, documentation generation, read-only code audits, and agent-assisted browser inspection. |
| **Next.js Agent Guidelines (`AGENTS.md`)** | Framework-specific development guidance for Next.js 16, including framework conventions and APIs. |

---

## 2. Areas of AI Assistance and Candidate Responsibility

| Area | AI-Assisted Work | Candidate-Directed Work |
| --- | --- | --- |
| **Planning and Prompting** | Assisted with breaking the assessment into implementation stages, preparing structured prompts, and creating development and documentation checklists. | Defined project requirements, constraints, priorities, and stage approvals. |
| **Application Development** | The majority of the application code was generated or modified by the Antigravity coding agent based on prompts and instructions. This included backend route handlers, services, domain helpers, seed scripts, React components, UI styling, and targeted display fixes. ChatGPT and Claude supported technical discussions and implementation decisions. | Supplied requirements, wrote and refined prompts, approved implementation scopes, reviewed proposed changes, and directed corrections. |
| **Test Generation** | Assisted with generating and reviewing Vitest unit tests and PostgreSQL integration tests, investigating test failures, and preparing verification procedures. | Defined testing requirements, directed test scope, approved the dedicated `.env.test` Neon branch for integration testing, and reviewed test output. |
| **Documentation** | Assisted with drafting and reviewing the README, API documentation, assessment documentation, ER diagram, lifecycle and SLA documentation, assumptions, known limitations, demo guidance, and test evidence documentation. | Provided documentation requirements, corrected discrepancies, reviewed generated content, and retained responsibility for final evidence and submission review. |
| **Review and Auditing** | Assisted with read-only source-code and documentation audits, reviewing implementation reports, checking build output, investigating warnings, and examining test failures. | Established safety boundaries, reviewed agent reports and proposed changes, and made decisions about accepting changes. |
| **Demonstration Preparation** | Assisted with preparing the demonstration script and explaining application workflows. | Responsible for understanding the application, rehearsing the demonstration, and presenting the final implementation. |

The Antigravity coding agent performed a substantial portion of the repository implementation. Its generated code and documentation were directed through candidate-written prompts and approved development stages. AI-generated output was not treated as automatically correct; it was subject to review and testing.

---

## 3. Verification Status and Evidence

The following results distinguish previously recorded evidence from more recent checks. A test attempt blocked by a safety guard is not reported as a successful test execution.

### 3.1 Automated Unit Tests

- The earlier result recorded in `docs/TEST_EVIDENCE.md` was **11 test files and 180 tests passed** on 2026-12-13.
- Following subsequent UI and service-layer changes, `npm run test:unit` was rerun.
- The latest observed result was **12 test files and 190 tests passed**.

### 3.2 Automated Integration Tests

- An earlier integration run passed **5 test files and 92 tests** on 2026-12-13, as recorded in `docs/TEST_EVIDENCE.md`.
- On 2026-12-14, the first integration run attempt against the dedicated Neon testing branch (`.env.test`) was blocked by the `ALLOW_DESTRUCTIVE_DB` safety guard because explicit destructive permission had not been supplied; all **92 tests were skipped** in that attempt.
- Following explicit opt-in (`$env:ALLOW_DESTRUCTIVE_DB = "true"; npm run test:integration`), the 2026-12-14 rerun succeeded: **5 test files and 92/92 tests passed in 920.03 seconds** against `.env.test` (`request-lifecycle.test.ts` 19, `db-constraints.test.ts` 6, `requests.test.ts` 22, `customers.test.ts` 32, `request-queue.test.ts` 13).

### 3.3 Static Checks and Production Build

The following checks were executed after the targeted UI and service-layer changes:

| Check | Observed Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run build` | Passed; 19 static pages generated |

The production build displayed non-fatal Vite configuration warnings. The command nevertheless completed successfully.

### 3.4 Manual Verification

The following statuses reflect the updated manual test entries in `docs/TEST_EVIDENCE.md` (21 total checks):

| Status | Test IDs | Count |
| --- | --- | ---: |
| **MANUAL-PASS (PASS)** | MAN-01, MAN-03, MAN-04, MAN-05, MAN-06, MAN-07, MAN-09, MAN-11, MAN-12, MAN-13, MAN-14, MAN-15, MAN-16, MAN-17, MAN-21 | 15 |
| **MANUAL-PARTIAL (PARTIAL)** | MAN-02, MAN-10, MAN-18, MAN-19, MAN-20 | 5 |
| **NOT VERIFIED** | MAN-08 | 1 |

Manual browser observations (including the 2026-12-14 checks for `MAN-04`, `MAN-05`, `MAN-07`, `MAN-13`–`MAN-16`, `MAN-18`–`MAN-21`) were executed and observed during agent-assisted browser sessions by Antigravity. I reviewed Antigravity's recorded browser observations rather than independently executing the manual browser checks. Remaining incomplete areas (`MAN-02`/`MAN-10` pagination beyond page 1, `MAN-08` idempotent replay/conflict recovery, `MAN-18`/`MAN-19` direct browser-console API checks, and `MAN-20` `DEMO_MODE="false"` mode) remain documented as `MANUAL-PARTIAL` or `NOT VERIFIED`.

### Manual API Verification

I personally used Postman to send API requests and inspect the responses while verifying application behaviour, including successful requests and validation or authorization errors. I used the returned status codes and response data to understand whether the API behaved as expected.

AI coding tools assisted with implementation, debugging, and test preparation. They were not a substitute for my own Postman verification. Any browser-based checks performed by the Antigravity agent are identified separately and are not presented as checks I personally executed.

### 3.5 Demonstration

The demonstration video has been recorded and completed as a separate assessment deliverable. `docs/DEMO_SCRIPT.md` was used as guidance for presenting the principal application workflows, including customer and location management, request creation, idempotency, assignment, lifecycle transitions, resolution validation, and SLA behaviour.

The demonstration recording is separate from automated and manual test evidence. Recording the demonstration does not change the verification statuses documented in `docs/TEST_EVIDENCE.md`.
---

## 4. Candidate's Verification and Responsibility Statement

I used ChatGPT, Claude, and the Antigravity coding agent during this assessment. The majority of the application code, tests, and documentation was generated or modified with the assistance of Antigravity based on prompts and instructions that I wrote and approved stage by stage. ChatGPT and Claude were also used for planning, technical explanations, prompt refinement, and reviewing implementation and documentation decisions.

I personally defined the project requirements and constraints, directed the implementation stages, reviewed proposed changes and agent reports, and ran the recorded unit tests, type checks, lint checks, and production build. I also reviewed the application's behaviour and the available manual test evidence.

The latest recorded unit-test result is 12 files and 190 tests passed (2026-12-14). The latest recorded typecheck, lint, and build results were successful. After an initial 2026-12-14 integration attempt was blocked by `ALLOW_DESTRUCTIVE_DB` (92 skipped), I supplied `ALLOW_DESTRUCTIVE_DB="true"` against `.env.test` and the latest recorded integration run on 2026-12-14 passed 92/92 tests on the test branch in 920.03 seconds.

The manual verification statuses are reported according to `docs/TEST_EVIDENCE.md` (15 `MANUAL-PASS`, 5 `MANUAL-PARTIAL`, 1 `NOT VERIFIED`). I reviewed Antigravity's recorded browser observations rather than independently executing the manual browser checks, and I do not claim that incomplete manual items (`MAN-02`, `MAN-08`, `MAN-10`, `MAN-18`, `MAN-19`, `MAN-20`) passed. I am responsible for understanding the submitted system and being able to explain its architecture, request lifecycle, authorization, idempotency, database constraints, SLA calculations, and testing approach.

AI-generated code, explanations, reports, suggested checks, and planned test procedures are not treated as proof of correctness unless the relevant behaviour was actually tested or inspected. Verification claims in this disclosure are limited to the available execution results and recorded evidence.

I acknowledge that AI tools provided substantial assistance in producing this repository, and I take responsibility for reviewing the submitted work and accurately representing its implementation and verification status.