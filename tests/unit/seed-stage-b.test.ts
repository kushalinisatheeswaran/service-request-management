import { describe, expect, it, vi } from "vitest";
import type {
  PrismaClient,
  RequestEventType,
  RequestPriority,
  RequestStatus,
  Role,
} from "@/generated/prisma/client";
import { DEMO_CLOCK_SETTING_KEY, type Clock } from "@/server/clock";
import {
  calculateDueAt,
  getSlaState,
  isResolvedLate,
} from "@/server/domain/sla";
import { guardDevResetEnvironment, guardDevSeedEnvironment } from "@/server/seed-guard";
import { STAGE_A_FROZEN_AT } from "@/server/seed-stage-a";
import {
  GUARDED_DB_RESET_COMMAND,
  seedStageB,
  STAGE_B_ANCHOR_TIME,
  STAGE_B_FIXTURES,
  STAGE_B_REPLAY_CLIENT_REQUEST_ID,
  STAGE_B_TITLE_PREFIX,
  type PersistedEventSnapshot,
  type SeedStageBLogger,
  type SeedStageBOptions,
} from "@/server/seed-stage-b";
import type { RequestDto } from "@/server/services/request.service";

interface PersistedMockEvent extends PersistedEventSnapshot {
  id?: number;
  createdAt: Date;
}

interface InMemoryRequestRow {
  id: string;
  reference: string;
  clientRequestId: string;
  createdById: string;
  customerId: string;
  locationId: string;
  category: string;
  title: string;
  description: string;
  priority: RequestPriority;
  status: RequestStatus;
  assignedStaffId: string | null;
  createdAt: Date;
  dueAt: Date;
  triagedAt: Date | null;
  assignedAt: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  resolutionNotes: string | null;
  version: number;
  events: PersistedMockEvent[];
}

function createSilentLogger() {
  const logs: string[] = [];
  const warnings: string[] = [];
  const logger: SeedStageBLogger = {
    log: vi.fn((msg: string) => logs.push(msg)),
    warn: vi.fn((msg: string) => warnings.push(msg)),
  };
  return { logger, logs, warnings };
}

