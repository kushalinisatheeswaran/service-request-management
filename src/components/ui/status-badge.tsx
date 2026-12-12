import type { CustomerStatusValue } from "@/lib/customer-validation";

export function StatusBadge({ status }: { status: CustomerStatusValue }) {
  const isActive = status === "ACTIVE";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
        isActive
          ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600/20"
          : "bg-slate-100 text-slate-700 ring-1 ring-slate-500/20"
      }`}
    >
      {status}
    </span>
  );
}
