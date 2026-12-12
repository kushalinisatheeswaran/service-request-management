import { z } from "zod";
import type {
  CustomerStatus,
  Prisma,
  PrismaClient,
} from "@/generated/prisma/client";
import type { Clock } from "@/server/clock";
import {
  normalizeEmail,
  normalizePhone,
  normalizePhoneForSearch,
} from "@/server/domain/normalize";
import {
  conflictError,
  notFoundError,
  unprocessableError,
  validationError,
} from "@/server/errors";

export type DbClient = PrismaClient | Prisma.TransactionClient;

const MAX_DUPLICATE_MATCHES = 10;
const TX_OPTIONS = { maxWait: 10000, timeout: 15000 };

const emptyStringToUndefined = (val: unknown) =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

export const listCustomersQuerySchema = z
  .object({
    q: z.preprocess(
      emptyStringToUndefined,
      z.string().trim().max(200).optional(),
    ),
    status: z.preprocess(
      emptyStringToUndefined,
      z.enum(["ACTIVE", "INACTIVE"]).optional(),
    ),
    page: z.preprocess(
      emptyStringToUndefined,
      z.coerce.number().int().min(1).max(10000).default(1),
    ),
    pageSize: z.preprocess(
      emptyStringToUndefined,
      z.coerce.number().int().min(1).max(50).default(20),
    ),
  })
  .strict();

export const contactPayloadSchema = z
  .object({
    name: z.string().trim().min(1, "Contact name is required.").max(120),
    email: z.string().trim().max(320).optional().nullable(),
    phone: z.string().trim().max(40).optional().nullable(),
  })
  .strict();

export const createContactSchema = contactPayloadSchema.extend({
  allowDuplicate: z.boolean().optional(),
});

export const createLocationSchema = z
  .object({
    label: z.string().trim().min(1, "Location label is required.").max(100),
    address: z
      .string()
      .trim()
      .min(1, "Location address is required.")
      .max(500),
    contacts: z.array(contactPayloadSchema).max(20).optional(),
    allowDuplicate: z.boolean().optional(),
  })
  .strict();

