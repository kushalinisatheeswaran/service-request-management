import {
  getSlaBadgeMeta,
  REQUEST_PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  type RequestPriorityValue,
  type RequestStatusValue,
  type SlaStateValue,
} from "@/lib/request-helpers";

const PRIORITY_CLASSES: Record<RequestPriorityValue, string> = {
  URGENT: "bg-rose-50 text-rose-800 ring-1 ring-rose-600/20",
  NORMAL: "bg-sky-50 text-sky-800 ring-1 ring-sky-600/20",
  LOW: "bg-slate-100 text-slate-700 ring-1 ring-slate-500/20",
};

const REQUEST_STATUS_CLASSES: Record<RequestStatusValue, string> = {
  NEW: "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-600/20",
  TRIAGED: "bg-violet-50 text-violet-800 ring-1 ring-violet-600/20",
  ASSIGNED: "bg-blue-50 text-blue-800 ring-1 ring-blue-600/20",
  RESOLVED: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600/20",
  CLOSED: "bg-slate-100 text-slate-700 ring-1 ring-slate-500/20",
};

export function PriorityBadge({ priority }: { priority: RequestPriorityValue }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${PRIORITY_CLASSES[priority]}`}
    >
      {REQUEST_PRIORITY_LABELS[priority]}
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
        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${meta.toneClass}`}
      >
        {meta.label}
      </span>
      {meta.showResolvedLate ? (
        <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-600/20">
          Resolved late
        </span>
      ) : null}
    </span>
  );
}
