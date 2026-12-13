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
import { POST as progressNotesPost } from "@/app/api/requests/[id]/progress-notes/route";
import { GET as requestDetailGet } from "@/app/api/requests/[id]/route";
import { PATCH as requestStatusPatch } from "@/app/api/requests/[id]/status/route";
import { POST as requestsPost } from "@/app/api/requests/route";
import type { PrismaClient } from "@/generated/prisma/client";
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

const SUITE_EMAIL_DOMAIN = "@req-lc-integ.test";
const BASE_URL = "http://localhost:3000";

const FORBIDDEN_SENSITIVE_KEYS = new Set([
  "emailNormalized",
  "phoneNormalized",
  "passwordHash",
]);

const FORBIDDEN_INTERNAL_KEYS = new Set([
  "createdById",
  "customerId",
  "locationId",
  "assignedStaffId",
  "actorId",
  "requestId",
  ...FORBIDDEN_SENSITIVE_KEYS,
]);

function expectNoInternalFields(value: unknown, path = "root"): void {
  if (Array.isArray(value)) {
    value.forEach((item, idx) =>
      expectNoInternalFields(item, `${path}[${idx}]`),
    );
    return;
  }
  if (value && typeof value === "object") {
    const inAuditDiff =
      path.endsWith(".oldValue") || path.endsWith(".newValue");
    const disallowed = inAuditDiff
      ? FORBIDDEN_SENSITIVE_KEYS
      : FORBIDDEN_INTERNAL_KEYS;
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      expect(
        disallowed.has(key),
        `${path} must not expose internal field "${key}"`,
      ).toBe(false);
      const child = obj[key];
      if (child && typeof child === "object") {
        expectNoInternalFields(child, `${path}.${key}`);
      }
    }
  }
}

