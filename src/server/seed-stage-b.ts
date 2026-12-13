import type {
  PrismaClient,
  RequestEventType,
  RequestPriority,
  RequestStatus,
  Role,
} from "../generated/prisma/client";
import { DEMO_CLOCK_SETTING_KEY, FixedClock } from "./clock";
import type { RequestCategory } from "./domain/request-categories";
import {
  calculateDueAt,
  getSlaState,
  isResolvedLate,
  type SlaState,
} from "./domain/sla";
import { STAGE_A_DEMO_CLOCK, STAGE_A_FROZEN_AT } from "./seed-stage-a";
import {
  addProgressNote,
  createRequest,
  transitionRequestStatus,
  type RequestDto,
} from "./services/request.service";

export const STAGE_B_ANCHOR_TIME = STAGE_A_FROZEN_AT;
export const STAGE_B_TITLE_PREFIX = "[SEED]";
export const STAGE_B_REPLAY_CLIENT_REQUEST_ID = "demo-replay-req-0001";
export const GUARDED_DB_RESET_COMMAND =
  '$env:ALLOW_DESTRUCTIVE_DB="true"; $env:DEMO_MODE="true"; npm run db:reset -- --confirm-dev-reset';

export type StageBAssigneeKey = "tech1" | "tech2";

export type StageBStepDefinition =
  | {
      kind: "TRIAGED";
      at: string;
    }
  | {
      kind: "ASSIGNED";
      at: string;
      assigneeKey: StageBAssigneeKey;
    }
  | {
      kind: "PROGRESS_NOTE";
      at: string;
      assigneeKey: StageBAssigneeKey;
      note: string;
    }
  | {
      kind: "RESOLVED";
      at: string;
      assigneeKey: StageBAssigneeKey;
      resolutionNotes: string;
    }
  | {
      kind: "CLOSED";
      at: string;
    };

export interface StageBRequestFixture {
  expectedReferenceAfterReset: string;
  clientRequestId: string;
  customerEmail: string;
  locationLabel: string;
  category: RequestCategory;
  priority: RequestPriority;
  title: string;
  description: string;
  createdAt: string;
  steps: readonly StageBStepDefinition[];
}

