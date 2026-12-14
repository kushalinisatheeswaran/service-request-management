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
import {
  assertLifecycleActorAuthorized,
  evaluateLifecycleTransition,
} from "@/server/domain/lifecycle";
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
  locationLabels?: Record<string, string>;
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

function collectEditedLocationIds(
  events: ReadonlyArray<{
    type: RequestEventType;
    oldValue: Prisma.JsonValue | null;
    newValue: Prisma.JsonValue | null;
  }>,
): string[] {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.type !== "EDITED") continue;
    for (const record of [event.oldValue, event.newValue]) {
      if (record && typeof record === "object" && !Array.isArray(record)) {
        const raw = (record as Record<string, unknown>).locationId;
        if (typeof raw === "string" && raw.trim().length > 0) {
          ids.add(raw);
        }
      }
    }
  }
  return [...ids];
}

async function buildRequestDtoWithLocations(
  db: Pick<PrismaClient, "serviceLocation">,
  request: RequestWithDetails,
  now: Date,
): Promise<RequestDto> {
  const referencedIds = collectEditedLocationIds(request.events);
  if (referencedIds.length === 0) {
    return toRequestDto(request, now);
  }

  const locationLabels: Record<string, string> = {};
  const missingIds: string[] = [];

  for (const locId of referencedIds) {
    if (locId === request.location.id) {
      locationLabels[locId] = request.location.label;
    } else {
      missingIds.push(locId);
    }
  }

  if (
    missingIds.length > 0 &&
    typeof db.serviceLocation?.findMany === "function"
  ) {
    const found = await db.serviceLocation.findMany({
      where: {
        id: { in: missingIds },
        customerId: request.customer.id,
      },
      select: {
        id: true,
        label: true,
      },
    });
    for (const loc of found) {
      locationLabels[loc.id] = loc.label;
    }
  }

  return toRequestDto(
    request,
    now,
    Object.keys(locationLabels).length > 0 ? locationLabels : undefined,
  );
}

export function toRequestDto(
  request: RequestWithDetails,
  now: Date,
  locationLabels?: Record<string, string>,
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
    ...(locationLabels ? { locationLabels } : {}),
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
  return buildRequestDtoWithLocations(db, request, now);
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
      return buildRequestDtoWithLocations(tx, existing, now);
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

    return buildRequestDtoWithLocations(tx, updated, now);
  }, TX_OPTIONS);
}

export const MAX_PROGRESS_NOTE_LENGTH = 2000;

export const transitionRequestSchema = z
  .object({
    status: z.enum(["NEW", "TRIAGED", "ASSIGNED", "RESOLVED", "CLOSED"]),
    assignedStaffId: z.string().trim().max(100).optional(),
    resolutionNotes: z.string().max(4000).optional(),
    expectedVersion: z.number().int().min(1).optional(),
  })
  .strict();

export const addProgressNoteSchema = z
  .object({
    note: z
      .string()
      .trim()
      .min(1, "Progress note is required.")
      .max(
        MAX_PROGRESS_NOTE_LENGTH,
        `Progress note must be at most ${MAX_PROGRESS_NOTE_LENGTH} characters.`,
      ),
    expectedVersion: z.number().int().min(1).optional(),
  })
  .strict();

/**
 * Transitions a service request through its lifecycle within a single transaction,
 * enforcing role/visibility rules, optimistic concurrency, assignee eligibility,
 * and a single injected Clock read shared by the request timestamp and event.
 */
