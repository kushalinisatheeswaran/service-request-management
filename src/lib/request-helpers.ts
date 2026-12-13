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
 * Formats an ISO string or Date in explicit UTC (`YYYY-MM-DD HH:mm UTC`),
 * matching the server SLA clock regardless of browser timezone.
 */
export function formatUtcTimestamp(
  value: string | Date | null | undefined,
): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";

  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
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
        toneClass: "bg-red-50 text-red-800 ring-1 ring-red-600/25",
        showResolvedLate: false,
      };
    case "DUE_NOW":
      return {
        label: "Due now",
        toneClass: "bg-amber-50 text-amber-800 ring-1 ring-amber-600/25",
        showResolvedLate: false,
      };
    case "COMPLETED":
      return {
        label: "Completed",
        toneClass: "bg-slate-100 text-slate-700 ring-1 ring-slate-500/20",
        showResolvedLate: Boolean(resolvedLate),
      };
    case "ON_TRACK":
    default:
      return {
        label: "On track",
        toneClass: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600/20",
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