export const STAGE_B_FIXTURES: readonly StageBRequestFixture[] = [
  {
    expectedReferenceAfterReset: "REQ-000001",
    clientRequestId: "seed-stageb-01-overdue-tech1",
    customerEmail: "operations@serendib-textiles.example",
    locationLabel: "Colombo Head Office",
    category: "ELECTRICAL",
    priority: "URGENT",
    title: "[SEED] Overdue urgent chiller panel trip",
    description:
      "Main chiller distribution breaker tripped during morning shift.",
    createdAt: "2026-01-15T07:59:59.000Z", // dueAt = 2026-01-15T11:59:59.000Z (T - 1 s) -> OVERDUE
    steps: [
      { kind: "TRIAGED", at: "2026-01-15T08:10:00.000Z" },
      {
        kind: "ASSIGNED",
        at: "2026-01-15T08:20:00.000Z",
        assigneeKey: "tech1",
      },
      {
        kind: "PROGRESS_NOTE",
        at: "2026-01-15T09:00:00.000Z",
        assigneeKey: "tech1",
        note: "Isolated phase-B relay fault; awaiting replacement contactor.",
      },
    ],
  },
  {
    expectedReferenceAfterReset: "REQ-000002",
    clientRequestId: "seed-stageb-02-duenow-triaged",
    customerEmail: "operations@serendib-textiles.example",
    locationLabel: "Biyagama Plant",
    category: "HVAC",
    priority: "NORMAL",
    title: "[SEED] Due-now normal HVAC airflow check",
    description:
      "Dyeing floor return-air duct static pressure is above threshold.",
    createdAt: "2026-01-14T12:00:00.000Z", // dueAt = 2026-01-15T12:00:00.000Z (T exact) -> DUE_NOW
    steps: [{ kind: "TRIAGED", at: "2026-01-14T13:00:00.000Z" }],
  },
  {
    expectedReferenceAfterReset: "REQ-000003",
    clientRequestId: "seed-stageb-03-ontrack-tech2",
    customerEmail: "dispatch@ceylon-cold.example",
    locationLabel: "Peliyagoda Hub",
    category: "PLUMBING",
    priority: "LOW",
    title: "[SEED] On-track low plumbing valve inspect",
    description:
      "Minor weeping observed on secondary condenser drain shutoff valve.",
    createdAt: "2026-01-12T12:00:01.000Z", // dueAt = 2026-01-15T12:00:01.000Z (T + 1 s) -> ON_TRACK
    steps: [
      { kind: "TRIAGED", at: "2026-01-12T13:00:00.000Z" },
      {
        kind: "ASSIGNED",
        at: "2026-01-12T14:00:00.000Z",
        assigneeKey: "tech2",
      },
    ],
  },
  {
    expectedReferenceAfterReset: "REQ-000004",
    clientRequestId: "seed-stageb-04-closed-late",
    customerEmail: "service@lankaharbor.example",
    locationLabel: "Galle Dockyard",
    category: "NETWORK",
    priority: "URGENT",
    title: "[SEED] Closed late urgent dock network outage",
    description:
      "Berth telemetry switch offline after crane power transfer test.",
    createdAt: "2026-01-14T06:00:00.000Z", // dueAt = 2026-01-14T10:00:00.000Z -> COMPLETED, resolvedLate=true
    steps: [
      { kind: "TRIAGED", at: "2026-01-14T06:15:00.000Z" },
      {
        kind: "ASSIGNED",
        at: "2026-01-14T06:30:00.000Z",
        assigneeKey: "tech1",
      },
      {
        kind: "PROGRESS_NOTE",
        at: "2026-01-14T08:00:00.000Z",
        assigneeKey: "tech1",
        note: "Replaced corroded SFP uplink module on berth cabinet.",
      },
      {
        kind: "RESOLVED",
        at: "2026-01-14T11:30:00.000Z", // resolvedAt > dueAt -> resolvedLate = true
        assigneeKey: "tech1",
        resolutionNotes:
          "Verified stable telemetry link after replacing SFP transceiver.",
      },
      { kind: "CLOSED", at: "2026-01-14T12:30:00.000Z" },
    ],
  },
  {
    expectedReferenceAfterReset: "REQ-000005",
    clientRequestId: "seed-stageb-05-resolved-awaiting-close",
    customerEmail: "dispatch@ceylon-cold.example",
    locationLabel: "Peliyagoda Hub",
    category: "INSTALLATION",
    priority: "NORMAL",
    title: "[SEED] Resolved awaiting closure bay sensor install",
    description:
      "Install calibrated temperature probe in cold room loading bay 4.",
    createdAt: "2026-01-13T10:00:00.000Z", // dueAt = 2026-01-14T10:00:00.000Z -> COMPLETED, resolvedLate=false
    steps: [
      { kind: "TRIAGED", at: "2026-01-13T10:30:00.000Z" },
      {
        kind: "ASSIGNED",
        at: "2026-01-13T11:00:00.000Z",
        assigneeKey: "tech2",
      },
      {
        kind: "RESOLVED",
        at: "2026-01-14T09:00:00.000Z", // resolvedAt <= dueAt -> resolvedLate = false
        assigneeKey: "tech2",
        resolutionNotes:
          "Mounted and calibrated cold-bay sensor; logs confirmed in BMS.",
      },
    ],
  },
  {
    expectedReferenceAfterReset: "REQ-000006",
    clientRequestId: STAGE_B_REPLAY_CLIENT_REQUEST_ID,
    customerEmail: "operations@serendib-textiles.example",
    locationLabel: "Colombo Head Office",
    category: "GENERAL",
    priority: "NORMAL",
    title: "[SEED] Replay demo intake inspection request",
    description:
      "Baseline intake request created with fixed clientRequestId for idempotency replay demonstration.",
    createdAt: "2026-01-15T10:00:00.000Z", // dueAt = 2026-01-16T10:00:00.000Z -> ON_TRACK
    steps: [],
  },
  {
    expectedReferenceAfterReset: "REQ-000007",
    clientRequestId: "seed-stageb-07-new-low",
    customerEmail: "operations@serendib-textiles.example",
    locationLabel: "Biyagama Plant",
    category: "GENERAL",
    priority: "LOW",
    title: "[SEED] New low Biyagama generator maintenance",
    description:
      "Schedule routine acoustic enclosure latch inspection on standby generator.",
    createdAt: "2026-01-15T11:00:00.000Z", // dueAt = 2026-01-18T11:00:00.000Z -> ON_TRACK
    steps: [],
  },
];

