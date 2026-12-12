import crypto from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import {
  GET as customerLocationsGet,
  POST as customerLocationsPost,
} from "@/app/api/customers/[id]/locations/route";
import { POST as locationContactPost } from "@/app/api/customers/[id]/locations/[locationId]/contacts/route";
import {
  DELETE as customerDelete,
  GET as customerGet,
  PATCH as customerPatch,
} from "@/app/api/customers/[id]/route";
import {
  GET as customersGet,
  POST as customersPost,
} from "@/app/api/customers/route";
import type { PrismaClient } from "@/generated/prisma/client";
import { hashPassword } from "@/server/auth";
import { FixedClock } from "@/server/clock";
import { AppError } from "@/server/errors";
import {
  assertCustomerActive,
  assertLocationBelongsToCustomer,
  createCustomer,
} from "@/server/services/customer.service";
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

const SUITE_EMAIL_DOMAIN = "@cust-integ.test";
const BASE_URL = "http://localhost:3000";

function expectNoNormalizedFields(value: unknown, path = "root"): void {
  if (Array.isArray(value)) {
    value.forEach((item, idx) => expectNoNormalizedFields(item, `${path}[${idx}]`));
    return;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    expect("emailNormalized" in obj, `${path} must not expose emailNormalized`).toBe(
      false,
    );
    expect("phoneNormalized" in obj, `${path} must not expose phoneNormalized`).toBe(
      false,
    );
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === "object") {
        expectNoNormalizedFields(v, `${path}.${k}`);
      }
    }
  }
}

