import { describe, expect, it, vi } from "vitest";
import type { PrismaClient, RequestStatus, Role } from "@/generated/prisma/client";
import { FixedClock } from "@/server/clock";
import {
  evaluateLifecycleTransition,
  type LifecycleTransitionDecision,
} from "@/server/domain/lifecycle";
import { AppError } from "@/server/errors";
import { transitionRequestStatus } from "@/server/services/request.service";

const ALL_STATUSES: readonly RequestStatus[] = [
  "NEW",
  "TRIAGED",
  "ASSIGNED",
  "RESOLVED",
  "CLOSED",
];

type ActorKind =
  | { label: "INTAKE"; role: Role; id: string }
  | { label: "COORDINATOR"; role: Role; id: string }
  | { label: "TECH_ASSIGNEE"; role: Role; id: string }
  | { label: "TECH_OTHER"; role: Role; id: string };

const ACTORS: readonly ActorKind[] = [
  { label: "INTAKE", role: "INTAKE", id: "user-intake" },
  { label: "COORDINATOR", role: "COORDINATOR", id: "user-coord" },
  { label: "TECH_ASSIGNEE", role: "TECHNICIAN", id: "user-tech-1" },
  { label: "TECH_OTHER", role: "TECHNICIAN", id: "user-tech-2" },
];

interface ExpectedCell {
  allowed: boolean;
  httpStatus?: number;
  code?: string;
  eventType?: LifecycleTransitionDecision["eventType"];
  timestampField?: LifecycleTransitionDecision["timestampField"];
  isReassignment?: boolean;
}

function getExpectedOutcome(
  actor: ActorKind,
  currentStatus: RequestStatus,
  targetStatus: RequestStatus,
): ExpectedCell {
  if (actor.label === "TECH_OTHER") {
    return { allowed: false, httpStatus: 404, code: "NOT_FOUND" };
  }

  const targetRoleMap: Partial<Record<RequestStatus, ActorKind["role"]>> = {
    TRIAGED: "INTAKE",
    ASSIGNED: "COORDINATOR",
    RESOLVED: "TECHNICIAN",
    CLOSED: "COORDINATOR",
  };
  const requiredRole = targetRoleMap[targetStatus];
  if (requiredRole && actor.role !== requiredRole) {
    return { allowed: false, httpStatus: 403, code: "FORBIDDEN" };
  }

  const key = `${currentStatus}->${targetStatus}`;
  switch (key) {
    case "NEW->TRIAGED":
      return {
        allowed: true,
        eventType: "TRIAGED",
        timestampField: "triagedAt",
        isReassignment: false,
      };
    case "TRIAGED->ASSIGNED":
      return {
        allowed: true,
        eventType: "ASSIGNED",
        timestampField: "assignedAt",
        isReassignment: false,
      };
    case "ASSIGNED->ASSIGNED":
      return {
        allowed: true,
        eventType: "REASSIGNED",
        timestampField: "assignedAt",
        isReassignment: true,
      };
    case "ASSIGNED->RESOLVED":
      return {
        allowed: true,
        eventType: "RESOLVED",
        timestampField: "resolvedAt",
        isReassignment: false,
      };
    case "RESOLVED->CLOSED":
      return {
        allowed: true,
        eventType: "CLOSED",
        timestampField: "closedAt",
        isReassignment: false,
      };
    default:
      return { allowed: false, httpStatus: 409, code: "INVALID_TRANSITION" };
  }
}

const MATRIX_CASES = ACTORS.flatMap((actor) =>
  ALL_STATUSES.flatMap((currentStatus) =>
    ALL_STATUSES.map((targetStatus) => ({
      actor,
      currentStatus,
      targetStatus,
      expected: getExpectedOutcome(actor, currentStatus, targetStatus),
    })),
  ),
);

