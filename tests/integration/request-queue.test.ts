import crypto from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as requestsListGet } from "@/app/api/requests/route";
import { GET as usersListGet } from "@/app/api/users/route";
import type {
  Prisma,
  PrismaClient,
  RequestPriority,
  RequestStatus,
} from "@/generated/prisma/client";
import { hashPassword } from "@/server/auth";
import * as clockModule from "@/server/clock";
import { FixedClock } from "@/server/clock";
import { createCustomer } from "@/server/services/customer.service";
import {
  assertTestDatabaseSafety,
  disconnectTestPrisma,
  getTestPrisma,
} from "../helpers/db";
import {
  extractSessionCookie,
  makeAuthRequest,
  makeJsonRequest,
} from "../helpers/request";

const SUITE_EMAIL_DOMAIN = "@req-queue-integ.test";
const BASE_URL = "http://localhost:3000";

const FORBIDDEN_QUEUE_KEYS = new Set([
  "description",
  "clientRequestId",
  "resolutionNotes",
  "triagedAt",
  "assignedAt",
  "closedAt",
  "events",
  "address",
  "createdById",
  "customerId",
  "locationId",
  "assignedStaffId",
  "actorId",
  "requestId",
  "email",
  "emailNormalized",
  "phone",
  "phoneNormalized",
  "passwordHash",
  "role",
  "isActive",
]);

function expectWhitelistedQueueItem(item: Record<string, unknown>): void {
  const keys = Object.keys(item).sort();
  expect(keys).toEqual([
    "assignedStaff",
    "category",
    "createdAt",
    "customer",
    "dueAt",
    "id",
    "location",
    "priority",
    "reference",
    "resolvedAt",
    "resolvedLate",
    "slaState",
    "status",
    "title",
    "version",
  ]);

  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((child, idx) => walk(child, `${path}[${idx}]`));
      return;
    }
    if (value && typeof value === "object") {
      const obj = value as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) {
        expect(
          FORBIDDEN_QUEUE_KEYS.has(k),
          `${path} must not expose "${k}"`,
        ).toBe(false);
        if (v && typeof v === "object") {
          walk(v, `${path}.${k}`);
        }
      }
    }
  };
  walk(item, "item");
}

interface QueueItemShape {
  id: string;
  reference: string;
  title: string;
  category: string;
  priority: RequestPriority;
  status: RequestStatus;
  customer: { id: string; reference: string; name: string };
  location: { id: string; label: string };
  assignedStaff: { id: string; name: string } | null;
  createdAt: string;
  dueAt: string;
  resolvedAt: string | null;
  slaState: "ON_TRACK" | "DUE_NOW" | "OVERDUE" | "COMPLETED";
  resolvedLate: boolean;
  version: number;
}