function createStageBMockEnv(options: { initialSeqStart?: number } = {}) {
  const users = [
    {
      id: "u-intake",
      name: "Demo Intake",
      email: "intake@service-demo.example",
      role: "INTAKE" as Role,
      isActive: true,
    },
    {
      id: "u-coord",
      name: "Demo Coordinator",
      email: "coordinator@service-demo.example",
      role: "COORDINATOR" as Role,
      isActive: true,
    },
    {
      id: "u-tech1",
      name: "Demo Technician 1",
      email: "technician1@service-demo.example",
      role: "TECHNICIAN" as Role,
      isActive: true,
    },
    {
      id: "u-tech2",
      name: "Demo Technician 2",
      email: "technician2@service-demo.example",
      role: "TECHNICIAN" as Role,
      isActive: true,
    },
  ];

  const customers = [
    {
      id: "cust-1",
      reference: "CUST-000001",
      name: "Serendib Textiles Ltd",
      emailNormalized: "operations@serendib-textiles.example",
      status: "ACTIVE" as const,
      locations: [
        { id: "loc-1a", label: "Colombo Head Office", address: "142 Galle Rd" },
        { id: "loc-1b", label: "Biyagama Plant", address: "Lot 18 EPZ" },
      ],
    },
    {
      id: "cust-2",
      reference: "CUST-000002",
      name: "Ceylon Cold Logistics (Pvt) Ltd",
      emailNormalized: "dispatch@ceylon-cold.example",
      status: "ACTIVE" as const,
      locations: [
        { id: "loc-2a", label: "Peliyagoda Hub", address: "88 Negombo Rd" },
      ],
    },
    {
      id: "cust-3",
      reference: "CUST-000003",
      name: "Lanka Harbor Marine Services",
      emailNormalized: "service@lankaharbor.example",
      status: "ACTIVE" as const,
      locations: [
        { id: "loc-3a", label: "Galle Dockyard", address: "25 Port Access Rd" },
      ],
    },
  ];

  let nextSeq = options.initialSeqStart ?? 1;
  const requests = new Map<string, InMemoryRequestRow>();
  const settings = new Map<string, string>();
  const timelineOps: string[] = [];
  const callLog: Array<{
    op: string;
    ref: string;
    actorId: string;
    actorRole?: Role;
    clockIso: string;
    expectedVersion?: number;
  }> = [];

  function findLocation(locationId: string) {
    for (const c of customers) {
      const loc = c.locations.find((l) => l.id === locationId);
      if (loc) return { customer: c, location: loc };
    }
    throw new Error(`Unknown mock location ${locationId}`);
  }

  function toDto(row: InMemoryRequestRow, now: Date): RequestDto {
    const { customer, location } = findLocation(row.locationId);
    const assigned = users.find((u) => u.id === row.assignedStaffId) ?? null;
    return {
      id: row.id,
      reference: row.reference,
      clientRequestId: row.clientRequestId,
      category: row.category,
      title: row.title,
      description: row.description,
      priority: row.priority,
      status: row.status,
      version: row.version,
      createdAt: row.createdAt,
      dueAt: row.dueAt,
      triagedAt: row.triagedAt,
      assignedAt: row.assignedAt,
      resolvedAt: row.resolvedAt,
      closedAt: row.closedAt,
      resolutionNotes: row.resolutionNotes,
      slaState: getSlaState(
        { status: row.status, dueAt: row.dueAt, resolvedAt: row.resolvedAt },
        now,
      ),
      resolvedLate: isResolvedLate(row.resolvedAt, row.dueAt),
      customer: {
        id: customer.id,
        reference: customer.reference,
        name: customer.name,
      },
      location: {
        id: location.id,
        label: location.label,
        address: location.address,
      },
      assignedStaff: assigned ? { id: assigned.id, name: assigned.name } : null,
      events: row.events.map((e, idx) => ({
        id: e.id ?? idx + 1,
        type: e.type,
        fromStatus: null,
        toStatus: null,
        oldValue: null,
        newValue: null,
        note: e.note,
        createdAt: e.createdAt,
        actor: {
          id: e.actorId,
          name: users.find((u) => u.id === e.actorId)?.name ?? "Unknown",
        },
      })),
    };
  }

  const findManyMock = vi.fn(async ({ where }) => {
    const createdById = where?.createdById;
    const keys: string[] | undefined = where?.clientRequestId?.in;
    return Array.from(requests.values())
      .filter(
        (r) =>
          (!createdById || r.createdById === createdById) &&
          (!keys || keys.includes(r.clientRequestId)),
      )
      .sort((a, b) => a.reference.localeCompare(b.reference))
      .map((r) => ({
        id: r.id,
        reference: r.reference,
        clientRequestId: r.clientRequestId,
        title: r.title,
        status: r.status,
        assignedStaffId: r.assignedStaffId,
        version: r.version,
        createdAt: r.createdAt,
        dueAt: r.dueAt,
        triagedAt: r.triagedAt,
        assignedAt: r.assignedAt,
        resolvedAt: r.resolvedAt,
        closedAt: r.closedAt,
        events: r.events.map((e, idx) => ({
          id: e.id ?? idx + 1,
          type: e.type,
          createdAt: e.createdAt,
        })),
      }));
  });

  const prisma = {
    user: {
      findUnique: vi.fn(async ({ where }) => {
        return users.find((u) => u.email === where.email) ?? null;
      }),
    },
    customer: {
      findFirst: vi.fn(async ({ where }) => {
        return (
          customers.find((c) => c.emailNormalized === where.emailNormalized) ??
          null
        );
      }),
    },
    request: {
      findUnique: vi.fn(async ({ where }) => {
        if (where.createdById_clientRequestId) {
          const key = `${where.createdById_clientRequestId.createdById}:${where.createdById_clientRequestId.clientRequestId}`;
          const row = requests.get(key);
          if (!row) return null;
          return {
            id: row.id,
            reference: row.reference,
            customerId: row.customerId,
            locationId: row.locationId,
            category: row.category,
            title: row.title,
            description: row.description,
            priority: row.priority,
            status: row.status,
            version: row.version,
            assignedStaffId: row.assignedStaffId,
            resolutionNotes: row.resolutionNotes,
            events: row.events.map((e) => ({ ...e })),
          };
        }
        return null;
      }),
      findMany: vi.fn(async (args) => {
        timelineOps.push("request.findMany:verify");
        return findManyMock(args);
      }),
    },
    appSetting: {
      upsert: vi.fn(async ({ where, create, update }) => {
        timelineOps.push("appSetting.upsert:clockRestore");
        const value = settings.has(where.key) ? update.value : create.value;
        settings.set(where.key, value);
        return { key: where.key, value };
      }),
    },
  } as unknown as PrismaClient;

  const services: Required<
    Pick<
      SeedStageBOptions,
      "createRequest" | "transitionRequestStatus" | "addProgressNote"
    >
  > = {
    createRequest: vi.fn(async (_db, clock: Clock, actorId: string, input) => {
      const now = await clock.now();
      const key = `${actorId}:${input.clientRequestId}`;
      const existing = requests.get(key);
      if (existing) {
        timelineOps.push(`replay:${existing.reference}`);
        callLog.push({
          op: "createRequest:replay",
          ref: existing.reference,
          actorId,
          clockIso: now.toISOString(),
        });
        return { request: toDto(existing, now), replayed: true };
      }

      const seq = nextSeq++;
      const ref = `REQ-${String(seq).padStart(6, "0")}`;
      const row: InMemoryRequestRow = {
        id: `req-${seq}`,
        reference: ref,
        clientRequestId: input.clientRequestId,
        createdById: actorId,
        customerId: input.customerId,
        locationId: input.locationId,
        category: input.category,
        title: input.title,
        description: input.description,
        priority: input.priority,
        status: "NEW",
        assignedStaffId: null,
        createdAt: now,
        dueAt: calculateDueAt(now, input.priority),
        triagedAt: null,
        assignedAt: null,
        resolvedAt: null,
        closedAt: null,
        resolutionNotes: null,
        version: 1,
        events: [{ type: "CREATED", actorId, note: null, createdAt: now }],
      };
      requests.set(key, row);
      timelineOps.push(`create:${ref}`);
      callLog.push({
        op: "createRequest:create",
        ref,
        actorId,
        clockIso: now.toISOString(),
      });
      return { request: toDto(row, now), replayed: false };
    }),

    transitionRequestStatus: vi.fn(
      async (_db, clock: Clock, requestId: string, actor, input) => {
        const now = await clock.now();
        const row = Array.from(requests.values()).find(
          (r) => r.id === requestId,
        );
        if (!row) throw new Error(`Missing request ${requestId}`);
        if (input.expectedVersion !== row.version) {
          throw new Error(
            `Version mismatch: expected ${input.expectedVersion}, got ${row.version}`,
          );
        }

        timelineOps.push(`transition:${row.reference}:${input.status}`);
        callLog.push({
          op: `transition:${input.status}`,
          ref: row.reference,
          actorId: actor.id,
          actorRole: actor.role,
          clockIso: now.toISOString(),
          expectedVersion: input.expectedVersion,
        });

        row.version += 1;
        row.status = input.status;
        if (input.status === "TRIAGED") {
          row.triagedAt = now;
          row.events.push({
            type: "TRIAGED",
            actorId: actor.id,
            note: null,
            createdAt: now,
          });
        } else if (input.status === "ASSIGNED") {
          row.assignedAt = now;
          row.assignedStaffId = input.assignedStaffId ?? null;
          row.events.push({
            type: "ASSIGNED",
            actorId: actor.id,
            note: null,
            createdAt: now,
          });
        } else if (input.status === "RESOLVED") {
          row.resolvedAt = now;
          row.resolutionNotes = input.resolutionNotes ?? null;
          row.events.push({
            type: "RESOLVED",
            actorId: actor.id,
            note: input.resolutionNotes ?? null,
            createdAt: now,
          });
        } else if (input.status === "CLOSED") {
          row.closedAt = now;
          row.events.push({
            type: "CLOSED",
            actorId: actor.id,
            note: null,
            createdAt: now,
          });
        }

        return toDto(row, now);
      },
    ),

    addProgressNote: vi.fn(
      async (_db, clock: Clock, requestId: string, actorId: string, input) => {
        const now = await clock.now();
        const row = Array.from(requests.values()).find(
          (r) => r.id === requestId,
        );
        if (!row) throw new Error(`Missing request ${requestId}`);
        if (input.expectedVersion !== row.version) {
          throw new Error(
            `Version mismatch: expected ${input.expectedVersion}, got ${row.version}`,
          );
        }

        timelineOps.push(`note:${row.reference}`);
        callLog.push({
          op: "addProgressNote",
          ref: row.reference,
          actorId,
          clockIso: now.toISOString(),
          expectedVersion: input.expectedVersion,
        });

        row.version += 1;
        row.events.push({
          type: "PROGRESS_NOTE",
          actorId,
          note: input.note,
          createdAt: now,
        });
        return toDto(row, now);
      },
    ),
  };

  return {
    prisma,
    services,
    requests,
    settings,
    callLog,
    timelineOps,
    findManyMock,
    getSequenceCount: () => nextSeq - (options.initialSeqStart ?? 1),
  };
}

