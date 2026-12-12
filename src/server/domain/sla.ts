import type {
  RequestPriority,
  RequestStatus,
} from "@/generated/prisma/client";

export const SLA_HOURS: Record<RequestPriority, number> = {
  URGENT: 4,
  NORMAL: 24,
  LOW: 72,
} as const;

export type SlaState = "COMPLETED" | "ON_TRACK" | "DUE_NOW" | "OVERDUE";

const MS_PER_HOUR = 60 * 60 * 1000;

/**
 * Calculates the UTC SLA deadline by adding SLA_HOURS[priority] hours in UTC milliseconds.
 */
export function calculateDueAt(
  createdAt: Date,
  priority: RequestPriority,
): Date {
  return new Date(createdAt.getTime() + SLA_HOURS[priority] * MS_PER_HOUR);
}

/**
 * Evaluates SLA state at the given `now` instant:
 * - COMPLETED when status is RESOLVED or CLOSED (never overdue)
 * - ON_TRACK when now < dueAt
 * - DUE_NOW when now == dueAt exactly
 * - OVERDUE when now > dueAt (strictly greater)
 */
export function getSlaState(
  request: {
    status: RequestStatus;
    dueAt: Date;
    resolvedAt?: Date | null;
  },
  now: Date,
): SlaState {
  if (request.status === "RESOLVED" || request.status === "CLOSED") {
    return "COMPLETED";
  }

  const nowMs = now.getTime();
  const dueMs = request.dueAt.getTime();

  if (nowMs < dueMs) {
    return "ON_TRACK";
  }
  if (nowMs === dueMs) {
    return "DUE_NOW";
  }
  return "OVERDUE";
}

/**
 * Returns true only when resolvedAt is present and strictly after dueAt.
 */
export function isResolvedLate(
  resolvedAt: Date | null | undefined,
  dueAt: Date,
): boolean {
  return resolvedAt != null && resolvedAt.getTime() > dueAt.getTime();
}