describe("Day 4 Stage 1 Lifecycle Transitions & Progress Notes Integration Tests", () => {
  let db: PrismaClient;
  const runId = crypto.randomUUID().slice(0, 8);
  let seq = 0;

  let fixedClock: FixedClock;
  let clockSpy: ReturnType<typeof vi.spyOn> | null = null;

  let intakeUserId = "";
  let coord1UserId = "";
  let tech1UserId = "";
  let tech2UserId = "";

  let intakeCookie = "";
  let coord1Cookie = "";
  let coord2Cookie = "";
  let tech1Cookie = "";
  let tech2Cookie = "";

  const createdCustomerIds: string[] = [];
  const createdRequestIds: string[] = [];
  const createdExtraUserIds: string[] = [];

  const uniqueEmail = (tag: string) =>
    `${runId}-${tag}-${++seq}${SUITE_EMAIL_DOMAIN}`;

  const uniquePhone = () => {
    const num =
      2000000 + ((parseInt(runId.slice(0, 4), 16) + ++seq * 19) % 7999999);
    return `+9471${String(num).slice(0, 7)}`;
  };

  const uniqueClientKey = (tag: string) => `${runId}-${tag}-${++seq}`;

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

  async function createTestUserAndLogin(
    name: string,
    role: "INTAKE" | "COORDINATOR" | "TECHNICIAN",
  ): Promise<{ id: string; email: string; cookie: string }> {
    const email = uniqueEmail(role.toLowerCase());
    const password = `TestPass!${runId}`;
    const user = await db.user.create({
      data: {
        name,
        email,
        passwordHash: await hashPassword(password),
        role,
        isActive: true,
      },
    });

    const loginRes = await loginPost(
      makeJsonRequest(`${BASE_URL}/api/auth/login`, "POST", {
        email,
        password,
      }),
    );
    expect(loginRes.status).toBe(200);
    return {
      id: user.id,
      email,
      cookie: extractSessionCookie(loginRes),
    };
  }

  async function createCustomerWithLocation(
    nameSuffix: string,
  ): Promise<{ customerId: string; locationId: string }> {
    const created = await createCustomer(db, fixedClock, {
      name: `LC Customer ${nameSuffix} ${runId}`,
      email: uniqueEmail("cust"),
      phone: uniquePhone(),
      allowDuplicate: true,
      locations: [
        {
          label: `Site ${nameSuffix}`,
          address: `42 Lifecycle Road ${nameSuffix}`,
        },
      ],
    });
    createdCustomerIds.push(created.id);
    return {
      customerId: created.id,
      locationId: created.locations![0].id,
    };
  }

  async function createNewRequestViaApi(
    priority: "URGENT" | "NORMAL" | "LOW" = "NORMAL",
  ): Promise<{
    id: string;
    reference: string;
    version: number;
    dueAt: string;
  }> {
    const { customerId, locationId } = await createCustomerWithLocation("new");
    const res = await requestsPost(
      makeAuthRequest(`${BASE_URL}/api/requests`, "POST", intakeCookie, {
        clientRequestId: uniqueClientKey("req"),
        customerId,
        locationId,
        category: "ELECTRICAL",
        title: `Lifecycle Test Request ${++seq}`,
        description: "Investigate panel fluctuation and verify load.",
        priority,
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    createdRequestIds.push(body.request.id);
    return body.request;
  }

  async function createTriagedRequestViaApi(
    priority: "URGENT" | "NORMAL" | "LOW" = "NORMAL",
  ): Promise<{
    id: string;
    reference: string;
    version: number;
    dueAt: string;
  }> {
    const created = await createNewRequestViaApi(priority);
    const res = await callStatusPatch(created.id, intakeCookie, {
      status: "TRIAGED",
      expectedVersion: 1,
    });
    expect(res.status).toBe(200);
    return (await res.json()).request;
  }

  async function createAssignedRequestViaApi(
    priority: "URGENT" | "NORMAL" | "LOW" = "NORMAL",
    staffId: string = tech1UserId,
  ): Promise<{
    id: string;
    reference: string;
    version: number;
    dueAt: string;
  }> {
    const triaged = await createTriagedRequestViaApi(priority);
    const res = await callStatusPatch(triaged.id, coord1Cookie, {
      status: "ASSIGNED",
      assignedStaffId: staffId,
      expectedVersion: 2,
    });
    expect(res.status).toBe(200);
    return (await res.json()).request;
  }

  async function callStatusPatch(
    requestId: string,
    cookie: string,
    payload: Record<string, unknown>,
  ) {
    return requestStatusPatch(
      makeAuthRequest(
        `${BASE_URL}/api/requests/${requestId}/status`,
        "PATCH",
        cookie,
        payload,
      ),
      { params: Promise.resolve({ id: requestId }) },
    );
  }

  async function callProgressNotePost(
    requestId: string,
    cookie: string,
    payload: Record<string, unknown>,
  ) {
    return progressNotesPost(
      makeAuthRequest(
        `${BASE_URL}/api/requests/${requestId}/progress-notes`,
        "POST",
        cookie,
        payload,
      ),
      { params: Promise.resolve({ id: requestId }) },
    );
  }

  beforeAll(async () => {
    assertTestDatabaseSafety();
    db = getTestPrisma();
    await cleanupSuiteOrphans();

    const intake = await createTestUserAndLogin("Intake LC", "INTAKE");
    const coord1 = await createTestUserAndLogin("Coord One LC", "COORDINATOR");
    const coord2 = await createTestUserAndLogin("Coord Two LC", "COORDINATOR");
    const tech1 = await createTestUserAndLogin("Tech One LC", "TECHNICIAN");
    const tech2 = await createTestUserAndLogin("Tech Two LC", "TECHNICIAN");

    intakeUserId = intake.id;
    intakeCookie = intake.cookie;
    coord1UserId = coord1.id;
    coord1Cookie = coord1.cookie;
    coord2Cookie = coord2.cookie;
    tech1UserId = tech1.id;
    tech1Cookie = tech1.cookie;
    tech2UserId = tech2.id;
    tech2Cookie = tech2.cookie;
  });

  beforeEach(() => {
    fixedClock = new FixedClock(new Date("2026-06-15T10:00:00.000Z"));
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

  it("TR01: NEW -> TRIAGED succeeds only for INTAKE with single clock timestamp; blocks COORDINATOR and TECHNICIAN", async () => {
    const req = await createNewRequestViaApi();

    const coordRes = await callStatusPatch(req.id, coord1Cookie, {
      status: "TRIAGED",
    });
    expect(coordRes.status).toBe(403);
    expect((await coordRes.json()).error.code).toBe("FORBIDDEN");

    const techRes = await callStatusPatch(req.id, tech1Cookie, {
      status: "TRIAGED",
    });
    expect(techRes.status).toBe(404);
    expect((await techRes.json()).error.code).toBe("NOT_FOUND");

    fixedClock.set(new Date("2026-06-15T10:15:00.000Z"));
    const nowSpy = vi.spyOn(fixedClock, "now");

    const triageRes = await callStatusPatch(req.id, intakeCookie, {
      status: "TRIAGED",
      expectedVersion: 1,
    });
    expect(triageRes.status).toBe(200);
    expect(nowSpy).toHaveBeenCalledTimes(1);

    const body = await triageRes.json();
    expectNoInternalFields(body);
    expect(body.request.status).toBe("TRIAGED");
    expect(body.request.version).toBe(2);
    expect(body.request.triagedAt).toBe("2026-06-15T10:15:00.000Z");
    expect(body.request.events).toHaveLength(2);
    expect(body.request.events[1]).toMatchObject({
      type: "TRIAGED",
      fromStatus: "NEW",
      toStatus: "TRIAGED",
      createdAt: "2026-06-15T10:15:00.000Z",
      actor: { id: intakeUserId },
    });

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: { orderBy: { id: "asc" } } },
    });
    expect(persisted.status).toBe("TRIAGED");
    expect(persisted.version).toBe(2);
    expect(persisted.triagedAt?.toISOString()).toBe("2026-06-15T10:15:00.000Z");
    expect(persisted.events).toHaveLength(2);
  });

  it("TR02: Rejects NEW -> ASSIGNED (409 INVALID_TRANSITION, unchanged DB state) and allows TRIAGED -> ASSIGNED by COORDINATOR with one clock read", async () => {
    const req = await createNewRequestViaApi();

    const directAssign = await callStatusPatch(req.id, coord1Cookie, {
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
      expectedVersion: 1,
    });
    expect(directAssign.status).toBe(409);
    expect((await directAssign.json()).error.code).toBe("INVALID_TRANSITION");

    const unchanged = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: { orderBy: { id: "asc" } } },
    });
    expect(unchanged.status).toBe("NEW");
    expect(unchanged.version).toBe(1);
    expect(unchanged.assignedStaffId).toBeNull();
    expect(unchanged.assignedAt).toBeNull();
    expect(unchanged.events).toHaveLength(1);
    expect(unchanged.events.map((e) => e.type)).toEqual(["CREATED"]);

    const triageRes = await callStatusPatch(req.id, intakeCookie, {
      status: "TRIAGED",
      expectedVersion: 1,
    });
    expect(triageRes.status).toBe(200);

    fixedClock.set(new Date("2026-06-15T11:30:00.000Z"));
    const nowSpy = vi.spyOn(fixedClock, "now");
    const assignFromTriaged = await callStatusPatch(req.id, coord1Cookie, {
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
      expectedVersion: 2,
    });
    expect(assignFromTriaged.status).toBe(200);
    expect(nowSpy).toHaveBeenCalledTimes(1);

    const body = await assignFromTriaged.json();
    expectNoInternalFields(body);
    expect(body.request.status).toBe("ASSIGNED");
    expect(body.request.version).toBe(3);
    expect(body.request.assignedStaff).toMatchObject({
      id: tech1UserId,
      name: "Tech One LC",
    });
    expect(body.request.assignedAt).toBe("2026-06-15T11:30:00.000Z");
    expect(body.request.events).toHaveLength(3);
    expect(body.request.events[2]).toMatchObject({
      type: "ASSIGNED",
      fromStatus: "TRIAGED",
      toStatus: "ASSIGNED",
      createdAt: "2026-06-15T11:30:00.000Z",
      actor: { id: coord1UserId },
    });
  });

  it("TR03: ASSIGNED -> ASSIGNED reassigns with REASSIGNED event; same technician returns 422 without version bump or event", async () => {
    const req = await createAssignedRequestViaApi();

    const sameTechRes = await callStatusPatch(req.id, coord1Cookie, {
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
      expectedVersion: 3,
    });
    expect(sameTechRes.status).toBe(422);
    expect((await sameTechRes.json()).error.code).toBe("VALIDATION_ERROR");

    const unchanged = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: true },
    });
    expect(unchanged.version).toBe(3);
    expect(unchanged.assignedStaffId).toBe(tech1UserId);
    expect(unchanged.events).toHaveLength(3);

    fixedClock.set(new Date("2026-06-15T12:00:00.000Z"));
    const reassignRes = await callStatusPatch(req.id, coord1Cookie, {
      status: "ASSIGNED",
      assignedStaffId: tech2UserId,
      expectedVersion: 3,
    });
    expect(reassignRes.status).toBe(200);
    const body = await reassignRes.json();
    expect(body.request.version).toBe(4);
    expect(body.request.assignedStaff).toMatchObject({
      id: tech2UserId,
      name: "Tech Two LC",
    });
    expect(body.request.events).toHaveLength(4);
    expect(body.request.events[3]).toMatchObject({
      type: "REASSIGNED",
      fromStatus: "ASSIGNED",
      toStatus: "ASSIGNED",
      oldValue: {
        assignedStaffId: tech1UserId,
        assignedStaffName: "Tech One LC",
      },
      newValue: {
        assignedStaffId: tech2UserId,
        assignedStaffName: "Tech Two LC",
      },
      createdAt: "2026-06-15T12:00:00.000Z",
    });

    // Old technician loses visibility (404), new technician gains detail visibility (200)
    const oldTechDetail = await requestDetailGet(
      makeAuthRequest(`${BASE_URL}/api/requests/${req.id}`, "GET", tech1Cookie),
      { params: Promise.resolve({ id: req.id }) },
    );
    expect(oldTechDetail.status).toBe(404);

    const newTechDetail = await requestDetailGet(
      makeAuthRequest(`${BASE_URL}/api/requests/${req.id}`, "GET", tech2Cookie),
      { params: Promise.resolve({ id: req.id }) },
    );
    expect(newTechDetail.status).toBe(200);
  });

  it("TR04: Rejects non-existent, non-technician, and inactive technician assignees with 422 TECHNICIAN_NOT_ELIGIBLE", async () => {
    const req = await createTriagedRequestViaApi();

    const inactiveTech = await db.user.create({
      data: {
        name: "Inactive Tech LC",
        email: uniqueEmail("inactive-tech"),
        passwordHash: await hashPassword("TempPass!123"),
        role: "TECHNICIAN",
        isActive: false,
      },
    });
    createdExtraUserIds.push(inactiveTech.id);

    for (const badId of [
      crypto.randomUUID(),
      intakeUserId,
      coord1UserId,
      inactiveTech.id,
    ]) {
      const res = await callStatusPatch(req.id, coord1Cookie, {
        status: "ASSIGNED",
        assignedStaffId: badId,
      });
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("TECHNICIAN_NOT_ELIGIBLE");
    }

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: true },
    });
    expect(persisted.status).toBe("TRIAGED");
    expect(persisted.version).toBe(2);
    expect(persisted.assignedStaffId).toBeNull();
    expect(persisted.events).toHaveLength(2);
  });

  it("TR05: Assigned TECHNICIAN resolves request cleanly with single clock timestamp, trimmed notes, and resolvedLate", async () => {
    // URGENT = +4h from 10:00Z -> dueAt = 14:00Z
    const urgentReq = await createAssignedRequestViaApi("URGENT");

    // Resolve strictly after dueAt (14:00:01Z) -> resolvedLate = true, slaState = COMPLETED
    fixedClock.set(new Date("2026-06-15T14:00:01.000Z"));
    const nowSpy = vi.spyOn(fixedClock, "now");
    const resolveRes = await callStatusPatch(urgentReq.id, tech1Cookie, {
      status: "RESOLVED",
      resolutionNotes: "  Replaced damaged UPS battery  ",
      expectedVersion: 3,
    });
    expect(resolveRes.status).toBe(200);
    expect(nowSpy).toHaveBeenCalledTimes(1);

    const body = await resolveRes.json();
    expectNoInternalFields(body);
    expect(body.request.status).toBe("RESOLVED");
    expect(body.request.version).toBe(4);
    expect(body.request.resolvedAt).toBe("2026-06-15T14:00:01.000Z");
    expect(body.request.resolutionNotes).toBe("Replaced damaged UPS battery");
    expect(body.request.slaState).toBe("COMPLETED");
    expect(body.request.resolvedLate).toBe(true);
    expect(body.request.events[3]).toMatchObject({
      type: "RESOLVED",
      fromStatus: "ASSIGNED",
      toStatus: "RESOLVED",
      note: "Replaced damaged UPS battery",
      createdAt: "2026-06-15T14:00:01.000Z",
    });

    // NORMAL = +24h from 14:00:01Z -> resolved before deadline -> resolvedLate = false
    fixedClock.set(new Date("2026-06-15T15:00:00.000Z"));
    const onTimeReq = await createAssignedRequestViaApi("NORMAL");
    fixedClock.set(new Date("2026-06-15T16:00:00.000Z"));
    const onTimeRes = await callStatusPatch(onTimeReq.id, tech1Cookie, {
      status: "RESOLVED",
      resolutionNotes: "Calibrated thermostat",
    });
    expect(onTimeRes.status).toBe(200);
    const onTimeBody = await onTimeRes.json();
    expect(onTimeBody.request.slaState).toBe("COMPLETED");
    expect(onTimeBody.request.resolvedLate).toBe(false);
  });

  it("TR06: ASSIGNED -> RESOLVED rejects missing/blank notes (422), non-assignee technician (404), and INTAKE/COORDINATOR (403)", async () => {
    const req = await createAssignedRequestViaApi();

    for (const notesPayload of [
      { status: "RESOLVED" },
      { status: "RESOLVED", resolutionNotes: "" },
      { status: "RESOLVED", resolutionNotes: "   \n  " },
    ]) {
      const res = await callStatusPatch(req.id, tech1Cookie, notesPayload);
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("RESOLUTION_NOTES_REQUIRED");
    }

    const otherTechRes = await callStatusPatch(req.id, tech2Cookie, {
      status: "RESOLVED",
      resolutionNotes: "Hijack attempt",
    });
    expect(otherTechRes.status).toBe(404);

    const coordRes = await callStatusPatch(req.id, coord1Cookie, {
      status: "RESOLVED",
      resolutionNotes: "Coordinator resolve attempt",
    });
    expect(coordRes.status).toBe(403);

    const intakeRes = await callStatusPatch(req.id, intakeCookie, {
      status: "RESOLVED",
      resolutionNotes: "Intake resolve attempt",
    });
    expect(intakeRes.status).toBe(403);

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: true },
    });
    expect(persisted.status).toBe("ASSIGNED");
    expect(persisted.version).toBe(3);
    expect(persisted.events).toHaveLength(3);
  });

  it("TR07: RESOLVED -> CLOSED succeeds only for COORDINATOR with single clock timestamp", async () => {
    const req = await createAssignedRequestViaApi();
    await callStatusPatch(req.id, tech1Cookie, {
      status: "RESOLVED",
      resolutionNotes: "Replaced router PSU",
    });

    expect(
      (
        await callStatusPatch(req.id, intakeCookie, {
          status: "CLOSED",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await callStatusPatch(req.id, tech1Cookie, {
          status: "CLOSED",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await callStatusPatch(req.id, tech2Cookie, {
          status: "CLOSED",
        })
      ).status,
    ).toBe(404);

    fixedClock.set(new Date("2026-06-15T18:45:00.000Z"));
    const nowSpy = vi.spyOn(fixedClock, "now");
    const closeRes = await callStatusPatch(req.id, coord1Cookie, {
      status: "CLOSED",
      expectedVersion: 4,
    });
    expect(closeRes.status).toBe(200);
    expect(nowSpy).toHaveBeenCalledTimes(1);

    const body = await closeRes.json();
    expect(body.request.status).toBe("CLOSED");
    expect(body.request.version).toBe(5);
    expect(body.request.closedAt).toBe("2026-06-15T18:45:00.000Z");
    expect(body.request.slaState).toBe("COMPLETED");
    expect(body.request.events[4]).toMatchObject({
      type: "CLOSED",
      fromStatus: "RESOLVED",
      toStatus: "CLOSED",
      createdAt: "2026-06-15T18:45:00.000Z",
    });
  });

  it("TR08: AC02 — Cannot close an unresolved request (NEW/TRIAGED/ASSIGNED) or closed request, nor revert backwards", async () => {
    const newReq = await createNewRequestViaApi();
    const closeNew = await callStatusPatch(newReq.id, coord1Cookie, {
      status: "CLOSED",
    });
    expect(closeNew.status).toBe(409);
    expect((await closeNew.json()).error.code).toBe("INVALID_TRANSITION");

    await callStatusPatch(newReq.id, intakeCookie, { status: "TRIAGED" });
    const closeTriaged = await callStatusPatch(newReq.id, coord1Cookie, {
      status: "CLOSED",
    });
    expect(closeTriaged.status).toBe(409);
    expect((await closeTriaged.json()).error.code).toBe("INVALID_TRANSITION");

    await callStatusPatch(newReq.id, coord1Cookie, {
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
    });
    const closeAssigned = await callStatusPatch(newReq.id, coord1Cookie, {
      status: "CLOSED",
    });
    expect(closeAssigned.status).toBe(409);
    expect((await closeAssigned.json()).error.code).toBe("INVALID_TRANSITION");

    // Backwards attempt: ASSIGNED -> TRIAGED (by INTAKE)
    const backTriage = await callStatusPatch(newReq.id, intakeCookie, {
      status: "TRIAGED",
    });
    expect(backTriage.status).toBe(409);
    expect((await backTriage.json()).error.code).toBe("INVALID_TRANSITION");

    await callStatusPatch(newReq.id, tech1Cookie, {
      status: "RESOLVED",
      resolutionNotes: "Verified circuit continuity",
    });
    await callStatusPatch(newReq.id, coord1Cookie, { status: "CLOSED" });

    const closeClosed = await callStatusPatch(newReq.id, coord1Cookie, {
      status: "CLOSED",
    });
    expect(closeClosed.status).toBe(409);
    expect((await closeClosed.json()).error.code).toBe("INVALID_TRANSITION");

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: newReq.id },
      include: { events: true },
    });
    expect(persisted.status).toBe("CLOSED");
    expect(persisted.version).toBe(5);
    expect(persisted.events).toHaveLength(5);
  });

  it("TR09: Deactivated assigned technician receives 401; COORDINATOR can reassign to another active technician", async () => {
    const tempTech = await createTestUserAndLogin("Temp Tech LC", "TECHNICIAN");
    createdExtraUserIds.push(tempTech.id);

    const req = await createAssignedRequestViaApi("NORMAL", tempTech.id);

    await db.user.update({
      where: { id: tempTech.id },
      data: { isActive: false },
    });

    const noteAttempt = await callProgressNotePost(req.id, tempTech.cookie, {
      note: "Attempt while deactivated",
    });
    expect(noteAttempt.status).toBe(401);

    const resolveAttempt = await callStatusPatch(req.id, tempTech.cookie, {
      status: "RESOLVED",
      resolutionNotes: "Attempt while deactivated",
    });
    expect(resolveAttempt.status).toBe(401);

    const reassignRes = await callStatusPatch(req.id, coord1Cookie, {
      status: "ASSIGNED",
      assignedStaffId: tech1UserId,
      expectedVersion: 3,
    });
    expect(reassignRes.status).toBe(200);
    const body = await reassignRes.json();
    expect(body.request.assignedStaff).toMatchObject({
      id: tech1UserId,
      name: "Tech One LC",
    });
    expect(body.request.version).toBe(4);
  });

  it("TR10: Two coordinators concurrently assigning different technicians from TRIAGED at expectedVersion=2 -> one 200, one 409", async () => {
    const req = await createTriagedRequestViaApi();

    const [res1, res2] = await Promise.all([
      callStatusPatch(req.id, coord1Cookie, {
        status: "ASSIGNED",
        assignedStaffId: tech1UserId,
        expectedVersion: 2,
      }),
      callStatusPatch(req.id, coord2Cookie, {
        status: "ASSIGNED",
        assignedStaffId: tech2UserId,
        expectedVersion: 2,
      }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winnerBody = res1.status === 200 ? await res1.json() : await res2.json();
    const loserBody = res1.status === 409 ? await res1.json() : await res2.json();
    expect(loserBody.error.code).toBe("VERSION_CONFLICT");

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: { orderBy: { id: "asc" } } },
    });
    expect(persisted.status).toBe("ASSIGNED");
    expect(persisted.version).toBe(3);
    expect(persisted.assignedStaffId).toBe(winnerBody.request.assignedStaff.id);
    expect([tech1UserId, tech2UserId]).toContain(persisted.assignedStaffId);
    expect(persisted.events).toHaveLength(3);
    expect(persisted.events.map((e) => e.type)).toEqual([
      "CREATED",
      "TRIAGED",
      "ASSIGNED",
    ]);
  });

  it("TR11: Parallel RESOLVE vs REASSIGN at the same expectedVersion=3 -> one 200, one 409, version=4, consistent events", async () => {
    const req = await createAssignedRequestViaApi();

    const [resolveRes, reassignRes] = await Promise.all([
      callStatusPatch(req.id, tech1Cookie, {
        status: "RESOLVED",
        resolutionNotes: "Completed wiring repair",
        expectedVersion: 3,
      }),
      callStatusPatch(req.id, coord1Cookie, {
        status: "ASSIGNED",
        assignedStaffId: tech2UserId,
        expectedVersion: 3,
      }),
    ]);

    const statuses = [resolveRes.status, reassignRes.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: { orderBy: { id: "asc" } } },
    });
    expect(persisted.version).toBe(4);
    expect(persisted.events).toHaveLength(4);

    if (resolveRes.status === 200) {
      expect((await reassignRes.json()).error.code).toBe("VERSION_CONFLICT");
      expect(persisted.status).toBe("RESOLVED");
      expect(persisted.assignedStaffId).toBe(tech1UserId);
      expect(persisted.events.map((e) => e.type)).toEqual([
        "CREATED",
        "TRIAGED",
        "ASSIGNED",
        "RESOLVED",
      ]);
    } else {
      expect((await resolveRes.json()).error.code).toBe("VERSION_CONFLICT");
      expect(persisted.status).toBe("ASSIGNED");
      expect(persisted.assignedStaffId).toBe(tech2UserId);
      expect(persisted.resolvedAt).toBeNull();
      expect(persisted.events.map((e) => e.type)).toEqual([
        "CREATED",
        "TRIAGED",
        "ASSIGNED",
        "REASSIGNED",
      ]);
    }
  });

  it("TR12: Two concurrent CLOSE requests at the same expectedVersion=4 -> one 200, one 409, version bumped once, 1 CLOSED event", async () => {
    const req = await createAssignedRequestViaApi();
    await callStatusPatch(req.id, tech1Cookie, {
      status: "RESOLVED",
      resolutionNotes: "Replaced valve",
      expectedVersion: 3,
    });

    const [close1, close2] = await Promise.all([
      callStatusPatch(req.id, coord1Cookie, {
        status: "CLOSED",
        expectedVersion: 4,
      }),
      callStatusPatch(req.id, coord2Cookie, {
        status: "CLOSED",
        expectedVersion: 4,
      }),
    ]);

    const statuses = [close1.status, close2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const loserBody = close1.status === 409 ? await close1.json() : await close2.json();
    expect(loserBody.error.code).toBe("VERSION_CONFLICT");

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: { orderBy: { id: "asc" } } },
    });
    expect(persisted.status).toBe("CLOSED");
    expect(persisted.version).toBe(5);
    expect(persisted.events.filter((e) => e.type === "CLOSED")).toHaveLength(1);
    expect(persisted.events).toHaveLength(5);
  });

  it("TR13: Malformed/missing request IDs return 404 (never 500), unknown body fields return 422, unauthenticated returns 401", async () => {
    const unauthStatus = await requestStatusPatch(
      makeJsonRequest(`${BASE_URL}/api/requests/nonexistent/status`, "PATCH", {
        status: "TRIAGED",
      }),
      { params: Promise.resolve({ id: "nonexistent" }) },
    );
    expect(unauthStatus.status).toBe(401);

    const missingStatus = await callStatusPatch("not-a-valid-id", intakeCookie, {
      status: "TRIAGED",
    });
    expect(missingStatus.status).toBe(404);

    const missingNote = await callProgressNotePost(
      "not-a-valid-id",
      tech1Cookie,
      { note: "Checking" },
    );
    expect(missingNote.status).toBe(404);

    const req = await createNewRequestViaApi();
    const extraFieldStatus = await callStatusPatch(req.id, intakeCookie, {
      status: "TRIAGED",
      triagedAt: "2026-06-15T00:00:00.000Z",
    });
    expect(extraFieldStatus.status).toBe(422);
    expect((await extraFieldStatus.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("PN01: Assigned TECHNICIAN records PROGRESS_NOTE while ASSIGNED using single clock timestamp and bumps version", async () => {
    const req = await createAssignedRequestViaApi();

    fixedClock.set(new Date("2026-06-15T13:10:00.000Z"));
    const nowSpy = vi.spyOn(fixedClock, "now");

    const noteRes = await callProgressNotePost(req.id, tech1Cookie, {
      note: "  Arrived onsite; isolating branch circuit  ",
      expectedVersion: 3,
    });
    expect(noteRes.status).toBe(201);
    expect(nowSpy).toHaveBeenCalledTimes(1);

    const body = await noteRes.json();
    expectNoInternalFields(body);
    expect(body.request.status).toBe("ASSIGNED");
    expect(body.request.version).toBe(4);
    expect(body.request.events).toHaveLength(4);
    expect(body.request.events[3]).toMatchObject({
      type: "PROGRESS_NOTE",
      fromStatus: "ASSIGNED",
      toStatus: "ASSIGNED",
      note: "Arrived onsite; isolating branch circuit",
      createdAt: "2026-06-15T13:10:00.000Z",
      actor: { id: tech1UserId },
    });
  });

  it("PN02: Progress notes enforce ASSIGNED-only state, assignee ownership (404), and TECHNICIAN role (403)", async () => {
    const req = await createAssignedRequestViaApi();

    expect(
      (await callProgressNotePost(req.id, intakeCookie, { note: "Intake note" }))
        .status,
    ).toBe(403);
    expect(
      (await callProgressNotePost(req.id, coord1Cookie, { note: "Coord note" }))
        .status,
    ).toBe(403);
    expect(
      (
        await callProgressNotePost(req.id, tech2Cookie, {
          note: "Non-assignee tech note",
        })
      ).status,
    ).toBe(404);

    await callStatusPatch(req.id, tech1Cookie, {
      status: "RESOLVED",
      resolutionNotes: "Done",
    });

    const afterResolve = await callProgressNotePost(req.id, tech1Cookie, {
      note: "Too late note",
    });
    expect(afterResolve.status).toBe(409);
    expect((await afterResolve.json()).error.code).toBe("INVALID_TRANSITION");

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: true },
    });
    expect(
      persisted.events.filter((e) => e.type === "PROGRESS_NOTE"),
    ).toHaveLength(0);
  });

  it("PN03: Progress notes reject blank, oversized (>2000 chars), and unknown fields with 422", async () => {
    const req = await createAssignedRequestViaApi();

    for (const badPayload of [
      { note: "" },
      { note: "    \t  " },
      { note: "x".repeat(2001) },
      { note: "Valid note", extra: true },
    ]) {
      const res = await callProgressNotePost(req.id, tech1Cookie, badPayload);
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("PN04: Parallel PROGRESS_NOTE vs RESOLVE at same expectedVersion=3 -> never records note after RESOLVED", async () => {
    const req = await createAssignedRequestViaApi();

    const [noteRes, resolveRes] = await Promise.all([
      callProgressNotePost(req.id, tech1Cookie, {
        note: "Concurrent field update",
        expectedVersion: 3,
      }),
      callStatusPatch(req.id, tech1Cookie, {
        status: "RESOLVED",
        resolutionNotes: "Resolved concurrently",
        expectedVersion: 3,
      }),
    ]);

    const pairs = [
      { kind: "note", status: noteRes.status },
      { kind: "resolve", status: resolveRes.status },
    ];
    const winners = pairs.filter(
      (p) => p.status === 200 || p.status === 201,
    );
    const losers = pairs.filter((p) => p.status === 409);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: { orderBy: { id: "asc" } } },
    });
    expect(persisted.version).toBe(4);
    expect(persisted.events).toHaveLength(4);

    if (resolveRes.status === 200) {
      expect((await noteRes.json()).error.code).toBe("VERSION_CONFLICT");
      expect(persisted.status).toBe("RESOLVED");
      expect(persisted.events.map((e) => e.type)).toEqual([
        "CREATED",
        "TRIAGED",
        "ASSIGNED",
        "RESOLVED",
      ]);
      expect(
        persisted.events.filter((e) => e.type === "PROGRESS_NOTE"),
      ).toHaveLength(0);
    } else {
      expect((await resolveRes.json()).error.code).toBe("VERSION_CONFLICT");
      expect(persisted.status).toBe("ASSIGNED");
      expect(persisted.resolvedAt).toBeNull();
      expect(persisted.events.map((e) => e.type)).toEqual([
        "CREATED",
        "TRIAGED",
        "ASSIGNED",
        "PROGRESS_NOTE",
      ]);
    }
  });

  it("PN05: Progress note accepts exactly 2000 characters and rejects 2001 characters with 422", async () => {
    const req = await createAssignedRequestViaApi();

    const maxNote = "m".repeat(2000);
    const okRes = await callProgressNotePost(req.id, tech1Cookie, {
      note: maxNote,
      expectedVersion: 3,
    });
    expect(okRes.status).toBe(201);
    const okBody = await okRes.json();
    expect(okBody.request.version).toBe(4);
    expect(okBody.request.events[3].note).toBe(maxNote);
    expect(okBody.request.events[3].note).toHaveLength(2000);

    const tooLongRes = await callProgressNotePost(req.id, tech1Cookie, {
      note: "n".repeat(2001),
      expectedVersion: 4,
    });
    expect(tooLongRes.status).toBe(422);
    expect((await tooLongRes.json()).error.code).toBe("VALIDATION_ERROR");

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: { orderBy: { id: "asc" } } },
    });
    expect(persisted.version).toBe(4);
    expect(persisted.events).toHaveLength(4);
  });

  it("TR14: Invalid expectedVersion (0, 1.5, '1') returns 422 on both PATCH /status and POST /progress-notes", async () => {
    const req = await createAssignedRequestViaApi();

    for (const badVersion of [0, 1.5, "1"]) {
      const statusRes = await callStatusPatch(req.id, tech1Cookie, {
        status: "RESOLVED",
        resolutionNotes: "Done",
        expectedVersion: badVersion,
      });
      expect(statusRes.status).toBe(422);
      expect((await statusRes.json()).error.code).toBe("VALIDATION_ERROR");

      const noteRes = await callProgressNotePost(req.id, tech1Cookie, {
        note: "Checking pressure",
        expectedVersion: badVersion,
      });
      expect(noteRes.status).toBe(422);
      expect((await noteRes.json()).error.code).toBe("VALIDATION_ERROR");
    }

    const persisted = await db.request.findUniqueOrThrow({
      where: { id: req.id },
      include: { events: true },
    });
    expect(persisted.status).toBe("ASSIGNED");
    expect(persisted.version).toBe(3);
    expect(persisted.events).toHaveLength(3);
  });
});