describe("Day 5 Stage 2 – Stage B Seed Orchestration, Verification & Safety", () => {
  it("verifies Stage B fixture arithmetic, boundary deadlines, prefixes, and strictly increasing step timestamps <= T", () => {
    const anchor = new Date(STAGE_B_ANCHOR_TIME);
    expect(STAGE_B_ANCHOR_TIME).toBe(STAGE_A_FROZEN_AT);
    expect(STAGE_B_FIXTURES).toHaveLength(7);

    const priorities = new Set<RequestPriority>();
    const locationsUsed = new Set<string>();
    const assigneesUsed = new Set<string>();
    const slaAtAnchor = new Map<string, string>();

    for (const fixture of STAGE_B_FIXTURES) {
      expect(fixture.title.startsWith(STAGE_B_TITLE_PREFIX)).toBe(true);
      priorities.add(fixture.priority);
      locationsUsed.add(`${fixture.customerEmail}:${fixture.locationLabel}`);

      let prevMs = Date.parse(fixture.createdAt);
      expect(prevMs).toBeLessThanOrEqual(anchor.getTime());

      let status: RequestStatus = "NEW";
      let resolvedAt: Date | null = null;

      for (const step of fixture.steps) {
        const stepMs = Date.parse(step.at);
        expect(stepMs).toBeGreaterThan(prevMs);
        expect(stepMs).toBeLessThanOrEqual(anchor.getTime());
        prevMs = stepMs;

        if (step.kind === "TRIAGED") status = "TRIAGED";
        if (step.kind === "ASSIGNED") {
          status = "ASSIGNED";
          assigneesUsed.add(step.assigneeKey);
        }
        if (step.kind === "RESOLVED") {
          status = "RESOLVED";
          resolvedAt = new Date(step.at);
        }
        if (step.kind === "CLOSED") status = "CLOSED";
      }

      const dueAt = calculateDueAt(new Date(fixture.createdAt), fixture.priority);
      const sla = getSlaState({ status, dueAt, resolvedAt }, anchor);
      slaAtAnchor.set(fixture.expectedReferenceAfterReset, sla);
    }

    expect(Array.from(priorities).sort()).toEqual(["LOW", "NORMAL", "URGENT"]);
    expect(Array.from(assigneesUsed).sort()).toEqual(["tech1", "tech2"]);
    expect(
      locationsUsed.has("operations@serendib-textiles.example:Colombo Head Office"),
    ).toBe(true);
    expect(
      locationsUsed.has("operations@serendib-textiles.example:Biyagama Plant"),
    ).toBe(true);
    expect(
      STAGE_B_FIXTURES.some(
        (f) => f.clientRequestId === STAGE_B_REPLAY_CLIENT_REQUEST_ID,
      ),
    ).toBe(true);

    expect(slaAtAnchor.get("REQ-000001")).toBe("OVERDUE");
    expect(slaAtAnchor.get("REQ-000002")).toBe("DUE_NOW");
    expect(slaAtAnchor.get("REQ-000003")).toBe("ON_TRACK");
    expect(slaAtAnchor.get("REQ-000004")).toBe("COMPLETED");
    expect(slaAtAnchor.get("REQ-000005")).toBe("COMPLETED");
    expect(slaAtAnchor.get("REQ-000006")).toBe("ON_TRACK");
    expect(slaAtAnchor.get("REQ-000007")).toBe("ON_TRACK");

    const closedFixture = STAGE_B_FIXTURES[3];
    const closedDue = calculateDueAt(
      new Date(closedFixture.createdAt),
      closedFixture.priority,
    );
    const closedResolveAt = new Date(
      closedFixture.steps.find((s) => s.kind === "RESOLVED")!.at,
    );
    expect(isResolvedLate(closedResolveAt, closedDue)).toBe(true);
  });

  it("executes all 7 fixtures with exact actors/versions, restores demo_clock first, then runs final FixedClock(T) verification", async () => {
    const env = createStageBMockEnv();
    const { logger, logs, warnings } = createSilentLogger();

    const summary = await seedStageB(env.prisma, {
      ...env.services,
      assertExpectedReferences: true,
      logger,
    });

    expect(warnings).toEqual([]);
    expect(summary.requestsCreated).toBe(7);
    expect(summary.requestsExisting).toBe(0);
    expect(summary.stepsApplied).toBe(14);
    expect(summary.replayVerified).toBe(true);
    expect(summary.replayReference).toBe("REQ-000006");
    expect(summary.demoClockFrozenAt).toBe(STAGE_B_ANCHOR_TIME);
    expect(env.getSequenceCount()).toBe(7);

    // Clock restoration happens BEFORE final verification query
    const restoreIndex = env.timelineOps.indexOf("appSetting.upsert:clockRestore");
    const verifyIndex = env.timelineOps.indexOf("request.findMany:verify");
    expect(restoreIndex).toBeGreaterThan(-1);
    expect(verifyIndex).toBeGreaterThan(restoreIndex);

    // Final verification output table matches SLA matrix at T
    expect(summary.verifiedItems).toEqual([
      {
        reference: "REQ-000001",
        status: "ASSIGNED",
        slaState: "OVERDUE",
        resolvedLate: false,
        title: "[SEED] Overdue urgent chiller panel trip",
      },
      {
        reference: "REQ-000002",
        status: "TRIAGED",
        slaState: "DUE_NOW",
        resolvedLate: false,
        title: "[SEED] Due-now normal HVAC airflow check",
      },
      {
        reference: "REQ-000003",
        status: "ASSIGNED",
        slaState: "ON_TRACK",
        resolvedLate: false,
        title: "[SEED] On-track low plumbing valve inspect",
      },
      {
        reference: "REQ-000004",
        status: "CLOSED",
        slaState: "COMPLETED",
        resolvedLate: true,
        title: "[SEED] Closed late urgent dock network outage",
      },
      {
        reference: "REQ-000005",
        status: "RESOLVED",
        slaState: "COMPLETED",
        resolvedLate: false,
        title: "[SEED] Resolved awaiting closure bay sensor install",
      },
      {
        reference: "REQ-000006",
        status: "NEW",
        slaState: "ON_TRACK",
        resolvedLate: false,
        title: "[SEED] Replay demo intake inspection request",
      },
      {
        reference: "REQ-000007",
        status: "NEW",
        slaState: "ON_TRACK",
        resolvedLate: false,
        title: "[SEED] New low Biyagama generator maintenance",
      },
    ]);
    expect(logs.some((line) => line.includes("REQ-000001") && line.includes("OVERDUE"))).toBe(true);

    // Verify actor roles and sequential expectedVersion progression across ALL 7 fixtures
    expect(env.callLog.filter((c) => c.ref === "REQ-000001")).toEqual([
      {
        op: "createRequest:create",
        ref: "REQ-000001",
        actorId: "u-intake",
        clockIso: "2026-01-15T07:59:59.000Z",
      },
      {
        op: "transition:TRIAGED",
        ref: "REQ-000001",
        actorId: "u-intake",
        actorRole: "INTAKE",
        clockIso: "2026-01-15T08:10:00.000Z",
        expectedVersion: 1,
      },
      {
        op: "transition:ASSIGNED",
        ref: "REQ-000001",
        actorId: "u-coord",
        actorRole: "COORDINATOR",
        clockIso: "2026-01-15T08:20:00.000Z",
        expectedVersion: 2,
      },
      {
        op: "addProgressNote",
        ref: "REQ-000001",
        actorId: "u-tech1",
        clockIso: "2026-01-15T09:00:00.000Z",
        expectedVersion: 3,
      },
    ]);
    expect(env.callLog.filter((c) => c.ref === "REQ-000002")).toEqual([
      {
        op: "createRequest:create",
        ref: "REQ-000002",
        actorId: "u-intake",
        clockIso: "2026-01-14T12:00:00.000Z",
      },
      {
        op: "transition:TRIAGED",
        ref: "REQ-000002",
        actorId: "u-intake",
        actorRole: "INTAKE",
        clockIso: "2026-01-14T13:00:00.000Z",
        expectedVersion: 1,
      },
    ]);
    expect(env.callLog.filter((c) => c.ref === "REQ-000003")).toEqual([
      {
        op: "createRequest:create",
        ref: "REQ-000003",
        actorId: "u-intake",
        clockIso: "2026-01-12T12:00:01.000Z",
      },
      {
        op: "transition:TRIAGED",
        ref: "REQ-000003",
        actorId: "u-intake",
        actorRole: "INTAKE",
        clockIso: "2026-01-12T13:00:00.000Z",
        expectedVersion: 1,
      },
      {
        op: "transition:ASSIGNED",
        ref: "REQ-000003",
        actorId: "u-coord",
        actorRole: "COORDINATOR",
        clockIso: "2026-01-12T14:00:00.000Z",
        expectedVersion: 2,
      },
    ]);
    expect(env.callLog.filter((c) => c.ref === "REQ-000004")).toEqual([
      {
        op: "createRequest:create",
        ref: "REQ-000004",
        actorId: "u-intake",
        clockIso: "2026-01-14T06:00:00.000Z",
      },
      {
        op: "transition:TRIAGED",
        ref: "REQ-000004",
        actorId: "u-intake",
        actorRole: "INTAKE",
        clockIso: "2026-01-14T06:15:00.000Z",
        expectedVersion: 1,
      },
      {
        op: "transition:ASSIGNED",
        ref: "REQ-000004",
        actorId: "u-coord",
        actorRole: "COORDINATOR",
        clockIso: "2026-01-14T06:30:00.000Z",
        expectedVersion: 2,
      },
      {
        op: "addProgressNote",
        ref: "REQ-000004",
        actorId: "u-tech1",
        clockIso: "2026-01-14T08:00:00.000Z",
        expectedVersion: 3,
      },
      {
        op: "transition:RESOLVED",
        ref: "REQ-000004",
        actorId: "u-tech1",
        actorRole: "TECHNICIAN",
        clockIso: "2026-01-14T11:30:00.000Z",
        expectedVersion: 4,
      },
      {
        op: "transition:CLOSED",
        ref: "REQ-000004",
        actorId: "u-coord",
        actorRole: "COORDINATOR",
        clockIso: "2026-01-14T12:30:00.000Z",
        expectedVersion: 5,
      },
    ]);
    expect(env.callLog.filter((c) => c.ref === "REQ-000005")).toEqual([
      {
        op: "createRequest:create",
        ref: "REQ-000005",
        actorId: "u-intake",
        clockIso: "2026-01-13T10:00:00.000Z",
      },
      {
        op: "transition:TRIAGED",
        ref: "REQ-000005",
        actorId: "u-intake",
        actorRole: "INTAKE",
        clockIso: "2026-01-13T10:30:00.000Z",
        expectedVersion: 1,
      },
      {
        op: "transition:ASSIGNED",
        ref: "REQ-000005",
        actorId: "u-coord",
        actorRole: "COORDINATOR",
        clockIso: "2026-01-13T11:00:00.000Z",
        expectedVersion: 2,
      },
      {
        op: "transition:RESOLVED",
        ref: "REQ-000005",
        actorId: "u-tech2",
        actorRole: "TECHNICIAN",
        clockIso: "2026-01-14T09:00:00.000Z",
        expectedVersion: 3,
      },
    ]);
    expect(env.callLog.filter((c) => c.ref === "REQ-000006")).toEqual([
      {
        op: "createRequest:create",
        ref: "REQ-000006",
        actorId: "u-intake",
        clockIso: "2026-01-15T10:00:00.000Z",
      },
      {
        op: "createRequest:replay",
        ref: "REQ-000006",
        actorId: "u-intake",
        clockIso: STAGE_B_ANCHOR_TIME,
      },
    ]);
    expect(env.callLog.filter((c) => c.ref === "REQ-000007")).toEqual([
      {
        op: "createRequest:create",
        ref: "REQ-000007",
        actorId: "u-intake",
        clockIso: "2026-01-15T11:00:00.000Z",
      },
    ]);
  });

  it("handles assertExpectedReferences=true vs false cleanly and never rejects existing requests solely for differing references", async () => {
    // 1. Wrong newly-created reference fails clearly when assertExpectedReferences=true
    const strictEnv = createStageBMockEnv({ initialSeqStart: 10 });
    const strictLog = createSilentLogger();
    await expect(
      seedStageB(strictEnv.prisma, {
        ...strictEnv.services,
        assertExpectedReferences: true,
        logger: strictLog.logger,
      }),
    ).rejects.toThrow(/seed-stageb-01-overdue-tech1.*REQ-000001.*REQ-000010/i);
    // Clock still restored on failure, and final verification skipped
    expect(JSON.parse(strictEnv.settings.get(DEMO_CLOCK_SETTING_KEY)!)).toEqual({
      mode: "frozen",
      frozenAt: STAGE_B_ANCHOR_TIME,
    });
    expect(strictEnv.timelineOps).not.toContain("request.findMany:verify");

    // 2. assertExpectedReferences=false warns without failing and explains db:reset guarantee
    const lenientEnv = createStageBMockEnv({ initialSeqStart: 10 });
    const lenientLog = createSilentLogger();
    const lenientSummary = await seedStageB(lenientEnv.prisma, {
      ...lenientEnv.services,
      assertExpectedReferences: false,
      logger: lenientLog.logger,
    });
    expect(lenientSummary.requestsCreated).toBe(7);
    expect(lenientLog.warnings.length).toBeGreaterThanOrEqual(7);
    expect(lenientLog.warnings[0]).toContain("db:reset");

    // 3. Pre-existing requests with shifted references are NOT rejected even when assertExpectedReferences=true
    const reRunLog = createSilentLogger();
    const reRunSummary = await seedStageB(lenientEnv.prisma, {
      ...lenientEnv.services,
      assertExpectedReferences: true,
      logger: reRunLog.logger,
    });
    expect(reRunSummary.requestsCreated).toBe(0);
    expect(reRunSummary.requestsExisting).toBe(7);
  });

  it("fails final verification cleanly identifying the offending fixture on wrong status, SLA state, dueAt, resolvedAt, step timestamp, event timestamp, resolvedLate, missing, or duplicate rows", async () => {
    const baseCases: Array<{
      name: string;
      expectedFragment: RegExp;
      mutateFindMany: (
        rows: Array<{
          id: string;
          reference: string;
          clientRequestId: string;
          title: string;
          status: RequestStatus;
          assignedStaffId: string | null;
          version: number;
          createdAt: Date;
          dueAt: Date;
          triagedAt: Date | null;
          assignedAt: Date | null;
          resolvedAt: Date | null;
          closedAt: Date | null;
          events: Array<{
            id: number;
            type: RequestEventType;
            createdAt: Date;
          }>;
        }>,
      ) => typeof rows;
    }> = [
      {
        name: "wrong status",
        expectedFragment: /fixture=seed-stageb-02-duenow-triaged field=status expected=TRIAGED actual=NEW/,
        mutateFindMany: (rows) =>
          rows.map((r) =>
            r.clientRequestId === "seed-stageb-02-duenow-triaged"
              ? { ...r, status: "NEW" }
              : r,
          ),
      },
      {
        name: "wrong SLA state",
        expectedFragment: /fixture=seed-stageb-01-overdue-tech1 field=slaState expected=OVERDUE actual=ON_TRACK/,
        mutateFindMany: (rows) =>
          rows.map((r) =>
            r.clientRequestId === "seed-stageb-01-overdue-tech1"
              ? { ...r, dueAt: new Date("2026-01-16T00:00:00.000Z") }
              : r,
          ),
      },
      {
        name: "wrong dueAt",
        expectedFragment: /fixture=seed-stageb-02-duenow-triaged field=dueAt expected=2026-01-15T12:00:00\.000Z actual=2026-01-15T13:00:00\.000Z/,
        mutateFindMany: (rows) =>
          rows.map((r) =>
            r.clientRequestId === "seed-stageb-02-duenow-triaged"
              ? { ...r, dueAt: new Date("2026-01-15T13:00:00.000Z") }
              : r,
          ),
      },
      {
        name: "createdAt and dueAt both shifted equally",
        expectedFragment: /fixture=seed-stageb-02-duenow-triaged field=createdAt expected=2026-01-14T12:00:00\.000Z actual=2026-01-14T13:00:00\.000Z[\s\S]*fixture=seed-stageb-02-duenow-triaged field=dueAt expected=2026-01-15T12:00:00\.000Z actual=2026-01-15T13:00:00\.000Z/,
        mutateFindMany: (rows) =>
          rows.map((r) =>
            r.clientRequestId === "seed-stageb-02-duenow-triaged"
              ? {
                  ...r,
                  createdAt: new Date(r.createdAt.getTime() + 60 * 60 * 1000),
                  dueAt: new Date(r.dueAt.getTime() + 60 * 60 * 1000),
                }
              : r,
          ),
      },
      {
        name: "wrong resolvedAt",
        expectedFragment: /fixture=seed-stageb-05-resolved-awaiting-close field=resolvedAt expected=2026-01-14T09:00:00\.000Z actual=2026-01-14T09:05:00\.000Z/,
        mutateFindMany: (rows) =>
          rows.map((r) =>
            r.clientRequestId === "seed-stageb-05-resolved-awaiting-close"
              ? { ...r, resolvedAt: new Date("2026-01-14T09:05:00.000Z") }
              : r,
          ),
      },
      {
        name: "wrong step timestamp (triagedAt)",
        expectedFragment: /fixture=seed-stageb-03-ontrack-tech2 field=triagedAt expected=2026-01-12T13:00:00\.000Z actual=2026-01-12T13:10:00\.000Z/,
        mutateFindMany: (rows) =>
          rows.map((r) =>
            r.clientRequestId === "seed-stageb-03-ontrack-tech2"
              ? { ...r, triagedAt: new Date("2026-01-12T13:10:00.000Z") }
              : r,
          ),
      },
      {
        name: "wrong event timestamp",
        expectedFragment: /fixture=seed-stageb-01-overdue-tech1 field=events\[3\]\.createdAt expected=2026-01-15T09:00:00\.000Z actual=2026-01-15T09:01:00\.000Z/,
        mutateFindMany: (rows) =>
          rows.map((r) =>
            r.clientRequestId === "seed-stageb-01-overdue-tech1"
              ? {
                  ...r,
                  events: r.events.map((ev, idx) =>
                    idx === 3
                      ? { ...ev, createdAt: new Date("2026-01-15T09:01:00.000Z") }
                      : ev,
                  ),
                }
              : r,
          ),
      },
      {
        name: "wrong resolvedLate",
        expectedFragment: /fixture=seed-stageb-04-closed-late field=resolvedLate expected=true actual=false/,
        mutateFindMany: (rows) =>
          rows.map((r) =>
            r.clientRequestId === "seed-stageb-04-closed-late"
              ? { ...r, resolvedAt: new Date("2026-01-14T09:00:00.000Z") }
              : r,
          ),
      },
      {
        name: "missing fixture",
        expectedFragment: /fixture=seed-stageb-07-new-low field=count expected=1 actual=0/,
        mutateFindMany: (rows) =>
          rows.filter((r) => r.clientRequestId !== "seed-stageb-07-new-low"),
      },
      {
        name: "duplicate fixture",
        expectedFragment: /fixture=seed-stageb-03-ontrack-tech2 field=count expected=1 actual=2/,
        mutateFindMany: (rows) => {
          const target = rows.find(
            (r) => r.clientRequestId === "seed-stageb-03-ontrack-tech2",
          )!;
          return [...rows, { ...target, id: "req-dup" }];
        },
      },
    ];

    for (const c of baseCases) {
      const env = createStageBMockEnv();
      const { logger } = createSilentLogger();
      const baseImpl = env.findManyMock.getMockImplementation()!;
      env.findManyMock.mockImplementationOnce(async (args) =>
        c.mutateFindMany(await baseImpl(args)),
      );

      await expect(
        seedStageB(env.prisma, { ...env.services, logger }),
      ).rejects.toThrow(c.expectedFragment);
    }
  });

  it("is idempotent on second run and resumes partial runs without duplicating requests, events, or notes", async () => {
    const env = createStageBMockEnv();
    const { logger } = createSilentLogger();
    await seedStageB(env.prisma, { ...env.services, logger });

    // Second run skips all creates/transitions/notes
    env.callLog.length = 0;
    const seqBefore = env.getSequenceCount();
    const secondSummary = await seedStageB(env.prisma, { ...env.services, logger });
    expect(secondSummary.requestsCreated).toBe(0);
    expect(secondSummary.requestsExisting).toBe(7);
    expect(secondSummary.stepsApplied).toBe(0);
    expect(env.getSequenceCount()).toBe(seqBefore);
    expect(env.callLog).toEqual([
      {
        op: "createRequest:replay",
        ref: "REQ-000006",
        actorId: "u-intake",
        clockIso: STAGE_B_ANCHOR_TIME,
      },
    ]);

    // Partial resume: REQ-000001 at TRIAGED (v2), REQ-000004 at ASSIGNED after PROGRESS_NOTE (v4)
    const req1 = env.requests.get("u-intake:seed-stageb-01-overdue-tech1")!;
    req1.status = "TRIAGED";
    req1.assignedStaffId = null;
    req1.assignedAt = null;
    req1.version = 2;
    req1.events = req1.events.slice(0, 2);

    const req4 = env.requests.get("u-intake:seed-stageb-04-closed-late")!;
    req4.status = "ASSIGNED";
    req4.resolvedAt = null;
    req4.closedAt = null;
    req4.resolutionNotes = null;
    req4.version = 4;
    req4.events = req4.events.slice(0, 4);

    env.callLog.length = 0;
    const resumeSummary = await seedStageB(env.prisma, { ...env.services, logger });
    expect(resumeSummary.stepsApplied).toBe(4);
    expect(req1.events.map((e) => e.type)).toEqual([
      "CREATED",
      "TRIAGED",
      "ASSIGNED",
      "PROGRESS_NOTE",
    ]);
    expect(req4.events.map((e) => e.type)).toEqual([
      "CREATED",
      "TRIAGED",
      "ASSIGNED",
      "PROGRESS_NOTE",
      "RESOLVED",
      "CLOSED",
    ]);
  });

  it("includes docs/DEMO.md reset recovery instruction on resume mismatch and surfaces restore errors on both success and failure paths without swallowing", async () => {
    const env = createStageBMockEnv();
    const { logger } = createSilentLogger();
    await seedStageB(env.prisma, { ...env.services, logger });

    // Corrupt REQ-000001 assignee
    env.requests.get("u-intake:seed-stageb-01-overdue-tech1")!.assignedStaffId =
      "u-tech2";
    env.settings.set(DEMO_CLOCK_SETTING_KEY, JSON.stringify({ mode: "realtime" }));

    let caughtErr: Error | null = null;
    try {
      await seedStageB(env.prisma, { ...env.services, logger });
    } catch (err) {
      caughtErr = err as Error;
    }

    expect(caughtErr).toBeInstanceOf(Error);
    expect(caughtErr?.message).toContain("seed-stageb-01-overdue-tech1");
    expect(caughtErr?.message).toMatch(/changed or is in an inconsistent state/i);
    expect(caughtErr?.message).toContain("docs/DEMO.md");
    expect(caughtErr?.message).toContain(GUARDED_DB_RESET_COMMAND);
    expect(JSON.parse(env.settings.get(DEMO_CLOCK_SETTING_KEY)!)).toEqual({
      mode: "frozen",
      frozenAt: STAGE_B_ANCHOR_TIME,
    });
    expect(env.timelineOps.filter((op) => op === "request.findMany:verify")).toHaveLength(1);

    // 1. Seed steps succeed, but demo_clock restore fails -> AggregateError preserves exact original restore error + recovery instructions
    const restoreOnlyFailEnv = createStageBMockEnv();
    const originalRestoreErr = new Error("Clock write timeout");
    (restoreOnlyFailEnv.prisma.appSetting as { upsert: unknown }).upsert = vi.fn(
      async () => {
        throw originalRestoreErr;
      },
    );

    let restoreOnlyErr: AggregateError | null = null;
    try {
      await seedStageB(restoreOnlyFailEnv.prisma, {
        ...restoreOnlyFailEnv.services,
        logger,
      });
    } catch (err) {
      restoreOnlyErr = err as AggregateError;
    }
    expect(restoreOnlyErr).toBeInstanceOf(AggregateError);
    expect(restoreOnlyErr?.errors).toHaveLength(1);
    expect(restoreOnlyErr?.errors[0]).toBe(originalRestoreErr);
    expect(restoreOnlyErr?.message).toContain("Clock write timeout");
    expect(restoreOnlyErr?.message).toContain("npm run db:seed");
    expect(restoreOnlyErr?.message).toContain("demo clock bar");
    expect(restoreOnlyFailEnv.timelineOps).not.toContain("request.findMany:verify");

    // 2. Both a seed step AND clock restoration fail -> AggregateError exposes BOTH errors plus recovery instructions
    const bothFailEnv = createStageBMockEnv();
    (bothFailEnv.prisma.appSetting as { upsert: unknown }).upsert = vi.fn(
      async () => {
        throw new Error("Secondary clock write failure");
      },
    );

    let bothErr: AggregateError | null = null;
    try {
      await seedStageB(bothFailEnv.prisma, {
        ...bothFailEnv.services,
        logger,
        transitionRequestStatus: vi.fn(async () => {
          throw new Error("Original step outage");
        }),
      });
    } catch (err) {
      bothErr = err as AggregateError;
    }

    expect(bothErr).toBeInstanceOf(AggregateError);
    expect(bothErr?.errors).toHaveLength(2);
    expect((bothErr?.errors[0] as Error).message).toContain(
      "Original step outage",
    );
    expect((bothErr?.errors[1] as Error).message).toContain(
      "Secondary clock write failure",
    );
    expect(bothErr?.message).toContain("Original step outage");
    expect(bothErr?.message).toContain("Secondary clock write failure");
    expect(bothErr?.message).toContain("npm run db:seed");
    expect(bothErr?.message).toContain("demo clock bar");
  });

  it("rejects broken replay contract and enforces dev/test DB separation guards ahead of access", async () => {
    const env = createStageBMockEnv();
    const { logger } = createSilentLogger();
    await expect(
      seedStageB(env.prisma, {
        ...env.services,
        logger,
        createRequest: vi.fn(async (db, clock, actorId, input) => {
          const real = await env.services.createRequest(db, clock, actorId, input);
          if (real.replayed) {
            return {
              request: {
                ...real.request,
                events: [
                  ...real.request.events,
                  {
                    ...real.request.events[0],
                    id: 99,
                    type: "CREATED" as RequestEventType,
                  },
                ],
              },
              replayed: false,
            };
          }
          return real;
        }),
      }),
    ).rejects.toThrow(/Stage B replay verification failed/i);

    expect(() =>
      guardDevSeedEnvironment({
        processEnv: { DB_ENV: "test" },
      }),
    ).toThrow(/DB_ENV/i);

    expect(() =>
      guardDevResetEnvironment(["--confirm-dev-reset"], {
        processEnv: { DB_ENV: "test", ALLOW_DESTRUCTIVE_DB: "true" },
      }),
    ).toThrow(/DB_ENV/i);
  });
});
