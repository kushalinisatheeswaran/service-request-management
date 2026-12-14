import {
  ApiError,
  extractFieldErrors,
  getSafeUserErrorMessage,
  type UserRole,
} from "@/lib/api-client";
import {
  isValidRequestCategory,
  REQUEST_CATEGORIES,
  REQUEST_CATEGORY_LABELS,
  type RequestCategory,
} from "@/server/domain/request-categories";

export { REQUEST_CATEGORIES, REQUEST_CATEGORY_LABELS, type RequestCategory };

export type RequestPriorityValue = "URGENT" | "NORMAL" | "LOW";
export type RequestStatusValue =
  | "NEW"
  | "TRIAGED"
  | "ASSIGNED"
  | "RESOLVED"
  | "CLOSED";
export type SlaStateValue = "ON_TRACK" | "DUE_NOW" | "OVERDUE" | "COMPLETED";

export const REQUEST_STATUS_ORDER: readonly RequestStatusValue[] = [
  "NEW",
  "TRIAGED",
  "ASSIGNED",
  "RESOLVED",
  "CLOSED",
];

export const REQUEST_STATUS_LABELS: Record<RequestStatusValue, string> = {
  NEW: "New",
  TRIAGED: "Triaged",
  ASSIGNED: "Assigned",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
};

export const REQUEST_PRIORITY_LABELS: Record<RequestPriorityValue, string> = {
  URGENT: "Urgent",
  NORMAL: "Normal",
  LOW: "Low",
};

export const REQUEST_PRIORITY_OPTIONS: ReadonlyArray<{
  value: RequestPriorityValue;
  label: string;
  hint: string;
}> = [
  { value: "URGENT", label: "Urgent (4h SLA)", hint: "Urgent — 4 hours" },
  { value: "NORMAL", label: "Normal (24h SLA)", hint: "Normal — 24 hours" },
  { value: "LOW", label: "Low (72h SLA)", hint: "Low — 72 hours" },
];

export const TITLE_MAX_LENGTH = 160;
export const DESCRIPTION_MAX_LENGTH = 4000;
export const PROGRESS_NOTE_MAX_LENGTH = 2000;
export const RESOLUTION_NOTES_MAX_LENGTH = 4000;

export type RequestEventTypeValue =
  | "CREATED"
  | "EDITED"
  | "TRIAGED"
  | "ASSIGNED"
  | "REASSIGNED"
  | "PROGRESS_NOTE"
  | "RESOLVED"
  | "CLOSED";

export interface RequestEventDto {
  id: number;
  type: RequestEventTypeValue;
  fromStatus: RequestStatusValue | null;
  toStatus: RequestStatusValue | null;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  note: string | null;
  createdAt: string;
  actor: {
    id: string;
    name: string;
  };
}