describe("Lifecycle Domain Rules (Unit)", () => {
  describe("LC01: Exhaustive (status x targetStatus x actor) transition matrix", () => {
    it.each(MATRIX_CASES)(
      "$actor.label: $currentStatus -> $targetStatus",
      ({ actor, currentStatus, targetStatus, expected }) => {
        const currentAssignedStaffId =
          actor.label === "TECH_ASSIGNEE" || currentStatus !== "NEW"
            ? "user-tech-1"
            : null;
        const nextTech =
          currentStatus === "ASSIGNED" ? "user-tech-2" : "user-tech-1";

        const run = () =>
          evaluateLifecycleTransition({
            actorRole: actor.role,
            actorId: actor.id,
            currentStatus,
            currentAssignedStaffId,
            storedResolutionNotes:
              currentStatus === "RESOLVED" ? "Replaced faulty breaker" : null,
            targetStatus,
            assignedStaffId:
              targetStatus === "ASSIGNED" ? nextTech : undefined,
            resolutionNotes:
              targetStatus === "RESOLVED"
                ? "Completed inspection and repair"
                : undefined,
          });

        if (expected.allowed) {
          const decision = run();
          expect(decision.fromStatus).toBe(currentStatus);
          expect(decision.toStatus).toBe(targetStatus);
          expect(decision.eventType).toBe(expected.eventType);
          expect(decision.timestampField).toBe(expected.timestampField);
          expect(decision.isReassignment).toBe(expected.isReassignment);
        } else {
          try {
            run();
            expect.fail(
              `Expected ${actor.label} ${currentStatus} -> ${targetStatus} to throw ${expected.code}`,
            );
          } catch (error) {
            expect(error).toBeInstanceOf(AppError);
            const appError = error as AppError;
            expect(appError.status).toBe(expected.httpStatus);
            expect(appError.code).toBe(expected.code);
          }
        }
      },
    );
  });

  it("LC02: Rejects missing/blank assignee on ASSIGNED and same-tech reassignment", () => {
    for (const badAssignee of [undefined, "", "   "]) {
      try {
        evaluateLifecycleTransition({
          actorRole: "COORDINATOR",
          actorId: "coord-1",
          currentStatus: "TRIAGED",
          currentAssignedStaffId: null,
          targetStatus: "ASSIGNED",
          assignedStaffId: badAssignee,
        });
        expect.fail("Expected validationError for empty assignedStaffId");
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).status).toBe(422);
        expect((error as AppError).code).toBe("VALIDATION_ERROR");
      }
    }

    try {
      evaluateLifecycleTransition({
        actorRole: "COORDINATOR",
        actorId: "coord-1",
        currentStatus: "ASSIGNED",
        currentAssignedStaffId: "tech-1",
        targetStatus: "ASSIGNED",
        assignedStaffId: "tech-1",
      });
      expect.fail("Expected validationError for same-technician reassignment");
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).status).toBe(422);
      expect((error as AppError).code).toBe("VALIDATION_ERROR");
    }
  });

  it("LC03: Enforces non-blank resolutionNotes and trims whitespace when resolving", () => {
    for (const blankNotes of [undefined, "", "   \t\n  "]) {
      try {
        evaluateLifecycleTransition({
          actorRole: "TECHNICIAN",
          actorId: "tech-1",
          currentStatus: "ASSIGNED",
          currentAssignedStaffId: "tech-1",
          targetStatus: "RESOLVED",
          resolutionNotes: blankNotes,
        });
        expect.fail("Expected RESOLUTION_NOTES_REQUIRED");
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).status).toBe(422);
        expect((error as AppError).code).toBe("RESOLUTION_NOTES_REQUIRED");
      }
    }

    const decision = evaluateLifecycleTransition({
      actorRole: "TECHNICIAN",
      actorId: "tech-1",
      currentStatus: "ASSIGNED",
      currentAssignedStaffId: "tech-1",
      targetStatus: "RESOLVED",
      resolutionNotes: "  Fixed compressor valve  ",
    });
    expect(decision.resolutionNotes).toBe("Fixed compressor valve");
  });

  it("LC04: Defensive RESOLVED -> CLOSED guard rejects missing or blank resolutionNotes in domain and service mock", async () => {
    for (const emptyStored of [undefined, null, "", "   "]) {
      try {
        evaluateLifecycleTransition({
          actorRole: "COORDINATOR",
          actorId: "coord-1",
          currentStatus: "RESOLVED",
          currentAssignedStaffId: "tech-1",
          storedResolutionNotes: emptyStored,
          targetStatus: "CLOSED",
        });
        expect.fail("Expected RESOLUTION_NOTES_REQUIRED on RESOLVED -> CLOSED");
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).status).toBe(422);
        expect((error as AppError).code).toBe("RESOLUTION_NOTES_REQUIRED");
      }
    }

    const updateManyMock = vi.fn();
    const createEventMock = vi.fn();
    const fakeTx = {
      request: {
        findUnique: vi.fn().mockResolvedValue({
          id: "req-mock-1",
          status: "RESOLVED",
          version: 3,
          assignedStaffId: "tech-1",
          resolutionNotes: null,
          assignedStaff: { id: "tech-1", name: "Tech One" },
        }),
        updateMany: updateManyMock,
      },
      requestEvent: {
        create: createEventMock,
      },
    };
    const fakeDb = {
      $transaction: vi.fn(
        async (callback: (tx: typeof fakeTx) => Promise<unknown>) =>
          callback(fakeTx),
      ),
    } as unknown as PrismaClient;

    await expect(
      transitionRequestStatus(
        fakeDb,
        new FixedClock(new Date("2026-12-12T10:00:00.000Z")),
        "req-mock-1",
        { id: "coord-1", role: "COORDINATOR" },
        { status: "CLOSED", expectedVersion: 3 },
      ),
    ).rejects.toMatchObject({
      status: 422,
      code: "RESOLUTION_NOTES_REQUIRED",
    });

    expect(updateManyMock).not.toHaveBeenCalled();
    expect(createEventMock).not.toHaveBeenCalled();
  });
});