export interface StageBActors {
  intake: { id: string; role: Role };
  coordinator: { id: string; role: Role };
  tech1: { id: string; role: Role };
  tech2: { id: string; role: Role };
}

export interface PersistedEventSnapshot {
  type: RequestEventType;
  actorId: string;
  note: string | null;
}

export interface PersistedRequestResumeState {
  id: string;
  reference: string;
  customerId: string;
  locationId: string;
  category: string;
  title: string;
  description: string;
  priority: RequestPriority;
  status: RequestStatus;
  version: number;
  assignedStaffId: string | null;
  resolutionNotes: string | null;
  events: PersistedEventSnapshot[];
}

export interface ExpectedPrefixSnapshot {
  stepCount: number;
  status: RequestStatus;
  version: number;
  assignedStaffId: string | null;
  resolutionNotes: string | null;
  events: PersistedEventSnapshot[];
}

export interface ExpectedFinalOutcome {
  status: RequestStatus;
  assignedStaffId: string | null;
  version: number;
  createdAt: Date;
  dueAt: Date;
  triagedAt: Date | null;
  assignedAt: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  events: Array<{ type: RequestEventType; createdAt: Date }>;
  resolvedLate: boolean;
  slaState: SlaState;
}

/**
 * Computes exact expected state snapshots after executing prefixes `0 .. fixture.steps.length`.
 */
export function buildExpectedPrefixSnapshots(
  fixture: StageBRequestFixture,
  actors: StageBActors,
): ExpectedPrefixSnapshot[] {
  const initialEvents: PersistedEventSnapshot[] = [
    { type: "CREATED", actorId: actors.intake.id, note: null },
  ];

  const snapshots: ExpectedPrefixSnapshot[] = [
    {
      stepCount: 0,
      status: "NEW",
      version: 1,
      assignedStaffId: null,
      resolutionNotes: null,
      events: [...initialEvents],
    },
  ];

  let status: RequestStatus = "NEW";
  let version = 1;
  let assignedStaffId: string | null = null;
  let resolutionNotes: string | null = null;
  const events: PersistedEventSnapshot[] = [...initialEvents];

  for (let i = 0; i < fixture.steps.length; i += 1) {
    const step = fixture.steps[i];
    version += 1;

    if (step.kind === "TRIAGED") {
      status = "TRIAGED";
      events.push({ type: "TRIAGED", actorId: actors.intake.id, note: null });
    } else if (step.kind === "ASSIGNED") {
      status = "ASSIGNED";
      assignedStaffId = actors[step.assigneeKey].id;
      events.push({
        type: "ASSIGNED",
        actorId: actors.coordinator.id,
        note: null,
      });
    } else if (step.kind === "PROGRESS_NOTE") {
      events.push({
        type: "PROGRESS_NOTE",
        actorId: actors[step.assigneeKey].id,
        note: step.note,
      });
    } else if (step.kind === "RESOLVED") {
      status = "RESOLVED";
      resolutionNotes = step.resolutionNotes;
      events.push({
        type: "RESOLVED",
        actorId: actors[step.assigneeKey].id,
        note: step.resolutionNotes,
      });
    } else {
      status = "CLOSED";
      events.push({
        type: "CLOSED",
        actorId: actors.coordinator.id,
        note: null,
      });
    }

    snapshots.push({
      stepCount: i + 1,
      status,
      version,
      assignedStaffId,
      resolutionNotes,
      events: events.map((e) => ({ ...e })),
    });
  }

  return snapshots;
}

/**
 * Computes the expected final state of a Stage B fixture evaluated at anchor time `T`.
 */
