import { z } from "zod";
import type {
  Prisma,
  PrismaClient,
  RequestEventType,
  RequestPriority,
  RequestStatus,
  Role,
} from "@/generated/prisma/client";
import type { Clock } from "@/server/clock";
import { REQUEST_CATEGORIES } from "@/server/domain/request-categories";
import {
  calculateDueAt,
  getSlaState,
  isResolvedLate,
  type SlaState,
} from "@/server/domain/sla";
import {
  conflictError,
  notFoundError,
  unprocessableError,
} from "@/server/errors";
import {
  assertCustomerActive,
  assertLocationBelongsToCustomer,
} from "@/server/services/customer.service";

const TX_OPTIONS = { maxWait: 10000, timeout: 15000 };
const CLIENT_REQUEST_ID_REGEX = /^[A-Za-z0-9_-]{8,64}$/;
const REQUEST_IDEMPOTENCY_CONSTRAINT = "Request_createdById_clientRequestId_key";

export const clientRequestIdSchema = z
  .string()
  .trim()
  .regex(
    CLIENT_REQUEST_ID_REGEX,
    "clientRequestId must be 8 to 64 characters of [A-Za-z0-9_-].",
  );

export const createRequestSchema = z
  .object({
    clientRequestId: clientRequestIdSchema,
    customerId: z.string().trim().min(1, "customerId is required.").max(100),
    locationId: z.string().trim().min(1, "locationId is required.").max(100),
    category: z.enum(REQUEST_CATEGORIES),
    title: z.string().trim().min(1, "Title is required.").max(160),
    description: z
      .string()
      .trim()
      .min(1, "Description is required.")
      .max(4000),
    priority: z.enum(["URGENT", "NORMAL", "LOW"]),
  })
  .strict();

