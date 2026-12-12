import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  assertTestDatabaseSafety,
  disconnectTestPrisma,
  getTestPrisma,
} from "../helpers/db";

const SUITE_PREFIX = "TEST-DBC-";
const SUITE_EMAIL_SUFFIX = "@dbconstraints.test";

interface ExtractedPgError {
  prismaCode: string | null;
  sqlState: string | null;
  constraint: string | null;
  message: string;
}

function extractPgErrorInfo(error: unknown): ExtractedPgError {
  const errObj = (error ?? {}) as Record<string, unknown>;
  const meta = (errObj.meta ?? {}) as Record<string, unknown>;
  const driverAdapterError = (meta.driverAdapterError ??
    (errObj.name === "DriverAdapterError" ? errObj : null)) as
    | Record<string, unknown>
    | null;
  const cause = (driverAdapterError?.cause ?? null) as Record<
    string,
    unknown
  > | null;

  const prismaCode =
    typeof errObj.code === "string" && errObj.code.startsWith("P")
      ? errObj.code
      : null;

  const sqlState =
    (typeof cause?.originalCode === "string" ? cause.originalCode : null) ??
    (typeof cause?.code === "string" ? cause.code : null) ??
    (typeof errObj.code === "string" && !errObj.code.startsWith("P")
      ? errObj.code
      : null);

  const causeConstraint = cause?.constraint as
    | Record<string, unknown>
    | string
    | undefined;
  let constraint: string | null = null;
  if (typeof causeConstraint === "string") {
    constraint = causeConstraint;
  } else if (
    causeConstraint &&
    typeof causeConstraint === "object" &&
    typeof causeConstraint.index === "string"
  ) {
    constraint = causeConstraint.index;
  } else if (typeof errObj.constraint === "string") {
    constraint = errObj.constraint;
  }

  const rawMessage =
    (typeof cause?.originalMessage === "string"
      ? cause.originalMessage
      : null) ??
    (typeof cause?.message === "string" ? cause.message : null) ??
    (typeof errObj.message === "string" ? errObj.message : "");

  if (!constraint && rawMessage) {
    const match = rawMessage.match(
      /(?:violates (?:check|foreign key|unique) constraint|constraint)\s+"([^"]+)"/i,
    );
    if (match?.[1]) {
      constraint = match[1];
    }
  }

  return {
    prismaCode,
    sqlState,
    constraint,
    message: rawMessage,
  };
}

async function expectPgError(
  promise: Promise<unknown>,
  expected: { sqlState: string; constraint: string },
): Promise<ExtractedPgError> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  const info = extractPgErrorInfo(caught);
  expect(info.sqlState).toBe(expected.sqlState);
  expect(info.constraint).toBe(expected.constraint);
  return info;
}

function readSequenceNamesFromMigration(): string[] {
  const migrationsRoot = path.resolve(process.cwd(), "prisma", "migrations");
  const entries = fs
    .readdirSync(migrationsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.endsWith("_init"))
    .map((d) => d.name)
    .sort();

  if (entries.length === 0) {
    throw new Error("Could not locate *_init migration directory.");
  }

  const sqlPath = path.join(migrationsRoot, entries[0], "migration.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  const names: string[] = [];
  for (const match of sql.matchAll(/CREATE SEQUENCE\s+"([^"]+)"/gi)) {
    if (match[1]) names.push(match[1]);
  }
  return names;
}

