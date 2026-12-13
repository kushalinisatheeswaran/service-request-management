import { describe, expect, it } from "vitest";
import { ApiError, type UserRole } from "@/lib/api-client";
import {
  buildRequestEditPatchPayload,
  canViewCustomerLink,
  formatRequestEventSummary,
  getAvailableActions,
  mapRequestActionError,
  PROGRESS_NOTE_MAX_LENGTH,
  validateProgressNote,
  validateResolutionNotes,
  type RequestEventDto,
  type RequestStatusValue,
} from "@/lib/request-helpers";

const ALL_STATUSES: readonly RequestStatusValue[] = [
  "NEW",
  "TRIAGED",
  "ASSIGNED",
  "RESOLVED",
  "CLOSED",
];

describe("Stage 3B Request Detail Frontend Helpers", () => {
  describe("getAvailableActions matrix", () => {
    it("enforces role x status x assignee matrix including non-assignee technician and CLOSED", () => {
      const roles: ReadonlyArray<{
        label: string;
        role: UserRole;
        userId: string;
        assignedStaffId: string | null;
      }> = [
        { label: "INTAKE", role: "INTAKE", userId: "intake-1", assignedStaffId: "tech-1" },
        { label: "COORDINATOR", role: "COORDINATOR", userId: "coord-1", assignedStaffId: "tech-1" },
        { label: "TECHNICIAN (assignee)", role: "TECHNICIAN", userId: "tech-1", assignedStaffId: "tech-1" },
        { label: "TECHNICIAN (other)", role: "TECHNICIAN", userId: "tech-2", assignedStaffId: "tech-1" },
        { label: "TECHNICIAN (unassigned)", role: "TECHNICIAN", userId: "tech-1", assignedStaffId: null },
      ];

      for (const actor of roles) {
        for (const status of ALL_STATUSES) {
          const actions = getAvailableActions(actor.role, actor.userId, {
            status,
            assignedStaff: actor.assignedStaffId
              ? { id: actor.assignedStaffId }
              : null,
          });

          expect(actions).toEqual({
            triage: actor.role === "INTAKE" && status === "NEW",
            edit:
              actor.role === "INTAKE" &&
              (status === "NEW" || status === "TRIAGED"),
            assign: actor.role === "COORDINATOR" && status === "TRIAGED",
            reassign: actor.role === "COORDINATOR" && status === "ASSIGNED",
            addProgressNote:
              actor.role === "TECHNICIAN" &&
              actor.userId === actor.assignedStaffId &&
              status === "ASSIGNED",
            resolve:
              actor.role === "TECHNICIAN" &&
              actor.userId === actor.assignedStaffId &&
              status === "ASSIGNED",
            close: actor.role === "COORDINATOR" && status === "RESOLVED",
          });
        }
      }

      // Explicitly verify CLOSED disables all actions for every role
      for (const role of ["INTAKE", "COORDINATOR", "TECHNICIAN"] as const) {
        expect(
          getAvailableActions(role, "tech-1", {
            status: "CLOSED",
            assignedStaff: { id: "tech-1" },
          }),
        ).toEqual({
          triage: false,
          edit: false,
          assign: false,
          reassign: false,
          addProgressNote: false,
          resolve: false,
          close: false,
        });
      }
    });

    it("allows customer detail links only for INTAKE and COORDINATOR", () => {
      expect(canViewCustomerLink("INTAKE")).toBe(true);
      expect(canViewCustomerLink("COORDINATOR")).toBe(true);
      expect(canViewCustomerLink("TECHNICIAN")).toBe(false);
    });
  });

  describe("formatRequestEventSummary", () => {
    const baseActor = { id: "u-1", name: "Alice Actor" };

    it("formats CREATED, TRIAGED, and CLOSED events with status transitions", () => {
      const created = formatRequestEventSummary({
        id: 1,
        type: "CREATED",
        fromStatus: null,
        toStatus: "NEW",
        oldValue: null,
        newValue: null,
        note: null,
        createdAt: "2026-01-15T08:00:00.000Z",
        actor: baseActor,
      });
      expect(created.title).toBe("Request created");
      expect(created.statusTransition).toBe("→ NEW");

      const triaged = formatRequestEventSummary({
        id: 2,
        type: "TRIAGED",
        fromStatus: "NEW",
        toStatus: "TRIAGED",
        oldValue: null,
        newValue: null,
        note: null,
        createdAt: "2026-01-15T08:15:00.000Z",
        actor: baseActor,
      });
      expect(triaged.title).toBe("Request triaged");
      expect(triaged.statusTransition).toBe("NEW → TRIAGED");

      const closed = formatRequestEventSummary({
        id: 7,
        type: "CLOSED",
        fromStatus: "RESOLVED",
        toStatus: "CLOSED",
        oldValue: null,
        newValue: null,
        note: null,
        createdAt: "2026-01-15T12:00:00.000Z",
        actor: baseActor,
      });
      expect(closed.title).toBe("Request closed");
      expect(closed.statusTransition).toBe("RESOLVED → CLOSED");
    });

    it("formats EDITED events including priority and UTC due date changes", () => {
      const edited: RequestEventDto = {
        id: 3,
        type: "EDITED",
        fromStatus: null,
        toStatus: null,
        oldValue: {
          title: "Old title",
          priority: "NORMAL",
          dueAt: "2026-01-16T08:00:00.000Z",
        },
        newValue: {
          title: "Updated title",
          priority: "URGENT",
          dueAt: "2026-01-15T12:00:00.000Z",
        },
        note: null,
        createdAt: "2026-01-15T08:20:00.000Z",
        actor: baseActor,
      };
      const summary = formatRequestEventSummary(edited);
      expect(summary.title).toBe("Request details edited");
      expect(summary.statusTransition).toBeNull();
      expect(summary.details).toEqual([
        "Title: Old title → Updated title",
        "Priority: Normal → Urgent",
        "Due time: 2026-01-16 08:00 UTC → 2026-01-15 12:00 UTC",
      ]);
    });

    it("formats ASSIGNED and REASSIGNED events with technician names from oldValue and newValue", () => {
      const assigned = formatRequestEventSummary({
        id: 4,
        type: "ASSIGNED",
        fromStatus: "TRIAGED",
        toStatus: "ASSIGNED",
        oldValue: { assignedStaffId: null },
        newValue: {
          assignedStaffId: "tech-1",
          assignedStaffName: "Dinesh Perera",
        },
        note: null,
        createdAt: "2026-01-15T08:30:00.000Z",
        actor: baseActor,
      });
      expect(assigned.title).toBe("Assigned to Dinesh Perera");
      expect(assigned.statusTransition).toBe("TRIAGED → ASSIGNED");

      const reassigned = formatRequestEventSummary({
        id: 5,
        type: "REASSIGNED",
        fromStatus: "ASSIGNED",
        toStatus: "ASSIGNED",
        oldValue: {
          assignedStaffId: "tech-1",
          assignedStaffName: "Dinesh Perera",
        },
        newValue: {
          assignedStaffId: "tech-2",
          assignedStaffName: "Kasun Silva",
        },
        note: null,
        createdAt: "2026-01-15T09:00:00.000Z",
        actor: baseActor,
      });
      expect(reassigned.title).toBe(
        "Reassigned from Dinesh Perera to Kasun Silva",
      );
      expect(reassigned.statusTransition).toBe("ASSIGNED → ASSIGNED");
    });

    it("formats PROGRESS_NOTE and RESOLVED events with their note text", () => {
      const progressNote = formatRequestEventSummary({
        id: 6,
        type: "PROGRESS_NOTE",
        fromStatus: "ASSIGNED",
        toStatus: "ASSIGNED",
        oldValue: null,
        newValue: null,
        note: "Replaced faulty compressor relay.",
        createdAt: "2026-01-15T09:30:00.000Z",
        actor: baseActor,
      });
      expect(progressNote.title).toBe("Progress note added");
      expect(progressNote.statusTransition).toBe("ASSIGNED → ASSIGNED");
      expect(progressNote.noteText).toBe("Replaced faulty compressor relay.");

      const resolved = formatRequestEventSummary({
        id: 7,
        type: "RESOLVED",
        fromStatus: "ASSIGNED",
        toStatus: "RESOLVED",
        oldValue: null,
        newValue: null,
        note: "Verified unit temperature holds steady.",
        createdAt: "2026-01-15T10:00:00.000Z",
        actor: baseActor,
      });
      expect(resolved.title).toBe("Request resolved");
      expect(resolved.statusTransition).toBe("ASSIGNED → RESOLVED");
      expect(resolved.noteText).toBe(
        "Verified unit temperature holds steady.",
      );
    });
  });

  describe("mapRequestActionError", () => {
    it("maps VERSION_CONFLICT, lifecycle/validation error codes, 403/404, 5xx, and network errors safely", () => {
      const conflict = mapRequestActionError(
        new ApiError(409, "VERSION_CONFLICT", "Concurrent write raw msg"),
      );
      expect(conflict.message).toBe(
        "This request was changed by someone else. The latest version has been loaded.",
      );
      expect(conflict.isVersionConflict).toBe(true);
      expect(conflict.isNotFound).toBe(false);

      expect(
        mapRequestActionError(new ApiError(409, "INVALID_TRANSITION", "Raw"))
          .message,
      ).toContain("not valid for the request's current status");

      expect(
        mapRequestActionError(new ApiError(409, "REQUEST_NOT_EDITABLE", "Raw"))
          .message,
      ).toContain("no longer be edited");

      expect(
        mapRequestActionError(new ApiError(422, "TECHNICIAN_NOT_ELIGIBLE", "Raw"))
          .message,
      ).toContain("not eligible");

      expect(
        mapRequestActionError(
          new ApiError(422, "RESOLUTION_NOTES_REQUIRED", "Raw"),
        ).message,
      ).toContain("Resolution notes are required");

      const validationWithIssues = mapRequestActionError(
        new ApiError(422, "VALIDATION_ERROR", "Validation failed.", {
          issues: [{ path: "title", message: "Title is too long." }],
        }),
      );
      expect(validationWithIssues.fieldErrors).toEqual({
        title: "Title is too long.",
      });
      expect(validationWithIssues.message).toContain("highlighted fields");

      const notFound = mapRequestActionError(
        new ApiError(404, "NOT_FOUND", "Not found"),
      );
      expect(notFound.isNotFound).toBe(true);
      expect(notFound.message).toBe("Request not found.");

      expect(
        mapRequestActionError(new ApiError(403, "FORBIDDEN", "Forbidden"))
          .message,
      ).toContain("do not have permission");

      expect(
        mapRequestActionError(
          new ApiError(500, "INTERNAL_ERROR", "Prisma stack trace"),
        ).message,
      ).toBe("Something went wrong on the server. Please try again.");

      expect(mapRequestActionError(new TypeError("Failed to fetch")).message).toContain(
        "check your connection",
      );
    });
  });

  describe("Edit diff & note validators", () => {
    it("sends only changed fields and expectedVersion in buildRequestEditPatchPayload", () => {
      const current = {
        title: "Chiller leak",
        description: "Basement lobby unit leaking.",
        category: "HVAC",
        priority: "NORMAL" as const,
        location: { id: "loc-1" },
      };

      const noChange = buildRequestEditPatchPayload(
        current,
        {
          title: "  Chiller leak ",
          description: "Basement lobby unit leaking.",
          category: "HVAC",
          priority: "NORMAL",
          locationId: "loc-1",
        },
        3,
      );
      expect(noChange.hasChanges).toBe(false);
      expect(noChange.payload).toEqual({ expectedVersion: 3 });

      const priorityEdit = buildRequestEditPatchPayload(
        current,
        {
          title: "Chiller leak urgent",
          description: "Basement lobby unit leaking.",
          category: "HVAC",
          priority: "URGENT",
          locationId: "loc-2",
        },
        3,
      );
      expect(priorityEdit.hasChanges).toBe(true);
      expect(priorityEdit.payload).toEqual({
        title: "Chiller leak urgent",
        priority: "URGENT",
        locationId: "loc-2",
        expectedVersion: 3,
      });
    });

    it("blocks blank progress notes and blank resolution notes client-side", () => {
      expect(validateProgressNote("   ")).toBe("Progress note is required.");
      expect(
        validateProgressNote("a".repeat(PROGRESS_NOTE_MAX_LENGTH)),
      ).toBeNull();
      expect(
        validateProgressNote("a".repeat(PROGRESS_NOTE_MAX_LENGTH + 1)),
      ).toContain(String(PROGRESS_NOTE_MAX_LENGTH));

      expect(validateResolutionNotes(" \n\t ")).toBe(
        "Resolution notes are required.",
      );
      expect(validateResolutionNotes("Replaced seal and tested.")).toBeNull();
    });
  });
});