export async function transitionRequestStatus(
  db: PrismaClient,
  clock: Clock,
  requestId: string,
  actor: { id: string; role: Role },
  input: z.infer<typeof transitionRequestSchema>,
): Promise<RequestDto> {
  return db.$transaction(async (tx) => {
    const existing = await tx.request.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        status: true,
        version: true,
        assignedStaffId: true,
        resolutionNotes: true,
        assignedStaff: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    if (!existing) {
      throw notFoundError("Service request not found.");
    }

    assertLifecycleActorAuthorized(
      actor.role,
      actor.id,
      existing.assignedStaffId,
      input.status,
    );

    if (
      input.expectedVersion !== undefined &&
      existing.version !== input.expectedVersion
    ) {
      throw conflictError(
        "VERSION_CONFLICT",
        "Service request version does not match expectedVersion.",
      );
    }

    const decision = evaluateLifecycleTransition({
      actorRole: actor.role,
      actorId: actor.id,
      currentStatus: existing.status,
      currentAssignedStaffId: existing.assignedStaffId,
      storedResolutionNotes: existing.resolutionNotes,
      targetStatus: input.status,
      assignedStaffId: input.assignedStaffId,
      resolutionNotes: input.resolutionNotes,
    });

    let targetAssignee: { id: string; name: string } | null = null;
    if (decision.toStatus === "ASSIGNED" && decision.nextAssignedStaffId) {
      const candidate = await tx.user.findUnique({
        where: { id: decision.nextAssignedStaffId },
        select: {
          id: true,
          name: true,
          role: true,
          isActive: true,
        },
      });

      if (!candidate || !candidate.isActive || candidate.role !== "TECHNICIAN") {
        throw unprocessableError(
          "TECHNICIAN_NOT_ELIGIBLE",
          "Assigned staff member must be an active technician.",
        );
      }

      targetAssignee = { id: candidate.id, name: candidate.name };
    }

    const now = await clock.now();

    const updateData: Prisma.RequestUncheckedUpdateManyInput = {
      status: decision.toStatus,
      version: { increment: 1 },
      [decision.timestampField]: now,
      ...(decision.toStatus === "ASSIGNED"
        ? { assignedStaffId: decision.nextAssignedStaffId }
        : {}),
      ...(decision.toStatus === "RESOLVED"
        ? { resolutionNotes: decision.resolutionNotes }
        : {}),
    };

    const updateResult = await tx.request.updateMany({
      where: {
        id: requestId,
        version: existing.version,
        status: existing.status,
        assignedStaffId: existing.assignedStaffId,
      },
      data: updateData,
    });

    if (updateResult.count === 0) {
      throw conflictError(
        "VERSION_CONFLICT",
        "Service request was modified concurrently.",
      );
    }

    let oldValue: Prisma.InputJsonValue | undefined;
    let newValue: Prisma.InputJsonValue | undefined;
    let note: string | undefined;

    if (decision.toStatus === "ASSIGNED" && targetAssignee) {
      oldValue = existing.assignedStaffId
        ? {
            assignedStaffId: existing.assignedStaffId,
            assignedStaffName: existing.assignedStaff?.name ?? null,
          }
        : { assignedStaffId: null };
      newValue = {
        assignedStaffId: targetAssignee.id,
        assignedStaffName: targetAssignee.name,
      };
    } else if (decision.toStatus === "RESOLVED") {
      note = decision.resolutionNotes;
    }

    await tx.requestEvent.create({
      data: {
        requestId,
        actorId: actor.id,
        type: decision.eventType,
        fromStatus: decision.fromStatus,
        toStatus: decision.toStatus,
        oldValue,
        newValue,
        note,
        createdAt: now,
      },
    });

    const updated = await tx.request.findUniqueOrThrow({
      where: { id: requestId },
      include: REQUEST_DETAIL_INCLUDE,
    });

    return buildRequestDtoWithLocations(tx, updated, now);
  }, TX_OPTIONS);
}

/**
 * Records a technician progress note on an ASSIGNED request within one transaction,
 * atomically bumping version with status/assignee guards so it can never succeed after
 * concurrent resolution or reassignment.
 */
