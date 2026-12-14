import {
  getSlaBadgeMeta,
  REQUEST_PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  type RequestPriorityValue,
  type RequestStatusValue,
  type SlaStateValue,
} from "@/lib/request-helpers";

const PRIORITY_CLASSES: Record<RequestPriorityValue, string> = {
  URGENT:
    "bg-prio-urgent-bg text-prio-urgent-fg ring-1 ring-prio-urgent-fg/25 font-semibold",
  NORMAL: "bg-prio-normal-bg text-prio-normal-fg ring-1 ring-border-strong",
  LOW: "bg-prio-low-bg text-prio-low-fg ring-1 ring-border-strong",
};

const PRIORITY_SYMBOLS: Record<RequestPriorityValue, string> = {
  URGENT: "▲",
  NORMAL: "●",
  LOW: "▽",
};

const REQUEST_STATUS_CLASSES: Record<RequestStatusValue, string> = {
  NEW: "bg-status-new-bg text-status-new-fg ring-1 ring-status-new-fg/20",
  TRIAGED:
    "bg-status-triaged-bg text-status-triaged-fg ring-1 ring-status-triaged-fg/20",
  ASSIGNED:
    "bg-status-assigned-bg text-status-assigned-fg ring-1 ring-status-assigned-fg/20",
  RESOLVED:
    "bg-status-resolved-bg text-status-resolved-fg ring-1 ring-status-resolved-fg/20",
  CLOSED: "bg-status-closed-bg text-status-closed-fg ring-1 ring-border-strong",
};

export function PriorityBadge({ priority }: { priority: RequestPriorityValue }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${PRIORITY_CLASSES[priority]}`}
    >
      <span aria-hidden="true" className="text-[10px] leading-none">
        {PRIORITY_SYMBOLS[priority]}
      </span>
      <span>{REQUEST_PRIORITY_LABELS[priority]}</span>
    </span>
  );
}

export function RequestStatusBadge({ status }: { status: RequestStatusValue }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${REQUEST_STATUS_CLASSES[status]}`}
    >
      {REQUEST_STATUS_LABELS[status]}
    </span>
  );
}

export function SlaBadge({
  slaState,
  resolvedLate,
}: {
  slaState: SlaStateValue;
  resolvedLate: boolean;
}) {
  const meta = getSlaBadgeMeta(slaState, resolvedLate);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${meta.toneClass}`}
      >
        {slaState === "OVERDUE" ? (
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="currentColor"
            className="h-3.5 w-3.5 shrink-0"
          >
            <path d="M8.982 1.566a1.13 1.13 0 0 0-1.96 0L.165 13.233c-.457.778.091 1.767.98 1.767h13.713c.889 0 1.438-.99.98-1.767L8.982 1.566ZM8 5c.535 0 .954.462.9.995l-.35 3.507a.552.552 0 0 1-1.1 0L7.1 5.995A.905.905 0 0 1 8 5Zm.002 6a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z" />
          </svg>
        ) : null}
        {slaState === "COMPLETED" ? (
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            className="h-3.5 w-3.5 shrink-0"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M3.5 8.5 6.5 11.5 12.5 4.5"
            />
          </svg>
        ) : null}
        <span>{meta.label}</span>
      </span>
      {meta.showResolvedLate ? (
        <span className="inline-flex items-center rounded-full bg-resolved-late-bg px-2 py-0.5 text-xs font-medium text-resolved-late-fg ring-1 ring-resolved-late-fg/30">
          Resolved late
        </span>
      ) : null}
    </span>
  );
}