export interface RequestDetailDto {
  id: string;
  reference: string;
  clientRequestId: string;
  category: string;
  title: string;
  description: string;
  priority: RequestPriorityValue;
  status: RequestStatusValue;
  version: number;
  createdAt: string;
  dueAt: string;
  triagedAt: string | null;
  assignedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  resolutionNotes: string | null;
  slaState: SlaStateValue;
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

export interface RequestQueueItemDto {
  id: string;
  reference: string;
  title: string;
  category: string;
  priority: RequestPriorityValue;
  status: RequestStatusValue;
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
  createdAt: string;
  dueAt: string;
  resolvedAt: string | null;
  slaState: SlaStateValue;
  resolvedLate: boolean;
  version: number;
}

export interface PaginatedRequestsDto {
  items: RequestQueueItemDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  statusCounts: Record<RequestStatusValue, number>;
}

export interface CreatedRequestDto {
  id: string;
  reference: string;
  clientRequestId: string;
  category: string;
  title: string;
  description: string;
  priority: RequestPriorityValue;
  status: RequestStatusValue;
  version: number;
  createdAt: string;
  dueAt: string;
  slaState: SlaStateValue;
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
}

export interface TechnicianOptionDto {
  id: string;
  name: string;
}

export interface RequestQueueFilterState {
  q?: string;
  priority?: "" | RequestPriorityValue;
  status?: "" | RequestStatusValue;
  overdueOnly?: boolean;
  assignedStaffId?: string;
  page: number;
  pageSize: number;
}

/**
 * Strips only a leading `[SEED]` display prefix while preserving stored titles,
 * search queries, sorting, and any other bracketed text.
 */
export function formatRequestDisplayTitle(title: string): string {
  return title.replace(/^\[SEED\]\s*/, "");
}

/**
 * Formats an ISO string or Date in explicit UTC (`YYYY-MM-DD HH:mm UTC`
 * or `YYYY-MM-DD HH:mm:ss UTC`), matching the server SLA clock.
 */
export function formatUtcTimestamp(
  value: string | Date | null | undefined,
  options: { includeSeconds?: boolean } = {},
): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";

  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  if (options.includeSeconds) {
    const seconds = String(date.getUTCSeconds()).padStart(2, "0");
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds} UTC`;
  }
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

/**
 * Pure ISO offset calculator (`baseIso + offsetMs`) returning canonical UTC ISO.
 * Performs no SLA or overdue state evaluation.
 */
export function computeIsoWithOffsetMs(
  baseIso: string,
  offsetMs: number,
): string | null {
  const ms = Date.parse(baseIso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms + offsetMs).toISOString();
}

/**
 * Builds query parameters for GET /api/requests, omitting empty values.
 */
export function buildRequestQueueQueryParams(
  filters: RequestQueueFilterState,
): URLSearchParams {
  const params = new URLSearchParams({
    page: String(Math.max(1, filters.page)),
    pageSize: String(Math.min(50, Math.max(1, filters.pageSize))),
  });

  const q = filters.q?.trim();
  if (q) {
    params.set("q", q);
  }
  if (filters.priority) {
    params.set("priority", filters.priority);
  }
  if (filters.status) {
    params.set("status", filters.status);
  }
  if (filters.overdueOnly) {
    params.set("overdue", "true");
  }
  if (filters.assignedStaffId) {
    params.set("assignedStaffId", filters.assignedStaffId);
  }

  return params;
}

export interface SlaBadgeMeta {
  label: string;
  toneClass: string;
  showResolvedLate: boolean;
}

/**
 * Maps server-returned slaState and resolvedLate into display badge metadata.
 * Completed requests (RESOLVED/CLOSED) never render as overdue.
 */
export function getSlaBadgeMeta(
  slaState: SlaStateValue,
  resolvedLate: boolean,
): SlaBadgeMeta {
  switch (slaState) {
    case "OVERDUE":
      return {
        label: "Overdue",
        toneClass:
          "bg-sla-overdue-bg text-sla-overdue-fg ring-1 ring-sla-overdue-fg/25 font-semibold",
        showResolvedLate: false,
      };
    case "DUE_NOW":
      return {
        label: "Due now",
        toneClass:
          "bg-sla-duenow-bg text-sla-duenow-fg ring-1 ring-sla-duenow-fg/25",
        showResolvedLate: false,
      };
    case "COMPLETED":
      return {
        label: "Completed",
        toneClass:
          "bg-sla-completed-bg text-sla-completed-fg ring-1 ring-border-strong",
        showResolvedLate: Boolean(resolvedLate),
      };
    case "ON_TRACK":
    default:
      return {
        label: "On track",
        toneClass:
          "bg-sla-ontrack-bg text-sla-ontrack-fg ring-1 ring-sla-ontrack-fg/20",
        showResolvedLate: false,
      };
  }
}

export interface NewRequestFormInput {
  customerId: string;
  locationId: string;
  category: string;
  priority: string;
  title: string;
  description: string;
}

/**
 * Client-side validation mirroring createRequestSchema field limits.
 */
export function validateNewRequestForm(
  input: NewRequestFormInput,
): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!input.customerId.trim()) {
    errors.customerId = "Select an active customer.";
  }
  if (!input.locationId.trim()) {
    errors.locationId = "Select a service location.";
  }
  if (!isValidRequestCategory(input.category)) {
    errors.category = "Select a valid category.";
  }
  if (
    input.priority !== "URGENT" &&
    input.priority !== "NORMAL" &&
    input.priority !== "LOW"
  ) {
    errors.priority = "Select a valid priority.";
  }

  const trimmedTitle = input.title.trim();
  if (!trimmedTitle) {
    errors.title = "Title is required.";
  } else if (trimmedTitle.length > TITLE_MAX_LENGTH) {
    errors.title = `Title must be ${TITLE_MAX_LENGTH} characters or fewer.`;
  }

  const trimmedDescription = input.description.trim();
  if (!trimmedDescription) {
    errors.description = "Description is required.";
  } else if (trimmedDescription.length > DESCRIPTION_MAX_LENGTH) {
    errors.description = `Description must be ${DESCRIPTION_MAX_LENGTH} characters or fewer.`;
  }

  return errors;
}

export interface RequestEditFormInput {
  locationId: string;
  category: string;
  priority: string;
  title: string;
  description: string;
}

/**
 * Client-side validation for intake request editing.
 */
export function validateRequestEditForm(
  input: RequestEditFormInput,
): Record<string, string> {
  return validateNewRequestForm({
    customerId: "existing",
    ...input,
  });
}

/**
 * Validates technician progress note text before POST /progress-notes.
 */
export function validateProgressNote(note: string): string | null {
  const trimmed = note.trim();
  if (!trimmed) {
    return "Progress note is required.";
  }
  if (trimmed.length > PROGRESS_NOTE_MAX_LENGTH) {
    return `Progress note must be ${PROGRESS_NOTE_MAX_LENGTH} characters or fewer.`;
  }
  return null;
}

/**
 * Validates resolution notes before PATCH /status (RESOLVED).
 */
export function validateResolutionNotes(notes: string): string | null {
  const trimmed = notes.trim();
  if (!trimmed) {
    return "Resolution notes are required.";
  }
  if (trimmed.length > RESOLUTION_NOTES_MAX_LENGTH) {
    return `Resolution notes must be ${RESOLUTION_NOTES_MAX_LENGTH} characters or fewer.`;
  }
  return null;
}

export interface RequestEditPatchPayload {
  title?: string;
  description?: string;
  category?: RequestCategory;
  priority?: RequestPriorityValue;
  locationId?: string;
  expectedVersion: number;
}

/**
 * Builds a minimal PATCH payload with only fields that differ from the loaded request.
 */
export function buildRequestEditPatchPayload(
  current: Pick<
    RequestDetailDto,
    "title" | "description" | "category" | "priority"
  > & { location: { id: string } },
  input: RequestEditFormInput,
  expectedVersion: number,
): { hasChanges: boolean; payload: RequestEditPatchPayload } {
  const payload: RequestEditPatchPayload = { expectedVersion };
  const trimmedTitle = input.title.trim();
  const trimmedDescription = input.description.trim();

  if (trimmedTitle !== current.title) {
    payload.title = trimmedTitle;
  }
  if (trimmedDescription !== current.description) {
    payload.description = trimmedDescription;
  }
  if (input.category !== current.category && isValidRequestCategory(input.category)) {
    payload.category = input.category;
  }
  if (
    input.priority !== current.priority &&
    (input.priority === "URGENT" ||
      input.priority === "NORMAL" ||
      input.priority === "LOW")
  ) {
    payload.priority = input.priority;
  }
  if (input.locationId && input.locationId !== current.location.id) {
    payload.locationId = input.locationId;
  }

  const hasChanges =
    payload.title !== undefined ||
    payload.description !== undefined ||
    payload.category !== undefined ||
    payload.priority !== undefined ||
    payload.locationId !== undefined;

  return { hasChanges, payload };
}

export interface AvailableRequestActions {
  triage: boolean;
  edit: boolean;
  assign: boolean;
  reassign: boolean;
  addProgressNote: boolean;
  resolve: boolean;
  close: boolean;
}

/**
 * Mirrors backend role/assignee/status action rules for UI visibility.
 * Server authorization remains authoritative.
 */
export function getAvailableActions(
  role: UserRole | null | undefined,
  userId: string | null | undefined,
  request:
    | {
        status: RequestStatusValue;
        assignedStaff?: { id: string } | null;
        assignedStaffId?: string | null;
      }
    | null
    | undefined,
): AvailableRequestActions {
  const none: AvailableRequestActions = {
    triage: false,
    edit: false,
    assign: false,
    reassign: false,
    addProgressNote: false,
    resolve: false,
    close: false,
  };

  if (!role || !userId || !request || request.status === "CLOSED") {
    return none;
  }

  const assigneeId = request.assignedStaff?.id ?? request.assignedStaffId ?? null;

  if (role === "INTAKE") {
    return {
      ...none,
      triage: request.status === "NEW",
      edit: request.status === "NEW" || request.status === "TRIAGED",
    };
  }

  if (role === "COORDINATOR") {
    return {
      ...none,
      assign: request.status === "TRIAGED",
      reassign: request.status === "ASSIGNED",
      close: request.status === "RESOLVED",
    };
  }

  if (role === "TECHNICIAN" && assigneeId === userId) {
    return {
      ...none,
      addProgressNote: request.status === "ASSIGNED",
      resolve: request.status === "ASSIGNED",
    };
  }

  return none;
}

export function canViewCustomerLink(
  role: UserRole | null | undefined,
): boolean {
  return role === "INTAKE" || role === "COORDINATOR";
}

export interface FormattedRequestEventSummary {
  title: string;
  details: string[];
  statusTransition: string | null;
  noteText: string | null;
}

function readJsonRecordString(
  record: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  if (!record || typeof record !== "object") return null;
  const val = record[key];
  return typeof val === "string" && val.trim().length > 0 ? val : null;
}

export interface FormatRequestEventOptions {
  locationLabels?: Record<string, string>;
}

function formatEditedFieldValue(
  key: string,
  value: unknown,
  record: Record<string, unknown>,
  options?: FormatRequestEventOptions,
): string {
  if (value === null || value === undefined) return "—";
  const str = String(value);
  if (key === "dueAt") {
    return formatUtcTimestamp(str);
  }
  if (key === "category" && str in REQUEST_CATEGORY_LABELS) {
    return REQUEST_CATEGORY_LABELS[str as RequestCategory];
  }
  if (key === "priority" && str in REQUEST_PRIORITY_LABELS) {
    return REQUEST_PRIORITY_LABELS[str as RequestPriorityValue];
  }
  if (key === "locationId") {
    const inlineLabel = readJsonRecordString(record, "locationLabel");
    if (inlineLabel) {
      return inlineLabel;
    }
    const resolved = options?.locationLabels?.[str];
    if (typeof resolved === "string" && resolved.trim().length > 0) {
      return resolved;
    }
    return "Unavailable location";
  }
  return str;
}

const EDITED_FIELD_LABELS: Record<string, string> = {
  title: "Title",
  description: "Description",
  category: "Category",
  priority: "Priority",
  dueAt: "Due time",
  locationId: "Location",
};

const EDITED_FIELD_ORDER = [
  "title",
  "description",
  "category",
  "priority",
  "dueAt",
  "locationId",
];

/**
 * Formats a request audit event into plain-text description parts for the timeline.
 */
export function formatRequestEventSummary(
  event: RequestEventDto,
  options?: FormatRequestEventOptions,
): FormattedRequestEventSummary {
  const statusTransition =
    event.fromStatus && event.toStatus
      ? `${event.fromStatus} → ${event.toStatus}`
      : !event.fromStatus && event.toStatus
        ? `→ ${event.toStatus}`
        : null;

  switch (event.type) {
    case "CREATED":
      return {
        title: "Request created",
        details: [],
        statusTransition,
        noteText: null,
      };
    case "TRIAGED":
      return {
        title: "Request triaged",
        details: [],
        statusTransition,
        noteText: null,
      };
    case "ASSIGNED": {
      const nextName =
        readJsonRecordString(event.newValue, "assignedStaffName") ??
        readJsonRecordString(event.newValue, "assignedStaffId") ??
        "technician";
      return {
        title: `Assigned to ${nextName}`,
        details: [],
        statusTransition,
        noteText: null,
      };
    }
    case "REASSIGNED": {
      const prevName =
        readJsonRecordString(event.oldValue, "assignedStaffName") ??
        readJsonRecordString(event.oldValue, "assignedStaffId") ??
        "previous technician";
      const nextName =
        readJsonRecordString(event.newValue, "assignedStaffName") ??
        readJsonRecordString(event.newValue, "assignedStaffId") ??
        "new technician";
      return {
        title: `Reassigned from ${prevName} to ${nextName}`,
        details: [],
        statusTransition,
        noteText: null,
      };
    }
    case "EDITED": {
      const oldRec = event.oldValue ?? {};
      const newRec = event.newValue ?? {};
      const allKeys = new Set<string>([
        ...Object.keys(oldRec),
        ...Object.keys(newRec),
      ]);
      const orderedKeys = [
        ...EDITED_FIELD_ORDER.filter((k) => allKeys.has(k)),
        ...[...allKeys].filter((k) => !EDITED_FIELD_ORDER.includes(k)),
      ];
      const details = orderedKeys.map((key) => {
        const label = EDITED_FIELD_LABELS[key] ?? key;
        const oldFormatted = formatEditedFieldValue(
          key,
          oldRec[key],
          oldRec,
          options,
        );
        const newFormatted = formatEditedFieldValue(
          key,
          newRec[key],
          newRec,
          options,
        );
        return `${label}: ${oldFormatted} → ${newFormatted}`;
      });
      return {
        title: "Request details edited",
        details,
        statusTransition,
        noteText: null,
      };
    }
    case "PROGRESS_NOTE":
      return {
        title: "Progress note added",
        details: [],
        statusTransition,
        noteText: event.note,
      };
    case "RESOLVED":
      return {
        title: "Request resolved",
        details: [],
        statusTransition,
        noteText: event.note,
      };
    case "CLOSED":
      return {
        title: "Request closed",
        details: [],
        statusTransition,
        noteText: null,
      };
    default:
      return {
        title: "Request updated",
        details: [],
        statusTransition,
        noteText: event.note,
      };
  }
}

export interface MappedRequestActionError {
  message: string;
  isVersionConflict: boolean;
  isNotFound: boolean;
  fieldErrors: Record<string, string>;
}

/**
 * Maps backend request-action errors to user-safe messages and conflict/404 flags.
 */
export function mapRequestActionError(
  error: unknown,
): MappedRequestActionError {
  if (error instanceof ApiError) {
    if (error.status >= 500) {
      return {
        message: "Something went wrong on the server. Please try again.",
        isVersionConflict: false,
        isNotFound: false,
        fieldErrors: {},
      };
    }

    const fieldErrors = extractFieldErrors(error);

    switch (error.code) {
      case "VERSION_CONFLICT":
        return {
          message:
            "This request was changed by someone else. The latest version has been loaded.",
          isVersionConflict: true,
          isNotFound: false,
          fieldErrors,
        };
      case "INVALID_TRANSITION":
        return {
          message:
            "This action is not valid for the request's current status.",
          isVersionConflict: false,
          isNotFound: false,
          fieldErrors,
        };
      case "REQUEST_NOT_EDITABLE":
        return {
          message:
            "This request can no longer be edited because it has already moved past triage.",
          isVersionConflict: false,
          isNotFound: false,
          fieldErrors,
        };
      case "TECHNICIAN_NOT_ELIGIBLE":
        return {
          message:
            "The selected technician is inactive or not eligible for assignment.",
          isVersionConflict: false,
          isNotFound: false,
          fieldErrors,
        };
      case "RESOLUTION_NOTES_REQUIRED":
        return {
          message:
            "Resolution notes are required before resolving or closing this request.",
          isVersionConflict: false,
          isNotFound: false,
          fieldErrors,
        };
      case "LOCATION_CUSTOMER_MISMATCH":
        return {
          message: "The selected location does not belong to this customer.",
          isVersionConflict: false,
          isNotFound: false,
          fieldErrors,
        };
      case "FORBIDDEN":
        return {
          message: "You do not have permission to perform this action.",
          isVersionConflict: false,
          isNotFound: false,
          fieldErrors: {},
        };
      case "NOT_FOUND":
        return {
          message: "Request not found.",
          isVersionConflict: false,
          isNotFound: true,
          fieldErrors: {},
        };
      case "VALIDATION_ERROR":
        return {
          message:
            Object.keys(fieldErrors).length > 0
              ? "Please review the highlighted fields and try again."
              : getSafeUserErrorMessage(error),
          isVersionConflict: false,
          isNotFound: false,
          fieldErrors,
        };
      default:
        return {
          message: getSafeUserErrorMessage(error),
          isVersionConflict: false,
          isNotFound: false,
          fieldErrors,
        };
    }
  }

  return {
    message:
      "Unable to complete the request. Please check your connection and try again.",
    isVersionConflict: false,
    isNotFound: false,
    fieldErrors: {},
  };
}
