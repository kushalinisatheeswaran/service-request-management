import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeEmail, normalizePhone } from "@/server/domain/normalize";
import {
  assertResetDatabaseSafety,
  assertSeedDatabaseSafety,
  guardDevResetEnvironment,
  guardDevSeedEnvironment,
  hashDatabaseEndpoint,
} from "@/server/seed-guard";
import {
  STAGE_A_CUSTOMERS,
  STAGE_A_DEMO_CLOCK,
  STAGE_A_DEMO_USERS,
  STAGE_A_FROZEN_AT,
} from "@/server/seed-stage-a";

const DEV_POOLED_URL =
  "postgresql://devuser:DevSecretPass1@ep-dev-pooler.example.invalid:5432/srm_dev_db?sslmode=require";
const DEV_DIRECT_URL =
  "postgresql://devuser:DevSecretPass1@ep-dev-direct.example.invalid:5432/srm_dev_db?sslmode=require";
const TEST_POOLED_URL =
  "postgresql://testuser:TestSecretPass2@ep-test-pooler.example.invalid:5432/srm_test_db?sslmode=require";
const TEST_DIRECT_URL =
  "postgresql://testuser:TestSecretPass2@ep-test-direct.example.invalid:5432/srm_test_db?sslmode=require";
const UNRELATED_URL =
  "postgresql://otheruser:UnrelatedPass3@ep-unrelated-prod.example.invalid:5432/srm_other_db?sslmode=require";
const UNRELATED_DIRECT_URL =
  "postgresql://otheruser:UnrelatedPass3@ep-unrelated-direct.example.invalid:5432/srm_other_db?sslmode=require";

const SENSITIVE_FRAGMENTS = [
  "ep-dev-pooler.example.invalid",
  "ep-dev-direct.example.invalid",
  "ep-test-pooler.example.invalid",
  "ep-test-direct.example.invalid",
  "ep-unrelated-prod.example.invalid",
  "ep-unrelated-direct.example.invalid",
  "DevSecretPass1",
  "TestSecretPass2",
  "UnrelatedPass3",
  "devuser",
  "testuser",
  "otheruser",
  "srm_dev_db",
  "srm_test_db",
  "srm_other_db",
  "postgresql://",
];

function expectRefusalWithoutLeaks(fn: () => unknown, pattern: RegExp) {
  let caught: Error | null = null;
  try {
    fn();
  } catch (err) {
    caught = err as Error;
  }

  expect(caught).toBeInstanceOf(Error);
  expect(caught?.message).toMatch(pattern);
  for (const fragment of SENSITIVE_FRAGMENTS) {
    expect(caught?.message).not.toContain(fragment);
  }
}