export const createCustomerSchema = z
  .object({
    name: z.string().trim().min(1, "Customer name is required.").max(160),
    email: z.string().trim().min(1, "Email is required.").max(320),
    phone: z.string().trim().min(1, "Phone is required.").max(40),
    allowDuplicate: z.boolean().optional(),
    locations: z
      .array(
        z
          .object({
            label: z
              .string()
              .trim()
              .min(1, "Location label is required.")
              .max(100),
            address: z
              .string()
              .trim()
              .min(1, "Location address is required.")
              .max(500),
            contacts: z.array(contactPayloadSchema).max(20).optional(),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();

export const updateCustomerSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    email: z.string().trim().min(1).max(320).optional(),
    phone: z.string().trim().min(1).max(40).optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
    allowDuplicate: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.email !== undefined ||
      data.phone !== undefined ||
      data.status !== undefined,
    {
      message: "At least one updatable field must be provided.",
    },
  );

export interface ContactDto {
  id: string;
  locationId: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface LocationDto {
  id: string;
  customerId: string;
  label: string;
  address: string;
  contacts: ContactDto[];
}

export interface CustomerDto {
  id: string;
  reference: string;
  name: string;
  email: string;
  phone: string;
  status: CustomerStatus;
  createdAt: Date;
  locations?: LocationDto[];
  _count?: {
    locations?: number;
    requests?: number;
  };
}

export function toContactDto(contact: {
  id: string;
  locationId: string;
  name: string;
  email: string | null;
  phone: string | null;
}): ContactDto {
  return {
    id: contact.id,
    locationId: contact.locationId,
    name: contact.name,
    email: contact.email,
    phone: contact.phone,
  };
}

export function toLocationDto(location: {
  id: string;
  customerId: string;
  label: string;
  address: string;
  contacts?: Array<{
    id: string;
    locationId: string;
    name: string;
    email: string | null;
    phone: string | null;
  }>;
}): LocationDto {
  return {
    id: location.id,
    customerId: location.customerId,
    label: location.label,
    address: location.address,
    contacts: (location.contacts ?? []).map(toContactDto),
  };
}

export function toCustomerDto(customer: {
  id: string;
  reference: string;
  name: string;
  email: string;
  phone: string;
  status: CustomerStatus;
  createdAt: Date;
  locations?: Array<{
    id: string;
    customerId: string;
    label: string;
    address: string;
    contacts?: Array<{
      id: string;
      locationId: string;
      name: string;
      email: string | null;
      phone: string | null;
    }>;
  }>;
  _count?: {
    locations?: number;
    requests?: number;
  };
}): CustomerDto {
  return {
    id: customer.id,
    reference: customer.reference,
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    status: customer.status,
    createdAt: customer.createdAt,
    ...(customer.locations !== undefined
      ? { locations: customer.locations.map(toLocationDto) }
      : {}),
    ...(customer._count !== undefined ? { _count: customer._count } : {}),
  };
}

export interface DuplicateMatch {
  customerId: string;
  customerReference: string;
  customerName: string;
  matchedField: "email" | "phone";
  source: "customer" | "contact";
}

interface NormalizedContactData {
  name: string;
  email: string | null;
  emailNormalized: string | null;
  phone: string | null;
  phoneNormalized: string | null;
}

function normalizeContactInput(
  input: z.infer<typeof contactPayloadSchema>,
  indexPrefix = "",
): NormalizedContactData {
  const rawEmail = input.email?.trim() ?? "";
  const rawPhone = input.phone?.trim() ?? "";

  if (!rawEmail && !rawPhone) {
    throw validationError("Validation failed.", {
      issues: [
        {
          path: `${indexPrefix}email`,
          message: "At least one of email or phone is required for a contact.",
          code: "custom",
        },
      ],
    });
  }

  const email = rawEmail
    ? normalizeEmail(rawEmail, `${indexPrefix}email`)
    : null;
  const phone = rawPhone
    ? normalizePhone(rawPhone, { fieldPath: `${indexPrefix}phone` })
    : null;

  return {
    name: input.name.trim(),
    email: email?.original ?? null,
    emailNormalized: email?.normalized ?? null,
    phone: phone?.original ?? null,
    phoneNormalized: phone?.normalized ?? null,
  };
}

async function findDuplicateMatches(
  db: DbClient,
  params: {
    emails: string[];
    phones: string[];
    excludeCustomerId?: string;
  },
): Promise<DuplicateMatch[]> {
  const emails = Array.from(new Set(params.emails.filter(Boolean)));
  const phones = Array.from(new Set(params.phones.filter(Boolean)));

  if (emails.length === 0 && phones.length === 0) {
    return [];
  }

  const emailSet = new Set(emails);
  const phoneSet = new Set(phones);

  const orConditions: Array<{
    emailNormalized?: { in: string[] };
    phoneNormalized?: { in: string[] };
  }> = [];

  if (emails.length > 0) {
    orConditions.push({ emailNormalized: { in: emails } });
  }
  if (phones.length > 0) {
    orConditions.push({ phoneNormalized: { in: phones } });
  }

  const [customerHits, contactHits] = await Promise.all([
    db.customer.findMany({
      where: {
        ...(params.excludeCustomerId
          ? { id: { not: params.excludeCustomerId } }
          : {}),
        OR: orConditions,
      },
      select: {
        id: true,
        reference: true,
        name: true,
        emailNormalized: true,
        phoneNormalized: true,
      },
      take: MAX_DUPLICATE_MATCHES,
    }),
    db.contact.findMany({
      where: {
        ...(params.excludeCustomerId
          ? { location: { customerId: { not: params.excludeCustomerId } } }
          : {}),
        OR: orConditions,
      },
      select: {
        emailNormalized: true,
        phoneNormalized: true,
        location: {
          select: {
            customer: {
              select: {
                id: true,
                reference: true,
                name: true,
              },
            },
          },
        },
      },
      take: MAX_DUPLICATE_MATCHES,
    }),
  ]);

  const matches: DuplicateMatch[] = [];
  const seen = new Set<string>();

  const pushMatch = (match: DuplicateMatch) => {
    if (matches.length >= MAX_DUPLICATE_MATCHES) return;
    const dedupeKey = `${match.customerId}:${match.matchedField}:${match.source}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    matches.push(match);
  };

  for (const hit of customerHits) {
    if (emailSet.has(hit.emailNormalized)) {
      pushMatch({
        customerId: hit.id,
        customerReference: hit.reference,
        customerName: hit.name,
        matchedField: "email",
        source: "customer",
      });
    }
    if (phoneSet.has(hit.phoneNormalized)) {
      pushMatch({
        customerId: hit.id,
        customerReference: hit.reference,
        customerName: hit.name,
        matchedField: "phone",
        source: "customer",
      });
    }
  }

  for (const hit of contactHits) {
    const cust = hit.location.customer;
    if (hit.emailNormalized && emailSet.has(hit.emailNormalized)) {
      pushMatch({
        customerId: cust.id,
        customerReference: cust.reference,
        customerName: cust.name,
        matchedField: "email",
        source: "contact",
      });
    }
    if (hit.phoneNormalized && phoneSet.has(hit.phoneNormalized)) {
      pushMatch({
        customerId: cust.id,
        customerReference: cust.reference,
        customerName: cust.name,
        matchedField: "phone",
        source: "contact",
      });
    }
  }

  return matches;
}

function assertNoDuplicatesOrWarn(
  matches: DuplicateMatch[],
  allowDuplicate?: boolean,
): void {
  if (matches.length > 0 && allowDuplicate !== true) {
    throw conflictError(
      "DUPLICATE_WARNING",
      "Potential duplicate customer or contact detected. Resubmit with allowDuplicate: true to proceed.",
      { matches },
    );
  }
}

export async function assertCustomerActive(
  db: DbClient,
  customerId: string,
): Promise<{ id: string; status: CustomerStatus }> {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { id: true, status: true },
  });

  if (!customer) {
    throw notFoundError("Customer not found.");
  }

  if (customer.status !== "ACTIVE") {
    throw unprocessableError(
      "CUSTOMER_INACTIVE",
      "Operation is not allowed because the customer is inactive.",
    );
  }

  return customer;
}

export async function assertLocationBelongsToCustomer(
  db: DbClient,
  locationId: string,
  customerId: string,
): Promise<{ id: string; customerId: string }> {
  const location = await db.serviceLocation.findUnique({
    where: { id: locationId },
    select: { id: true, customerId: true },
  });

  if (!location) {
    throw notFoundError("Service location not found.");
  }

  if (location.customerId !== customerId) {
    throw unprocessableError(
      "LOCATION_CUSTOMER_MISMATCH",
      "Service location does not belong to the specified customer.",
    );
  }

  return location;
}

export async function listCustomers(
  db: PrismaClient,
  query: z.infer<typeof listCustomersQuerySchema>,
) {
  const where: Prisma.CustomerWhereInput = {};

  if (query.status) {
    where.status = query.status;
  }

  if (query.q) {
    const rawQ = query.q.trim();
    const emailCandidate = rawQ.toLowerCase();
    const phoneCandidate = normalizePhoneForSearch(rawQ);

    const orFilters: Prisma.CustomerWhereInput[] = [
      { name: { contains: rawQ, mode: "insensitive" } },
      { reference: { contains: rawQ, mode: "insensitive" } },
      { emailNormalized: { contains: emailCandidate } },
    ];

    if (phoneCandidate) {
      orFilters.push({ phoneNormalized: { contains: phoneCandidate } });
    }

    where.OR = orFilters;
  }

  const skip = (query.page - 1) * query.pageSize;

  const [total, items] = await Promise.all([
    db.customer.count({ where }),
    db.customer.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { reference: "desc" }],
      skip,
      take: query.pageSize,
      include: {
        _count: {
          select: {
            locations: true,
            requests: true,
          },
        },
      },
    }),
  ]);

  return {
    items: items.map(toCustomerDto),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.ceil(total / query.pageSize),
  };
}

export async function getCustomerById(db: PrismaClient, customerId: string) {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    include: {
      locations: {
        orderBy: { label: "asc" },
        include: {
          contacts: {
            orderBy: { name: "asc" },
          },
        },
      },
      _count: {
        select: {
          requests: true,
        },
      },
    },
  });

  if (!customer) {
    throw notFoundError("Customer not found.");
  }

  return toCustomerDto(customer);
}

export async function createCustomer(
  db: PrismaClient,
  clock: Clock,
  input: z.infer<typeof createCustomerSchema>,
) {
  const email = normalizeEmail(input.email, "email");
  const phone = normalizePhone(input.phone, { fieldPath: "phone" });

  const normalizedLocations: Array<{
    label: string;
    address: string;
    contacts: NormalizedContactData[];
  }> = [];

  if (input.locations && input.locations.length > 0) {
    const seenLabels = new Set<string>();
    for (let i = 0; i < input.locations.length; i++) {
      const loc = input.locations[i];
      const label = loc.label.trim();
      const labelKey = label.toLowerCase();
      if (seenLabels.has(labelKey)) {
        throw validationError("Validation failed.", {
          issues: [
            {
              path: `locations.${i}.label`,
              message: "Duplicate location label within the same customer.",
              code: "custom",
            },
          ],
        });
      }
      seenLabels.add(labelKey);

      const contacts = (loc.contacts ?? []).map((c, j) =>
        normalizeContactInput(c, `locations.${i}.contacts.${j}.`),
      );
      normalizedLocations.push({
        label,
        address: loc.address.trim(),
        contacts,
      });
    }
  }

  const emailsToCheck = [
    email.normalized,
    ...normalizedLocations.flatMap((l) =>
      l.contacts.map((c) => c.emailNormalized ?? "").filter(Boolean),
    ),
  ];
  const phonesToCheck = [
    phone.normalized,
    ...normalizedLocations.flatMap((l) =>
      l.contacts.map((c) => c.phoneNormalized ?? "").filter(Boolean),
    ),
  ];

  const createdAt = await clock.now();

  const created = await db.$transaction(async (tx) => {
    // Warn-only concurrency note: because normalized email/phone columns have
    // no unique constraints, two simultaneous creates can both pass this check
    // before either commits.
    const matches = await findDuplicateMatches(tx, {
      emails: emailsToCheck,
      phones: phonesToCheck,
    });
    assertNoDuplicatesOrWarn(matches, input.allowDuplicate);

    const seqRows = await tx.$queryRaw<
      Array<{ val: bigint | number | string }>
    >`SELECT nextval('customer_reference_seq') AS val`;
    const reference = `CUST-${String(BigInt(seqRows[0].val)).padStart(6, "0")}`;

    return tx.customer.create({
      data: {
        reference,
        name: input.name.trim(),
        email: email.original,
        emailNormalized: email.normalized,
        phone: phone.original,
        phoneNormalized: phone.normalized,
        status: "ACTIVE",
        createdAt,
        ...(normalizedLocations.length > 0
          ? {
              locations: {
                create: normalizedLocations.map((loc) => ({
                  label: loc.label,
                  address: loc.address,
                  ...(loc.contacts.length > 0
                    ? {
                        contacts: {
                          create: loc.contacts,
                        },
                      }
                    : {}),
                })),
              },
            }
          : {}),
      },
      include: {
        locations: {
          orderBy: { label: "asc" },
          include: {
            contacts: {
              orderBy: { name: "asc" },
            },
          },
        },
      },
    });
  }, TX_OPTIONS);

  return toCustomerDto(created);
}

export async function updateCustomer(
  db: PrismaClient,
  customerId: string,
  input: z.infer<typeof updateCustomerSchema>,
) {
  const nextEmail =
    input.email !== undefined ? normalizeEmail(input.email, "email") : null;
  const nextPhone =
    input.phone !== undefined
      ? normalizePhone(input.phone, { fieldPath: "phone" })
      : null;

  const updated = await db.$transaction(async (tx) => {
    const existing = await tx.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });

    if (!existing) {
      throw notFoundError("Customer not found.");
    }

    if (nextEmail || nextPhone) {
      // Warn-only concurrency note: simultaneous updates/creates can both pass
      // before commit because normalized values are indexed without uniqueness.
      const matches = await findDuplicateMatches(tx, {
        emails: nextEmail ? [nextEmail.normalized] : [],
        phones: nextPhone ? [nextPhone.normalized] : [],
        excludeCustomerId: customerId,
      });
      assertNoDuplicatesOrWarn(matches, input.allowDuplicate);
    }

    return tx.customer.update({
      where: { id: customerId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(nextEmail
          ? {
              email: nextEmail.original,
              emailNormalized: nextEmail.normalized,
            }
          : {}),
        ...(nextPhone
          ? {
              phone: nextPhone.original,
              phoneNormalized: nextPhone.normalized,
            }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
      include: {
        locations: {
          orderBy: { label: "asc" },
          include: {
            contacts: {
              orderBy: { name: "asc" },
            },
          },
        },
      },
    });
  }, TX_OPTIONS);

  return toCustomerDto(updated);
}

export async function deleteCustomer(
  db: PrismaClient,
  customerId: string,
): Promise<never> {
  const existing = await db.customer.findUnique({
    where: { id: customerId },
    select: { id: true },
  });

  if (!existing) {
    throw notFoundError("Customer not found.");
  }

  const requestCount = await db.request.count({
    where: { customerId },
  });

  if (requestCount > 0) {
    throw conflictError(
      "CUSTOMER_HAS_HISTORY",
      "Customer has service request history and cannot be deleted.",
      { requestCount },
    );
  }

  throw conflictError(
    "CUSTOMER_DELETION_NOT_SUPPORTED",
    "Customer deletion is not supported; use PATCH /api/customers/[id] to change status to INACTIVE.",
  );
}

export async function listCustomerLocations(
  db: PrismaClient,
  customerId: string,
) {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { id: true },
  });

  if (!customer) {
    throw notFoundError("Customer not found.");
  }

  const items = await db.serviceLocation.findMany({
    where: { customerId },
    orderBy: { label: "asc" },
    include: {
      contacts: {
        orderBy: { name: "asc" },
      },
    },
  });

  return { items: items.map(toLocationDto) };
}

export async function createCustomerLocation(
  db: PrismaClient,
  customerId: string,
  input: z.infer<typeof createLocationSchema>,
) {
  const label = input.label.trim();
  const address = input.address.trim();
  const contacts = (input.contacts ?? []).map((c, idx) =>
    normalizeContactInput(c, `contacts.${idx}.`),
  );

  const emailsToCheck = contacts
    .map((c) => c.emailNormalized ?? "")
    .filter(Boolean);
  const phonesToCheck = contacts
    .map((c) => c.phoneNormalized ?? "")
    .filter(Boolean);

  const created = await db.$transaction(async (tx) => {
    await assertCustomerActive(tx, customerId);

    const duplicateLabel = await tx.serviceLocation.findFirst({
      where: {
        customerId,
        label: { equals: label, mode: "insensitive" },
      },
      select: { id: true },
    });

    if (duplicateLabel) {
      throw validationError("Validation failed.", {
        issues: [
          {
            path: "label",
            message: "A location with this label already exists for this customer.",
            code: "custom",
          },
        ],
      });
    }

    if (emailsToCheck.length > 0 || phonesToCheck.length > 0) {
      // Warn-only concurrency note: simultaneous contact creates can both pass
      // before commit because normalized values are non-unique.
      const matches = await findDuplicateMatches(tx, {
        emails: emailsToCheck,
        phones: phonesToCheck,
        excludeCustomerId: customerId,
      });
      assertNoDuplicatesOrWarn(matches, input.allowDuplicate);
    }

    return tx.serviceLocation.create({
      data: {
        customerId,
        label,
        address,
        ...(contacts.length > 0
          ? {
              contacts: {
                create: contacts,
              },
            }
          : {}),
      },
      include: {
        contacts: {
          orderBy: { name: "asc" },
        },
      },
    });
  }, TX_OPTIONS);

  return toLocationDto(created);
}

export async function createLocationContact(
  db: PrismaClient,
  customerId: string,
  locationId: string,
  input: z.infer<typeof createContactSchema>,
) {
  const contact = normalizeContactInput(input);

  const created = await db.$transaction(async (tx) => {
    await assertCustomerActive(tx, customerId);
    await assertLocationBelongsToCustomer(tx, locationId, customerId);

    // Warn-only concurrency note: simultaneous contact creates can both pass
    // before commit because normalized values are non-unique.
    const matches = await findDuplicateMatches(tx, {
      emails: contact.emailNormalized ? [contact.emailNormalized] : [],
      phones: contact.phoneNormalized ? [contact.phoneNormalized] : [],
      excludeCustomerId: customerId,
    });
    assertNoDuplicatesOrWarn(matches, input.allowDuplicate);

    return tx.contact.create({
      data: {
        locationId,
        name: contact.name,
        email: contact.email,
        emailNormalized: contact.emailNormalized,
        phone: contact.phone,
        phoneNormalized: contact.phoneNormalized,
      },
    });
  }, TX_OPTIONS);

  return toContactDto(created);
}