export function computeExpectedFinalOutcome(
  fixture: StageBRequestFixture,
  actors: StageBActors,
  anchorNow: Date = new Date(STAGE_B_ANCHOR_TIME),
): ExpectedFinalOutcome {
  const createdAt = new Date(fixture.createdAt);
  let status: RequestStatus = "NEW";
  let assignedStaffId: string | null = null;
  let triagedAt: Date | null = null;
  let assignedAt: Date | null = null;
  let resolvedAt: Date | null = null;
  let closedAt: Date | null = null;
  const events: Array<{ type: RequestEventType; createdAt: Date }> = [
    { type: "CREATED", createdAt },
  ];

  for (const step of fixture.steps) {
    const stepAt = new Date(step.at);
    events.push({ type: step.kind, createdAt: stepAt });

    if (step.kind === "TRIAGED") {
      status = "TRIAGED";
      triagedAt = stepAt;
    } else if (step.kind === "ASSIGNED") {
      status = "ASSIGNED";
      assignedStaffId = actors[step.assigneeKey].id;
      assignedAt = stepAt;
    } else if (step.kind === "RESOLVED") {
      status = "RESOLVED";
      resolvedAt = stepAt;
    } else if (step.kind === "CLOSED") {
      status = "CLOSED";
      closedAt = stepAt;
    }
  }

  const dueAt = calculateDueAt(createdAt, fixture.priority);
  return {
    status,
    assignedStaffId,
    version: 1 + fixture.steps.length,
    createdAt,
    dueAt,
    triagedAt,
    assignedAt,
    resolvedAt,
    closedAt,
    events,
    resolvedLate: isResolvedLate(resolvedAt, dueAt),
    slaState: getSlaState({ status, dueAt, resolvedAt }, anchorNow),
  };
}

/**
 * Validates that an existing request strictly matches immutable fixture attributes
 * and one exact ordered prefix `0 .. N` of lifecycle status, assignee, version,
 * resolution notes, and event chain. Stops with a descriptive error pointing to
 * the exact guarded `db:reset` recovery command in `docs/DEMO.md` otherwise.
 */
export function resolveResumeStepIndex(
  existing: PersistedRequestResumeState,
  fixture: StageBRequestFixture,
  expectedCustomerId: string,
  expectedLocationId: string,
  actors: StageBActors,
): number {
  const recoveryHint = `To recover a clean demo baseline, run the guarded reset command documented in docs/DEMO.md: ${GUARDED_DB_RESET_COMMAND}`;

  const coreMismatches: string[] = [];
  if (existing.customerId !== expectedCustomerId) {
    coreMismatches.push("customerId");
  }
  if (existing.locationId !== expectedLocationId) {
    coreMismatches.push("locationId");
  }
  if (existing.category !== fixture.category) {
    coreMismatches.push("category");
  }
  if (existing.title !== fixture.title) {
    coreMismatches.push("title");
  }
  if (existing.description !== fixture.description) {
    coreMismatches.push("description");
  }
  if (existing.priority !== fixture.priority) {
    coreMismatches.push("priority");
  }

  if (coreMismatches.length > 0) {
    throw new Error(
      `Stage B resume aborted for fixture "${fixture.clientRequestId}" (${existing.reference}): seeded request was modified externally and is inconsistent with fixture fields [${coreMismatches.join(", ")}]. ${recoveryHint}`,
    );
  }

  const snapshots = buildExpectedPrefixSnapshots(fixture, actors);

  for (const snap of snapshots) {
    if (
      existing.status !== snap.status ||
      existing.version !== snap.version ||
      existing.assignedStaffId !== snap.assignedStaffId ||
      (existing.resolutionNotes ?? null) !== (snap.resolutionNotes ?? null) ||
      existing.events.length !== snap.events.length
    ) {
      continue;
    }

    const eventsMatch = snap.events.every((expectedEvent, idx) => {
      const actualEvent = existing.events[idx];
      return (
        actualEvent.type === expectedEvent.type &&
        actualEvent.actorId === expectedEvent.actorId &&
        (actualEvent.note ?? null) === (expectedEvent.note ?? null)
      );
    });

    if (eventsMatch) {
      return snap.stepCount;
    }
  }

  const actualEventsDesc = existing.events.map((e) => e.type).join(",");
  throw new Error(
    `Stage B resume aborted for fixture "${fixture.clientRequestId}" (${existing.reference}): seeded request was changed or is in an inconsistent state (status=${existing.status}, version=${existing.version}, assignedStaffId=${existing.assignedStaffId ?? "null"}, events=[${actualEventsDesc}]). ${recoveryHint}`,
  );
}

export interface SeedStageBLogger {
  log(message: string): void;
  warn(message: string): void;
}

export interface SeedStageBOptions {
  assertExpectedReferences?: boolean;
  logger?: SeedStageBLogger;
  createRequest?: typeof createRequest;
  transitionRequestStatus?: typeof transitionRequestStatus;
  addProgressNote?: typeof addProgressNote;
}

export interface StageBVerifiedItem {
  reference: string;
  status: RequestStatus;
  slaState: SlaState;
  resolvedLate: boolean;
  title: string;
}