describe("Stage A Seed & Reset Safety Guards + Seed Definitions", () => {
  describe("Pure Seed & Reset Safety Guards", () => {
    it("passes when DATABASE_URL and DIRECT_URL match development .env and differ from .env.test", () => {
      const seedResult = assertSeedDatabaseSafety({
        dbEnv: "development",
        devDbEnv: "development",
        nodeEnv: "development",
        demoMode: "true",
        databaseUrl: DEV_POOLED_URL,
        directUrl: DEV_DIRECT_URL,
        devDatabaseUrl: DEV_POOLED_URL,
        devDirectUrl: DEV_DIRECT_URL,
        testDatabaseUrl: TEST_POOLED_URL,
        testDirectUrl: TEST_DIRECT_URL,
      });

      expect(seedResult.targetEndpointHash).toBe(
        hashDatabaseEndpoint(DEV_POOLED_URL),
      );
      expect(seedResult.devEndpointHash).toBe(
        hashDatabaseEndpoint(DEV_POOLED_URL),
      );
      expect(seedResult.testEndpointHash).toBe(
        hashDatabaseEndpoint(TEST_POOLED_URL),
      );

      const resetResult = assertResetDatabaseSafety({
        dbEnv: "development",
        devDbEnv: "development",
        nodeEnv: "development",
        demoMode: "true",
        allowDestructiveDb: "true",
        argv: ["--confirm-dev-reset"],
        databaseUrl: DEV_POOLED_URL,
        directUrl: DEV_DIRECT_URL,
        devDatabaseUrl: DEV_POOLED_URL,
        devDirectUrl: DEV_DIRECT_URL,
        testDatabaseUrl: TEST_POOLED_URL,
        testDirectUrl: TEST_DIRECT_URL,
      });

      expect(resetResult.targetEndpointHash).toBe(
        hashDatabaseEndpoint(DEV_POOLED_URL),
      );
    });

    it("passes when DIRECT_URL is absent from both active env and .env", () => {
      const result = assertSeedDatabaseSafety({
        dbEnv: "development",
        devDbEnv: "development",
        nodeEnv: "development",
        demoMode: "true",
        databaseUrl: DEV_POOLED_URL,
        devDatabaseUrl: DEV_POOLED_URL,
        testDatabaseUrl: TEST_POOLED_URL,
      });

      expect(result.targetEndpointHash).toBe(
        hashDatabaseEndpoint(DEV_POOLED_URL),
      );
    });

    it("refuses unrelated DATABASE_URL and unrelated DIRECT_URL overrides without leaking URL details", () => {
      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            databaseUrl: UNRELATED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /does not match development \.env DATABASE_URL/i,
      );

      expectRefusalWithoutLeaks(
        () =>
          assertResetDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            allowDestructiveDb: "true",
            argv: ["--confirm-dev-reset"],
            databaseUrl: DEV_POOLED_URL,
            directUrl: UNRELATED_DIRECT_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            devDirectUrl: DEV_DIRECT_URL,
            testDatabaseUrl: TEST_POOLED_URL,
            testDirectUrl: TEST_DIRECT_URL,
          }),
        /does not match development \.env DIRECT_URL/i,
      );
    });

    it("refuses when DIRECT_URL is set in shell but absent from .env (and vice versa)", () => {
      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            databaseUrl: DEV_POOLED_URL,
            directUrl: DEV_DIRECT_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            devDirectUrl: undefined,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /active DIRECT_URL is set but development \.env DIRECT_URL is not configured/i,
      );

      expectRefusalWithoutLeaks(
        () =>
          assertResetDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            allowDestructiveDb: "true",
            argv: ["--confirm-dev-reset"],
            databaseUrl: DEV_POOLED_URL,
            directUrl: undefined,
            devDatabaseUrl: DEV_POOLED_URL,
            devDirectUrl: DEV_DIRECT_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /\.env DIRECT_URL is configured but active DIRECT_URL is missing/i,
      );
    });

    it("refuses URLs differing only by port and refuses cross-comparing pooled URL with direct URL", () => {
      const port5432Url =
        "postgresql://devuser:DevSecretPass1@ep-dev-pooler.example.invalid:5432/srm_dev_db?sslmode=require";
      const port5433Url =
        "postgresql://devuser:DevSecretPass1@ep-dev-pooler.example.invalid:5433/srm_dev_db?sslmode=require";

      expect(hashDatabaseEndpoint(port5432Url)).not.toBe(
        hashDatabaseEndpoint(port5433Url),
      );

      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            databaseUrl: port5433Url,
            devDatabaseUrl: port5432Url,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /does not match development \.env DATABASE_URL/i,
      );

      // Pooled URL passed as DIRECT_URL (or compared against direct URL of .env) must fail
      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            databaseUrl: DEV_DIRECT_URL,
            directUrl: DEV_POOLED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            devDirectUrl: DEV_DIRECT_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /does not match development \.env DATABASE_URL/i,
      );

      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            databaseUrl: DEV_POOLED_URL,
            directUrl: DEV_POOLED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            devDirectUrl: DEV_DIRECT_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /does not match development \.env DIRECT_URL/i,
      );
    });

    it("refuses .env.test URLs, DB_ENV=test, missing DB_ENV, NODE_ENV=production, and missing/invalid DEMO_MODE", () => {
      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            databaseUrl: TEST_POOLED_URL,
            devDatabaseUrl: TEST_POOLED_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /matches \.env\.test/i,
      );

      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "test",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            databaseUrl: DEV_POOLED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /DB_ENV/i,
      );

      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "",
            nodeEnv: "development",
            demoMode: "true",
            databaseUrl: DEV_POOLED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /DB_ENV must be set to "development"/i,
      );

      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "production",
            demoMode: "true",
            databaseUrl: DEV_POOLED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /NODE_ENV/i,
      );

      for (const badDemoMode of [undefined, "", "false", "1"]) {
        expectRefusalWithoutLeaks(
          () =>
            assertSeedDatabaseSafety({
              dbEnv: "development",
              devDbEnv: "development",
              nodeEnv: "development",
              demoMode: badDemoMode,
              databaseUrl: DEV_POOLED_URL,
              devDatabaseUrl: DEV_POOLED_URL,
              testDatabaseUrl: TEST_POOLED_URL,
            }),
          /DEMO_MODE/i,
        );
      }

      expectRefusalWithoutLeaks(
        () =>
          assertResetDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            allowDestructiveDb: "false",
            argv: ["--confirm-dev-reset"],
            databaseUrl: DEV_POOLED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /ALLOW_DESTRUCTIVE_DB/i,
      );

      expectRefusalWithoutLeaks(
        () =>
          assertResetDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "true",
            allowDestructiveDb: "true",
            argv: [],
            databaseUrl: DEV_POOLED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /--confirm-dev-reset/i,
      );
    });

    it('normalizes trimmed/cased values like " Production ", "TEST", " Development ", and "True"', () => {
      const passed = assertSeedDatabaseSafety({
        dbEnv: " Development ",
        devDbEnv: " DEVELOPMENT ",
        nodeEnv: " development ",
        demoMode: " True ",
        databaseUrl: DEV_POOLED_URL,
        devDatabaseUrl: DEV_POOLED_URL,
        testDatabaseUrl: TEST_POOLED_URL,
      });
      expect(passed.targetEndpointHash).toBe(
        hashDatabaseEndpoint(DEV_POOLED_URL),
      );

      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "TEST",
            devDbEnv: "development",
            nodeEnv: "development",
            demoMode: "True",
            databaseUrl: DEV_POOLED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /DB_ENV is set to "test"/i,
      );

      expectRefusalWithoutLeaks(
        () =>
          assertSeedDatabaseSafety({
            dbEnv: "development",
            devDbEnv: "development",
            nodeEnv: " Production ",
            demoMode: "True",
            databaseUrl: DEV_POOLED_URL,
            devDatabaseUrl: DEV_POOLED_URL,
            testDatabaseUrl: TEST_POOLED_URL,
          }),
        /NODE_ENV is set to "production"/i,
      );
    });
  });

  describe("Deliberate .env Loading Without Overwriting Shell Guards", () => {
    it("reads .env and .env.test from disk, enforces DB_ENV=development and endpoint identity, and respects shell overrides", () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "srm-guard-"));
      try {
        fs.writeFileSync(
          path.join(tmpDir, ".env"),
          `DB_ENV="development"\nDATABASE_URL="${DEV_POOLED_URL}"\nDIRECT_URL="${DEV_DIRECT_URL}"\nDEMO_MODE="true"\nDEFAULT_PHONE_REGION="LK"\n`,
          "utf8",
        );
        fs.writeFileSync(
          path.join(tmpDir, ".env.test"),
          `DATABASE_URL="${TEST_POOLED_URL}"\nDIRECT_URL="${TEST_DIRECT_URL}"\n`,
          "utf8",
        );

        const okSeed = guardDevSeedEnvironment({ cwd: tmpDir, processEnv: {} });
        expect(okSeed.targetEndpointHash).toBe(
          hashDatabaseEndpoint(DEV_POOLED_URL),
        );
        expect(okSeed.devEndpointHash).toBe(
          hashDatabaseEndpoint(DEV_POOLED_URL),
        );

        const okReset = guardDevResetEnvironment(["--confirm-dev-reset"], {
          cwd: tmpDir,
          processEnv: { ALLOW_DESTRUCTIVE_DB: "true" },
        });
        expect(okReset.targetEndpointHash).toBe(
          hashDatabaseEndpoint(DEV_POOLED_URL),
        );

        // Unrelated shell DATABASE_URL override refused for both seed & reset
        expectRefusalWithoutLeaks(
          () =>
            guardDevSeedEnvironment({
              cwd: tmpDir,
              processEnv: { DATABASE_URL: UNRELATED_URL },
            }),
          /does not match development \.env DATABASE_URL/i,
        );
        expectRefusalWithoutLeaks(
          () =>
            guardDevResetEnvironment(["--confirm-dev-reset"], {
              cwd: tmpDir,
              processEnv: {
                ALLOW_DESTRUCTIVE_DB: "true",
                DIRECT_URL: UNRELATED_DIRECT_URL,
              },
            }),
          /does not match development \.env DIRECT_URL/i,
        );

        // Shell DB_ENV=TEST / NODE_ENV=" Production " / DEMO_MODE=false refused
        expectRefusalWithoutLeaks(
          () =>
            guardDevSeedEnvironment({
              cwd: tmpDir,
              processEnv: { DB_ENV: "TEST" },
            }),
          /DB_ENV/i,
        );
        expectRefusalWithoutLeaks(
          () =>
            guardDevSeedEnvironment({
              cwd: tmpDir,
              processEnv: { NODE_ENV: " Production " },
            }),
          /NODE_ENV/i,
        );
        expectRefusalWithoutLeaks(
          () =>
            guardDevSeedEnvironment({
              cwd: tmpDir,
              processEnv: { DEMO_MODE: "false" },
            }),
          /DEMO_MODE/i,
        );

        // Missing DB_ENV in .env is refused even if shell sets DB_ENV=development
        fs.writeFileSync(
          path.join(tmpDir, ".env"),
          `DATABASE_URL="${DEV_POOLED_URL}"\nDEMO_MODE="true"\n`,
          "utf8",
        );
        expectRefusalWithoutLeaks(
          () =>
            guardDevSeedEnvironment({
              cwd: tmpDir,
              processEnv: { DB_ENV: "development" },
            }),
          /development \.env DB_ENV must be set to "development"/i,
        );
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe("Stage A Seed Data Integrity & Normalization", () => {
    it("defines the 5 required demo accounts with unique lowercase .example emails", () => {
      expect(STAGE_A_DEMO_USERS).toHaveLength(5);

      const summary = STAGE_A_DEMO_USERS.map((u) => ({
        email: u.email,
        role: u.role,
        isActive: u.isActive,
      }));
      expect(summary).toEqual([
        { email: "intake@service-demo.example", role: "INTAKE", isActive: true },
        {
          email: "coordinator@service-demo.example",
          role: "COORDINATOR",
          isActive: true,
        },
        {
          email: "technician1@service-demo.example",
          role: "TECHNICIAN",
          isActive: true,
        },
        {
          email: "technician2@service-demo.example",
          role: "TECHNICIAN",
          isActive: true,
        },
        {
          email: "inactive.tech@service-demo.example",
          role: "TECHNICIAN",
          isActive: false,
        },
      ]);

      const emails = new Set(STAGE_A_DEMO_USERS.map((u) => u.email.toLowerCase()));
      expect(emails.size).toBe(5);
      for (const u of STAGE_A_DEMO_USERS) {
        expect(u.email).toBe(u.email.trim().toLowerCase());
        expect(u.email.endsWith(".example")).toBe(true);
        expect(u.password.length).toBeGreaterThanOrEqual(8);
      }
    });

    it("defines 3 customers (customer 1 with 2 locations), contacts, valid LK phones, and zero duplicates", () => {
      expect(STAGE_A_CUSTOMERS).toHaveLength(3);
      expect(STAGE_A_CUSTOMERS[0].locations).toHaveLength(2);
      expect(STAGE_A_CUSTOMERS[1].locations.length).toBeGreaterThanOrEqual(1);
      expect(STAGE_A_CUSTOMERS[2].locations.length).toBeGreaterThanOrEqual(1);

      const seenEmails = new Set<string>();
      const seenPhones = new Set<string>();

      for (const customer of STAGE_A_CUSTOMERS) {
        const custEmail = normalizeEmail(customer.email);
        const custPhone = normalizePhone(customer.phone, { region: "LK" });

        expect(custEmail.normalized.endsWith(".example")).toBe(true);
        expect(custPhone.normalized.startsWith("+94")).toBe(true);
        expect(seenEmails.has(custEmail.normalized)).toBe(false);
        expect(seenPhones.has(custPhone.normalized)).toBe(false);
        seenEmails.add(custEmail.normalized);
        seenPhones.add(custPhone.normalized);

        const labels = new Set<string>();
        for (const loc of customer.locations) {
          expect(loc.contacts.length).toBeGreaterThanOrEqual(1);
          expect(labels.has(loc.label.toLowerCase())).toBe(false);
          labels.add(loc.label.toLowerCase());

          for (const contact of loc.contacts) {
            const cEmail = normalizeEmail(contact.email);
            const cPhone = normalizePhone(contact.phone, { region: "LK" });
            expect(cEmail.normalized.endsWith(".example")).toBe(true);
            expect(cPhone.normalized.startsWith("+94")).toBe(true);
            expect(seenEmails.has(cEmail.normalized)).toBe(false);
            expect(seenPhones.has(cPhone.normalized)).toBe(false);
            seenEmails.add(cEmail.normalized);
            seenPhones.add(cPhone.normalized);
          }
        }
      }
    });

    it("freezes Stage A demo clock to 2026-01-15T12:00:00.000Z", () => {
      expect(STAGE_A_FROZEN_AT).toBe("2026-01-15T12:00:00.000Z");
      expect(STAGE_A_DEMO_CLOCK).toEqual({
        mode: "frozen",
        frozenAt: "2026-01-15T12:00:00.000Z",
      });
    });
  });
});
