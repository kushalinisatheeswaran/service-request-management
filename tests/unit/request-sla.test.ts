import { describe, expect, it } from "vitest";
import { FixedClock } from "@/server/clock";
import {
  isValidRequestCategory,
  REQUEST_CATEGORIES,
} from "@/server/domain/request-categories";
import {
  calculateDueAt,
  getSlaState,
  isResolvedLate,
  SLA_HOURS,
} from "@/server/domain/sla";
import {
  clientRequestIdSchema,
  createRequestSchema,
  isClientRequestIdUniqueViolation,
  isSameCreateRequestPayload,
  updateRequestSchema,
} from "@/server/services/request.service";

describe("Day 3 SLA, Categories, Validation, and Idempotency Unit Tests", () => {
  it("SL01 – calculateDueAt gives +4h, +24h, +72h in UTC including across a month boundary", async () => {
    expect(SLA_HOURS).toEqual({ URGENT: 4, NORMAL: 24, LOW: 72 });

    const clock = new FixedClock("2026-01-31T22:00:00.000Z");
    const createdAt = await clock.now();

    const urgentDue = calculateDueAt(createdAt, "URGENT");
    const normalDue = calculateDueAt(createdAt, "NORMAL");
    const lowDue = calculateDueAt(createdAt, "LOW");

    expect(urgentDue.toISOString()).toBe("2026-02-01T02:00:00.000Z");
    expect(normalDue.toISOString()).toBe("2026-02-01T22:00:00.000Z");
    expect(lowDue.toISOString()).toBe("2026-02-03T22:00:00.000Z");
  });

  it("SL02 – now = dueAt - 1s is ON_TRACK", async () => {
    const clock = new FixedClock("2026-01-15T12:00:00.000Z");
    const createdAt = await clock.now();
    const dueAt = calculateDueAt(createdAt, "URGENT"); // 16:00:00.000Z

    clock.set("2026-01-15T15:59:59.000Z");
    const state = getSlaState({ status: "NEW", dueAt }, await clock.now());
    expect(state).toBe("ON_TRACK");
  });

  it("SL03 – now = dueAt is DUE_NOW and never OVERDUE", async () => {
    const clock = new FixedClock("2026-01-15T12:00:00.000Z");
    const createdAt = await clock.now();
    const dueAt = calculateDueAt(createdAt, "NORMAL"); // 2026-01-16T12:00:00.000Z

    clock.set("2026-01-16T12:00:00.000Z");
    const state = getSlaState(
      { status: "ASSIGNED", dueAt },
      await clock.now(),
    );
    expect(state).toBe("DUE_NOW");
    expect(state).not.toBe("OVERDUE");
  });

  it("SL04 – now = dueAt + 1s is OVERDUE", async () => {
    const clock = new FixedClock("2026-01-15T12:00:00.000Z");
    const createdAt = await clock.now();
    const dueAt = calculateDueAt(createdAt, "LOW"); // 2026-01-18T12:00:00.000Z

    clock.set("2026-01-18T12:00:01.000Z");
    const state = getSlaState({ status: "TRIAGED", dueAt }, await clock.now());
    expect(state).toBe("OVERDUE");
  });

  it("SL05 – RESOLVED and CLOSED past the deadline are COMPLETED and never OVERDUE", async () => {
    const clock = new FixedClock("2026-01-15T12:00:00.000Z");
    const createdAt = await clock.now();
    const dueAt = calculateDueAt(createdAt, "URGENT");

    clock.set("2026-01-20T00:00:00.000Z");
    const now = await clock.now();

    expect(
      getSlaState(
        {
          status: "RESOLVED",
          dueAt,
          resolvedAt: new Date("2026-01-16T00:00:00.000Z"),
        },
        now,
      ),
    ).toBe("COMPLETED");

    expect(
      getSlaState(
        {
          status: "CLOSED",
          dueAt,
          resolvedAt: new Date("2026-01-15T15:00:00.000Z"),
        },
        now,
      ),
    ).toBe("COMPLETED");
  });

  it("SL06 – isResolvedLate handles true and false boundary cases", () => {
    const dueAt = new Date("2026-01-15T16:00:00.000Z");

    expect(isResolvedLate(null, dueAt)).toBe(false);
    expect(isResolvedLate(undefined, dueAt)).toBe(false);
    expect(isResolvedLate(new Date("2026-01-15T15:59:59.999Z"), dueAt)).toBe(
      false,
    );
    expect(isResolvedLate(new Date("2026-01-15T16:00:00.000Z"), dueAt)).toBe(
      false,
    );
    expect(isResolvedLate(new Date("2026-01-15T16:00:00.001Z"), dueAt)).toBe(
      true,
    );
  });

  it("SL07 – payload comparison, clientRequestId, categories, and P2002 constraint matching", () => {
    const basePayload = {
      customerId: "cust-1",
      locationId: "loc-1",
      category: "HVAC",
      title: "Chiller fault",
      description: "Compressor alarm active",
      priority: "URGENT" as const,
    };

    expect(
      isSameCreateRequestPayload(
        {
          ...basePayload,
          title: "  Chiller fault  ",
          description: "  Compressor alarm active ",
        },
        basePayload,
      ),
    ).toBe(true);

    expect(
      isSameCreateRequestPayload(
        { ...basePayload, priority: "NORMAL" },
        basePayload,
      ),
    ).toBe(false);
    expect(
      isSameCreateRequestPayload(
        { ...basePayload, locationId: "loc-2" },
        basePayload,
      ),
    ).toBe(false);
    expect(
      isSameCreateRequestPayload(
        { ...basePayload, category: "ELECTRICAL" },
        basePayload,
      ),
    ).toBe(false);

    // clientRequestId validation (8-64 chars of [A-Za-z0-9_-])
    expect(clientRequestIdSchema.safeParse("req_1234").success).toBe(true);
    expect(clientRequestIdSchema.safeParse("A".repeat(64)).success).toBe(true);
    expect(clientRequestIdSchema.safeParse("short").success).toBe(false);
    expect(clientRequestIdSchema.safeParse("A".repeat(65)).success).toBe(false);
    expect(clientRequestIdSchema.safeParse("bad space 12").success).toBe(false);
    expect(clientRequestIdSchema.safeParse("bad.dot.123").success).toBe(false);

    // Categories allow-list
    expect(REQUEST_CATEGORIES.length).toBeGreaterThanOrEqual(6);
    expect(isValidRequestCategory("PLUMBING")).toBe(true);
    expect(isValidRequestCategory("UNKNOWN")).toBe(false);

    // Strict create/update schemas reject client createdAt / dueAt / customerId on PATCH
    expect(
      createRequestSchema.safeParse({
        clientRequestId: "req_123456",
        customerId: "cust-1",
        locationId: "loc-1",
        category: "NETWORK",
        title: "Switch down",
        description: "Core switch offline",
        priority: "URGENT",
        createdAt: "2026-01-15T12:00:00.000Z",
      }).success,
    ).toBe(false);

    expect(
      updateRequestSchema.safeParse({
        customerId: "cust-2",
        title: "Updated",
      }).success,
    ).toBe(false);
    expect(updateRequestSchema.safeParse({}).success).toBe(false);

    // P2002 constraint discriminator: only (createdById, clientRequestId) matches
    expect(
      isClientRequestIdUniqueViolation({
        code: "P2002",
        meta: { target: ["createdById", "clientRequestId"] },
      }),
    ).toBe(true);
    expect(
      isClientRequestIdUniqueViolation({
        code: "P2002",
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: "23505",
              constraint: { index: "Request_createdById_clientRequestId_key" },
            },
          },
        },
      }),
    ).toBe(true);
    expect(
      isClientRequestIdUniqueViolation({
        code: "P2002",
        meta: { target: ["reference"] },
      }),
    ).toBe(false);
    expect(
      isClientRequestIdUniqueViolation({
        code: "P2002",
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: "23505",
              constraint: { index: "Request_reference_key" },
            },
          },
        },
      }),
    ).toBe(false);
  });
});