export async function addProgressNote(
  db: PrismaClient,
  clock: Clock,
  requestId: string,
  actorId: string,
  input: z.infer<typeof addProgressNoteSchema>,
): Promise<RequestDto> {
  return db.$transaction(async (tx) => {
    const existing = await tx.request.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        status: true,
        version: true,
        assignedStaffId: true,
      },
    });

    if (!existing || existing.assignedStaffId !== actorId) {
      throw notFoundError("Service request not found.");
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

    if (existing.status !== "ASSIGNED") {
      throw conflictError(
        "INVALID_TRANSITION",
        `Progress notes can only be added while status is ASSIGNED (current: ${existing.status}).`,
      );
    }

    const now = await clock.now();

    const updateResult = await tx.request.updateMany({
      where: {
        id: requestId,
        version: existing.version,
        status: "ASSIGNED",
        assignedStaffId: actorId,
      },
      data: {
        version: { increment: 1 },
      },
    });

    if (updateResult.count === 0) {
      throw conflictError(
        "VERSION_CONFLICT",
        "Service request was modified concurrently.",
      );
    }

    await tx.requestEvent.create({
      data: {
        requestId,
        actorId,
        type: "PROGRESS_NOTE",
        fromStatus: "ASSIGNED",
        toStatus: "ASSIGNED",
        note: input.note,
        createdAt: now,
      },
    });

    const updated = await tx.request.findUniqueOrThrow({
      where: { id: requestId },
      include: REQUEST_DETAIL_INCLUDE,
    });

    return buildRequestDtoWithLocations(tx, updated, now);
  }, TX_OPTIONS);
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const emptyStringToUndefined = (val: unknown) =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

/**
 * Escapes `\`, `%`, and `_` so PostgreSQL `ILIKE ('%' || $1 || '%')` generated by
 * Prisma `contains` (insensitive) treats wildcards and escape characters literally.
 */