describe("Day 2 Customers, Locations, and Contacts Integration Tests", () => {
  let db: PrismaClient;
  const runId = crypto.randomUUID().slice(0, 8);
  let seq = 0;

  let intakeUserId = "";
  let intakeCookie = "";
  let coordinatorCookie = "";
  let technicianCookie = "";

  const createdCustomerIds: string[] = [];
  const createdRequestIds: string[] = [];

  const uniqueEmail = (tag: string) =>
    `${runId}-${tag}-${++seq}${SUITE_EMAIL_DOMAIN}`;

  const uniquePhoneSuffix = () => {
    const num = 1000000 + ((parseInt(runId.slice(0, 4), 16) + ++seq * 13) % 8999999);
    return `+9477${String(num).slice(0, 7)}`;
  };

  async function cleanupRunCustomers(): Promise<void> {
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

  async function apiCreateCustomer(
    payload: Record<string, unknown>,
    cookie = intakeCookie,
  ) {
    const res = await customersPost(
      makeJsonRequest(`${BASE_URL}/api/customers`, "POST", payload, { cookie }),
    );
    const body = await res.json();
    if (res.status === 201 && body?.customer?.id) {
      createdCustomerIds.push(body.customer.id);
    }
    return { res, body };
  }

  beforeAll(async () => {
    assertTestDatabaseSafety();
    db = getTestPrisma();
    await cleanupSuiteOrphans();

    const password = "TestPassword123!";
    const passwordHash = await hashPassword(password);

    const [intakeUser, coordUser, techUser] = await Promise.all([
      db.user.create({
        data: {
          name: "Test Intake",
          email: uniqueEmail("intake"),
          passwordHash,
          role: "INTAKE",
          isActive: true,
        },
      }),
      db.user.create({
        data: {
          name: "Test Coordinator",
          email: uniqueEmail("coord"),
          passwordHash,
          role: "COORDINATOR",
          isActive: true,
        },
      }),
      db.user.create({
        data: {
          name: "Test Technician",
          email: uniqueEmail("tech"),
          passwordHash,
          role: "TECHNICIAN",
          isActive: true,
        },
      }),
    ]);

    intakeUserId = intakeUser.id;

    const loginFor = async (email: string) => {
      const res = await loginPost(
        makeJsonRequest(`${BASE_URL}/api/auth/login`, "POST", {
          email,
          password,
        }),
      );
      expect(res.status).toBe(200);
      return extractSessionCookie(res);
    };

    [intakeCookie, coordinatorCookie, technicianCookie] = await Promise.all([
      loginFor(intakeUser.email),
      loginFor(coordUser.email),
      loginFor(techUser.email),
    ]);
  });

  afterEach(async () => {
    await cleanupRunCustomers();
  });

  afterAll(async () => {
    try {
      await cleanupRunCustomers();
      await cleanupSuiteOrphans();
    } finally {
      await disconnectTestPrisma();
    }
  });

  it("CU01 – create + normalization stores lowercase email and E.164 phone while preserving original phone", async () => {
    const emailBase = `${runId}-Alice@Example.COM`.toUpperCase();
    const { res, body } = await apiCreateCustomer({
      name: "  Alice Perera  ",
      email: `  Alice.${runId}@Example.COM  `,
      phone: " +94 77 123 4567 ",
    });

    expect(res.status).toBe(201);
    expectNoNormalizedFields(body.customer, "POST /api/customers");
    expect(body.customer.reference).toMatch(/^CUST-\d{6,}$/);
    expect(body.customer.name).toBe("Alice Perera");
    expect(body.customer.email).toBe(`Alice.${runId}@Example.COM`);
    expect(body.customer.phone).toBe("+94 77 123 4567");
    expect(body.customer.status).toBe("ACTIVE");

    const persisted1 = await db.customer.findUnique({
      where: { id: body.customer.id },
    });
    expect(persisted1?.emailNormalized).toBe(`alice.${runId}@example.com`);
    expect(persisted1?.phoneNormalized).toBe("+94771234567");

    // Local Sri Lankan phone variants normalize to the exact same E.164 value
    const [r2, r3, listByRef] = await Promise.all([
      apiCreateCustomer({
        name: "Alice Variant 2",
        email: uniqueEmail("cu01-v2"),
        phone: "0771234567",
        allowDuplicate: true,
      }),
      apiCreateCustomer({
        name: "Alice Variant 3",
        email: uniqueEmail("cu01-v3"),
        phone: "077-123-4567",
        allowDuplicate: true,
      }),
      customersGet(
        makeAuthRequest(
          `${BASE_URL}/api/customers?q=${encodeURIComponent(body.customer.reference)}`,
          "GET",
          coordinatorCookie,
        ),
      ),
    ]);

    expect(r2.res.status).toBe(201);
    expect(r3.res.status).toBe(201);
    expectNoNormalizedFields(r2.body.customer, "POST /api/customers v2");
    expectNoNormalizedFields(r3.body.customer, "POST /api/customers v3");
    expect(r2.body.customer.phone).toBe("0771234567");
    expect(r3.body.customer.phone).toBe("077-123-4567");

    const variantRows = await db.customer.findMany({
      where: { id: { in: [r2.body.customer.id, r3.body.customer.id] } },
    });
    expect(variantRows).toHaveLength(2);
    for (const row of variantRows) {
      expect(row.phoneNormalized).toBe("+94771234567");
    }

    expect(listByRef.status).toBe(200);
    const listBody = await listByRef.json();
    expectNoNormalizedFields(listBody.items, "GET /api/customers");
    expect(listBody.items.some((c: { id: string }) => c.id === body.customer.id)).toBe(true);
    expect(emailBase).toBeTruthy();
  });

  it("CU02 – duplicate email triggers 409 DUPLICATE_WARNING with customer match details", async () => {
    const email = uniqueEmail("cu02");
    const first = await apiCreateCustomer({
      name: "Original Email Customer",
      email,
      phone: uniquePhoneSuffix(),
    });
    expect(first.res.status).toBe(201);

    const dup = await apiCreateCustomer({
      name: "Second Customer",
      email: `  ${email.toUpperCase()} `,
      phone: uniquePhoneSuffix(),
    });
    expect(dup.res.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE_WARNING");
    expect(dup.body.error.details.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          customerReference: first.body.customer.reference,
          customerName: "Original Email Customer",
          matchedField: "email",
          source: "customer",
        }),
      ]),
    );
  });

  it("CU03 – duplicate phone across formatting variants triggers 409 DUPLICATE_WARNING", async () => {
    const first = await apiCreateCustomer({
      name: "Phone Owner",
      email: uniqueEmail("cu03-a"),
      phone: "+94 71 234 5678",
    });
    expect(first.res.status).toBe(201);

    const dup = await apiCreateCustomer({
      name: "Phone Duplicate",
      email: uniqueEmail("cu03-b"),
      phone: "071-234-5678",
    });
    expect(dup.res.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE_WARNING");
    expect(dup.body.error.details.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          customerReference: first.body.customer.reference,
          matchedField: "phone",
          source: "customer",
        }),
      ]),
    );
  });

  it("CU04 – duplicate against an existing contact returns 409 DUPLICATE_WARNING with source contact", async () => {
    const contactEmail = uniqueEmail("cu04-contact");
    const first = await apiCreateCustomer({
      name: "Parent Corp",
      email: uniqueEmail("cu04-parent"),
      phone: uniquePhoneSuffix(),
      locations: [
        {
          label: "Branch 1",
          address: "10 Galle Rd",
          contacts: [
            {
              name: "Site Contact",
              email: contactEmail,
              phone: "076-555-0199",
            },
          ],
        },
      ],
    });
    expect(first.res.status).toBe(201);

    const dup = await apiCreateCustomer({
      name: "New Customer Matching Contact",
      email: contactEmail.toUpperCase(),
      phone: uniquePhoneSuffix(),
    });
    expect(dup.res.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE_WARNING");
    expect(dup.body.error.details.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          customerReference: first.body.customer.reference,
          customerName: "Parent Corp",
          matchedField: "email",
          source: "contact",
        }),
      ]),
    );
  });

  it("CU05 – resubmitting with allowDuplicate: true creates the duplicate customer", async () => {
    const email = uniqueEmail("cu05");
    const first = await apiCreateCustomer({
      name: "First Co",
      email,
      phone: uniquePhoneSuffix(),
    });
    expect(first.res.status).toBe(201);

    const forced = await apiCreateCustomer({
      name: "Second Co",
      email,
      phone: uniquePhoneSuffix(),
      allowDuplicate: true,
    });
    expect(forced.res.status).toBe(201);
    expect(forced.body.customer.id).not.toBe(first.body.customer.id);

    const count = await db.customer.count({
      where: { emailNormalized: email.toLowerCase() },
    });
    expect(count).toBe(2);
  });

  it("CU06 – duplicate warning creates ZERO rows (count before and after)", async () => {
    const email = uniqueEmail("cu06");
    const first = await apiCreateCustomer({
      name: "Baseline Co",
      email,
      phone: uniquePhoneSuffix(),
    });
    expect(first.res.status).toBe(201);

    const beforeCustomers = await db.customer.count({
      where: { emailNormalized: email.toLowerCase() },
    });
    const beforeLocations = await db.serviceLocation.count({
      where: { customerId: first.body.customer.id },
    });
    expect(beforeCustomers).toBe(1);

    const rejected = await apiCreateCustomer({
      name: "Blocked Co",
      email,
      phone: uniquePhoneSuffix(),
      locations: [{ label: "Should Rollback", address: "Nowhere" }],
    });
    expect(rejected.res.status).toBe(409);

    const afterCustomers = await db.customer.count({
      where: { emailNormalized: email.toLowerCase() },
    });
    const afterLocations = await db.serviceLocation.count({
      where: { customer: { emailNormalized: email.toLowerCase() } },
    });
    expect(afterCustomers).toBe(beforeCustomers);
    expect(afterLocations).toBe(beforeLocations);
  });

  it("CU07 – invalid email, invalid phone, and unknown fields return 422 VALIDATION_ERROR and persist nothing", async () => {
    const markerEmail = uniqueEmail("cu07-never");
    const beforeCount = await db.customer.count({
      where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } },
    });

    const badEmailRes = await apiCreateCustomer({
      name: "Bad Email",
      email: "invalid-email",
      phone: "0771234567",
    });
    expect(badEmailRes.res.status).toBe(422);
    expect(badEmailRes.body.error.code).toBe("VALIDATION_ERROR");

    const badPhoneRes = await apiCreateCustomer({
      name: "Bad Phone",
      email: markerEmail,
      phone: "123",
    });
    expect(badPhoneRes.res.status).toBe(422);
    expect(badPhoneRes.body.error.code).toBe("VALIDATION_ERROR");

    const unknownFieldRes = await apiCreateCustomer({
      name: "Extra Field",
      email: markerEmail,
      phone: "0771234567",
      bogus: "nope",
    });
    expect(unknownFieldRes.res.status).toBe(422);
    expect(unknownFieldRes.body.error.code).toBe("VALIDATION_ERROR");

    const afterCount = await db.customer.count({
      where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } },
    });
    expect(afterCount).toBe(beforeCount);
  });

  it("CU08 – PATCH email into a duplicate warns 409 and leaves persisted record unchanged", async () => {
    const emailA = uniqueEmail("cu08-a");
    const emailB = uniqueEmail("cu08-b");
    const [a, b] = await Promise.all([
      apiCreateCustomer({
        name: "Customer A",
        email: emailA,
        phone: uniquePhoneSuffix(),
      }),
      apiCreateCustomer({
        name: "Customer B",
        email: emailB,
        phone: uniquePhoneSuffix(),
      }),
    ]);
    expect(a.res.status).toBe(201);
    expect(b.res.status).toBe(201);

    const snapshotBefore = await db.customer.findUnique({
      where: { id: b.body.customer.id },
    });

    const warnRes = await customerPatch(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${b.body.customer.id}`,
        "PATCH",
        { name: "Should Not Persist", email: emailA },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: b.body.customer.id }) },
    );
    expect(warnRes.status).toBe(409);
    const warnBody = await warnRes.json();
    expect(warnBody.error.code).toBe("DUPLICATE_WARNING");

    const snapshotAfterReject = await db.customer.findUnique({
      where: { id: b.body.customer.id },
    });
    expect(snapshotAfterReject).toEqual(snapshotBefore);

    // Resubmitting with allowDuplicate: true succeeds
    const allowRes = await customerPatch(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${b.body.customer.id}`,
        "PATCH",
        { name: "Customer B Updated", email: emailA, allowDuplicate: true },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: b.body.customer.id }) },
    );
    expect(allowRes.status).toBe(200);
    const allowBody = await allowRes.json();
    expectNoNormalizedFields(allowBody.customer, "PATCH /api/customers/[id]");
    expect(allowBody.customer.name).toBe("Customer B Updated");
    expect(allowBody.customer.email).toBe(emailA);
    const updatedRow = await db.customer.findUnique({
      where: { id: b.body.customer.id },
    });
    expect(updatedRow?.emailNormalized).toBe(emailA.toLowerCase());
  });

  it("CU09 – parallel customer creations produce distinct sequence-backed references", async () => {
    const payloads = Array.from({ length: 5 }, (_, idx) => ({
      name: `Parallel Customer ${idx}`,
      email: uniqueEmail(`cu09-${idx}`),
      phone: uniquePhoneSuffix(),
    }));

    const results = await Promise.all(payloads.map((p) => apiCreateCustomer(p)));
    for (const { res, body } of results) {
      expect(res.status).toBe(201);
      expect(body.customer.reference).toMatch(/^CUST-\d{6,}$/);
    }

    const refs = results.map((r) => r.body.customer.reference);
    expect(new Set(refs).size).toBe(5);
  });

  it("LO01 – location creation with contacts and retrieval via GET", async () => {
    const created = await apiCreateCustomer({
      name: "Location Owner",
      email: uniqueEmail("lo01"),
      phone: uniquePhoneSuffix(),
    });
    const customerId = created.body.customer.id;

    const locRes = await customerLocationsPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}/locations`,
        "POST",
        {
          label: "  Main Depot  ",
          address: "  45 Kandy Road, Colombo  ",
          contacts: [
            {
              name: "  Nimal Silva  ",
              email: ` Nimal.${runId}@Example.COM `,
              phone: "077-888-9900",
            },
          ],
        },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(locRes.status).toBe(201);
    const locBody = await locRes.json();
    expectNoNormalizedFields(locBody.location, "POST /api/customers/[id]/locations");
    expect(locBody.location.label).toBe("Main Depot");
    expect(locBody.location.contacts).toHaveLength(1);
    expect(locBody.location.contacts[0].email).toBe(`Nimal.${runId}@Example.COM`);
    expect(locBody.location.contacts[0].phone).toBe("077-888-9900");

    const persistedContact = await db.contact.findUnique({
      where: { id: locBody.location.contacts[0].id },
    });
    expect(persistedContact?.emailNormalized).toBe(`nimal.${runId}@example.com`);
    expect(persistedContact?.phoneNormalized).toBe("+94778889900");

    // Duplicate label for same customer returns 422
    const dupLabelRes = await customerLocationsPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}/locations`,
        "POST",
        { label: "main depot", address: "Other address" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(dupLabelRes.status).toBe(422);

    // Retrieve via GET locations and GET customer detail
    const [listRes, detailRes] = await Promise.all([
      customerLocationsGet(
        makeAuthRequest(
          `${BASE_URL}/api/customers/${customerId}/locations`,
          "GET",
          coordinatorCookie,
        ),
        { params: Promise.resolve({ id: customerId }) },
      ),
      customerGet(
        makeAuthRequest(
          `${BASE_URL}/api/customers/${customerId}`,
          "GET",
          coordinatorCookie,
        ),
        { params: Promise.resolve({ id: customerId }) },
      ),
    ]);
    expect(listRes.status).toBe(200);
    const listLocBody = await listRes.json();
    expectNoNormalizedFields(listLocBody.items, "GET /api/customers/[id]/locations");
    expect(listLocBody.items[0].contacts).toHaveLength(1);
    expect(detailRes.status).toBe(200);
    const detailBody = await detailRes.json();
    expectNoNormalizedFields(detailBody.customer, "GET /api/customers/[id]");
    expect(detailBody.customer.locations[0].contacts).toHaveLength(1);
  });

  it("LO02 – creating or listing locations for missing customer returns 404 NOT_FOUND", async () => {
    const missingId = `missing-${runId}`;
    const postRes = await customerLocationsPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${missingId}/locations`,
        "POST",
        { label: "HQ", address: "1 Main St" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: missingId }) },
    );
    expect(postRes.status).toBe(404);
    expect((await postRes.json()).error.code).toBe("NOT_FOUND");

    const getRes = await customerLocationsGet(
      makeAuthRequest(
        `${BASE_URL}/api/customers/${missingId}/locations`,
        "GET",
        intakeCookie,
      ),
      { params: Promise.resolve({ id: missingId }) },
    );
    expect(getRes.status).toBe(404);
  });

  it("LO03 – assertLocationBelongsToCustomer rejects another customer's location and DB composite FK holds", async () => {
    const [custA, custB] = await Promise.all([
      apiCreateCustomer({
        name: "Owner A",
        email: uniqueEmail("lo03-a"),
        phone: uniquePhoneSuffix(),
        locations: [{ label: "Site A", address: "1 A Street" }],
      }),
      apiCreateCustomer({
        name: "Owner B",
        email: uniqueEmail("lo03-b"),
        phone: uniquePhoneSuffix(),
      }),
    ]);
    const locAId = custA.body.customer.locations[0].id;
    const custBId = custB.body.customer.id;

    await expect(
      assertLocationBelongsToCustomer(db, locAId, custBId),
    ).rejects.toMatchObject({
      status: 422,
      code: "LOCATION_CUSTOMER_MISMATCH",
    });

    // Adding a contact to custB using locA fails with 422 LOCATION_CUSTOMER_MISMATCH
    const apiMismatch = await locationContactPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${custBId}/locations/${locAId}/contacts`,
        "POST",
        { name: "Wrong Cust Contact", phone: "0774445566" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: custBId, locationId: locAId }) },
    );
    expect(apiMismatch.status).toBe(422);
    expect((await apiMismatch.json()).error.code).toBe(
      "LOCATION_CUSTOMER_MISMATCH",
    );

    // DB composite FK also rejects cross-customer Request row
    await expect(
      db.request.create({
        data: {
          reference: `REQ-LO03-${runId}`,
          clientRequestId: `cr-lo03-${runId}`,
          createdById: intakeUserId,
          customerId: custBId,
          locationId: locAId,
          category: "GENERAL",
          title: "Cross-customer check",
          description: "Composite FK test",
          priority: "NORMAL",
          createdAt: new Date("2026-01-15T12:00:00.000Z"),
          dueAt: new Date("2026-01-16T12:00:00.000Z"),
        },
      }),
    ).rejects.toBeDefined();
  });

  it("LO04 – contact validation and normalization on POST .../contacts", async () => {
    const created = await apiCreateCustomer({
      name: "Contact Host",
      email: uniqueEmail("lo04"),
      phone: uniquePhoneSuffix(),
      locations: [{ label: "Warehouse", address: "77 Dock St" }],
    });
    const customerId = created.body.customer.id;
    const locationId = created.body.customer.locations[0].id;

    // Neither email nor phone -> 422
    const neitherRes = await locationContactPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}/locations/${locationId}/contacts`,
        "POST",
        { name: "No Channel" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId, locationId }) },
    );
    expect(neitherRes.status).toBe(422);

    // Valid phone-only contact -> 201 and normalized
    const okRes = await locationContactPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}/locations/${locationId}/contacts`,
        "POST",
        { name: "  Kamal  ", phone: "077-222-3344" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId, locationId }) },
    );
    expect(okRes.status).toBe(201);
    const okBody = await okRes.json();
    expectNoNormalizedFields(
      okBody.contact,
      "POST /api/customers/[id]/locations/[locationId]/contacts",
    );
    expect(okBody.contact.name).toBe("Kamal");
    expect(okBody.contact.phone).toBe("077-222-3344");
    expect(okBody.contact.email).toBeNull();

    const persistedContact = await db.contact.findUnique({
      where: { id: okBody.contact.id },
    });
    expect(persistedContact?.phoneNormalized).toBe("+94772223344");
  });

  it("ST01 – deactivate and reactivate customer via PATCH", async () => {
    const created = await apiCreateCustomer({
      name: "Toggle Customer",
      email: uniqueEmail("st01"),
      phone: uniquePhoneSuffix(),
    });
    const customerId = created.body.customer.id;

    const deactRes = await customerPatch(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}`,
        "PATCH",
        { status: "INACTIVE" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(deactRes.status).toBe(200);
    expect((await deactRes.json()).customer.status).toBe("INACTIVE");
    expect(
      (await db.customer.findUnique({ where: { id: customerId } }))?.status,
    ).toBe("INACTIVE");

    const reactRes = await customerPatch(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}`,
        "PATCH",
        { status: "ACTIVE" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(reactRes.status).toBe(200);
    expect((await reactRes.json()).customer.status).toBe("ACTIVE");
    expect(
      (await db.customer.findUnique({ where: { id: customerId } }))?.status,
    ).toBe("ACTIVE");
  });

  it("ST02 – assertCustomerActive rejects an inactive customer with 422 CUSTOMER_INACTIVE", async () => {
    const created = await apiCreateCustomer({
      name: "Inactive Helper Test",
      email: uniqueEmail("st02"),
      phone: uniquePhoneSuffix(),
    });
    const customerId = created.body.customer.id;

    await customerPatch(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}`,
        "PATCH",
        { status: "INACTIVE" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId }) },
    );

    try {
      await assertCustomerActive(db, customerId);
      throw new Error("Expected assertCustomerActive to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).status).toBe(422);
      expect((err as AppError).code).toBe("CUSTOMER_INACTIVE");
    }
  });

  it("ST03 – location and contact creation on inactive customer return 422 CUSTOMER_INACTIVE", async () => {
    const created = await apiCreateCustomer({
      name: "Inactive Loc Test",
      email: uniqueEmail("st03"),
      phone: uniquePhoneSuffix(),
      locations: [{ label: "Existing Site", address: "1 Old St" }],
    });
    const customerId = created.body.customer.id;
    const existingLocId = created.body.customer.locations[0].id;

    await customerPatch(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}`,
        "PATCH",
        { status: "INACTIVE" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId }) },
    );

    const locRes = await customerLocationsPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}/locations`,
        "POST",
        { label: "New Site", address: "2 New St" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(locRes.status).toBe(422);
    expect((await locRes.json()).error.code).toBe("CUSTOMER_INACTIVE");

    const contactRes = await locationContactPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}/locations/${existingLocId}/contacts`,
        "POST",
        { name: "Blocked Contact", phone: "0771234567" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId, locationId: existingLocId }) },
    );
    expect(contactRes.status).toBe(422);
    expect((await contactRes.json()).error.code).toBe("CUSTOMER_INACTIVE");

    const locCount = await db.serviceLocation.count({ where: { customerId } });
    expect(locCount).toBe(1);
  });

  it("ST04 – DELETE customer with request history returns 409 CUSTOMER_HAS_HISTORY and preserves customer and requests", async () => {
    const created = await apiCreateCustomer({
      name: "History Customer",
      email: uniqueEmail("st04"),
      phone: uniquePhoneSuffix(),
      locations: [{ label: "HQ", address: "99 Lake Rd" }],
    });
    const customerId = created.body.customer.id;
    const locationId = created.body.customer.locations[0].id;

    const req = await db.request.create({
      data: {
        reference: `REQ-ST04-${runId}`,
        clientRequestId: `cr-st04-${runId}`,
        createdById: intakeUserId,
        customerId,
        locationId,
        category: "MAINTENANCE",
        title: "Existing history",
        description: "Blocks delete",
        priority: "NORMAL",
        createdAt: new Date("2026-01-15T12:00:00.000Z"),
        dueAt: new Date("2026-01-16T12:00:00.000Z"),
      },
    });
    createdRequestIds.push(req.id);

    const delRes = await customerDelete(
      makeAuthRequest(
        `${BASE_URL}/api/customers/${customerId}`,
        "DELETE",
        intakeCookie,
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(delRes.status).toBe(409);
    const delBody = await delRes.json();
    expect(delBody.error.code).toBe("CUSTOMER_HAS_HISTORY");

    expect(await db.customer.findUnique({ where: { id: customerId } })).not.toBeNull();
    expect(await db.request.findUnique({ where: { id: req.id } })).not.toBeNull();
  });

  it("ST05 – DELETE customer without history returns 409 CUSTOMER_DELETION_NOT_SUPPORTED and preserves row", async () => {
    const created = await apiCreateCustomer({
      name: "No History Customer",
      email: uniqueEmail("st05"),
      phone: uniquePhoneSuffix(),
    });
    const customerId = created.body.customer.id;

    const delRes = await customerDelete(
      makeAuthRequest(
        `${BASE_URL}/api/customers/${customerId}`,
        "DELETE",
        intakeCookie,
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(delRes.status).toBe(409);
    const delBody = await delRes.json();
    expect(delBody.error.code).toBe("CUSTOMER_DELETION_NOT_SUPPORTED");

    expect(await db.customer.findUnique({ where: { id: customerId } })).not.toBeNull();
  });

  it("AU01 – every customer/location/contact endpoint returns 401 when unauthenticated", async () => {
    const sampleId = `id-${runId}`;
    const sampleLocId = `loc-${runId}`;

    const calls: Array<{ name: string; run: () => Promise<Response> }> = [
      {
        name: "GET /api/customers",
        run: () => customersGet(makeAuthRequest(`${BASE_URL}/api/customers`, "GET")),
      },
      {
        name: "POST /api/customers",
        run: () => customersPost(makeJsonRequest(`${BASE_URL}/api/customers`, "POST", {})),
      },
      {
        name: "GET /api/customers/[id]",
        run: () =>
          customerGet(makeAuthRequest(`${BASE_URL}/api/customers/${sampleId}`, "GET"), {
            params: Promise.resolve({ id: sampleId }),
          }),
      },
      {
        name: "PATCH /api/customers/[id]",
        run: () =>
          customerPatch(
            makeJsonRequest(`${BASE_URL}/api/customers/${sampleId}`, "PATCH", {}),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        name: "DELETE /api/customers/[id]",
        run: () =>
          customerDelete(makeAuthRequest(`${BASE_URL}/api/customers/${sampleId}`, "DELETE"), {
            params: Promise.resolve({ id: sampleId }),
          }),
      },
      {
        name: "GET /api/customers/[id]/locations",
        run: () =>
          customerLocationsGet(
            makeAuthRequest(`${BASE_URL}/api/customers/${sampleId}/locations`, "GET"),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        name: "POST /api/customers/[id]/locations",
        run: () =>
          customerLocationsPost(
            makeJsonRequest(`${BASE_URL}/api/customers/${sampleId}/locations`, "POST", {}),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        name: "POST /api/customers/[id]/locations/[locationId]/contacts",
        run: () =>
          locationContactPost(
            makeJsonRequest(
              `${BASE_URL}/api/customers/${sampleId}/locations/${sampleLocId}/contacts`,
              "POST",
              {},
            ),
            { params: Promise.resolve({ id: sampleId, locationId: sampleLocId }) },
          ),
      },
    ];

    const responses = await Promise.all(calls.map((c) => c.run()));
    const executedCases: string[] = [];
    for (let i = 0; i < responses.length; i++) {
      expect(responses[i].status, calls[i].name).toBe(401);
      const body = await responses[i].json();
      expect(body.error.code).toBe("UNAUTHENTICATED");
      executedCases.push(`${calls[i].name} (unauthenticated) -> 401`);
    }
    console.info("AU01 cases executed:", executedCases.join("; "));
  });

  it("AU02 – every customer/location/contact endpoint returns 403 for forbidden roles", async () => {
    const sampleId = `id-${runId}`;
    const sampleLocId = `loc-${runId}`;

    const matrix: Array<{
      endpoint: string;
      role: "COORDINATOR" | "TECHNICIAN";
      cookie: string;
      run: (cookie: string) => Promise<Response>;
    }> = [
      {
        endpoint: "GET /api/customers",
        role: "TECHNICIAN",
        cookie: technicianCookie,
        run: (cookie) =>
          customersGet(makeAuthRequest(`${BASE_URL}/api/customers`, "GET", cookie)),
      },
      {
        endpoint: "POST /api/customers",
        role: "COORDINATOR",
        cookie: coordinatorCookie,
        run: (cookie) =>
          customersPost(
            makeJsonRequest(`${BASE_URL}/api/customers`, "POST", {}, { cookie }),
          ),
      },
      {
        endpoint: "POST /api/customers",
        role: "TECHNICIAN",
        cookie: technicianCookie,
        run: (cookie) =>
          customersPost(
            makeJsonRequest(`${BASE_URL}/api/customers`, "POST", {}, { cookie }),
          ),
      },
      {
        endpoint: "GET /api/customers/[id]",
        role: "TECHNICIAN",
        cookie: technicianCookie,
        run: (cookie) =>
          customerGet(
            makeAuthRequest(`${BASE_URL}/api/customers/${sampleId}`, "GET", cookie),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        endpoint: "PATCH /api/customers/[id]",
        role: "COORDINATOR",
        cookie: coordinatorCookie,
        run: (cookie) =>
          customerPatch(
            makeJsonRequest(
              `${BASE_URL}/api/customers/${sampleId}`,
              "PATCH",
              {},
              { cookie },
            ),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        endpoint: "PATCH /api/customers/[id]",
        role: "TECHNICIAN",
        cookie: technicianCookie,
        run: (cookie) =>
          customerPatch(
            makeJsonRequest(
              `${BASE_URL}/api/customers/${sampleId}`,
              "PATCH",
              {},
              { cookie },
            ),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        endpoint: "DELETE /api/customers/[id]",
        role: "COORDINATOR",
        cookie: coordinatorCookie,
        run: (cookie) =>
          customerDelete(
            makeAuthRequest(`${BASE_URL}/api/customers/${sampleId}`, "DELETE", cookie),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        endpoint: "DELETE /api/customers/[id]",
        role: "TECHNICIAN",
        cookie: technicianCookie,
        run: (cookie) =>
          customerDelete(
            makeAuthRequest(`${BASE_URL}/api/customers/${sampleId}`, "DELETE", cookie),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        endpoint: "GET /api/customers/[id]/locations",
        role: "TECHNICIAN",
        cookie: technicianCookie,
        run: (cookie) =>
          customerLocationsGet(
            makeAuthRequest(
              `${BASE_URL}/api/customers/${sampleId}/locations`,
              "GET",
              cookie,
            ),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        endpoint: "POST /api/customers/[id]/locations",
        role: "COORDINATOR",
        cookie: coordinatorCookie,
        run: (cookie) =>
          customerLocationsPost(
            makeJsonRequest(
              `${BASE_URL}/api/customers/${sampleId}/locations`,
              "POST",
              {},
              { cookie },
            ),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        endpoint: "POST /api/customers/[id]/locations",
        role: "TECHNICIAN",
        cookie: technicianCookie,
        run: (cookie) =>
          customerLocationsPost(
            makeJsonRequest(
              `${BASE_URL}/api/customers/${sampleId}/locations`,
              "POST",
              {},
              { cookie },
            ),
            { params: Promise.resolve({ id: sampleId }) },
          ),
      },
      {
        endpoint: "POST /api/customers/[id]/locations/[locationId]/contacts",
        role: "COORDINATOR",
        cookie: coordinatorCookie,
        run: (cookie) =>
          locationContactPost(
            makeJsonRequest(
              `${BASE_URL}/api/customers/${sampleId}/locations/${sampleLocId}/contacts`,
              "POST",
              {},
              { cookie },
            ),
            { params: Promise.resolve({ id: sampleId, locationId: sampleLocId }) },
          ),
      },
      {
        endpoint: "POST /api/customers/[id]/locations/[locationId]/contacts",
        role: "TECHNICIAN",
        cookie: technicianCookie,
        run: (cookie) =>
          locationContactPost(
            makeJsonRequest(
              `${BASE_URL}/api/customers/${sampleId}/locations/${sampleLocId}/contacts`,
              "POST",
              {},
              { cookie },
            ),
            { params: Promise.resolve({ id: sampleId, locationId: sampleLocId }) },
          ),
      },
    ];

    const responses = await Promise.all(matrix.map((m) => m.run(m.cookie)));
    const executedCases: string[] = [];
    for (let i = 0; i < responses.length; i++) {
      expect(responses[i].status, `${matrix[i].endpoint} as ${matrix[i].role}`).toBe(
        403,
      );
      const body = await responses[i].json();
      expect(body.error.code).toBe("FORBIDDEN");
      executedCases.push(`${matrix[i].endpoint} x ${matrix[i].role} -> 403`);
    }
    console.info("AU02 cases executed:", executedCases.join("; "));
  });

  it("AT01 – atomic create fails on duplicate labels in initial locations with 422 and leaves counts unchanged", async () => {
    const [beforeCustomers, beforeLocations, beforeContacts] = await Promise.all([
      db.customer.count({ where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } }),
      db.serviceLocation.count({
        where: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } },
      }),
      db.contact.count({
        where: { location: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } } },
      }),
    ]);

    const res = await apiCreateCustomer({
      name: "Atomic Fail Duplicate Labels",
      email: uniqueEmail("at01"),
      phone: uniquePhoneSuffix(),
      locations: [
        {
          label: "HQ",
          address: "1 First St",
          contacts: [{ name: "Valid Contact", phone: "0771112222" }],
        },
        {
          label: "hq",
          address: "2 Second St",
        },
      ],
    });

    expect(res.res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");

    const [afterCustomers, afterLocations, afterContacts] = await Promise.all([
      db.customer.count({ where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } }),
      db.serviceLocation.count({
        where: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } },
      }),
      db.contact.count({
        where: { location: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } } },
      }),
    ]);

    expect(afterCustomers).toBe(beforeCustomers);
    expect(afterLocations).toBe(beforeLocations);
    expect(afterContacts).toBe(beforeContacts);
  });

  it("AT02 – atomic create fails on invalid contact inside initial locations with 422 and leaves counts unchanged", async () => {
    const [beforeCustomers, beforeLocations, beforeContacts] = await Promise.all([
      db.customer.count({ where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } }),
      db.serviceLocation.count({
        where: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } },
      }),
      db.contact.count({
        where: { location: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } } },
      }),
    ]);

    const res = await apiCreateCustomer({
      name: "Atomic Fail Bad Contact",
      email: uniqueEmail("at02"),
      phone: uniquePhoneSuffix(),
      locations: [
        {
          label: "HQ",
          address: "1 First St",
          contacts: [{ name: "Invalid Phone Contact", phone: "123" }],
        },
      ],
    });

    expect(res.res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");

    const [afterCustomers, afterLocations, afterContacts] = await Promise.all([
      db.customer.count({ where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } }),
      db.serviceLocation.count({
        where: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } },
      }),
      db.contact.count({
        where: { location: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } } },
      }),
    ]);

    expect(afterCustomers).toBe(beforeCustomers);
    expect(afterLocations).toBe(beforeLocations);
    expect(afterContacts).toBe(beforeContacts);
  });

  it("AT03 – genuine PostgreSQL failure inside createCustomer transaction after customer, location, and contact inserts rolls back all rows", async () => {
    const [beforeCustomers, beforeLocations, beforeContacts] = await Promise.all([
      db.customer.count({ where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } }),
      db.serviceLocation.count({
        where: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } },
      }),
      db.contact.count({
        where: { location: { customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } } } },
      }),
    ]);

    let insertedCustomerId = "";
    let sawInsertedRowsInTx = false;

    const txFailDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "$transaction") {
          return async (
            fn: (tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0]) => Promise<unknown>,
            options?: { maxWait?: number; timeout?: number },
          ) => {
            return target.$transaction(async (tx) => {
              const created = (await fn(tx)) as {
                id: string;
                locations: Array<{ id: string }>;
              };
              insertedCustomerId = created.id;

              // Prove customer, location, and contact really exist in PostgreSQL before rollback
              const [inTxCust, inTxLoc, inTxContact] = await Promise.all([
                tx.customer.count({ where: { id: created.id } }),
                tx.serviceLocation.count({ where: { customerId: created.id } }),
                tx.contact.count({
                  where: { location: { customerId: created.id } },
                }),
              ]);
              expect(inTxCust).toBe(1);
              expect(inTxLoc).toBe(1);
              expect(inTxContact).toBe(1);
              sawInsertedRowsInTx = true;

              // Trigger a genuine PostgreSQL CHECK constraint failure inside the same transaction
              const ts = new Date("2026-01-15T12:00:00.000Z");
              await tx.request.create({
                data: {
                  reference: `REQ-AT03-${runId}`,
                  clientRequestId: `cr-at03-${runId}`,
                  createdById: intakeUserId,
                  customerId: created.id,
                  locationId: created.locations[0].id,
                  category: "TEST",
                  title: "Force genuine DB CHECK failure",
                  description: "dueAt equals createdAt triggers 23514",
                  priority: "NORMAL",
                  createdAt: ts,
                  dueAt: ts,
                },
              });

              return created;
            }, options);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as PrismaClient;

    const clock = new FixedClock("2026-01-15T12:00:00.000Z");

    await expect(
      createCustomer(txFailDb, clock, {
        name: "Rollback Customer",
        email: uniqueEmail("at03"),
        phone: uniquePhoneSuffix(),
        locations: [
          {
            label: "Rollback HQ",
            address: "100 Rollback Ave",
            contacts: [
              {
                name: "Rollback Contact",
                phone: "0771119999",
              },
            ],
          },
        ],
      }),
    ).rejects.toBeDefined();

    expect(sawInsertedRowsInTx).toBe(true);
    expect(insertedCustomerId).not.toBe("");

    const [afterCustomers, afterLocations, afterContacts, leakedCustomer] =
      await Promise.all([
        db.customer.count({
          where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } },
        }),
        db.serviceLocation.count({
          where: {
            customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } },
          },
        }),
        db.contact.count({
          where: {
            location: {
              customer: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } },
            },
          },
        }),
        db.customer.findUnique({ where: { id: insertedCustomerId } }),
      ]);

    expect(leakedCustomer).toBeNull();
    expect(afterCustomers).toBe(beforeCustomers);
    expect(afterLocations).toBe(beforeLocations);
    expect(afterContacts).toBe(beforeContacts);
  });

  it("CD01 – contact creation matching another customer's email or phone returns 409 DUPLICATE_WARNING and creates nothing", async () => {
    const emailA = uniqueEmail("cd01-a");
    const phoneA = "+94 77 321 6540";
    const [custA, custB] = await Promise.all([
      apiCreateCustomer({
        name: "Customer A",
        email: emailA,
        phone: phoneA,
      }),
      apiCreateCustomer({
        name: "Customer B",
        email: uniqueEmail("cd01-b"),
        phone: uniquePhoneSuffix(),
        locations: [{ label: "Site B", address: "10 B Rd" }],
      }),
    ]);

    const custBId = custB.body.customer.id;
    const locBId = custB.body.customer.locations[0].id;
    const beforeCount = await db.contact.count({ where: { locationId: locBId } });
    expect(beforeCount).toBe(0);

    const dupEmailRes = await locationContactPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${custBId}/locations/${locBId}/contacts`,
        "POST",
        { name: "Cross Email", email: emailA.toUpperCase() },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: custBId, locationId: locBId }) },
    );
    expect(dupEmailRes.status).toBe(409);
    const dupEmailBody = await dupEmailRes.json();
    expect(dupEmailBody.error.code).toBe("DUPLICATE_WARNING");
    expect(dupEmailBody.error.details.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          customerReference: custA.body.customer.reference,
          matchedField: "email",
          source: "customer",
        }),
      ]),
    );

    const dupPhoneRes = await locationContactPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${custBId}/locations/${locBId}/contacts`,
        "POST",
        { name: "Cross Phone", phone: "077-321-6540" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: custBId, locationId: locBId }) },
    );
    expect(dupPhoneRes.status).toBe(409);
    const dupPhoneBody = await dupPhoneRes.json();
    expect(dupPhoneBody.error.code).toBe("DUPLICATE_WARNING");
    expect(dupPhoneBody.error.details.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          customerReference: custA.body.customer.reference,
          matchedField: "phone",
          source: "customer",
        }),
      ]),
    );

    const afterCount = await db.contact.count({ where: { locationId: locBId } });
    expect(afterCount).toBe(beforeCount);
  });

  it("CD02 – contact matching the same customer's own records is allowed without allowDuplicate", async () => {
    const email = uniqueEmail("cd02-self");
    const phone = "+94 77 654 3210";
    const created = await apiCreateCustomer({
      name: "Self Contact Customer",
      email,
      phone,
      locations: [{ label: "HQ", address: "1 Self Rd" }],
    });

    const customerId = created.body.customer.id;
    const locationId = created.body.customer.locations[0].id;

    const res = await locationContactPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${customerId}/locations/${locationId}/contacts`,
        "POST",
        {
          name: "Primary Contact",
          email: email.toUpperCase(),
          phone: "077-654-3210",
        },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: customerId, locationId }) },
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expectNoNormalizedFields(body.contact, "CD02 contact");
    expect(body.contact.email).toBe(email.toUpperCase());
    expect(body.contact.phone).toBe("077-654-3210");

    const count = await db.contact.count({ where: { locationId } });
    expect(count).toBe(1);
  });

  it("CD03 – contact with allowDuplicate: true matching another customer is created", async () => {
    const emailA = uniqueEmail("cd03-a");
    const [custA, custB] = await Promise.all([
      apiCreateCustomer({
        name: "CD03 A",
        email: emailA,
        phone: uniquePhoneSuffix(),
      }),
      apiCreateCustomer({
        name: "CD03 B",
        email: uniqueEmail("cd03-b"),
        phone: uniquePhoneSuffix(),
        locations: [{ label: "Depot", address: "5 Port Rd" }],
      }),
    ]);
    expect(custA.res.status).toBe(201);
    const custBId = custB.body.customer.id;
    const locBId = custB.body.customer.locations[0].id;

    const res = await locationContactPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${custBId}/locations/${locBId}/contacts`,
        "POST",
        { name: "Shared Contact", email: emailA, allowDuplicate: true },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: custBId, locationId: locBId }) },
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expectNoNormalizedFields(body.contact, "CD03 contact");

    const persisted = await db.contact.findUnique({ where: { id: body.contact.id } });
    expect(persisted?.emailNormalized).toBe(emailA.toLowerCase());
  });

  it("CU10 – PATCH into a duplicate email and phone with allowDuplicate: true succeeds and persists", async () => {
    const emailA = uniqueEmail("cu10-a");
    const phoneA = "+94 77 987 6543";
    const [custA, custB] = await Promise.all([
      apiCreateCustomer({
        name: "CU10 Target",
        email: emailA,
        phone: phoneA,
      }),
      apiCreateCustomer({
        name: "CU10 Source",
        email: uniqueEmail("cu10-b"),
        phone: uniquePhoneSuffix(),
      }),
    ]);
    expect(custA.res.status).toBe(201);
    const custBId = custB.body.customer.id;

    const res = await customerPatch(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${custBId}`,
        "PATCH",
        {
          email: `  ${emailA.toUpperCase()} `,
          phone: "077-987-6543",
          allowDuplicate: true,
        },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: custBId }) },
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expectNoNormalizedFields(body.customer, "CU10 patch");
    expect(body.customer.email).toBe(emailA.toUpperCase());
    expect(body.customer.phone).toBe("077-987-6543");

    const persisted = await db.customer.findUnique({ where: { id: custBId } });
    expect(persisted?.emailNormalized).toBe(emailA.toLowerCase());
    expect(persisted?.phoneNormalized).toBe("+94779876543");
  });

  it("LI01 – GET /api/customers searches by name, reference, email, and phone variant formats", async () => {
    const alphaEmail = uniqueEmail("li01-alpha");
    const betaEmail = uniqueEmail("li01-beta");
    const [alpha, beta] = await Promise.all([
      apiCreateCustomer({
        name: `Alpha Logistics ${runId}`,
        email: alphaEmail,
        phone: "+94 77 456 7890",
      }),
      apiCreateCustomer({
        name: `Beta Marine ${runId}`,
        email: betaEmail,
        phone: "+94 71 998 8776",
      }),
    ]);

    const queries = [
      `Alpha Logistics ${runId}`,
      alpha.body.customer.reference,
      alphaEmail.toUpperCase(),
      "077 456 7890",
      "0774567890",
    ];

    const responses = await Promise.all(
      queries.map((q) =>
        customersGet(
          makeAuthRequest(
            `${BASE_URL}/api/customers?q=${encodeURIComponent(q)}`,
            "GET",
            intakeCookie,
          ),
        ),
      ),
    );

    for (let i = 0; i < responses.length; i++) {
      expect(responses[i].status, `query=${queries[i]}`).toBe(200);
      const data = await responses[i].json();
      expectNoNormalizedFields(data.items, `LI01 query=${queries[i]}`);
      const ids = data.items.map((c: { id: string }) => c.id);
      expect(ids).toContain(alpha.body.customer.id);
      expect(ids).not.toContain(beta.body.customer.id);
    }
  });

  it("LI02 – GET /api/customers filters by status ACTIVE and INACTIVE", async () => {
    const marker = `LI02-${runId}`;
    const [cActive, cInactive] = await Promise.all([
      apiCreateCustomer({
        name: `${marker} Active`,
        email: uniqueEmail("li02-active"),
        phone: uniquePhoneSuffix(),
      }),
      apiCreateCustomer({
        name: `${marker} Inactive`,
        email: uniqueEmail("li02-inactive"),
        phone: uniquePhoneSuffix(),
      }),
    ]);

    await customerPatch(
      makeJsonRequest(
        `${BASE_URL}/api/customers/${cInactive.body.customer.id}`,
        "PATCH",
        { status: "INACTIVE" },
        { cookie: intakeCookie },
      ),
      { params: Promise.resolve({ id: cInactive.body.customer.id }) },
    );

    const [activeRes, inactiveRes] = await Promise.all([
      customersGet(
        makeAuthRequest(
          `${BASE_URL}/api/customers?q=${encodeURIComponent(marker)}&status=ACTIVE`,
          "GET",
          coordinatorCookie,
        ),
      ),
      customersGet(
        makeAuthRequest(
          `${BASE_URL}/api/customers?q=${encodeURIComponent(marker)}&status=INACTIVE`,
          "GET",
          coordinatorCookie,
        ),
      ),
    ]);

    expect(activeRes.status).toBe(200);
    expect(inactiveRes.status).toBe(200);
    const activeBody = await activeRes.json();
    const inactiveBody = await inactiveRes.json();
    expectNoNormalizedFields(activeBody.items, "LI02 active");
    expectNoNormalizedFields(inactiveBody.items, "LI02 inactive");

    expect(activeBody.items.map((c: { id: string }) => c.id)).toEqual([
      cActive.body.customer.id,
    ]);
    expect(inactiveBody.items.map((c: { id: string }) => c.id)).toEqual([
      cInactive.body.customer.id,
    ]);
  });

  it("LI03 – GET /api/customers pagination handles page, pageSize, total, totalPages, rejects >50 with 422, and returns empty items past end", async () => {
    const marker = `LI03-${runId}`;
    await Promise.all([
      apiCreateCustomer({
        name: `${marker} One`,
        email: uniqueEmail("li03-1"),
        phone: uniquePhoneSuffix(),
      }),
      apiCreateCustomer({
        name: `${marker} Two`,
        email: uniqueEmail("li03-2"),
        phone: uniquePhoneSuffix(),
      }),
      apiCreateCustomer({
        name: `${marker} Three`,
        email: uniqueEmail("li03-3"),
        phone: uniquePhoneSuffix(),
      }),
    ]);

    const [p1Res, p2Res, p3Res, tooBigRes] = await Promise.all([
      customersGet(
        makeAuthRequest(
          `${BASE_URL}/api/customers?q=${encodeURIComponent(marker)}&page=1&pageSize=2`,
          "GET",
          intakeCookie,
        ),
      ),
      customersGet(
        makeAuthRequest(
          `${BASE_URL}/api/customers?q=${encodeURIComponent(marker)}&page=2&pageSize=2`,
          "GET",
          intakeCookie,
        ),
      ),
      customersGet(
        makeAuthRequest(
          `${BASE_URL}/api/customers?q=${encodeURIComponent(marker)}&page=3&pageSize=2`,
          "GET",
          intakeCookie,
        ),
      ),
      customersGet(
        makeAuthRequest(
          `${BASE_URL}/api/customers?pageSize=51`,
          "GET",
          intakeCookie,
        ),
      ),
    ]);

    expect(p1Res.status).toBe(200);
    const p1 = await p1Res.json();
    expect(p1.page).toBe(1);
    expect(p1.pageSize).toBe(2);
    expect(p1.total).toBe(3);
    expect(p1.totalPages).toBe(2);
    expect(p1.items).toHaveLength(2);
    expectNoNormalizedFields(p1.items, "LI03 p1");

    expect(p2Res.status).toBe(200);
    const p2 = await p2Res.json();
    expect(p2.page).toBe(2);
    expect(p2.total).toBe(3);
    expect(p2.totalPages).toBe(2);
    expect(p2.items).toHaveLength(1);

    expect(p3Res.status).toBe(200);
    const p3 = await p3Res.json();
    expect(p3.page).toBe(3);
    expect(p3.total).toBe(3);
    expect(p3.totalPages).toBe(2);
    expect(p3.items).toEqual([]);

    // pageSize > 50 is strictly rejected with 422 VALIDATION_ERROR
    expect(tooBigRes.status).toBe(422);
    expect((await tooBigRes.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("NF01 – GET, PATCH, and DELETE on non-existent or malformed customer id return 404 NOT_FOUND", async () => {
    const missingUuid = crypto.randomUUID();
    const malformedId = "not-a-uuid!@#";

    for (const targetId of [missingUuid, malformedId]) {
      const [gRes, pRes, dRes] = await Promise.all([
        customerGet(
          makeAuthRequest(
            `${BASE_URL}/api/customers/${encodeURIComponent(targetId)}`,
            "GET",
            intakeCookie,
          ),
          { params: Promise.resolve({ id: targetId }) },
        ),
        customerPatch(
          makeJsonRequest(
            `${BASE_URL}/api/customers/${encodeURIComponent(targetId)}`,
            "PATCH",
            { name: "Does Not Exist" },
            { cookie: intakeCookie },
          ),
          { params: Promise.resolve({ id: targetId }) },
        ),
        customerDelete(
          makeAuthRequest(
            `${BASE_URL}/api/customers/${encodeURIComponent(targetId)}`,
            "DELETE",
            intakeCookie,
          ),
          { params: Promise.resolve({ id: targetId }) },
        ),
      ]);

      expect(gRes.status).toBe(404);
      expect((await gRes.json()).error.code).toBe("NOT_FOUND");
      expect(pRes.status).toBe(404);
      expect((await pRes.json()).error.code).toBe("NOT_FOUND");
      expect(dRes.status).toBe(404);
      expect((await dRes.json()).error.code).toBe("NOT_FOUND");
    }
  });

  it("CS01 – mutating customer request with foreign Origin is rejected with 403 FORBIDDEN and writes nothing", async () => {
    const beforeCount = await db.customer.count({
      where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } },
    });

    const res = await customersPost(
      makeJsonRequest(
        `${BASE_URL}/api/customers`,
        "POST",
        {
          name: "CSRF Blocked",
          email: uniqueEmail("cs01"),
          phone: uniquePhoneSuffix(),
        },
        {
          cookie: intakeCookie,
          origin: "https://evil.example",
        },
      ),
    );

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("FORBIDDEN");

    const afterCount = await db.customer.count({
      where: { emailNormalized: { endsWith: SUITE_EMAIL_DOMAIN } },
    });
    expect(afterCount).toBe(beforeCount);
  });
});
