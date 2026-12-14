import {
  REQUEST_STATUS_LABELS,
  REQUEST_STATUS_ORDER,
  type RequestStatusValue,
} from "@/lib/request-helpers";

interface StatusCountsBarProps {
  statusCounts: Record<RequestStatusValue, number> | null;
  selectedStatus: "" | RequestStatusValue;
  onSelectStatus: (status: "" | RequestStatusValue) => void;
  disabled?: boolean;
}

export function StatusCountsBar({
  statusCounts,
  selectedStatus,
  onSelectStatus,
  disabled = false,
}: StatusCountsBarProps) {
  const totalAll = statusCounts
    ? REQUEST_STATUS_ORDER.reduce((sum, key) => sum + (statusCounts[key] ?? 0), 0)
    : 0;

  return (
    <div
      role="group"
      aria-label="Filter requests by status counts"
      className="flex flex-wrap items-center gap-2"
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={selectedStatus === ""}
        onClick={() => onSelectStatus("")}
        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-terracotta focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${
          selectedStatus === ""
            ? "border-terracotta bg-terracotta text-white shadow-xs"
            : "border-border-strong bg-surface text-ink hover:bg-surface-subtle"
        }`}
      >
        <span>All</span>
        <span
          className={`rounded-full px-1.5 py-0.2 text-[11px] font-semibold ${
            selectedStatus === ""
              ? "bg-white/20 text-white"
              : "bg-surface-subtle text-ink"
          }`}
        >
          {statusCounts ? totalAll : "—"}
        </span>
      </button>

      {REQUEST_STATUS_ORDER.map((statusKey) => {
        const count = statusCounts ? (statusCounts[statusKey] ?? 0) : 0;
        const active = selectedStatus === statusKey;
        return (
          <button
            key={statusKey}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => onSelectStatus(active ? "" : statusKey)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-terracotta focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${
              active
                ? "border-terracotta bg-terracotta text-white shadow-xs"
                : "border-border-strong bg-surface text-ink hover:bg-surface-subtle"
            }`}
          >
            <span>{REQUEST_STATUS_LABELS[statusKey]}</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[11px] font-semibold ${
                active
                  ? "bg-white/20 text-white"
                  : "bg-surface-subtle text-ink"
              }`}
            >
              {statusCounts ? count : "—"}
            </span>
          </button>
        );
      })}
    </div>
  );
}
