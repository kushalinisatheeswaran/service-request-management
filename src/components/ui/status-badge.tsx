import type { CustomerStatusValue } from "@/lib/customer-validation";

export function StatusBadge({ status }: { status: CustomerStatusValue }) {
  const isActive = status === "ACTIVE";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
        isActive
          ? "bg-sla-ontrack-bg text-sla-ontrack-fg ring-1 ring-sla-ontrack-fg/20"
          : "bg-sla-completed-bg text-sla-completed-fg ring-1 ring-border-strong"
      }`}
    >
      {status}
    </span>
  );
}