export interface StageBSeedSummary {
  requestsCreated: number;
  requestsExisting: number;
  stepsApplied: number;
  replayVerified: boolean;
  replayReference: string;
  demoClockFrozenAt: string;
  verifiedItems: StageBVerifiedItem[];
}

async function resolveStageBActors(prisma: PrismaClient): Promise<StageBActors> {
  async function loadRequiredUser(
    email: string,
    expectedRole: Role,
  ): Promise<{ id: string; role: Role }> {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, role: true, isActive: true },
    });

    if (!user || !user.isActive || user.role !== expectedRole) {
      throw new Error(
        `Stage B seed failed: required active ${expectedRole} Stage A user was not found or is inactive.`,
      );
    }

    return { id: user.id, role: user.role };
  }

  const [intake, coordinator, tech1, tech2] = await Promise.all([
    loadRequiredUser("intake@service-demo.example", "INTAKE"),
    loadRequiredUser("coordinator@service-demo.example", "COORDINATOR"),
    loadRequiredUser("technician1@service-demo.example", "TECHNICIAN"),
    loadRequiredUser("technician2@service-demo.example", "TECHNICIAN"),
  ]);

  return { intake, coordinator, tech1, tech2 };
}

async function resolveCustomerLocationMap(
  prisma: PrismaClient,
): Promise<Map<string, { customerId: string; locationIds: Map<string, string> }>> {
  const uniqueEmails = Array.from(
    new Set(STAGE_B_FIXTURES.map((f) => f.customerEmail.trim().toLowerCase())),
  );
  const map = new Map<
    string,
    { customerId: string; locationIds: Map<string, string> }
  >();

  for (const emailNormalized of uniqueEmails) {
    const customer = await prisma.customer.findFirst({
      where: { emailNormalized },
      select: {
        id: true,
        status: true,
        locations: {
          select: { id: true, label: true },
        },
      },
    });

    if (!customer || customer.status !== "ACTIVE") {
      throw new Error(
        `Stage B seed failed: required active Stage A customer "${emailNormalized}" was not found. To recover a clean baseline, run the guarded reset command documented in docs/DEMO.md: ${GUARDED_DB_RESET_COMMAND}`,
      );
    }

    const locationIds = new Map<string, string>();
    for (const loc of customer.locations) {
      locationIds.set(loc.label.trim(), loc.id);
    }
    map.set(emailNormalized, { customerId: customer.id, locationIds });
  }

  return map;
}

async function restoreDemoClockToAnchor(prisma: PrismaClient): Promise<void> {
  const serialized = JSON.stringify(STAGE_A_DEMO_CLOCK);
  await prisma.appSetting.upsert({
    where: { key: DEMO_CLOCK_SETTING_KEY },
    create: {
      key: DEMO_CLOCK_SETTING_KEY,
      value: serialized,
    },
    update: {
      value: serialized,
    },
  });
}

interface VerificationMismatch {
  fixture: string;
  field: string;
  expected: string;
  actual: string;
}