interface QueueResponseShape {
  items: QueueItemShape[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  statusCounts: Record<RequestStatus, number>;
}

describe("Day 4 Stage 2 Request Queue & Technician List Integration Tests", () => {
  let db: PrismaClient;
  const runId = crypto.randomUUID().slice(0, 8);
  let seq = 0;

  let fixedClock: FixedClock;
  let clockSpy: ReturnType<typeof vi.spyOn> | null = null;

  let intakeUserId = "";
  let tech1UserId = "";
  let tech2UserId = "";
  let inactiveTechId = "";

  let intakeCookie = "";
  let coordCookie = "";
  let tech1Cookie = "";
  let tech2Cookie = "";

  const createdCustomerIds: string[] = [];
  const createdRequestIds: string[] = [];
  const createdExtraUserIds: string[] = [];

  const uniqueEmail = (tag: string) =>
    `${runId}-${tag}-${++seq}${SUITE_EMAIL_DOMAIN}`;

  const uniquePhone = () => {
    const num =
      3000000 + ((parseInt(runId.slice(0, 4), 16) + ++seq * 23) % 6999999);
    return `+9476${String(num).slice(0, 7)}`;
  };

  async function cleanupRunEntities(): Promise<void> {
    if (!db) return;
    if (createdRequestIds.length > 0) {
      await db.requestEvent.deleteMany({
        where: { requestId: { in: createdRequestIds } },
      });
      await db.request.deleteMany({
        where: { id: { in: createdRequestIds } },
      });
      createdRequestIds.length = 0;
    }

    if (createdCustomerIds.length > 0) {
      await db.requestEvent.deleteMany({
        where: { request: { customerId: { in: createdCustomerIds } } },
      });
      await db.request.deleteMany({
        where: { customerId: { in: createdCustomerIds } },
      });
      await db.contact.deleteMany({
        where: { location: { customerId: { in: createdCustomerIds } } },
      });
      await db.serviceLocation.deleteMany({
        where: { customerId: { in: createdCustomerIds } },
      });
      await db.customer.deleteMany({
        where: { id: { in: createdCustomerIds } },
      });
      createdCustomerIds.length = 0;
    }

    if (createdExtraUserIds.length > 0) {
      await db.user.deleteMany({
        where: { id: { in: createdExtraUserIds } },
      });
      createdExtraUserIds.length = 0;
    }
  }

  async function cleanupSuiteOrphans(): Promise<void> {
    if (!db) return;
    const staleCustomers = await db.customer.findMany({
      where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } },
      select: { id: true },
    });
    const staleCustomerIds = staleCustomers.map((c) => c.id);

    await db.requestEvent.deleteMany({
      where: {
        OR: [
          { actor: { email: { endsWith: SUITE_EMAIL_DOMAIN } } },
          ...(staleCustomerIds.length > 0
            ? [{ request: { customerId: { in: staleCustomerIds } } }]
            : []),
        ],
      },
    });
    await db.request.deleteMany({
      where: {
        OR: [
          { createdBy: { email: { endsWith: SUITE_EMAIL_DOMAIN } } },
          ...(staleCustomerIds.length > 0
            ? [{ customerId: { in: staleCustomerIds } }]
            : []),
        ],
      },
    });
    await db.contact.deleteMany({
      where: {
        OR: [
          { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } },
          ...(staleCustomerIds.length > 0
            ? [{ location: { customerId: { in: staleCustomerIds } } }]
            : []),
        ],
      },
    });
    if (staleCustomerIds.length > 0) {
      await db.serviceLocation.deleteMany({
        where: { customerId: { in: staleCustomerIds } },
      });
      await db.customer.deleteMany({
        where: { id: { in: staleCustomerIds } },
      });
    }
    await db.user.deleteMany({
      where: { email: { endsWith: SUITE_EMAIL_DOMAIN } },
    });
  }

  async function createTestUser(
    name: string,
    role: "INTAKE" | "COORDINATOR" | "TECHNICIAN",
    isActive = true,
  ): Promise<{ id: string; cookie: string }> {
    const email = uniqueEmail(role.toLowerCase());
    const password = `QueuePass!${runId}`;
    const user = await db.user.create({
      data: {
        name,
        email,
        passwordHash: await hashPassword(password),
        role,
        isActive,
      },
    });

    if (!isActive) {
      return { id: user.id, cookie: "" };
    }

    const loginRes = await loginPost(
      makeJsonRequest(`${BASE_URL}/api/auth/login`, "POST", {
        email,
        password,
      }),
    );
    expect(loginRes.status).toBe(200);
    return {
      id: user.id,
      cookie: extractSessionCookie(loginRes),
    };
  }

  async function createCustomerSite(
    customerName: string,
    locationLabel: string,
  ): Promise<{ customerId: string; locationId: string }> {
    const customer = await createCustomer(db, fixedClock, {
      name: customerName,
      email: uniqueEmail("cust"),
      phone: uniquePhone(),
      allowDuplicate: true,
      locations: [{ label: locationLabel, address: "15 Queue Way" }],
    });
    createdCustomerIds.push(customer.id);
    return {
      customerId: customer.id,
      locationId: customer.locations![0].id,
    };
  }

  interface FixtureInput {
    customerId: string;
    locationId: string;
    title: string;
    reference?: string;
    category?: string;
    priority?: RequestPriority;
    status?: RequestStatus;
    assignedStaffId?: string | null;
    createdAt?: Date;
    dueAt?: Date;
    resolvedAt?: Date | null;
    closedAt?: Date | null;
    resolutionNotes?: string | null;
    version?: number;
  }

  async function insertFixtureRequest(input: FixtureInput): Promise<string> {
    const id = crypto.randomUUID();
    const createdAt =
      input.createdAt ?? new Date("2026-06-10T08:00:00.000Z");
    const dueAt = input.dueAt ?? new Date("2026-06-12T08:00:00.000Z");
    const status = input.status ?? "NEW";
    const resolvedOrClosed = status === "RESOLVED" || status === "CLOSED";

    const data: Prisma.RequestUncheckedCreateInput = {
      id,
      reference:
        input.reference ?? `REQ-Q-${runId}-${String(++seq).padStart(4, "0")}`,
      clientRequestId: `queue-${runId}-${++seq}`,
      createdById: intakeUserId,
      customerId: input.customerId,
      locationId: input.locationId,
      category: input.category ?? "ELECTRICAL",
      title: input.title,
      description: "Queue fixture description (must never leak in list items).",
      priority: input.priority ?? "NORMAL",
      status,
      assignedStaffId:
        input.assignedStaffId !== undefined
          ? input.assignedStaffId
          : resolvedOrClosed
            ? tech1UserId
            : null,
      createdAt,
      dueAt,
      resolvedAt:
        input.resolvedAt !== undefined
          ? input.resolvedAt
          : resolvedOrClosed
            ? new Date(dueAt.getTime() - 60_000)
            : null,
      closedAt:
        input.closedAt !== undefined
          ? input.closedAt
          : status === "CLOSED"
            ? new Date(dueAt.getTime() - 30_000)
            : null,
      resolutionNotes:
        input.resolutionNotes !== undefined
          ? input.resolutionNotes
          : resolvedOrClosed
            ? "Fixture resolution notes."
            : null,
      version: input.version ?? 1,
    };

    await db.request.create({ data });
    createdRequestIds.push(id);
    return id;
  }

  async function insertManyFixtures(inputs: FixtureInput[]): Promise<string[]> {
    const rows: Prisma.RequestCreateManyInput[] = inputs.map((input) => {
      const id = crypto.randomUUID();
      const createdAt =
        input.createdAt ?? new Date("2026-06-10T08:00:00.000Z");
      const dueAt = input.dueAt ?? new Date("2026-06-12T08:00:00.000Z");
      const status = input.status ?? "NEW";
      const resolvedOrClosed = status === "RESOLVED" || status === "CLOSED";

      createdRequestIds.push(id);
      return {
        id,
        reference:
          input.reference ?? `REQ-Q-${runId}-${String(++seq).padStart(4, "0")}`,
        clientRequestId: `queue-${runId}-${++seq}`,
        createdById: intakeUserId,
        customerId: input.customerId,
        locationId: input.locationId,
        category: input.category ?? "HVAC",
        title: input.title,
        description: "Bulk fixture description",
        priority: input.priority ?? "NORMAL",
        status,
        assignedStaffId:
          input.assignedStaffId !== undefined
            ? input.assignedStaffId
            : resolvedOrClosed
              ? tech1UserId
              : null,
        createdAt,
        dueAt,
        resolvedAt:
          input.resolvedAt !== undefined
            ? input.resolvedAt
            : resolvedOrClosed
              ? new Date(dueAt.getTime() - 60_000)
              : null,
        closedAt:
          input.closedAt !== undefined
            ? input.closedAt
            : status === "CLOSED"
              ? new Date(dueAt.getTime() - 30_000)
              : null,
        resolutionNotes:
          input.resolutionNotes !== undefined
            ? input.resolutionNotes
            : resolvedOrClosed
              ? "Bulk fixture resolution notes."
              : null,
        version: input.version ?? 1,
      };
    });

    await db.request.createMany({ data: rows });
    return rows.map((r) => r.id as string);
  }

  async function callQueue(queryString: string, cookie: string) {
    const url = queryString
      ? `${BASE_URL}/api/requests?${queryString}`
      : `${BASE_URL}/api/requests`;
    return requestsListGet(makeAuthRequest(url, "GET", cookie));
  }

  async function callUsers(queryString: string, cookie: string) {
    const url = queryString
      ? `${BASE_URL}/api/users?${queryString}`
      : `${BASE_URL}/api/users`;
    return usersListGet(makeAuthRequest(url, "GET", cookie));
  }

  beforeAll(async () => {
    assertTestDatabaseSafety();
    db = getTestPrisma();
    await cleanupSuiteOrphans();

    const intake = await createTestUser("Intake Queue Test", "INTAKE", true);
    const coord = await createTestUser(
      "Coord Queue Test",
      "COORDINATOR",
      true,
    );
    const tech1 = await createTestUser("Beta Tech Queue", "TECHNICIAN", true);
    const tech2 = await createTestUser("Alpha Tech Queue", "TECHNICIAN", true);
    const inactiveTech = await createTestUser(
      "Inactive Tech Queue",
      "TECHNICIAN",
      false,
    );

    intakeUserId = intake.id;
    intakeCookie = intake.cookie;
    coordCookie = coord.cookie;
    tech1UserId = tech1.id;
    tech1Cookie = tech1.cookie;
    tech2UserId = tech2.id;
    tech2Cookie = tech2.cookie;
    inactiveTechId = inactiveTech.id;
  });

  beforeEach(() => {
    fixedClock = new FixedClock(new Date("2026-06-15T12:00:00.000Z"));
    clockSpy = vi
      .spyOn(clockModule, "createAppClock")
      .mockImplementation(() => fixedClock);
  });

  afterEach(async () => {
    clockSpy?.mockRestore();
    clockSpy = null;
    await cleanupRunEntities();
  });

  afterAll(async () => {
    await cleanupRunEntities();
    await cleanupSuiteOrphans();
    await disconnectTestPrisma();
  });

  it("QU01: INTAKE and COORDINATOR see all requests unfiltered", async () => {
    const site = await createCustomerSite(`Q01Cust-${runId}`, `Q01Loc-${runId}`);
    const idUnassigned = await insertFixtureRequest({
      ...site,
      title: `Q01-${runId} Unassigned`,
      status: "NEW",
      assignedStaffId: null,
    });
    const idTech1 = await insertFixtureRequest({
      ...site,
      title: `Q01-${runId} Tech1`,
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
    });
    const idTech2 = await insertFixtureRequest({
      ...site,
      title: `Q01-${runId} Tech2`,
      status: "RESOLVED",
      assignedStaffId: tech2UserId,
    });

    const dbTotal = await db.request.count();

    for (const cookie of [intakeCookie, coordCookie]) {
      const res = await callQueue(`pageSize=50`, cookie);
      expect(res.status).toBe(200);
      const body = (await res.json()) as QueueResponseShape;
      expect(body.total).toBe(dbTotal);

      const scopedRes = await callQueue(`q=Q01-${runId}`, cookie);
      expect(scopedRes.status).toBe(200);
      const scopedBody = (await scopedRes.json()) as QueueResponseShape;
      expect(scopedBody.total).toBe(3);
      expect(scopedBody.items.map((i) => i.id)).toEqual(
        expect.arrayContaining([idUnassigned, idTech1, idTech2]),
      );
    }
  });

  it("QU02: TECHNICIAN sees only assigned requests, assignedStaffId override returns empty, and statusCounts are scoped", async () => {
    const site = await createCustomerSite(`Q02Cust-${runId}`, `Q02Loc-${runId}`);
    const tech1Newish = await insertFixtureRequest({
      ...site,
      title: `Q02-${runId} Tech1 Assigned`,
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
    });
    const tech1Resolved = await insertFixtureRequest({
      ...site,
      title: `Q02-${runId} Tech1 Resolved`,
      status: "RESOLVED",
      assignedStaffId: tech1UserId,
    });
    const tech2Assigned = await insertFixtureRequest({
      ...site,
      title: `Q02-${runId} Tech2 Assigned`,
      status: "ASSIGNED",
      assignedStaffId: tech2UserId,
    });
    const unassigned = await insertFixtureRequest({
      ...site,
      title: `Q02-${runId} Unassigned`,
      status: "NEW",
      assignedStaffId: null,
    });

    const res = await callQueue("pageSize=50", tech1Cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as QueueResponseShape;
    const expectedTech1Count = await db.request.count({
      where: { assignedStaffId: tech1UserId },
    });
    expect(body.total).toBe(expectedTech1Count);
    const returnedIds = body.items.map((i) => i.id);
    expect(returnedIds).toContain(tech1Newish);
    expect(returnedIds).toContain(tech1Resolved);
    expect(returnedIds).not.toContain(tech2Assigned);
    expect(returnedIds).not.toContain(unassigned);

    const scopedCountsSum = Object.values(body.statusCounts).reduce(
      (sum, n) => sum + n,
      0,
    );
    expect(scopedCountsSum).toBe(expectedTech1Count);

    const otherTechFilterRes = await callQueue(
      `assignedStaffId=${tech2UserId}`,
      tech1Cookie,
    );
    expect(otherTechFilterRes.status).toBe(200);
    const otherBody = (await otherTechFilterRes.json()) as QueueResponseShape;
    expect(otherBody.items).toEqual([]);
    expect(otherBody.total).toBe(0);
    expect(otherBody.totalPages).toBe(0);
    expect(otherBody.statusCounts).toEqual({
      NEW: 0,
      TRIAGED: 0,
      ASSIGNED: 0,
      RESOLVED: 0,
      CLOSED: 0,
    });

    const tech2Res = await callQueue(`q=Q02-${runId}`, tech2Cookie);
    expect(tech2Res.status).toBe(200);
    const tech2Body = (await tech2Res.json()) as QueueResponseShape;
    expect(tech2Body.items.map((i) => i.id)).toEqual([tech2Assigned]);
    expect(tech2Body.statusCounts).toEqual({
      NEW: 0,
      TRIAGED: 0,
      ASSIGNED: 1,
      RESOLVED: 0,
      CLOSED: 0,
    });
  });

  it("QU03 & QU04 & QU05: priority, status, and COORDINATOR assignedStaffId filters work accurately", async () => {
    const site = await createCustomerSite(`Q345Cust-${runId}`, `Q345Loc-${runId}`);
    const prefix = `Q345-${runId}`;

    const idUrgentNew = await insertFixtureRequest({
      ...site,
      title: `${prefix} Urgent New`,
      priority: "URGENT",
      status: "NEW",
      assignedStaffId: null,
    });
    const idNormalAssignedTech1 = await insertFixtureRequest({
      ...site,
      title: `${prefix} Normal Assigned Tech1`,
      priority: "NORMAL",
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
    });
    const idLowClosedTech2 = await insertFixtureRequest({
      ...site,
      title: `${prefix} Low Closed Tech2`,
      priority: "LOW",
      status: "CLOSED",
      assignedStaffId: tech2UserId,
    });

    // QU03 priority
    const urgentRes = await callQueue(`q=${prefix}&priority=URGENT`, coordCookie);
    expect(urgentRes.status).toBe(200);
    const urgentBody = (await urgentRes.json()) as QueueResponseShape;
    expect(urgentBody.items.map((i) => i.id)).toEqual([idUrgentNew]);

    // QU04 status
    const closedRes = await callQueue(`q=${prefix}&status=CLOSED`, coordCookie);
    expect(closedRes.status).toBe(200);
    const closedBody = (await closedRes.json()) as QueueResponseShape;
    expect(closedBody.items.map((i) => i.id)).toEqual([idLowClosedTech2]);

    // QU05 assignedStaffId as COORDINATOR
    const tech1Res = await callQueue(
      `q=${prefix}&assignedStaffId=${tech1UserId}`,
      coordCookie,
    );
    expect(tech1Res.status).toBe(200);
    const tech1Body = (await tech1Res.json()) as QueueResponseShape;
    expect(tech1Body.items.map((i) => i.id)).toEqual([idNormalAssignedTech1]);
    expect(tech1Body.statusCounts).toEqual({
      NEW: 0,
      TRIAGED: 0,
      ASSIGNED: 1,
      RESOLVED: 0,
      CLOSED: 0,
    });
  });

  it("QU06: Overdue SQL boundary (now-1s OVERDUE vs now DUE_NOW vs now+1s ON_TRACK vs RESOLVED/CLOSED COMPLETED) uses one clock read", async () => {
    const site = await createCustomerSite(`Q06Cust-${runId}`, `Q06Loc-${runId}`);
    const prefix = `Q06-${runId}`;
    const now = new Date("2026-06-15T12:00:00.000Z");
    const createdAt = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    fixedClock.set(now);

    const idOverdueMinus1s = await insertFixtureRequest({
      ...site,
      title: `${prefix} Overdue -1s`,
      status: "TRIAGED",
      createdAt,
      dueAt: new Date(now.getTime() - 1000),
    });
    const idDueNow = await insertFixtureRequest({
      ...site,
      title: `${prefix} Due Now`,
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
      createdAt,
      dueAt: now,
    });
    const idOnTrackPlus1s = await insertFixtureRequest({
      ...site,
      title: `${prefix} On Track +1s`,
      status: "NEW",
      createdAt,
      dueAt: new Date(now.getTime() + 1000),
    });
    const idResolvedLate = await insertFixtureRequest({
      ...site,
      title: `${prefix} Resolved Late`,
      status: "RESOLVED",
      assignedStaffId: tech1UserId,
      createdAt,
      dueAt: new Date(now.getTime() - 60_000),
      resolvedAt: new Date(now.getTime() - 10_000),
      resolutionNotes: "Done after deadline",
    });
    const idClosedLate = await insertFixtureRequest({
      ...site,
      title: `${prefix} Closed Late`,
      status: "CLOSED",
      assignedStaffId: tech1UserId,
      createdAt,
      dueAt: new Date(now.getTime() - 120_000),
      resolvedAt: new Date(now.getTime() - 60_000),
      closedAt: new Date(now.getTime() - 30_000),
      resolutionNotes: "Closed after deadline",
    });

    const nowSpy = vi.spyOn(fixedClock, "now");
    const overdueRes = await callQueue(`q=${prefix}&overdue=true`, coordCookie);
    expect(overdueRes.status).toBe(200);
    expect(nowSpy).toHaveBeenCalledTimes(1);

    const overdueBody = (await overdueRes.json()) as QueueResponseShape;
    expect(overdueBody.total).toBe(1);
    expect(overdueBody.items).toHaveLength(1);
    expect(overdueBody.items[0].id).toBe(idOverdueMinus1s);
    expect(overdueBody.items[0].slaState).toBe("OVERDUE");

    const allRes = await callQueue(`q=${prefix}`, coordCookie);
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as QueueResponseShape;
    const byId = new Map(allBody.items.map((item) => [item.id, item]));

    expect(byId.get(idOverdueMinus1s)?.slaState).toBe("OVERDUE");
    expect(byId.get(idDueNow)?.slaState).toBe("DUE_NOW");
    expect(byId.get(idOnTrackPlus1s)?.slaState).toBe("ON_TRACK");
    expect(byId.get(idResolvedLate)?.slaState).toBe("COMPLETED");
    expect(byId.get(idResolvedLate)?.resolvedLate).toBe(true);
    expect(byId.get(idClosedLate)?.slaState).toBe("COMPLETED");
    expect(byId.get(idClosedLate)?.resolvedLate).toBe(true);
  });

  it("QU07: overdue=false is the exact complement of overdue=true", async () => {
    const site = await createCustomerSite(`Q07Cust-${runId}`, `Q07Loc-${runId}`);
    const prefix = `Q07-${runId}`;
    const now = new Date("2026-06-15T12:00:00.000Z");
    const createdAt = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    fixedClock.set(now);

    const idOverdue = await insertFixtureRequest({
      ...site,
      title: `${prefix} Overdue`,
      status: "NEW",
      createdAt,
      dueAt: new Date(now.getTime() - 5000),
    });
    const idDueNow = await insertFixtureRequest({
      ...site,
      title: `${prefix} DueNow`,
      status: "TRIAGED",
      createdAt,
      dueAt: now,
    });
    const idFuture = await insertFixtureRequest({
      ...site,
      title: `${prefix} Future`,
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
      createdAt,
      dueAt: new Date(now.getTime() + 60_000),
    });
    const idResolved = await insertFixtureRequest({
      ...site,
      title: `${prefix} Resolved`,
      status: "RESOLVED",
      assignedStaffId: tech1UserId,
      createdAt,
      dueAt: new Date(now.getTime() - 5000),
      resolvedAt: now,
      resolutionNotes: "Done",
    });

    const [allRes, trueRes, falseRes] = await Promise.all([
      callQueue(`q=${prefix}&pageSize=50`, coordCookie),
      callQueue(`q=${prefix}&overdue=true&pageSize=50`, coordCookie),
      callQueue(`q=${prefix}&overdue=false&pageSize=50`, coordCookie),
    ]);

    const allBody = (await allRes.json()) as QueueResponseShape;
    const trueBody = (await trueRes.json()) as QueueResponseShape;
    const falseBody = (await falseRes.json()) as QueueResponseShape;

    expect(trueBody.items.map((i) => i.id)).toEqual([idOverdue]);
    expect(falseBody.items.map((i) => i.id)).toEqual(
      expect.arrayContaining([idDueNow, idFuture, idResolved]),
    );
    expect(falseBody.total).toBe(3);
    expect(trueBody.total + falseBody.total).toBe(allBody.total);

    const trueSet = new Set(trueBody.items.map((i) => i.id));
    for (const item of falseBody.items) {
      expect(trueSet.has(item.id)).toBe(false);
    }

    // Verify global complement across all rows in DB as well
    const [gAll, gTrue, gFalse] = await Promise.all([
      callQueue("pageSize=1", coordCookie),
      callQueue("overdue=true&pageSize=1", coordCookie),
      callQueue("overdue=false&pageSize=1", coordCookie),
    ]);
    const gAllBody = (await gAll.json()) as QueueResponseShape;
    const gTrueBody = (await gTrue.json()) as QueueResponseShape;
    const gFalseBody = (await gFalse.json()) as QueueResponseShape;
    expect(gTrueBody.total + gFalseBody.total).toBe(gAllBody.total);
  });

  it("QU08: Overdue filter applies in SQL before pagination (5 overdue among 30 with pageSize=2 -> total 5, totalPages 3)", async () => {
    const site = await createCustomerSite(`Q08Cust-${runId}`, `Q08Loc-${runId}`);
    const prefix = `Q08-${runId}`;
    const now = new Date("2026-06-15T12:00:00.000Z");
    const createdAt = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    fixedClock.set(now);

    const fixtures: FixtureInput[] = [];
    for (let i = 0; i < 5; i++) {
      fixtures.push({
        ...site,
        title: `${prefix} Overdue ${i}`,
        status: "ASSIGNED",
        assignedStaffId: tech1UserId,
        createdAt,
        dueAt: new Date(now.getTime() - (5 - i) * 60_000),
      });
    }
    for (let i = 0; i < 25; i++) {
      fixtures.push({
        ...site,
        title: `${prefix} OnTrack ${i}`,
        status: "NEW",
        createdAt,
        dueAt: new Date(now.getTime() + (i + 1) * 60_000),
      });
    }
    await insertManyFixtures(fixtures);

    const p1 = (await (
      await callQueue(`q=${prefix}&overdue=true&page=1&pageSize=2`, coordCookie)
    ).json()) as QueueResponseShape;
    expect(p1.total).toBe(5);
    expect(p1.totalPages).toBe(3);
    expect(p1.items).toHaveLength(2);
    expect(p1.items.every((item) => item.slaState === "OVERDUE")).toBe(true);

    const p3 = (await (
      await callQueue(`q=${prefix}&overdue=true&page=3&pageSize=2`, coordCookie)
    ).json()) as QueueResponseShape;
    expect(p3.total).toBe(5);
    expect(p3.totalPages).toBe(3);
    expect(p3.items).toHaveLength(1);
    expect(p3.items[0].slaState).toBe("OVERDUE");
  });

  it("QU09: Pagination returns empty past end and tie-breaks identical dueAt deterministically without overlaps or skips", async () => {
    const site = await createCustomerSite(`Q09Cust-${runId}`, `Q09Loc-${runId}`);
    const prefix = `Q09-${runId}`;
    const createdAt = new Date("2026-06-10T08:00:00.000Z");
    const identicalDueAt = new Date("2026-06-18T08:00:00.000Z");

    const insertedIds = await insertManyFixtures(
      Array.from({ length: 5 }, (_, i) => ({
        ...site,
        title: `${prefix} SameDue ${i}`,
        createdAt,
        dueAt: identicalDueAt,
      })),
    );
    const expectedSortedIds = [...insertedIds].sort();

    const p1 = (await (
      await callQueue(`q=${prefix}&page=1&pageSize=2`, coordCookie)
    ).json()) as QueueResponseShape;
    const p2 = (await (
      await callQueue(`q=${prefix}&page=2&pageSize=2`, coordCookie)
    ).json()) as QueueResponseShape;
    const p3 = (await (
      await callQueue(`q=${prefix}&page=3&pageSize=2`, coordCookie)
    ).json()) as QueueResponseShape;
    const p4 = (await (
      await callQueue(`q=${prefix}&page=4&pageSize=2`, coordCookie)
    ).json()) as QueueResponseShape;

    expect(p1.total).toBe(5);
    expect(p1.totalPages).toBe(3);
    expect(p1.page).toBe(1);
    expect(p1.pageSize).toBe(2);
    expect(p1.items).toHaveLength(2);
    expect(p2.items).toHaveLength(2);
    expect(p3.items).toHaveLength(1);
    expect(p4.items).toEqual([]);
    expect(p4.total).toBe(5);

    const collectedIds = [
      ...p1.items.map((i) => i.id),
      ...p2.items.map((i) => i.id),
      ...p3.items.map((i) => i.id),
    ];
    expect(collectedIds).toEqual(expectedSortedIds);
  });

  it("QU10 & QU11: Search matches reference/title/customer/location case-insensitively and treats %, _, and \\ literally", async () => {
    const sitePct = await createCustomerSite(
      `Percent Corp 100% ${runId}`,
      `Substation_North_${runId}`,
    );
    const sitePlain = await createCustomerSite(
      `Alpha Logistics ${runId}`,
      `Rack\\East ${runId}`,
    );

    const customRef = `REQ-REF-${runId.toUpperCase()}-99`;
    const idRef = await insertFixtureRequest({
      ...sitePlain,
      reference: customRef,
      title: `Ordinary Pump Check ${runId}`,
    });
    const idPct = await insertFixtureRequest({
      ...sitePct,
      title: `Load at 50% capacity ${runId}`,
    });
    const idPlain = await insertFixtureRequest({
      ...sitePlain,
      title: `Standard Sensor Calibration ${runId}`,
    });

    // QU10: reference, title, customer name, location label (case-insensitive)
    const refRes = (await (
      await callQueue(`q=${customRef.toLowerCase()}`, coordCookie)
    ).json()) as QueueResponseShape;
    expect(refRes.items.map((i) => i.id)).toEqual([idRef]);

    const titleRes = (await (
      await callQueue(`q=${encodeURIComponent(`sensor calibration ${runId}`.toUpperCase())}`, coordCookie)
    ).json()) as QueueResponseShape;
    expect(titleRes.items.map((i) => i.id)).toEqual([idPlain]);

    const custRes = (await (
      await callQueue(`q=${encodeURIComponent(`percent corp 100% ${runId}`.toLowerCase())}`, coordCookie)
    ).json()) as QueueResponseShape;
    expect(custRes.items.map((i) => i.id)).toEqual([idPct]);

    const locRes = (await (
      await callQueue(`q=${encodeURIComponent(`substation_north_${runId}`.toUpperCase())}`, coordCookie)
    ).json()) as QueueResponseShape;
    expect(locRes.items.map((i) => i.id)).toEqual([idPct]);

    // QU11: "%" , "_" , and "\" do NOT act as wildcards matching everything
    const pctOnlyRes = (await (
      await callQueue(`q=${encodeURIComponent("%")}&pageSize=50`, coordCookie)
    ).json()) as QueueResponseShape;
    const pctIds = pctOnlyRes.items.map((i) => i.id);
    expect(pctIds).toContain(idPct);
    expect(pctIds).not.toContain(idPlain);
    expect(pctIds).not.toContain(idRef);

    const underscoreOnlyRes = (await (
      await callQueue(`q=${encodeURIComponent("_")}&pageSize=50`, coordCookie)
    ).json()) as QueueResponseShape;
    const underscoreIds = underscoreOnlyRes.items.map((i) => i.id);
    expect(underscoreIds).toContain(idPct);
    expect(underscoreIds).not.toContain(idPlain);
    expect(underscoreIds).not.toContain(idRef);

    const backslashOnlyRes = (await (
      await callQueue(`q=${encodeURIComponent("\\")}&pageSize=50`, coordCookie)
    ).json()) as QueueResponseShape;
    const backslashIds = backslashOnlyRes.items.map((i) => i.id);
    expect(backslashIds).toContain(idPlain);
    expect(backslashIds).toContain(idRef);
    expect(backslashIds).not.toContain(idPct);
  });

  it("QU12: statusCounts includes zeros, respects q/priority/overdue, ignores status filter, and equals exact per-status counts", async () => {
    const site = await createCustomerSite(`Q12Cust-${runId}`, `Q12Loc-${runId}`);
    const prefix = `Q12-${runId}`;
    const now = new Date("2026-06-15T12:00:00.000Z");
    const createdAt = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    fixedClock.set(now);

    await insertManyFixtures([
      {
        ...site,
        title: `${prefix} New Urgent Overdue`,
        priority: "URGENT",
        status: "NEW",
        createdAt,
        dueAt: new Date(now.getTime() - 60_000),
      },
      {
        ...site,
        title: `${prefix} Triaged Urgent Overdue 1`,
        priority: "URGENT",
        status: "TRIAGED",
        createdAt,
        dueAt: new Date(now.getTime() - 60_000),
      },
      {
        ...site,
        title: `${prefix} Triaged Urgent Overdue 2`,
        priority: "URGENT",
        status: "TRIAGED",
        createdAt,
        dueAt: new Date(now.getTime() - 60_000),
      },
      {
        ...site,
        title: `${prefix} Triaged Normal Future`,
        priority: "NORMAL",
        status: "TRIAGED",
        createdAt,
        dueAt: new Date(now.getTime() + 60_000),
      },
      {
        ...site,
        title: `${prefix} Closed Urgent Late`,
        priority: "URGENT",
        status: "CLOSED",
        assignedStaffId: tech1UserId,
        createdAt,
        dueAt: new Date(now.getTime() - 60_000),
      },
    ]);

    // Filter with status=NEW alongside priority=URGENT & overdue=true
    const res = await callQueue(
      `q=${prefix}&priority=URGENT&overdue=true&status=NEW`,
      coordCookie,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as QueueResponseShape;

    // items and total obey status=NEW (only 1), while statusCounts ignores status=NEW
    expect(body.total).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.statusCounts).toEqual({
      NEW: 1,
      TRIAGED: 2,
      ASSIGNED: 0,
      RESOLVED: 0,
      CLOSED: 0,
    });
  });

  it("QU13: Rejects unknown params, invalid pagination, invalid enums, and malformed assignedStaffId with 422", async () => {
    const invalidQueries = [
      "unknownParam=1",
      "page=0",
      "page=1.5",
      "page=abc",
      "pageSize=0",
      "pageSize=51",
      "pageSize=1.5",
      "priority=CRITICAL",
      "status=OPEN",
      "overdue=yes",
      "overdue=1",
      "assignedStaffId=not-a-uuid",
      `q=${"x".repeat(201)}`,
    ];

    for (const qs of invalidQueries) {
      const res = await callQueue(qs, coordCookie);
      expect(res.status, `Expected 422 for ?${qs}`).toBe(422);
      const body = await res.json();
      expect(body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("QU14 & QU15: Queue requires auth (401), allows all three roles (200), and strictly whitelists item fields", async () => {
    const unauthRes = await callQueue("", "");
    expect(unauthRes.status).toBe(401);

    const site = await createCustomerSite(`Q15Cust-${runId}`, `Q15Loc-${runId}`);
    const id = await insertFixtureRequest({
      ...site,
      title: `Q15-${runId} Whitelist Check`,
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
    });

    for (const cookie of [intakeCookie, coordCookie, tech1Cookie]) {
      const res = await callQueue(`q=Q15-${runId}`, cookie);
      expect(res.status).toBe(200);
      const body = (await res.json()) as QueueResponseShape;
      expect(body.items.some((i) => i.id === id)).toBe(true);
      expectWhitelistedQueueItem(
        body.items[0] as unknown as Record<string, unknown>,
      );
    }
  });

  it("US01: COORDINATOR lists only active technicians as { id, name } ordered by name then id", async () => {
    const res = await callUsers("role=TECHNICIAN", coordCookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<Record<string, unknown>>;
    };

    for (const userItem of body.items) {
      expect(Object.keys(userItem).sort()).toEqual(["id", "name"]);
    }

    const ids = body.items.map((u) => u.id);
    expect(ids).toContain(tech1UserId);
    expect(ids).toContain(tech2UserId);
    expect(ids).not.toContain(inactiveTechId);
    expect(ids).not.toContain(intakeUserId);

    // Alpha Tech Queue must precede Beta Tech Queue cleanly
    const alphaIndex = ids.indexOf(tech2UserId);
    const betaIndex = ids.indexOf(tech1UserId);
    expect(alphaIndex).toBeGreaterThanOrEqual(0);
    expect(betaIndex).toBeGreaterThan(alphaIndex);
  });

  it("US02 & US03: Users endpoint enforces auth/role (401/403) and strict role=TECHNICIAN query (422)", async () => {
    expect((await callUsers("role=TECHNICIAN", "")).status).toBe(401);
    expect((await callUsers("role=TECHNICIAN", intakeCookie)).status).toBe(403);
    expect((await callUsers("role=TECHNICIAN", tech1Cookie)).status).toBe(403);

    for (const badQs of [
      "",
      "role=",
      "role=COORDINATOR",
      "role=INTAKE",
      "role=INVALID",
      "role=TECHNICIAN&extra=1",
    ]) {
      const res = await callUsers(badQs, coordCookie);
      expect(res.status, `Expected 422 for /api/users?${badQs}`).toBe(422);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    }
  });
});