export const updateRequestSchema = z
  .object({
    locationId: z.string().trim().min(1).max(100).optional(),
    category: z.enum(REQUEST_CATEGORIES).optional(),
    title: z.string().trim().min(1, "Title cannot be empty.").max(160).optional(),
    description: z
      .string()
      .trim()
      .min(1, "Description cannot be empty.")
      .max(4000)
      .optional(),
    priority: z.enum(["URGENT", "NORMAL", "LOW"]).optional(),
    expectedVersion: z.number().int().min(1).optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.locationId !== undefined ||
      data.category !== undefined ||
      data.title !== undefined ||
      data.description !== undefined ||
      data.priority !== undefined,
    {
      message: "At least one editable field must be provided.",
    },
  );

export interface RequestEventDto {
  id: number;
  type: RequestEventType;
  fromStatus: RequestStatus | null;
  toStatus: RequestStatus | null;
  oldValue: Prisma.JsonValue | null;
  newValue: Prisma.JsonValue | null;
  note: string | null;
  createdAt: Date;
  actor: {
    id: string;
    name: string;
  };
}

export interface RequestDto {
  id: string;
  reference: string;
  clientRequestId: string;
  category: string;
  title: string;
  description: string;
  priority: RequestPriority;
  status: RequestStatus;
  version: number;
  createdAt: Date;
  dueAt: Date;
  triagedAt: Date | null;
  assignedAt: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  resolutionNotes: string | null;
  slaState: SlaState;
  resolvedLate: boolean;
  customer: {
    id: string;
    reference: string;
    name: string;
  };
  location: {
    id: string;
    label: string;
    address: string;
  };
  assignedStaff: {
    id: string;
    name: string;
  } | null;
  events: RequestEventDto[];
}

const REQUEST_DETAIL_INCLUDE = {
  customer: {
    select: {
      id: true,
      reference: true,
      name: true,
    },
  },
  location: {
    select: {
      id: true,
      label: true,
      address: true,
    },
  },
  assignedStaff: {
    select: {
      id: true,
      name: true,
    },
  },
  events: {
    orderBy: { id: "asc" as const },
    include: {
      actor: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
} satisfies Prisma.RequestInclude;

type RequestWithDetails = Prisma.RequestGetPayload<{
  include: typeof REQUEST_DETAIL_INCLUDE;
}>;

export function toRequestEventDto(event: {
  id: number;
  type: RequestEventType;
  fromStatus: RequestStatus | null;
  toStatus: RequestStatus | null;
  oldValue: Prisma.JsonValue | null;
  newValue: Prisma.JsonValue | null;
  note: string | null;
  createdAt: Date;
  actor: {
    id: string;
    name: string;
  };
}): RequestEventDto {
  return {
    id: event.id,
    type: event.type,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
    oldValue: event.oldValue,
    newValue: event.newValue,
    note: event.note,
    createdAt: event.createdAt,
    actor: {
      id: event.actor.id,
      name: event.actor.name,
    },
  };
}

export function toRequestDto(
  request: RequestWithDetails,
  now: Date,
): RequestDto {
  return {
    id: request.id,
    reference: request.reference,
    clientRequestId: request.clientRequestId,
    category: request.category,
    title: request.title,
    description: request.description,
    priority: request.priority,
    status: request.status,
    version: request.version,
    createdAt: request.createdAt,
    dueAt: request.dueAt,
    triagedAt: request.triagedAt,
    assignedAt: request.assignedAt,
    resolvedAt: request.resolvedAt,
    closedAt: request.closedAt,
    resolutionNotes: request.resolutionNotes,
    slaState: getSlaState(
      {
        status: request.status,
        dueAt: request.dueAt,
        resolvedAt: request.resolvedAt,
      },
      now,
    ),
    resolvedLate: isResolvedLate(request.resolvedAt, request.dueAt),
    customer: {
      id: request.customer.id,
      reference: request.customer.reference,
      name: request.customer.name,
    },
    location: {
      id: request.location.id,
      label: request.location.label,
      address: request.location.address,
    },
    assignedStaff: request.assignedStaff
      ? {
          id: request.assignedStaff.id,
          name: request.assignedStaff.name,
        }
      : null,
    events: request.events.map(toRequestEventDto),
  };
}

export interface RequestCreatePayloadShape {
  customerId: string;
  locationId: string;
  category: string;
  title: string;
  description: string;
  priority: RequestPriority;
}

export function isSameCreateRequestPayload(
  incoming: RequestCreatePayloadShape,
  existing: RequestCreatePayloadShape,
): boolean {
  return (
    incoming.customerId === existing.customerId &&
    incoming.locationId === existing.locationId &&
    incoming.category === existing.category &&
    incoming.title.trim() === existing.title.trim() &&
    incoming.description.trim() === existing.description.trim() &&
    incoming.priority === existing.priority
  );
}

/**
 * Matches only a PostgreSQL / Prisma unique-constraint violation (P2002 / 23505)
 * on the (createdById, clientRequestId) idempotency constraint.
 */
export function isClientRequestIdUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const errObj = error as Record<string, unknown>;
  const meta =
    errObj.meta && typeof errObj.meta === "object"
      ? (errObj.meta as Record<string, unknown>)
      : null;

  const driverAdapterError = (meta?.driverAdapterError ??
    (errObj.name === "DriverAdapterError" ? errObj : null)) as Record<
    string,
    unknown
  > | null;
  const cause =
    driverAdapterError?.cause && typeof driverAdapterError.cause === "object"
      ? (driverAdapterError.cause as Record<string, unknown>)
      : null;

  const isUniqueCode =
    errObj.code === "P2002" ||
    cause?.originalCode === "23505" ||
    cause?.code === "23505";

  if (!isUniqueCode) {
    return false;
  }

  const target = meta?.target;
  if (
    Array.isArray(target) &&
    target.length === 2 &&
    target.includes("createdById") &&
    target.includes("clientRequestId")
  ) {
    return true;
  }
  if (typeof target === "string" && target.includes(REQUEST_IDEMPOTENCY_CONSTRAINT)) {
    return true;
  }

  const constraint = cause?.constraint;
  if (
    typeof constraint === "string" &&
    constraint === REQUEST_IDEMPOTENCY_CONSTRAINT
  ) {
    return true;
  }
  if (constraint && typeof constraint === "object") {
    const constraintObj = constraint as Record<string, unknown>;
    if (constraintObj.index === REQUEST_IDEMPOTENCY_CONSTRAINT) {
      return true;
    }
    if (
      Array.isArray(constraintObj.fields) &&
      constraintObj.fields.length === 2 &&
      constraintObj.fields.includes("createdById") &&
      constraintObj.fields.includes("clientRequestId")
    ) {
      return true;
    }
  }

  const message =
    (typeof cause?.originalMessage === "string" ? cause.originalMessage : "") ||
    (typeof cause?.message === "string" ? cause.message : "") ||
    (typeof errObj.message === "string" ? errObj.message : "");

  return message.includes(REQUEST_IDEMPOTENCY_CONSTRAINT);
}

async function resolveIdempotentReplay(
  clock: Clock,
  existing: RequestWithDetails,
  incoming: z.infer<typeof createRequestSchema>,
): Promise<{ request: RequestDto; replayed: true }> {
  if (!isSameCreateRequestPayload(incoming, existing)) {
    throw unprocessableError(
      "IDEMPOTENCY_KEY_REUSED",
      "clientRequestId has already been used with a different request payload.",
    );
  }

  const now = await clock.now();
  return {
    request: toRequestDto(existing, now),
    replayed: true,
  };
}

export async function createRequest(
  db: PrismaClient,
  clock: Clock,
  actorId: string,
  input: z.infer<typeof createRequestSchema>,
): Promise<{ request: RequestDto; replayed: boolean }> {
  const existingBeforeTx = await db.request.findUnique({
    where: {
      createdById_clientRequestId: {
        createdById: actorId,
        clientRequestId: input.clientRequestId,
      },
    },
    include: REQUEST_DETAIL_INCLUDE,
  });

  if (existingBeforeTx) {
    return resolveIdempotentReplay(clock, existingBeforeTx, input);
  }

  try {
    const created = await db.$transaction(async (tx) => {
      await assertCustomerActive(tx, input.customerId);
      await assertLocationBelongsToCustomer(
        tx,
        input.locationId,
        input.customerId,
      );

      const seqRows = await tx.$queryRaw<
        Array<{ val: bigint | number | string }>
      >`SELECT nextval('request_reference_seq') AS val`;
      const reference = `REQ-${String(BigInt(seqRows[0].val)).padStart(6, "0")}`;

      const createdAt = await clock.now();
      const dueAt = calculateDueAt(createdAt, input.priority);

      const row = await tx.request.create({
        data: {
          reference,
          clientRequestId: input.clientRequestId,
          createdById: actorId,
          customerId: input.customerId,
          locationId: input.locationId,
          category: input.category,
          title: input.title,
          description: input.description,
          priority: input.priority,
          status: "NEW",
          createdAt,
          dueAt,
          version: 1,
          events: {
            create: {
              actorId,
              type: "CREATED",
              fromStatus: null,
              toStatus: "NEW",
              createdAt,
            },
          },
        },
        include: REQUEST_DETAIL_INCLUDE,
      });

      return { row, createdAt };
    }, TX_OPTIONS);

    return {
      request: toRequestDto(created.row, created.createdAt),
      replayed: false,
    };
  } catch (error) {
    // Only recover from a unique violation on (createdById, clientRequestId), outside the failed transaction.
    if (isClientRequestIdUniqueViolation(error)) {
      const existingAfterConflict = await db.request.findUnique({
        where: {
          createdById_clientRequestId: {
            createdById: actorId,
            clientRequestId: input.clientRequestId,
          },
        },
        include: REQUEST_DETAIL_INCLUDE,
      });

      if (existingAfterConflict) {
        return resolveIdempotentReplay(clock, existingAfterConflict, input);
      }
    }

    throw error;
  }
}

export async function getRequestById(
  db: PrismaClient,
  clock: Clock,
  requestId: string,
  viewer: { id: string; role: Role },
): Promise<RequestDto> {
  const request = await db.request.findUnique({
    where: { id: requestId },
    include: REQUEST_DETAIL_INCLUDE,
  });

  if (!request) {
    throw notFoundError("Service request not found.");
  }

  if (viewer.role === "TECHNICIAN" && request.assignedStaffId !== viewer.id) {
    throw notFoundError("Service request not found.");
  }

  const now = await clock.now();
  return toRequestDto(request, now);
}

export async function updateRequest(
  db: PrismaClient,
  clock: Clock,
  requestId: string,
  actorId: string,
  input: z.infer<typeof updateRequestSchema>,
): Promise<RequestDto> {
  return db.$transaction(async (tx) => {
    const existing = await tx.request.findUnique({
      where: { id: requestId },
      include: REQUEST_DETAIL_INCLUDE,
    });

    if (!existing) {
      throw notFoundError("Service request not found.");
    }

    if (existing.status !== "NEW" && existing.status !== "TRIAGED") {
      throw conflictError(
        "REQUEST_NOT_EDITABLE",
        "Service request can only be edited while status is NEW or TRIAGED.",
      );
    }

    if (
      input.expectedVersion !== undefined &&
      existing.version !== input.expectedVersion
    ) {
      throw conflictError(
        "VERSION_CONFLICT",
        "Service request version does not match expectedVersion.",
      );
    }

    const oldValue: Record<string, string> = {};
    const newValue: Record<string, string> = {};
    const updateData: Prisma.RequestUncheckedUpdateManyInput = {};

    if (input.title !== undefined && input.title !== existing.title) {
      oldValue.title = existing.title;
      newValue.title = input.title;
      updateData.title = input.title;
    }

    if (
      input.description !== undefined &&
      input.description !== existing.description
    ) {
      oldValue.description = existing.description;
      newValue.description = input.description;
      updateData.description = input.description;
    }

    if (input.category !== undefined && input.category !== existing.category) {
      oldValue.category = existing.category;
      newValue.category = input.category;
      updateData.category = input.category;
    }

    if (
      input.locationId !== undefined &&
      input.locationId !== existing.locationId
    ) {
      await assertLocationBelongsToCustomer(
        tx,
        input.locationId,
        existing.customerId,
      );
      oldValue.locationId = existing.locationId;
      newValue.locationId = input.locationId;
      updateData.locationId = input.locationId;
    }

    if (input.priority !== undefined && input.priority !== existing.priority) {
      const nextDueAt = calculateDueAt(existing.createdAt, input.priority);
      oldValue.priority = existing.priority;
      newValue.priority = input.priority;
      oldValue.dueAt = existing.dueAt.toISOString();
      newValue.dueAt = nextDueAt.toISOString();
      updateData.priority = input.priority;
      updateData.dueAt = nextDueAt;
    }

    if (Object.keys(newValue).length === 0) {
      const now = await clock.now();
      return toRequestDto(existing, now);
    }

    const updateResult = await tx.request.updateMany({
      where: {
        id: requestId,
        version: existing.version,
        status: existing.status,
      },
      data: {
        ...updateData,
        version: { increment: 1 },
      },
    });

    if (updateResult.count === 0) {
      throw conflictError(
        "VERSION_CONFLICT",
        "Service request was modified concurrently.",
      );
    }

    const now = await clock.now();
    await tx.requestEvent.create({
      data: {
        requestId,
        actorId,
        type: "EDITED",
        fromStatus: null,
        toStatus: null,
        oldValue,
        newValue,
        createdAt: now,
      },
    });

    const updated = await tx.request.findUniqueOrThrow({
      where: { id: requestId },
      include: REQUEST_DETAIL_INCLUDE,
    });

    return toRequestDto(updated, now);
  }, TX_OPTIONS);
}
