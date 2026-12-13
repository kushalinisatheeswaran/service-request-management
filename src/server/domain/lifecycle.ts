import type {
  RequestEventType,
  RequestStatus,
  Role,
} from "@/generated/prisma/client";
import {
  conflictError,
  forbiddenError,
  notFoundError,
  unprocessableError,
  validationError,
} from "@/server/errors";

export type TimestampField =
  | "triagedAt"
  | "assignedAt"
  | "resolvedAt"
  | "closedAt";

export interface LifecycleTransitionInput {
  actorRole: Role;
  actorId: string;
  currentStatus: RequestStatus;
  currentAssignedStaffId: string | null;
  storedResolutionNotes?: string | null;
  targetStatus: RequestStatus;
  assignedStaffId?: string;
  resolutionNotes?: string;
}

export interface LifecycleTransitionDecision {
  eventType: RequestEventType;
  fromStatus: RequestStatus;
  toStatus: RequestStatus;
  timestampField: TimestampField;
  nextAssignedStaffId: string | null;
  resolutionNotes?: string;
  isReassignment: boolean;
}

const TARGET_ALLOWED_ROLES: Partial<Record<RequestStatus, readonly Role[]>> = {
  TRIAGED: ["INTAKE"],
  ASSIGNED: ["COORDINATOR"],
  RESOLVED: ["TECHNICIAN"],
  CLOSED: ["COORDINATOR"],
};

const VALID_TRANSITIONS: Record<RequestStatus, readonly RequestStatus[]> = {
  NEW: ["TRIAGED"],
  TRIAGED: ["ASSIGNED"],
  ASSIGNED: ["ASSIGNED", "RESOLVED"],
  RESOLVED: ["CLOSED"],
  CLOSED: [],
};

/**
 * Enforces technician visibility (404 when unassigned or assigned elsewhere)
 * and role permissions (403) before version or transition-state checks.
 */
export function assertLifecycleActorAuthorized(
  actorRole: Role,
  actorId: string,
  currentAssignedStaffId: string | null,
  targetStatus: RequestStatus,
): void {
  // 1. Technicians have visibility/action rights only for requests assigned to them.
  if (actorRole === "TECHNICIAN" && currentAssignedStaffId !== actorId) {
    throw notFoundError("Service request not found.");
  }

  // 2. Role authorization for the requested target status.
  const allowedRoles = TARGET_ALLOWED_ROLES[targetStatus];
  if (allowedRoles && !allowedRoles.includes(actorRole)) {
    throw forbiddenError(
      "You do not have permission to perform this transition.",
    );
  }
}

/**
 * Pure lifecycle transition evaluator enforcing visibility, role permissions,
 * state-machine transitions, reassignment rules, and resolution-note requirements.
 */
export function evaluateLifecycleTransition(
  input: LifecycleTransitionInput,
): LifecycleTransitionDecision {
  const {
    actorRole,
    actorId,
    currentStatus,
    currentAssignedStaffId,
    storedResolutionNotes,
    targetStatus,
  } = input;

  assertLifecycleActorAuthorized(
    actorRole,
    actorId,
    currentAssignedStaffId,
    targetStatus,
  );

  // 3. State-machine transition validity.
  if (!VALID_TRANSITIONS[currentStatus].includes(targetStatus)) {
    throw conflictError(
      "INVALID_TRANSITION",
      `Cannot transition request from ${currentStatus} to ${targetStatus}.`,
    );
  }

  // 4. Transition-specific invariants.
  if (targetStatus === "TRIAGED") {
    return {
      eventType: "TRIAGED",
      fromStatus: currentStatus,
      toStatus: "TRIAGED",
      timestampField: "triagedAt",
      nextAssignedStaffId: currentAssignedStaffId,
      isReassignment: false,
    };
  }

  if (targetStatus === "ASSIGNED") {
    const nextAssignee = input.assignedStaffId?.trim() ?? "";
    if (!nextAssignee) {
      throw validationError("Validation failed.", {
        issues: [
          {
            path: "assignedStaffId",
            message: "assignedStaffId is required when assigning a request.",
            code: "custom",
          },
        ],
      });
    }

    const isReassignment = currentStatus === "ASSIGNED";
    if (isReassignment && nextAssignee === currentAssignedStaffId) {
      throw validationError(
        "Request is already assigned to this technician.",
        {
          issues: [
            {
              path: "assignedStaffId",
              message: "Request is already assigned to this technician.",
              code: "custom",
            },
          ],
        },
      );
    }

    return {
      eventType: isReassignment ? "REASSIGNED" : "ASSIGNED",
      fromStatus: currentStatus,
      toStatus: "ASSIGNED",
      timestampField: "assignedAt",
      nextAssignedStaffId: nextAssignee,
      isReassignment,
    };
  }

  if (targetStatus === "RESOLVED") {
    const trimmedNotes = input.resolutionNotes?.trim() ?? "";
    if (!trimmedNotes) {
      throw unprocessableError(
        "RESOLUTION_NOTES_REQUIRED",
        "Non-blank resolutionNotes are required to resolve a request.",
      );
    }

    return {
      eventType: "RESOLVED",
      fromStatus: currentStatus,
      toStatus: "RESOLVED",
      timestampField: "resolvedAt",
      nextAssignedStaffId: currentAssignedStaffId,
      resolutionNotes: trimmedNotes,
      isReassignment: false,
    };
  }

  // targetStatus === "CLOSED" (from RESOLVED)
  if (!storedResolutionNotes || storedResolutionNotes.trim().length === 0) {
    throw unprocessableError(
      "RESOLUTION_NOTES_REQUIRED",
      "Resolution notes are required before closing a resolved request.",
    );
  }

  return {
    eventType: "CLOSED",
    fromStatus: currentStatus,
    toStatus: "CLOSED",
    timestampField: "closedAt",
    nextAssignedStaffId: currentAssignedStaffId,
    isReassignment: false,
  };
}