describe("Database Constraint Integration Tests (Test Branch Only)", () => {
  let db: PrismaClient;
  const runId = crypto.randomUUID().slice(0, 8);
  let seqCounter = 0;

  const createdRequestIds: string[] = [];
  const createdLocationIds: string[] = [];
  const createdCustomerIds: string[] = [];
  const createdUserIds: string[] = [];

  const nextRef = (tag: string) =>
    `${SUITE_PREFIX}${runId}-${tag}-${++seqCounter}`;
  const nextEmail = (tag: string) =>
    `${runId}-${tag}-${++seqCounter}${SUITE_EMAIL_SUFFIX}`;
  const nextKey = (tag: string) => `key-${runId}-${tag}-${++seqCounter}`;

  async function cleanupTrackedRecords(): Promise<void> {
    if (!db) return;

    if (createdRequestIds.length > 0) {
      await db.request.deleteMany({
        where: { id: { in: createdRequestIds } },
      });
      createdRequestIds.length = 0;
    }

    if (createdLocationIds.length > 0) {
      await db.serviceLocation.deleteMany({
        where: { id: { in: createdLocationIds } },
      });
      createdLocationIds.length = 0;
    }

    if (createdCustomerIds.length > 0) {
      await db.customer.deleteMany({
        where: { id: { in: createdCustomerIds } },
      });
      createdCustomerIds.length = 0;
    }

    if (createdUserIds.length > 0) {
      await db.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
      createdUserIds.length = 0;
    }
  }

  async function cleanupSuitePrefixRecords(): Promise<void> {
    if (!db) return;
    // Independent deletes in strict FK-safe order to clean up even after crashed runs.
    await db.requestEvent.deleteMany({
      where: {
        OR: [
          { request: { reference: { startsWith: SUITE_PREFIX } } },
          { actor: { email: { endsWith: SUITE_EMAIL_SUFFIX } } },
        ],
      },
    });
    await db.request.deleteMany({
      where: {
        OR: [
          { reference: { startsWith: SUITE_PREFIX } },
          { customer: { reference: { startsWith: SUITE_PREFIX } } },
          { createdBy: { email: { endsWith: SUITE_EMAIL_SUFFIX } } },
        ],
      },
    });
    await db.contact.deleteMany({
      where: {
        location: { customer: { reference: { startsWith: SUITE_PREFIX } } },
      },
    });
    await db.serviceLocation.deleteMany({
      where: {
        customer: { reference: { startsWith: SUITE_PREFIX } },
      },
    });
    await db.customer.deleteMany({
      where: {
        reference: { startsWith: SUITE_PREFIX },
      },
    });
    await db.user.deleteMany({
      where: {
        email: { endsWith: SUITE_EMAIL_SUFFIX },
      },
    });
  }

  async function createTestUser(role: "INTAKE" | "COORDINATOR" | "TECHNICIAN") {
    const user = await db.user.create({
      data: {
        name: `Test ${role}`,
        email: nextEmail(role.toLowerCase()),
        passwordHash: "$2b$10$testOnlyNotARealLoginHash000000000000000000000000000",
        role,
        isActive: true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createTestCustomer(overrides?: {
    emailNormalized?: string;
    phoneNormalized?: string;
  }) {
    const email = overrides?.emailNormalized ?? nextEmail("cust");
    const phone = overrides?.phoneNormalized ?? "+14155550100";
    const customer = await db.customer.create({
      data: {
        reference: nextRef("CUST"),
        name: "Test Customer",
        email,
        emailNormalized: email,
        phone,
        phoneNormalized: phone,
        status: "ACTIVE",
        createdAt: new Date("2026-01-15T12:00:00.000Z"),
      },
    });
    createdCustomerIds.push(customer.id);
    return customer;
  }

  async function createTestLocation(customerId: string, label = "HQ") {
    const location = await db.serviceLocation.create({
      data: {
        customerId,
        label,
        address: "100 Test Way",
      },
    });
    createdLocationIds.push(location.id);
    return location;
  }

  beforeAll(async () => {
    assertTestDatabaseSafety();
    db = getTestPrisma();
    await cleanupSuitePrefixRecords();
  });

  afterEach(async () => {
    await cleanupTrackedRecords();
  });

  afterAll(async () => {
    try {
      await cleanupTrackedRecords();
      await cleanupSuitePrefixRecords();
    } finally {
      await disconnectTestPrisma();
    }
  });

  it("DB01 – Composite foreign key rejects cross-customer location with SQLSTATE 23503 and allows matching customer/location", async () => {
    const creator = await createTestUser("INTAKE");
    const customerA = await createTestCustomer();
    const customerB = await createTestCustomer();
    const locationA = await createTestLocation(customerA.id, "Customer A Site");

    const createdAt = new Date("2026-01-15T12:00:00.000Z");
    const dueAt = new Date("2026-01-15T16:00:00.000Z");

    // 1. Valid insert with matching customer and location succeeds
    const validRequest = await db.request.create({
      data: {
        reference: nextRef("REQ"),
        clientRequestId: nextKey("db01-ok"),
        createdById: creator.id,
        customerId: customerA.id,
        locationId: locationA.id,
        category: "ELECTRICAL",
        title: "Matching location test",
        description: "Valid customer-location pair",
        priority: "URGENT",
        status: "NEW",
        createdAt,
        dueAt,
      },
    });
    createdRequestIds.push(validRequest.id);
    expect(validRequest.customerId).toBe(customerA.id);
    expect(validRequest.locationId).toBe(locationA.id);

    // 2. Cross-customer location must fail with SQLSTATE 23503
    const badClientRequestId = nextKey("db01-bad");
    await expectPgError(
      db.request.create({
        data: {
          reference: nextRef("REQ"),
          clientRequestId: badClientRequestId,
          createdById: creator.id,
          customerId: customerB.id,
          locationId: locationA.id,
          category: "ELECTRICAL",
          title: "Cross-customer location test",
          description: "Should be rejected by composite FK",
          priority: "URGENT",
          status: "NEW",
          createdAt,
          dueAt,
        },
      }),
      {
        sqlState: "23503",
        constraint: "Request_locationId_customerId_fkey",
      },
    );

    // 3. Verify failed insert left zero rows for customerB
    const customerBCount = await db.request.count({
      where: { customerId: customerB.id },
    });
    expect(customerBCount).toBe(0);
  });

  it("DB02 – Resolution CHECK constraint enforces nonblank notes and non-null assignee for RESOLVED and CLOSED with SQLSTATE 23514", async () => {
    const [creator, technician, customer] = await Promise.all([
      createTestUser("INTAKE"),
      createTestUser("TECHNICIAN"),
      createTestCustomer(),
    ]);
    const location = await createTestLocation(customer.id);

    const createdAt = new Date("2026-01-15T12:00:00.000Z");
    const dueAt = new Date("2026-01-16T12:00:00.000Z");
    const resolvedAt = new Date("2026-01-15T14:00:00.000Z");
    const closedAt = new Date("2026-01-15T15:00:00.000Z");

    // 1. Valid RESOLVED and CLOSED inserts succeed
    const [validResolved, validClosed] = await Promise.all([
      db.request.create({
        data: {
          reference: nextRef("REQ"),
          clientRequestId: nextKey("db02-resolved-ok"),
          createdById: creator.id,
          customerId: customer.id,
          locationId: location.id,
          category: "HVAC",
          title: "Valid resolved",
          description: "Valid notes and assignee",
          priority: "NORMAL",
          status: "RESOLVED",
          assignedStaffId: technician.id,
          resolutionNotes: "Replaced thermostat sensor.",
          createdAt,
          dueAt,
          resolvedAt,
        },
      }),
      db.request.create({
        data: {
          reference: nextRef("REQ"),
          clientRequestId: nextKey("db02-closed-ok"),
          createdById: creator.id,
          customerId: customer.id,
          locationId: location.id,
          category: "HVAC",
          title: "Valid closed",
          description: "Valid notes and assignee",
          priority: "NORMAL",
          status: "CLOSED",
          assignedStaffId: technician.id,
          resolutionNotes: "Confirmed with site manager.",
          createdAt,
          dueAt,
          resolvedAt,
          closedAt,
        },
      }),
    ]);
    createdRequestIds.push(validResolved.id, validClosed.id);
    expect(validResolved.status).toBe("RESOLVED");
    expect(validClosed.status).toBe("CLOSED");

    // 2. Rejected cases for both RESOLVED and CLOSED
    const invalidCases: Array<{
      label: string;
      resolutionNotes: string | null;
      assignedStaffId: string | null;
    }> = [
      {
        label: "null resolutionNotes",
        resolutionNotes: null,
        assignedStaffId: technician.id,
      },
      {
        label: "empty resolutionNotes",
        resolutionNotes: "",
        assignedStaffId: technician.id,
      },
      {
        label: "whitespace-only resolutionNotes",
        resolutionNotes: "  \t\n\r  ",
        assignedStaffId: technician.id,
      },
      {
        label: "null assignedStaffId",
        resolutionNotes: "Valid resolution notes",
        assignedStaffId: null,
      },
    ];

    const badKeys: string[] = [];
    for (const status of ["RESOLVED", "CLOSED"] as const) {
      const batch = invalidCases.map((testCase) => {
        const badKey = nextKey(`db02-${status.toLowerCase()}`);
        badKeys.push(badKey);
        return expectPgError(
          db.request.create({
            data: {
              reference: nextRef("REQ"),
              clientRequestId: badKey,
              createdById: creator.id,
              customerId: customer.id,
              locationId: location.id,
              category: "HVAC",
              title: `Invalid ${status}: ${testCase.label}`,
              description: "Should fail CHECK constraint",
              priority: "NORMAL",
              status,
              assignedStaffId: testCase.assignedStaffId,
              resolutionNotes: testCase.resolutionNotes,
              createdAt,
              dueAt,
              resolvedAt,
              closedAt: status === "CLOSED" ? closedAt : null,
            },
          }),
          {
            sqlState: "23514",
            constraint: "Request_resolved_or_closed_requirements_check",
          },
        );
      });
      await Promise.all(batch);
    }

    const rejectedRowCount = await db.request.count({
      where: { createdById: creator.id, clientRequestId: { in: badKeys } },
    });
    expect(rejectedRowCount).toBe(0);
  });

  it("DB03 – Due date CHECK constraint enforces dueAt strictly greater than createdAt with SQLSTATE 23514", async () => {
    const [creator, customer] = await Promise.all([
      createTestUser("INTAKE"),
      createTestCustomer(),
    ]);
    const location = await createTestLocation(customer.id);

    const createdAt = new Date("2026-01-15T12:00:00.000Z");

    // 1. Valid insert with dueAt > createdAt succeeds
    const valid = await db.request.create({
      data: {
        reference: nextRef("REQ"),
        clientRequestId: nextKey("db03-ok"),
        createdById: creator.id,
        customerId: customer.id,
        locationId: location.id,
        category: "PLUMBING",
        title: "Valid dueAt",
        description: "dueAt after createdAt",
        priority: "LOW",
        status: "NEW",
        createdAt,
        dueAt: new Date(createdAt.getTime() + 1000),
      },
    });
    createdRequestIds.push(valid.id);
    expect(valid.dueAt.getTime()).toBeGreaterThan(valid.createdAt.getTime());

    // 2. dueAt == createdAt and dueAt < createdAt fail with SQLSTATE 23514
    const invalidDueDates = [
      new Date(createdAt.getTime()),
      new Date(createdAt.getTime() - 1000),
    ];

    const badKeys: string[] = [];
    await Promise.all(
      invalidDueDates.map((invalidDueAt) => {
        const badKey = nextKey("db03-bad");
        badKeys.push(badKey);
        return expectPgError(
          db.request.create({
            data: {
              reference: nextRef("REQ"),
              clientRequestId: badKey,
              createdById: creator.id,
              customerId: customer.id,
              locationId: location.id,
              category: "PLUMBING",
              title: "Invalid dueAt",
              description: "Should fail dueAt > createdAt CHECK",
              priority: "LOW",
              status: "NEW",
              createdAt,
              dueAt: invalidDueAt,
            },
          }),
          {
            sqlState: "23514",
            constraint: "Request_dueAt_after_createdAt_check",
          },
        );
      }),
    );

    const rejectedCount = await db.request.count({
      where: { createdById: creator.id, clientRequestId: { in: badKeys } },
    });
    expect(rejectedCount).toBe(0);
  });

  it("DB04 – Idempotency unique constraint enforces (createdById, clientRequestId) with SQLSTATE 23505", async () => {
    const creatorA = await createTestUser("INTAKE");
    const creatorB = await createTestUser("INTAKE");
    const customer = await createTestCustomer();
    const location = await createTestLocation(customer.id);

    const key1 = nextKey("db04-shared");
    const key2 = nextKey("db04-distinct");
    const createdAt = new Date("2026-01-15T12:00:00.000Z");
    const dueAt = new Date("2026-01-15T16:00:00.000Z");

    // 1. Initial insert for (creatorA, key1) succeeds
    const first = await db.request.create({
      data: {
        reference: nextRef("REQ"),
        clientRequestId: key1,
        createdById: creatorA.id,
        customerId: customer.id,
        locationId: location.id,
        category: "NETWORK",
        title: "First submission",
        description: "Original request",
        priority: "URGENT",
        status: "NEW",
        createdAt,
        dueAt,
      },
    });
    createdRequestIds.push(first.id);

    // 2. Duplicate (creatorA, key1) fails with SQLSTATE 23505
    await expectPgError(
      db.request.create({
        data: {
          reference: nextRef("REQ"),
          clientRequestId: key1,
          createdById: creatorA.id,
          customerId: customer.id,
          locationId: location.id,
          category: "NETWORK",
          title: "Duplicate submission",
          description: "Should violate unique constraint",
          priority: "URGENT",
          status: "NEW",
          createdAt,
          dueAt,
        },
      }),
      {
        sqlState: "23505",
        constraint: "Request_createdById_clientRequestId_key",
      },
    );

    // 3. Exactly one row exists for (creatorA, key1)
    const duplicatePairCount = await db.request.count({
      where: { createdById: creatorA.id, clientRequestId: key1 },
    });
    expect(duplicatePairCount).toBe(1);

    // 4. Same key with a different creator succeeds
    const otherCreatorReq = await db.request.create({
      data: {
        reference: nextRef("REQ"),
        clientRequestId: key1,
        createdById: creatorB.id,
        customerId: customer.id,
        locationId: location.id,
        category: "NETWORK",
        title: "Different creator same key",
        description: "Allowed because unique scope includes createdById",
        priority: "URGENT",
        status: "NEW",
        createdAt,
        dueAt,
      },
    });
    createdRequestIds.push(otherCreatorReq.id);

    // 5. Same creator with a different key succeeds
    const otherKeyReq = await db.request.create({
      data: {
        reference: nextRef("REQ"),
        clientRequestId: key2,
        createdById: creatorA.id,
        customerId: customer.id,
        locationId: location.id,
        category: "NETWORK",
        title: "Same creator different key",
        description: "Allowed because clientRequestId differs",
        priority: "URGENT",
        status: "NEW",
        createdAt,
        dueAt,
      },
    });
    createdRequestIds.push(otherKeyReq.id);
  });

  it("DB05 – Normalized contact indexes allow duplicate emailNormalized and phoneNormalized values", async () => {
    const sharedEmail = nextEmail("shared-dup");
    const sharedPhone = "+14155550199";

    const customer1 = await createTestCustomer({
      emailNormalized: sharedEmail,
      phoneNormalized: sharedPhone,
    });
    const customer2 = await createTestCustomer({
      emailNormalized: sharedEmail,
      phoneNormalized: sharedPhone,
    });

    expect(customer1.reference).not.toBe(customer2.reference);
    expect(customer1.emailNormalized).toBe(customer2.emailNormalized);
    expect(customer1.phoneNormalized).toBe(customer2.phoneNormalized);

    const matchingCount = await db.customer.count({
      where: {
        emailNormalized: sharedEmail,
        phoneNormalized: sharedPhone,
      },
    });
    expect(matchingCount).toBe(2);
  });

  it("DB06 – Reference sequences defined in migration SQL produce strictly increasing BigInt values", async () => {
    const sequenceNames = readSequenceNamesFromMigration();
    expect(sequenceNames).toEqual(
      expect.arrayContaining(["customer_reference_seq", "request_reference_seq"]),
    );

    for (const sequenceName of sequenceNames) {
      const vals: bigint[] = [];
      for (let i = 0; i < 3; i++) {
        const rows = await db.$queryRaw<Array<{ val: bigint | number | string }>>`
          SELECT nextval(${sequenceName}::regclass) AS val
        `;
        expect(rows).toHaveLength(1);
        const converted = BigInt(rows[0].val);
        vals.push(converted);
      }
      expect(vals[1] > vals[0]).toBe(true);
      expect(vals[2] > vals[1]).toBe(true);
    }
  });
});