export function escapeLikeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export const listRequestsQuerySchema = z
  .object({
    q: z.preprocess(
      emptyStringToUndefined,
      z.string().trim().max(200).optional(),
    ),
    priority: z.preprocess(
      emptyStringToUndefined,
      z.enum(["URGENT", "NORMAL", "LOW"]).optional(),
    ),
    status: z.preprocess(
      emptyStringToUndefined,
      z.enum(["NEW", "TRIAGED", "ASSIGNED", "RESOLVED", "CLOSED"]).optional(),
    ),
    overdue: z.preprocess(
      emptyStringToUndefined,
      z
        .enum(["true", "false"])
        .transform((value) => value === "true")
        .optional(),
    ),
    assignedStaffId: z.preprocess(
      emptyStringToUndefined,
      z
        .string()
        .trim()
        .regex(UUID_REGEX, "assignedStaffId must be a valid UUID.")
        .optional(),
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

export type StatusCounts = Record<RequestStatus, number>;

export interface RequestQueueItemDto {
  id: string;
  reference: string;
  title: string;
  category: string;
  priority: RequestPriority;
  status: RequestStatus;
  customer: {
    id: string;
    reference: string;
    name: string;
  };
  location: {
    id: string;
    label: string;
  };
  assignedStaff: {
    id: string;
    name: string;
  } | null;
  createdAt: Date;
  dueAt: Date;
  resolvedAt: Date | null;
  slaState: SlaState;
  resolvedLate: boolean;
  version: number;
}

export interface ListRequestsResult {
  items: RequestQueueItemDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  statusCounts: StatusCounts;
}

const REQUEST_QUEUE_SELECT = {
  id: true,
  reference: true,
  title: true,
  category: true,
  priority: true,
  status: true,
  createdAt: true,
  dueAt: true,
  resolvedAt: true,
  version: true,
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
    },
  },
  assignedStaff: {
    select: {
      id: true,
      name: true,
    },
  },
} satisfies Prisma.RequestSelect;

type RequestQueueRow = Prisma.RequestGetPayload<{
  select: typeof REQUEST_QUEUE_SELECT;
}>;

export function toRequestQueueItemDto(
  row: RequestQueueRow,
  now: Date,
): RequestQueueItemDto {
  return {
    id: row.id,
    reference: row.reference,
    title: row.title,
    category: row.category,
    priority: row.priority,
    status: row.status,
    customer: {
      id: row.customer.id,
      reference: row.customer.reference,
      name: row.customer.name,
    },
    location: {
      id: row.location.id,
      label: row.location.label,
    },
    assignedStaff: row.assignedStaff
      ? {
          id: row.assignedStaff.id,
          name: row.assignedStaff.name,
        }
      : null,
    createdAt: row.createdAt,
    dueAt: row.dueAt,
    resolvedAt: row.resolvedAt,
    slaState: getSlaState(
      {
        status: row.status,
        dueAt: row.dueAt,
        resolvedAt: row.resolvedAt,
      },
      now,
    ),
    resolvedLate: isResolvedLate(row.resolvedAt, row.dueAt),
    version: row.version,
  };
}

/**
 * Queries the filtered request queue with SQL overdue/search filtering before pagination,
 * technician row-level scoping, deterministic sorting (dueAt ASC, id ASC), and a single
 * injected Clock reading shared between SQL overdue filtering and item slaState computation.
 */
export async function listRequests(
  db: PrismaClient,
  clock: Clock,
  actor: { id: string; role: Role },
  query: z.infer<typeof listRequestsQuerySchema>,
): Promise<ListRequestsResult> {
  const now = await clock.now();

  const baseConditions: Prisma.RequestWhereInput[] = [];

  if (actor.role === "TECHNICIAN") {
    baseConditions.push({ assignedStaffId: actor.id });
  }

  if (query.assignedStaffId !== undefined) {
    baseConditions.push({ assignedStaffId: query.assignedStaffId });
  }

  if (query.priority !== undefined) {
    baseConditions.push({ priority: query.priority });
  }

  if (query.overdue === true) {
    baseConditions.push({
      status: { notIn: ["RESOLVED", "CLOSED"] },
      dueAt: { lt: now },
    });
  } else if (query.overdue === false) {
    baseConditions.push({
      OR: [
        { status: { in: ["RESOLVED", "CLOSED"] } },
        { dueAt: { gte: now } },
      ],
    });
  }

  if (query.q !== undefined) {
    const escapedQ = escapeLikeLiteral(query.q);
    baseConditions.push({
      OR: [
        { reference: { contains: escapedQ, mode: "insensitive" } },
        { title: { contains: escapedQ, mode: "insensitive" } },
        {
          customer: {
            is: { name: { contains: escapedQ, mode: "insensitive" } },
          },
        },
        {
          location: {
            is: { label: { contains: escapedQ, mode: "insensitive" } },
          },
        },
      ],
    });
  }

  const baseWhere: Prisma.RequestWhereInput =
    baseConditions.length > 0 ? { AND: baseConditions } : {};

  const listWhere: Prisma.RequestWhereInput =
    query.status !== undefined
      ? { AND: [...baseConditions, { status: query.status }] }
      : baseWhere;

  const skip = (query.page - 1) * query.pageSize;

  // Separate queries under READ COMMITTED mean counts and paginated items can
  // momentarily differ if a concurrent write commits between statements.
  const [total, rows, groupedCounts] = await Promise.all([
    db.request.count({ where: listWhere }),
    db.request.findMany({
      where: listWhere,
      orderBy: [{ dueAt: "asc" }, { id: "asc" }],
      skip,
      take: query.pageSize,
      select: REQUEST_QUEUE_SELECT,
    }),
    db.request.groupBy({
      by: ["status"],
      where: baseWhere,
      _count: { _all: true },
    }),
  ]);

  const statusCounts: StatusCounts = {
    NEW: 0,
    TRIAGED: 0,
    ASSIGNED: 0,
    RESOLVED: 0,
    CLOSED: 0,
  };

  for (const entry of groupedCounts) {
    statusCounts[entry.status] = entry._count._all;
  }

  return {
    items: rows.map((row) => toRequestQueueItemDto(row, now)),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.ceil(total / query.pageSize),
    statusCounts,
  };
}
