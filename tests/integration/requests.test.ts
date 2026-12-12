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
import {
  GET as requestDetailGet,
  PATCH as requestDetailPatch,
} from "@/app/api/requests/[id]/route";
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

const SUITE_EMAIL_DOMAIN = "@req-integ.test";
const BASE_URL = "http://localhost:3000";

const FORBIDDEN_INTERNAL_KEYS = new Set([
  "createdById",
  "customerId",
  "locationId",
  "assignedStaffId",
  "actorId",
  "requestId",
  "emailNormalized",
  "phoneNormalized",
  "passwordHash",
]);

function expectNoInternalFields(value: unknown, path = "root"): void {
  if (Array.isArray(value)) {
    value.forEach((item, idx) =>
      expectNoInternalFields(item, `${path}[${idx}]`),
    );
    return;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      expect(
        FORBIDDEN_INTERNAL_KEYS.has(key),
        `${path} must not expose internal field "${key}"`,
      ).toBe(false);
      const child = obj[key];
      if (child && typeof child === "object") {
        expectNoInternalFields(child, `${path}.${key}`);
      }
    }
  }
}

describe("Day 3 Service Requests Creation, SLA, Idempotency & Edit Integration Tests", () => {
  let db: PrismaClient;
  const runId = crypto.randomUUID().slice(0, 8);
  let seq = 0;

  let fixedClock: FixedClock;
  let clockSpy: ReturnType<typeof vi.spyOn> | null = null;

  let intakeUserId = "";
  let intake2UserId = "";
  let tech1UserId = "";

  let intakeCookie = "";
  let intake2Cookie = "";
  let coordinatorCookie = "";
  let tech1Cookie = "";
  let tech2Cookie = "";

  const createdCustomerIds: string[] = [];
  const createdRequestIds: string[] = [];

  const uniqueEmail = (tag: string) =>
    `${runId}-${tag}-${++seq}${SUITE_EMAIL_DOMAIN}`;

  const uniquePhone = () => {
    const num =
      1000000 + ((parseInt(runId.slice(0, 4), 16) + ++seq * 17) % 8999999);
    return `+9477${String(num).slice(0, 7)}`;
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

  async function createSeededCustomer(options?: {
    twoLocations?: boolean;
    inactive?: boolean;
  }) {
    const locations = options?.twoLocations
      ? [
          { label: "HQ Colombo", address: "10 Galle Rd, Colombo 03" },
          { label: "Kandy Depot", address: "25 Peradeniya Rd, Kandy" },
        ]
      : [{ label: "Main Site", address: "55 Marine Dr, Colombo 04" }];

    const customer = await createCustomer(db, fixedClock, {
      name: `Test Customer ${runId}-${++seq}`,
      email: uniqueEmail("cust"),
      phone: uniquePhone(),
      allowDuplicate: true,
      locations,
    });
    createdCustomerIds.push(customer.id);

    if (options?.inactive) {
      await db.customer.update({
        where: { id: customer.id },
        data: { status: "INACTIVE" },
      });
    }

    return customer;
  }

  interface ApiRequestShape {
    id: string;
    reference: string;
    clientRequestId: string;
    category: string;
    title: string;
    description: string;
    priority: "URGENT" | "NORMAL" | "LOW";
    status: string;
    version: number;
    createdAt: string;
    dueAt: string;
    slaState: string;
    resolvedLate: boolean;
    customer: { id: string; reference: string; name: string };
    location: { id: string; label: string; address: string };
    assignedStaff: { id: string; name: string } | null;
    events: Array<{
      id: number;
      type: string;
      fromStatus: string | null;
      toStatus: string | null;
      oldValue: Record<string, unknown> | null;
      newValue: Record<string, unknown> | null;
      note: string | null;
      createdAt: string;
      actor: { id: string; name: string };
    }>;
  }

  interface ApiResponseBody {
    request: ApiRequestShape;
    error: { code: string; message: string; details: unknown };
  }

  async function apiPostRequest(
    body: unknown,
    cookie: string = intakeCookie,
  ): Promise<{ res: Response; body: ApiResponseBody }> {
    const res = await requestsPost(
      makeJsonRequest(`${BASE_URL}/api/requests`, "POST", body, { cookie }),
    );
    const json = (await res.json()) as ApiResponseBody;
    if (json?.request?.id) {
      createdRequestIds.push(json.request.id);
    }
    return { res, body: json };
  }

  async function apiGetRequest(
    id: string,
    cookie: string = intakeCookie,
  ): Promise<{ res: Response; body: ApiResponseBody }> {
    const res = await requestDetailGet(
      makeAuthRequest(`${BASE_URL}/api/requests/${id}`, "GET", cookie),
      { params: Promise.resolve({ id }) },
    );
    return { res, body: (await res.json()) as ApiResponseBody };
  }

  async function apiPatchRequest(
    id: string,
    body: unknown,
    cookie: string = intakeCookie,
  ): Promise<{ res: Response; body: ApiResponseBody }> {
    const res = await requestDetailPatch(
      makeJsonRequest(`${BASE_URL}/api/requests/${id}`, "PATCH", body, {
        cookie,
      }),
      { params: Promise.resolve({ id }) },
    );
    return { res, body: (await res.json()) as ApiResponseBody };
  }

  beforeAll(async () => {
    assertTestDatabaseSafety();
    db = getTestPrisma();
    await cleanupSuiteOrphans();

    const password = "Day3TestPassword!1";
    const passwordHash = await hashPassword(password);

    const createAndLogin = async (
      role: "INTAKE" | "COORDINATOR" | "TECHNICIAN",
      tag: string,
    ) => {
      const email = uniqueEmail(tag);
      const user = await db.user.create({
        data: {
          name: `Req ${tag} (${runId})`,
          email,
          passwordHash,
          role,
          isActive: true,
        },
        select: { id: true, email: true },
      });
      const loginRes = await loginPost(
        makeJsonRequest(`${BASE_URL}/api/auth/login`, "POST", {
          email: user.email,
          password,
        }),
      );
      expect(loginRes.status).toBe(200);
      return { id: user.id, cookie: extractSessionCookie(loginRes) };
    };

    const uIntake = await createAndLogin("INTAKE", "intake-1");
    const uIntake2 = await createAndLogin("INTAKE", "intake-2");
    const uCoord = await createAndLogin("COORDINATOR", "coord");
    const uTech1 = await createAndLogin("TECHNICIAN", "tech-1");
    const uTech2 = await createAndLogin("TECHNICIAN", "tech-2");

    intakeUserId = uIntake.id;
    intakeCookie = uIntake.cookie;
    intake2UserId = uIntake2.id;
    intake2Cookie = uIntake2.cookie;
    coordinatorCookie = uCoord.cookie;
    tech1UserId = uTech1.id;
    tech1Cookie = uTech1.cookie;
    tech2Cookie = uTech2.cookie;
  });

  beforeEach(() => {
    fixedClock = new FixedClock("2026-01-15T12:00:00.000Z");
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
    try {
      await cleanupRunEntities();
      await cleanupSuiteOrphans();
    } finally {
      await disconnectTestPrisma();
    }
  });

  it("RQ01 – create persists correctly for URGENT, NORMAL, LOW with clock timestamps, SLA dueAt, and one CREATED event", async () => {
    const customer = await createSeededCustomer();
    const locationId = customer.locations![0].id;

    const priorities = [
      { priority: "URGENT" as const, expectedDue: "2026-01-15T16:00:00.000Z" },
      { priority: "NORMAL" as const, expectedDue: "2026-01-16T12:00:00.000Z" },
      { priority: "LOW" as const, expectedDue: "2026-01-18T12:00:00.000Z" },
    ];

    for (const item of priorities) {
      const key = uniqueClientKey(`rq01-${item.priority.toLowerCase()}`);
      const { res, body } = await apiPostRequest({
        clientRequestId: key,
        customerId: customer.id,
        locationId,
        category: "HVAC",
        title: ` ${item.priority} chiller check `,
        description: ` Inspect ${item.priority} unit `,
        priority: item.priority,
      });

      expect(res.status).toBe(201);
      expect(res.headers.get("Idempotent-Replayed")).toBeNull();
      expectNoInternalFields(body.request, `RQ01-${item.priority}`);

      expect(body.request.reference).toMatch(/^REQ-\d{6,}$/);
      expect(body.request.status).toBe("NEW");
      expect(body.request.version).toBe(1);
      expect(body.request.title).toBe(`${item.priority} chiller check`);
      expect(body.request.description).toBe(`Inspect ${item.priority} unit`);
      expect(body.request.createdAt).toBe("2026-01-15T12:00:00.000Z");
      expect(body.request.dueAt).toBe(item.expectedDue);
      expect(body.request.slaState).toBe("ON_TRACK");
      expect(body.request.resolvedLate).toBe(false);
      expect(body.request.events).toHaveLength(1);
      expect(body.request.events[0].type).toBe("CREATED");
      expect(body.request.events[0].toStatus).toBe("NEW");

      const persisted = await db.request.findUnique({
        where: { id: body.request.id },
        include: { events: { orderBy: { id: "asc" } } },
      });
      expect(persisted).not.toBeNull();
      expect(persisted!.createdById).toBe(intakeUserId);
      expect(persisted!.createdAt.toISOString()).toBe(
        "2026-01-15T12:00:00.000Z",
      );
      expect(persisted!.dueAt.toISOString()).toBe(item.expectedDue);
      expect(persisted!.status).toBe("NEW");
      expect(persisted!.version).toBe(1);
      expect(persisted!.events).toHaveLength(1);
      expect(persisted!.events[0].type).toBe("CREATED");
      expect(persisted!.events[0].toStatus).toBe("NEW");
      expect(persisted!.events[0].createdAt.toISOString()).toBe(
        "2026-01-15T12:00:00.000Z",
      );
    }
  });

  it("RQ02 – one customer with two locations creates two separate requests (AC01)", async () => {
    const customer = await createSeededCustomer({ twoLocations: true });
    const locA = customer.locations![0];
    const locB = customer.locations![1];

    const r1 = await apiPostRequest({
      clientRequestId: uniqueClientKey("rq02-a"),
      customerId: customer.id,
      locationId: locA.id,
      category: "ELECTRICAL",
      title: "Panel trip at HQ",
      description: "Main breaker tripped",
      priority: "URGENT",
    });
    const r2 = await apiPostRequest({
      clientRequestId: uniqueClientKey("rq02-b"),
      customerId: customer.id,
      locationId: locB.id,
      category: "PLUMBING",
      title: "Pipe leak at Depot",
      description: "Water pressure drop",
      priority: "NORMAL",
    });

    expect(r1.res.status).toBe(201);
    expect(r2.res.status).toBe(201);
    expect(r1.body.request.id).not.toBe(r2.body.request.id);
    expect(r1.body.request.reference).not.toBe(r2.body.request.reference);
    expect(r1.body.request.location.id).toBe(locA.id);
    expect(r2.body.request.location.id).toBe(locB.id);

    const rows = await db.request.findMany({
      where: { customerId: customer.id },
    });
    expect(rows).toHaveLength(2);
  });

  it("RQ03 – location of another customer is rejected with 422 LOCATION_CUSTOMER_MISMATCH and writes zero rows (AC01)", async () => {
    const customerA = await createSeededCustomer();
    const customerB = await createSeededCustomer();
    const otherLocationId = customerB.locations![0].id;

    const beforeCount = await db.request.count({
      where: { customerId: { in: [customerA.id, customerB.id] } },
    });
    expect(beforeCount).toBe(0);

    const { res, body } = await apiPostRequest({
      clientRequestId: uniqueClientKey("rq03-mismatch"),
      customerId: customerA.id,
      locationId: otherLocationId,
      category: "GENERAL",
      title: "Cross-customer location",
      description: "Should be rejected",
      priority: "NORMAL",
    });

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("LOCATION_CUSTOMER_MISMATCH");

    const afterCount = await db.request.count({
      where: { customerId: { in: [customerA.id, customerB.id] } },
    });
    expect(afterCount).toBe(0);
  });

  it("RQ04 – inactive customer rejected with 422 CUSTOMER_INACTIVE and zero rows", async () => {
    const inactiveCustomer = await createSeededCustomer({ inactive: true });

    const { res, body } = await apiPostRequest({
      clientRequestId: uniqueClientKey("rq04-inactive"),
      customerId: inactiveCustomer.id,
      locationId: inactiveCustomer.locations![0].id,
      category: "GENERAL",
      title: "Inactive customer request",
      description: "Must fail",
      priority: "LOW",
    });

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("CUSTOMER_INACTIVE");
    expect(
      await db.request.count({ where: { customerId: inactiveCustomer.id } }),
    ).toBe(0);
  });

  it("RQ05 – unknown customer returns 404 NOT_FOUND", async () => {
    const fakeCustomerId = crypto.randomUUID();
    const fakeLocationId = crypto.randomUUID();

    const { res, body } = await apiPostRequest({
      clientRequestId: uniqueClientKey("rq05-missing"),
      customerId: fakeCustomerId,
      locationId: fakeLocationId,
      category: "GENERAL",
      title: "Unknown customer",
      description: "Should return 404",
      priority: "NORMAL",
    });

    expect(res.status).toBe(404);
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("RQ06 – same clientRequestId and same payload returns 200 with Idempotent-Replayed: true and zero new rows (AC04)", async () => {
    const customer = await createSeededCustomer();
    const payload = {
      clientRequestId: uniqueClientKey("rq06-replay"),
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "NETWORK",
      title: "Router outage",
      description: "Core router unreachable",
      priority: "URGENT",
    };

    const first = await apiPostRequest(payload);
    expect(first.res.status).toBe(201);

    // Advance clock before replay to verify original createdAt/dueAt are preserved
    fixedClock.advanceMs(60 * 60 * 1000);
    const replay = await apiPostRequest(payload);

    expect(replay.res.status).toBe(200);
    expect(replay.res.headers.get("Idempotent-Replayed")).toBe("true");
    expect(replay.body.request.id).toBe(first.body.request.id);
    expect(replay.body.request.reference).toBe(first.body.request.reference);
    expect(replay.body.request.createdAt).toBe(first.body.request.createdAt);
    expect(replay.body.request.dueAt).toBe(first.body.request.dueAt);

    expect(
      await db.request.count({ where: { customerId: customer.id } }),
    ).toBe(1);
    expect(
      await db.requestEvent.count({ where: { requestId: first.body.request.id } }),
    ).toBe(1);
  });

  it("RQ07 – same key with different payload returns 422 IDEMPOTENCY_KEY_REUSED and leaves original unchanged", async () => {
    const customer = await createSeededCustomer();
    const key = uniqueClientKey("rq07-reused");
    const originalPayload = {
      clientRequestId: key,
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "HVAC",
      title: "Original title",
      description: "Original description",
      priority: "NORMAL",
    };

    const first = await apiPostRequest(originalPayload);
    expect(first.res.status).toBe(201);

    const conflict = await apiPostRequest({
      ...originalPayload,
      priority: "URGENT",
    });

    expect(conflict.res.status).toBe(422);
    expect(conflict.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");

    const persisted = await db.request.findUnique({
      where: { id: first.body.request.id },
      include: { events: true },
    });
    expect(persisted?.priority).toBe("NORMAL");
    expect(persisted?.events).toHaveLength(1);
    expect(
      await db.request.count({ where: { customerId: customer.id } }),
    ).toBe(1);
  });

  it("RQ08 – ten parallel submissions with the same key produce one 201, nine 200 replays, one row, and one CREATED event", async () => {
    const customer = await createSeededCustomer();
    const key = uniqueClientKey("rq08-parallel");
    const payload = {
      clientRequestId: key,
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "INSTALLATION",
      title: "Parallel idempotency check",
      description: "Ten concurrent requests",
      priority: "NORMAL",
    };

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        requestsPost(
          makeJsonRequest(`${BASE_URL}/api/requests`, "POST", payload, {
            cookie: intakeCookie,
          }),
        ),
      ),
    );

    const parsed = await Promise.all(
      responses.map(async (res) => ({
        status: res.status,
        replayedHeader: res.headers.get("Idempotent-Replayed"),
        body: await res.json(),
      })),
    );

    for (const item of parsed) {
      if (item.body?.request?.id && !createdRequestIds.includes(item.body.request.id)) {
        createdRequestIds.push(item.body.request.id);
      }
    }

    const createdResponses = parsed.filter((p) => p.status === 201);
    const replayResponses = parsed.filter((p) => p.status === 200);

    expect(createdResponses).toHaveLength(1);
    expect(replayResponses).toHaveLength(9);
    for (const r of replayResponses) {
      expect(r.replayedHeader).toBe("true");
    }

    const expectedId = createdResponses[0].body.request.id;
    const expectedRef = createdResponses[0].body.request.reference;
    for (const p of parsed) {
      expect(p.body.request.id).toBe(expectedId);
      expect(p.body.request.reference).toBe(expectedRef);
    }

    const dbCount = await db.request.count({
      where: { createdById: intakeUserId, clientRequestId: key },
    });
    expect(dbCount).toBe(1);

    const eventRows = await db.requestEvent.findMany({
      where: { requestId: expectedId },
    });
    expect(eventRows).toHaveLength(1);
    expect(eventRows[0].type).toBe("CREATED");
  });

  it("RQ09 – same key from a different creator creates a separate request", async () => {
    const customer = await createSeededCustomer();
    const sharedKey = uniqueClientKey("rq09-shared");
    const payload = {
      clientRequestId: sharedKey,
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "GENERAL",
      title: "Shared key across creators",
      description: "Scoped per createdById",
      priority: "LOW",
    };

    const r1 = await apiPostRequest(payload, intakeCookie);
    const r2 = await apiPostRequest(payload, intake2Cookie);

    expect(r1.res.status).toBe(201);
    expect(r2.res.status).toBe(201);
    expect(r1.body.request.id).not.toBe(r2.body.request.id);
    expect(r1.body.request.reference).not.toBe(r2.body.request.reference);

    const row1 = await db.request.findUnique({ where: { id: r1.body.request.id } });
    const row2 = await db.request.findUnique({ where: { id: r2.body.request.id } });
    expect(row1?.createdById).toBe(intakeUserId);
    expect(row2?.createdById).toBe(intake2UserId);
  });

  it("RQ10 – parallel submissions with different keys get distinct references", async () => {
    const customer = await createSeededCustomer();
    const locationId = customer.locations![0].id;

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        apiPostRequest({
          clientRequestId: uniqueClientKey(`rq10-p${idx}`),
          customerId: customer.id,
          locationId,
          category: "ELECTRICAL",
          title: `Parallel distinct ${idx}`,
          description: "Distinct keys",
          priority: "NORMAL",
        }),
      ),
    );

    const refs = new Set<string>();
    for (const r of results) {
      expect(r.res.status).toBe(201);
      refs.add(r.body.request.reference);
    }
    expect(refs.size).toBe(5);
  });

  it("RQ11 – replay after the customer became inactive still returns 200 with original request", async () => {
    const customer = await createSeededCustomer();
    const payload = {
      clientRequestId: uniqueClientKey("rq11-inactive-replay"),
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "PLUMBING",
      title: "Before deactivation",
      description: "Created while active",
      priority: "NORMAL",
    };

    const created = await apiPostRequest(payload);
    expect(created.res.status).toBe(201);

    await db.customer.update({
      where: { id: customer.id },
      data: { status: "INACTIVE" },
    });

    const replay = await apiPostRequest(payload);
    expect(replay.res.status).toBe(200);
    expect(replay.res.headers.get("Idempotent-Replayed")).toBe("true");
    expect(replay.body.request.id).toBe(created.body.request.id);
    expect(replay.body.request.reference).toBe(created.body.request.reference);
  });

  it("RQ12 – validation failures return 422 VALIDATION_ERROR with zero rows written", async () => {
    const customer = await createSeededCustomer();
    const validBase = {
      clientRequestId: uniqueClientKey("rq12-valid"),
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "HVAC",
      title: "Valid title",
      description: "Valid description",
      priority: "NORMAL",
    };

    const invalidPayloads: unknown[] = [
      { ...validBase, clientRequestId: uniqueClientKey("rq12-1"), unknownField: "x" },
      { ...validBase, clientRequestId: uniqueClientKey("rq12-2"), createdAt: "2026-01-01T00:00:00.000Z" },
      { ...validBase, clientRequestId: uniqueClientKey("rq12-3"), dueAt: "2026-01-02T00:00:00.000Z" },
      { ...validBase, clientRequestId: uniqueClientKey("rq12-4"), priority: "CRITICAL" },
      { ...validBase, clientRequestId: uniqueClientKey("rq12-5"), category: "UNKNOWN_CAT" },
      { ...validBase, clientRequestId: uniqueClientKey("rq12-6"), title: "   " },
      { ...validBase, clientRequestId: uniqueClientKey("rq12-7"), title: "T".repeat(161) },
      { ...validBase, clientRequestId: "bad key!" },
    ];

    for (const payload of invalidPayloads) {
      const { res, body } = await apiPostRequest(payload);
      expect(res.status).toBe(422);
      expect(body.error.code).toBe("VALIDATION_ERROR");
    }

    expect(
      await db.request.count({ where: { customerId: customer.id } }),
    ).toBe(0);
  });

  it("RQ13 – authorization matrix for POST and GET detail (technician isolation returns 404)", async () => {
    const customer = await createSeededCustomer();
    const locationId = customer.locations![0].id;

    // POST unauthenticated -> 401; COORDINATOR / TECHNICIAN -> 403
    const unauthPost = await requestsPost(
      makeJsonRequest(`${BASE_URL}/api/requests`, "POST", {
        clientRequestId: uniqueClientKey("rq13-unauth"),
        customerId: customer.id,
        locationId,
        category: "GENERAL",
        title: "Unauth",
        description: "Fail",
        priority: "NORMAL",
      }),
    );
    expect(unauthPost.status).toBe(401);

    for (const forbiddenCookie of [coordinatorCookie, tech1Cookie]) {
      const res = await requestsPost(
        makeJsonRequest(
          `${BASE_URL}/api/requests`,
          "POST",
          {
            clientRequestId: uniqueClientKey("rq13-forb"),
            customerId: customer.id,
            locationId,
            category: "GENERAL",
            title: "Forbidden",
            description: "Fail",
            priority: "NORMAL",
          },
          { cookie: forbiddenCookie },
        ),
      );
      expect(res.status).toBe(403);
    }

    // Create an unassigned request via INTAKE and an assigned request fixture for tech1
    const unassignedRes = await apiPostRequest({
      clientRequestId: uniqueClientKey("rq13-unassigned"),
      customerId: customer.id,
      locationId,
      category: "NETWORK",
      title: "Unassigned request",
      description: "Not assigned yet",
      priority: "NORMAL",
    });
    expect(unassignedRes.res.status).toBe(201);

    const assignedFixture = await db.request.create({
      data: {
        reference: `REQ-T${runId.slice(0, 5)}-${++seq}`,
        clientRequestId: uniqueClientKey("rq13-assigned"),
        createdById: intakeUserId,
        customerId: customer.id,
        locationId,
        category: "ELECTRICAL",
        title: "Assigned to tech 1",
        description: "Direct test fixture",
        priority: "URGENT",
        status: "ASSIGNED",
        assignedStaffId: tech1UserId,
        createdAt: new Date("2026-01-15T12:00:00.000Z"),
        dueAt: new Date("2026-01-15T16:00:00.000Z"),
        assignedAt: new Date("2026-01-15T12:30:00.000Z"),
        version: 2,
      },
      select: { id: true },
    });
    createdRequestIds.push(assignedFixture.id);

    // Unauthenticated GET -> 401
    expect((await apiGetRequest(assignedFixture.id, "")).res.status).toBe(401);

    // INTAKE and COORDINATOR can read both
    expect((await apiGetRequest(unassignedRes.body.request.id, intakeCookie)).res.status).toBe(200);
    expect((await apiGetRequest(unassignedRes.body.request.id, coordinatorCookie)).res.status).toBe(200);
    expect((await apiGetRequest(assignedFixture.id, intakeCookie)).res.status).toBe(200);
    expect((await apiGetRequest(assignedFixture.id, coordinatorCookie)).res.status).toBe(200);

    // TECHNICIAN 1 can read assignedFixture (200), gets 404 on unassigned
    const tech1Assigned = await apiGetRequest(assignedFixture.id, tech1Cookie);
    expect(tech1Assigned.res.status).toBe(200);
    expect(tech1Assigned.body.request.assignedStaff).toEqual({
      id: tech1UserId,
      name: expect.any(String),
    });

    const tech1Unassigned = await apiGetRequest(
      unassignedRes.body.request.id,
      tech1Cookie,
    );
    expect(tech1Unassigned.res.status).toBe(404);

    // TECHNICIAN 2 gets 404 (not 403) on request assigned to tech1
    const tech2Other = await apiGetRequest(assignedFixture.id, tech2Cookie);
    expect(tech2Other.res.status).toBe(404);
    expect(tech2Other.body.error.code).toBe("NOT_FOUND");
  });

  it("RQ14 – GET detail returns events ordered by id ascending with expected shape and no internal fields", async () => {
    const customer = await createSeededCustomer();
    const created = await apiPostRequest({
      clientRequestId: uniqueClientKey("rq14-detail"),
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "HVAC",
      title: "Detail check",
      description: "Verify shape and events order",
      priority: "URGENT",
    });
    expect(created.res.status).toBe(201);

    fixedClock.advanceMs(60 * 60 * 1000);
    const patched = await apiPatchRequest(created.body.request.id, {
      title: "Detail check updated",
      expectedVersion: 1,
    });
    expect(patched.res.status).toBe(200);

    // Advance clock to exact dueAt -> DUE_NOW
    fixedClock.set("2026-01-15T16:00:00.000Z");
    const detail = await apiGetRequest(created.body.request.id, coordinatorCookie);

    expect(detail.res.status).toBe(200);
    expectNoInternalFields(detail.body.request, "GET /api/requests/[id]");
    expect(detail.body.request.customer).toEqual({
      id: customer.id,
      reference: customer.reference,
      name: customer.name,
    });
    expect(detail.body.request.location).toEqual({
      id: customer.locations![0].id,
      label: customer.locations![0].label,
      address: customer.locations![0].address,
    });
    expect(detail.body.request.assignedStaff).toBeNull();
    expect(detail.body.request.slaState).toBe("DUE_NOW");
    expect(detail.body.request.resolvedLate).toBe(false);

    const events = detail.body.request.events;
    expect(events).toHaveLength(2);
    expect(events[0].id).toBeLessThan(events[1].id);
    expect(events[0]).toMatchObject({
      type: "CREATED",
      fromStatus: null,
      toStatus: "NEW",
      oldValue: null,
      newValue: null,
      note: null,
      actor: { id: intakeUserId, name: expect.any(String) },
    });
    expect(events[1]).toMatchObject({
      type: "EDITED",
      fromStatus: null,
      toStatus: null,
      oldValue: { title: "Detail check" },
      newValue: { title: "Detail check updated" },
      note: null,
      actor: { id: intakeUserId, name: expect.any(String) },
    });

    // Unknown request id -> 404
    const missing = await apiGetRequest(crypto.randomUUID(), intakeCookie);
    expect(missing.res.status).toBe(404);
  });

  it("ED01 – edit allowed fields in NEW and TRIAGED bumps version and writes EDITED event", async () => {
    const customer = await createSeededCustomer({ twoLocations: true });
    const locA = customer.locations![0].id;
    const locB = customer.locations![1].id;

    const created = await apiPostRequest({
      clientRequestId: uniqueClientKey("ed01-create"),
      customerId: customer.id,
      locationId: locA,
      category: "GENERAL",
      title: "Initial title",
      description: "Initial description",
      priority: "NORMAL",
    });
    expect(created.res.status).toBe(201);

    const edited = await apiPatchRequest(created.body.request.id, {
      title: "Updated title",
      description: "Updated description",
      category: "PLUMBING",
      locationId: locB,
      expectedVersion: 1,
    });

    expect(edited.res.status).toBe(200);
    expect(edited.body.request.version).toBe(2);
    expect(edited.body.request.title).toBe("Updated title");
    expect(edited.body.request.description).toBe("Updated description");
    expect(edited.body.request.category).toBe("PLUMBING");
    expect(edited.body.request.location.id).toBe(locB);

    // Simulate TRIAGED request and edit in TRIAGED as well
    await db.request.update({
      where: { id: created.body.request.id },
      data: {
        status: "TRIAGED",
        triagedAt: new Date("2026-01-15T12:15:00.000Z"),
      },
    });

    const editedTriaged = await apiPatchRequest(created.body.request.id, {
      title: "Triaged edit",
      expectedVersion: 2,
    });
    expect(editedTriaged.res.status).toBe(200);
    expect(editedTriaged.body.request.version).toBe(3);

    const persisted = await db.request.findUnique({
      where: { id: created.body.request.id },
      include: { events: { orderBy: { id: "asc" } } },
    });
    expect(persisted?.version).toBe(3);
    expect(persisted?.events).toHaveLength(3);
    expect(persisted?.events[1].type).toBe("EDITED");
    expect(persisted?.events[1].oldValue).toEqual({
      title: "Initial title",
      description: "Initial description",
      category: "GENERAL",
      locationId: locA,
    });
    expect(persisted?.events[1].newValue).toEqual({
      title: "Updated title",
      description: "Updated description",
      category: "PLUMBING",
      locationId: locB,
    });
  });

  it("ED02 – priority change recalculates dueAt from ORIGINAL createdAt and records dueAt in EDITED event", async () => {
    const customer = await createSeededCustomer();
    const created = await apiPostRequest({
      clientRequestId: uniqueClientKey("ed02-prio"),
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "ELECTRICAL",
      title: "Priority shift",
      description: "Created as NORMAL at 12:00Z",
      priority: "NORMAL",
    });
    expect(created.res.status).toBe(201);
    expect(created.body.request.dueAt).toBe("2026-01-16T12:00:00.000Z");

    // Advance clock +2 hours before editing priority to URGENT
    fixedClock.advanceMs(2 * 60 * 60 * 1000); // 14:00Z

    const edited = await apiPatchRequest(created.body.request.id, {
      priority: "URGENT",
      expectedVersion: 1,
    });

    expect(edited.res.status).toBe(200);
    // DueAt must be 12:00Z + 4h = 16:00Z (NOT 14:00Z + 4h = 18:00Z)
    expect(edited.body.request.createdAt).toBe("2026-01-15T12:00:00.000Z");
    expect(edited.body.request.dueAt).toBe("2026-01-15T16:00:00.000Z");

    const events = edited.body.request.events;
    expect(events).toHaveLength(2);
    expect(events[1].type).toBe("EDITED");
    expect(events[1].createdAt).toBe("2026-01-15T14:00:00.000Z");
    expect(events[1].oldValue).toEqual({
      priority: "NORMAL",
      dueAt: "2026-01-16T12:00:00.000Z",
    });
    expect(events[1].newValue).toEqual({
      priority: "URGENT",
      dueAt: "2026-01-15T16:00:00.000Z",
    });
  });

  it("ED03 – cross-customer locationId on PATCH is rejected with 422 LOCATION_CUSTOMER_MISMATCH and changes nothing", async () => {
    const customerA = await createSeededCustomer();
    const customerB = await createSeededCustomer();

    const created = await apiPostRequest({
      clientRequestId: uniqueClientKey("ed03-cross"),
      customerId: customerA.id,
      locationId: customerA.locations![0].id,
      category: "GENERAL",
      title: "Cross-location edit",
      description: "Must fail",
      priority: "NORMAL",
    });
    expect(created.res.status).toBe(201);

    const edited = await apiPatchRequest(created.body.request.id, {
      locationId: customerB.locations![0].id,
      expectedVersion: 1,
    });
    expect(edited.res.status).toBe(422);
    expect(edited.body.error.code).toBe("LOCATION_CUSTOMER_MISMATCH");

    const persisted = await db.request.findUnique({
      where: { id: created.body.request.id },
      include: { events: true },
    });
    expect(persisted?.locationId).toBe(customerA.locations![0].id);
    expect(persisted?.version).toBe(1);
    expect(persisted?.events).toHaveLength(1);
  });

  it("ED04 – editing is rejected (409 REQUEST_NOT_EDITABLE) for ASSIGNED, RESOLVED, and CLOSED fixtures", async () => {
    const customer = await createSeededCustomer();
    const locationId = customer.locations![0].id;

    const statuses = ["ASSIGNED", "RESOLVED", "CLOSED"] as const;
    for (const st of statuses) {
      const fixture = await db.request.create({
        data: {
          reference: `REQ-E4-${runId.slice(0, 4)}-${++seq}`,
          clientRequestId: uniqueClientKey(`ed04-${st.toLowerCase()}`),
          createdById: intakeUserId,
          customerId: customer.id,
          locationId,
          category: "HVAC",
          title: `Fixture ${st}`,
          description: "Non-editable status",
          priority: "NORMAL",
          status: st,
          assignedStaffId: tech1UserId,
          createdAt: new Date("2026-01-15T12:00:00.000Z"),
          dueAt: new Date("2026-01-16T12:00:00.000Z"),
          ...(st === "RESOLVED" || st === "CLOSED"
            ? {
                resolvedAt: new Date("2026-01-15T15:00:00.000Z"),
                resolutionNotes: "Fixed in test fixture",
              }
            : {}),
          ...(st === "CLOSED"
            ? { closedAt: new Date("2026-01-15T16:00:00.000Z") }
            : {}),
          version: 3,
        },
        select: { id: true },
      });
      createdRequestIds.push(fixture.id);

      const res = await apiPatchRequest(fixture.id, {
        title: "Should be blocked",
      });
      expect(res.res.status).toBe(409);
      expect(res.body.error.code).toBe("REQUEST_NOT_EDITABLE");

      const after = await db.request.findUnique({
        where: { id: fixture.id },
        select: { title: true, version: true },
      });
      expect(after?.title).toBe(`Fixture ${st}`);
      expect(after?.version).toBe(3);
    }
  });

  it("ED05 – stale expectedVersion returns 409 VERSION_CONFLICT with no change", async () => {
    const customer = await createSeededCustomer();
    const created = await apiPostRequest({
      clientRequestId: uniqueClientKey("ed05-stale"),
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "GENERAL",
      title: "Original",
      description: "Original desc",
      priority: "NORMAL",
    });

    const firstEdit = await apiPatchRequest(created.body.request.id, {
      title: "Version 2 title",
      expectedVersion: 1,
    });
    expect(firstEdit.res.status).toBe(200);

    const staleEdit = await apiPatchRequest(created.body.request.id, {
      title: "Stale overwrite attempt",
      expectedVersion: 1,
    });
    expect(staleEdit.res.status).toBe(409);
    expect(staleEdit.body.error.code).toBe("VERSION_CONFLICT");

    const persisted = await db.request.findUnique({
      where: { id: created.body.request.id },
      include: { events: true },
    });
    expect(persisted?.title).toBe("Version 2 title");
    expect(persisted?.version).toBe(2);
    expect(persisted?.events).toHaveLength(2);
  });

  it("ED06 – two parallel edits both sending expectedVersion = 1 produce one 200, one 409, version 2, and one EDITED event", async () => {
    const customer = await createSeededCustomer();
    const created = await apiPostRequest({
      clientRequestId: uniqueClientKey("ed06-race"),
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "NETWORK",
      title: "Concurrent race initial",
      description: "Two parallel edits",
      priority: "NORMAL",
    });
    expect(created.res.status).toBe(201);
    const requestId = created.body.request.id;

    const [editA, editB] = await Promise.all([
      apiPatchRequest(requestId, {
        title: "Winner A",
        expectedVersion: 1,
      }),
      apiPatchRequest(requestId, {
        title: "Winner B",
        expectedVersion: 1,
      }),
    ]);

    const outcomes = [editA, editB];
    const successes = outcomes.filter((o) => o.res.status === 200);
    const conflicts = outcomes.filter((o) => o.res.status === 409);

    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].body.error.code).toBe("VERSION_CONFLICT");
    expect(successes[0].body.request.version).toBe(2);

    const persisted = await db.request.findUnique({
      where: { id: requestId },
      include: { events: { orderBy: { id: "asc" } } },
    });
    expect(persisted?.version).toBe(2);
    expect(persisted?.events).toHaveLength(2);
    expect(persisted?.events.filter((e) => e.type === "EDITED")).toHaveLength(1);
  });

  it("ED07 – no-op PATCH creates no event and does not bump version; empty or customerId body returns 422", async () => {
    const customer = await createSeededCustomer();
    const created = await apiPostRequest({
      clientRequestId: uniqueClientKey("ed07-noop"),
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "HVAC",
      title: "No-op title",
      description: "No-op desc",
      priority: "NORMAL",
    });
    const requestId = created.body.request.id;

    const noop = await apiPatchRequest(requestId, {
      title: "  No-op title  ",
      priority: "NORMAL",
      expectedVersion: 1,
    });
    expect(noop.res.status).toBe(200);
    expect(noop.body.request.version).toBe(1);
    expect(noop.body.request.events).toHaveLength(1);

    const empty = await apiPatchRequest(requestId, {});
    expect(empty.res.status).toBe(422);

    const customerChange = await apiPatchRequest(requestId, {
      customerId: customer.id,
      title: "Changed",
    });
    expect(customerChange.res.status).toBe(422);

    const persisted = await db.request.findUnique({
      where: { id: requestId },
      include: { events: true },
    });
    expect(persisted?.version).toBe(1);
    expect(persisted?.events).toHaveLength(1);
  });

  it("ED08 – only INTAKE may edit (401 unauthenticated, 403 for COORDINATOR and TECHNICIAN)", async () => {
    const customer = await createSeededCustomer();
    const created = await apiPostRequest({
      clientRequestId: uniqueClientKey("ed08-auth"),
      customerId: customer.id,
      locationId: customer.locations![0].id,
      category: "GENERAL",
      title: "Auth edit guard",
      description: "Only INTAKE",
      priority: "NORMAL",
    });
    const requestId = created.body.request.id;

    const unauth = await apiPatchRequest(requestId, { title: "Unauth" }, "");
    expect(unauth.res.status).toBe(401);

    const coord = await apiPatchRequest(
      requestId,
      { title: "Coord" },
      coordinatorCookie,
    );
    expect(coord.res.status).toBe(403);

    const tech = await apiPatchRequest(
      requestId,
      { title: "Tech" },
      tech1Cookie,
    );
    expect(tech.res.status).toBe(403);

    const persisted = await db.request.findUnique({
      where: { id: requestId },
      select: { title: true, version: true },
    });
    expect(persisted?.title).toBe("Auth edit guard");
    expect(persisted?.version).toBe(1);
  });
});