function toIsoOrNull(value: Date | null): string {
  return value ? value.toISOString() : "null";
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function verifyStageBFinalState(
  prisma: PrismaClient,
  actors: StageBActors,
  logger: SeedStageBLogger,
): Promise<StageBVerifiedItem[]> {
  const evalNow = await new FixedClock(STAGE_B_ANCHOR_TIME).now();
  const targetClientRequestIds = STAGE_B_FIXTURES.map(
    (f) => f.clientRequestId,
  );

  const persistedRows = await prisma.request.findMany({
    where: {
      createdById: actors.intake.id,
      clientRequestId: { in: targetClientRequestIds },
    },
    orderBy: [{ reference: "asc" }],
    select: {
      id: true,
      reference: true,
      clientRequestId: true,
      title: true,
      status: true,
      assignedStaffId: true,
      version: true,
      createdAt: true,
      dueAt: true,
      triagedAt: true,
      assignedAt: true,
      resolvedAt: true,
      closedAt: true,
      events: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          type: true,
          createdAt: true,
        },
      },
    },
  });

  const rowsByKey = new Map<string, typeof persistedRows>();
  for (const row of persistedRows) {
    const group = rowsByKey.get(row.clientRequestId) ?? [];
    group.push(row);
    rowsByKey.set(row.clientRequestId, group);
  }

  const mismatches: VerificationMismatch[] = [];
  const verifiedItems: StageBVerifiedItem[] = [];

  for (const fixture of STAGE_B_FIXTURES) {
    const matches = rowsByKey.get(fixture.clientRequestId) ?? [];
    if (matches.length !== 1) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "count",
        expected: "1",
        actual: String(matches.length),
      });
      continue;
    }

    const row = matches[0];
    const expected = computeExpectedFinalOutcome(fixture, actors, evalNow);

    if (!row.title.startsWith(STAGE_B_TITLE_PREFIX)) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "title",
        expected: `starts with "${STAGE_B_TITLE_PREFIX}"`,
        actual: row.title,
      });
    }

    if (row.status !== expected.status) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "status",
        expected: expected.status,
        actual: row.status,
      });
    }

    if ((row.assignedStaffId ?? null) !== expected.assignedStaffId) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "assignedStaffId",
        expected: expected.assignedStaffId ?? "null",
        actual: row.assignedStaffId ?? "null",
      });
    }

    if (row.version !== expected.version) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "version",
        expected: String(expected.version),
        actual: String(row.version),
      });
    }

    if (toIsoOrNull(row.createdAt) !== expected.createdAt.toISOString()) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "createdAt",
        expected: expected.createdAt.toISOString(),
        actual: toIsoOrNull(row.createdAt),
      });
    }

    const expectedDueAt = calculateDueAt(expected.createdAt, fixture.priority);
    if (toIsoOrNull(row.dueAt) !== expectedDueAt.toISOString()) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "dueAt",
        expected: expectedDueAt.toISOString(),
        actual: toIsoOrNull(row.dueAt),
      });
    }

    const timestampChecks: Array<{
      field: "triagedAt" | "assignedAt" | "resolvedAt" | "closedAt";
      actual: Date | null;
      expected: Date | null;
    }> = [
      { field: "triagedAt", actual: row.triagedAt, expected: expected.triagedAt },
      { field: "assignedAt", actual: row.assignedAt, expected: expected.assignedAt },
      { field: "resolvedAt", actual: row.resolvedAt, expected: expected.resolvedAt },
      { field: "closedAt", actual: row.closedAt, expected: expected.closedAt },
    ];

    for (const check of timestampChecks) {
      if (toIsoOrNull(check.actual) !== toIsoOrNull(check.expected)) {
        mismatches.push({
          fixture: fixture.clientRequestId,
          field: check.field,
          expected: toIsoOrNull(check.expected),
          actual: toIsoOrNull(check.actual),
        });
      }
    }

    if (row.events.length !== expected.events.length) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "events.length",
        expected: String(expected.events.length),
        actual: String(row.events.length),
      });
    }

    const comparableEventCount = Math.min(
      row.events.length,
      expected.events.length,
    );
    for (let idx = 0; idx < comparableEventCount; idx += 1) {
      const actualEvent = row.events[idx];
      const expectedEvent = expected.events[idx];
      if (actualEvent.type !== expectedEvent.type) {
        mismatches.push({
          fixture: fixture.clientRequestId,
          field: `events[${idx}].type`,
          expected: expectedEvent.type,
          actual: actualEvent.type,
        });
      }
      if (
        toIsoOrNull(actualEvent.createdAt) !==
        expectedEvent.createdAt.toISOString()
      ) {
        mismatches.push({
          fixture: fixture.clientRequestId,
          field: `events[${idx}].createdAt`,
          expected: expectedEvent.createdAt.toISOString(),
          actual: toIsoOrNull(actualEvent.createdAt),
        });
      }
    }

    const actualResolvedLate = isResolvedLate(row.resolvedAt, row.dueAt);
    if (actualResolvedLate !== expected.resolvedLate) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "resolvedLate",
        expected: String(expected.resolvedLate),
        actual: String(actualResolvedLate),
      });
    }

    const actualSlaState = getSlaState(
      { status: row.status, dueAt: row.dueAt, resolvedAt: row.resolvedAt },
      evalNow,
    );
    if (actualSlaState !== expected.slaState) {
      mismatches.push({
        fixture: fixture.clientRequestId,
        field: "slaState",
        expected: expected.slaState,
        actual: actualSlaState,
      });
    }

    verifiedItems.push({
      reference: row.reference,
      status: row.status,
      slaState: actualSlaState,
      resolvedLate: actualResolvedLate,
      title: row.title,
    });
  }

  logger.log(
    `Stage B verification summary (clock=FixedClock@${STAGE_B_ANCHOR_TIME}):`,
  );
  logger.log("Reference   | Status   | SLA State | Title");
  for (const item of verifiedItems) {
    logger.log(
      `${item.reference}  | ${item.status.padEnd(8, " ")} | ${item.slaState.padEnd(9, " ")} | ${item.title}`,
    );
  }

  if (mismatches.length > 0) {
    const lines = mismatches.map(
      (m) =>
        `- fixture=${m.fixture} field=${m.field} expected=${m.expected} actual=${m.actual}`,
    );
    throw new Error(
      `Stage B final verification failed with ${mismatches.length} mismatch(es):\n${lines.join("\n")}`,
    );
  }

  return verifiedItems;
}

