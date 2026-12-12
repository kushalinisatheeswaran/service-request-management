"use client";

import type { DuplicateMatchItem } from "@/lib/api-client";
import { ConfirmDialog } from "./confirm-dialog";

interface DuplicateWarningDialogProps {
  open: boolean;
  matches: DuplicateMatchItem[];
  confirmLabel?: string;
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function DuplicateWarningDialog({
  open,
  matches,
  confirmLabel = "Create anyway",
  pending = false,
  onConfirm,
  onCancel,
}: DuplicateWarningDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      title="Potential Duplicate Detected"
      confirmLabel={confirmLabel}
      cancelLabel="Cancel"
      pending={pending}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p>
        Matching email or phone records already exist. Review the matches below
        before deciding whether to proceed.
      </p>
      <ul className="mt-3 max-h-60 space-y-2 overflow-y-auto rounded-md border border-amber-200 bg-amber-50/70 p-3">
        {matches.map((m, index) => (
          <li
            key={`${m.customerId}-${m.matchedField}-${m.source}-${index}`}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/70 pb-2 text-xs last:border-b-0 last:pb-0"
          >
            <div>
              <span className="font-semibold text-slate-900">
                {m.customerName}
              </span>{" "}
              <span className="font-mono text-slate-600">
                ({m.customerReference})
              </span>
            </div>
            <span className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-900">
              Matched {m.matchedField} in {m.source}
            </span>
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}