/**
 * Seeds deterministic Stage B service requests using unchanged production services
 * and explicit `FixedClock` instances per step.
 * Restores `demo_clock` to frozen `T` inside `finally`, then runs final verification
 * strictly using `FixedClock(T)` after clock restoration succeeds.
 */
export async function seedStageB(
  prisma: PrismaClient,
  options: SeedStageBOptions = {},
): Promise<StageBSeedSummary> {
  const assertExpectedReferences = options.assertExpectedReferences ?? false;
  const logger = options.logger ?? console;
  const runCreateRequest = options.createRequest ?? createRequest;
  const runTransitionStatus =
    options.transitionRequestStatus ?? transitionRequestStatus;
  const runAddProgressNote = options.addProgressNote ?? addProgressNote;

  let primaryError: unknown = null;
  let clockRestoreError: unknown = null;
  let actors!: StageBActors;
  let requestsCreated = 0;
  let requestsExisting = 0;
  let stepsApplied = 0;
  let replayVerified = false;
  let replayReference = "";

  try {
    actors = await resolveStageBActors(prisma);
    const customerMap = await resolveCustomerLocationMap(prisma);

    for (const fixture of STAGE_B_FIXTURES) {
      const custEntry = customerMap.get(
        fixture.customerEmail.trim().toLowerCase(),
      );
      const locationId = custEntry?.locationIds.get(
        fixture.locationLabel.trim(),
      );
      if (!custEntry || !locationId) {
        throw new Error(
          `Stage B seed failed: missing Stage A location "${fixture.locationLabel}" for "${fixture.customerEmail}".`,
        );
      }

      const existing = await prisma.request.findUnique({
        where: {
          createdById_clientRequestId: {
            createdById: actors.intake.id,
            clientRequestId: fixture.clientRequestId,
          },
        },
        select: {
          id: true,
          reference: true,
          customerId: true,
          locationId: true,
          category: true,
          title: true,
          description: true,
          priority: true,
          status: true,
          version: true,
          assignedStaffId: true,
          resolutionNotes: true,
          events: {
            orderBy: { id: "asc" },
            select: {
              type: true,
              actorId: true,
              note: true,
            },
          },
        },
      });

      const createInput = {
        clientRequestId: fixture.clientRequestId,
        customerId: custEntry.customerId,
        locationId,
        category: fixture.category,
        title: fixture.title,
        description: fixture.description,
        priority: fixture.priority,
      };

      let requestId: string;
      let requestReference: string;
      let currentVersion: number;
      let startStepIndex: number;

      if (!existing) {
        const created = await runCreateRequest(
          prisma,
          new FixedClock(fixture.createdAt),
          actors.intake.id,
          createInput,
        );
        requestId = created.request.id;
        requestReference = created.request.reference;
        currentVersion = created.request.version;
        startStepIndex = 0;
        requestsCreated += 1;

        if (requestReference !== fixture.expectedReferenceAfterReset) {
          if (assertExpectedReferences) {
            throw new Error(
              `Stage B reference check failed for newly created fixture "${fixture.clientRequestId}": expected "${fixture.expectedReferenceAfterReset}", got "${requestReference}".`,
            );
          }
          logger.warn(
            `[Stage B] Reference mismatch for "${fixture.clientRequestId}": expected "${fixture.expectedReferenceAfterReset}", got "${requestReference}". Deterministic references are guaranteed only after running db:reset.`,
          );
        }
      } else {
        startStepIndex = resolveResumeStepIndex(
          existing,
          fixture,
          custEntry.customerId,
          locationId,
          actors,
        );
        requestId = existing.id;
        requestReference = existing.reference;
        currentVersion = existing.version;
        requestsExisting += 1;

        if (
          !assertExpectedReferences &&
          requestReference !== fixture.expectedReferenceAfterReset
        ) {
          logger.warn(
            `[Stage B] Existing fixture "${fixture.clientRequestId}" uses reference "${requestReference}" (reset baseline is "${fixture.expectedReferenceAfterReset}"). Deterministic references are guaranteed only after running db:reset.`,
          );
        }
      }

      for (let i = startStepIndex; i < fixture.steps.length; i += 1) {
        const step = fixture.steps[i];
        const stepClock = new FixedClock(step.at);
        let updated: RequestDto;

        if (step.kind === "TRIAGED") {
          updated = await runTransitionStatus(
            prisma,
            stepClock,
            requestId,
            actors.intake,
            {
              status: "TRIAGED",
              expectedVersion: currentVersion,
            },
          );
        } else if (step.kind === "ASSIGNED") {
          updated = await runTransitionStatus(
            prisma,
            stepClock,
            requestId,
            actors.coordinator,
            {
              status: "ASSIGNED",
              assignedStaffId: actors[step.assigneeKey].id,
              expectedVersion: currentVersion,
            },
          );
        } else if (step.kind === "PROGRESS_NOTE") {
          updated = await runAddProgressNote(
            prisma,
            stepClock,
            requestId,
            actors[step.assigneeKey].id,
            {
              note: step.note,
              expectedVersion: currentVersion,
            },
          );
        } else if (step.kind === "RESOLVED") {
          updated = await runTransitionStatus(
            prisma,
            stepClock,
            requestId,
            actors[step.assigneeKey],
            {
              status: "RESOLVED",
              resolutionNotes: step.resolutionNotes,
              expectedVersion: currentVersion,
            },
          );
        } else {
          updated = await runTransitionStatus(
            prisma,
            stepClock,
            requestId,
            actors.coordinator,
            {
              status: "CLOSED",
              expectedVersion: currentVersion,
            },
          );
        }

        currentVersion = updated.version;
        stepsApplied += 1;
      }

      if (fixture.clientRequestId === STAGE_B_REPLAY_CLIENT_REQUEST_ID) {
        const replay = await runCreateRequest(
          prisma,
          new FixedClock(STAGE_B_ANCHOR_TIME),
          actors.intake.id,
          createInput,
        );
        const createdEventCount = replay.request.events.filter(
          (e) => e.type === "CREATED",
        ).length;

        if (
          !replay.replayed ||
          replay.request.id !== requestId ||
          replay.request.reference !== requestReference ||
          replay.request.version !== currentVersion ||
          createdEventCount !== 1
        ) {
          throw new Error(
            `Stage B replay verification failed for "${STAGE_B_REPLAY_CLIENT_REQUEST_ID}": replayed=${replay.replayed}, idMatch=${replay.request.id === requestId}, ref=${replay.request.reference}, createdEvents=${createdEventCount}.`,
          );
        }

        replayVerified = true;
        replayReference = replay.request.reference;
      }
    }
  } catch (err) {
    primaryError = err;
  } finally {
    try {
      await restoreDemoClockToAnchor(prisma);
    } catch (clockErr) {
      clockRestoreError = clockErr;
    }
  }

  const clockRecoveryHint = `Run "npm run db:seed" again, or set the clock to "${STAGE_B_ANCHOR_TIME}" from the demo clock bar.`;

  if (primaryError && clockRestoreError) {
    throw new AggregateError(
      [primaryError, clockRestoreError],
      `Stage B seed failed AND restoring demo_clock to frozen ${STAGE_B_ANCHOR_TIME} failed. ${clockRecoveryHint} Original error: ${formatErrorMessage(primaryError)}; Restore error: ${formatErrorMessage(clockRestoreError)}`,
    );
  }

  if (primaryError) {
    throw primaryError;
  }

  if (clockRestoreError) {
    throw new AggregateError(
      [clockRestoreError],
      `Stage B seed steps finished, but restoring demo_clock to frozen ${STAGE_B_ANCHOR_TIME} failed (${formatErrorMessage(clockRestoreError)}). ${clockRecoveryHint}`,
    );
  }

  // Executed ONLY after seed processing and demo_clock restoration succeed.
  const verifiedItems = await verifyStageBFinalState(prisma, actors, logger);

  return {
    requestsCreated,
    requestsExisting,
    stepsApplied,
    replayVerified,
    replayReference,
    demoClockFrozenAt: STAGE_B_ANCHOR_TIME,
    verifiedItems,
  };
}
