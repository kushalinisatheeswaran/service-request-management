"use client";

import { useState, type FormEvent } from "react";
import { useDemoClock } from "@/components/demo-clock-provider";
import { Button } from "@/components/ui/button";
import { formatUtcTimestamp } from "@/lib/request-helpers";

export function DemoClockBar() {
  const { enabled, clock, pending, error, clearError, setRealtime, freezeAt, advanceBy } =
    useDemoClock();

  const [freezeDraft, setFreezeDraft] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!enabled || !clock || clock.enabled !== true) {
    return null;
  }

  const displayedInput = freezeDraft ?? clock.frozenAt ?? clock.now;
  const activeError = localError ?? error;

  const handleFreezeSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = displayedInput.trim();
    if (!trimmed) {
      setLocalError("Enter an ISO-8601 UTC timestamp to freeze the clock.");
      return;
    }
    setLocalError(null);
    clearError();
    const ok = await freezeAt(trimmed);
    if (ok) {
      setFreezeDraft(null);
    }
  };

  return (
    <div
      aria-label="Demo clock controls"
      className="border-b border-amber-200 bg-amber-50/80 text-slate-900"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold uppercase tracking-wide text-amber-900">
            Demo Clock
          </span>
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
              clock.mode === "frozen"
                ? "bg-amber-200/80 text-amber-950"
                : "bg-emerald-100 text-emerald-900"
            }`}
          >
            {clock.mode === "frozen" ? "Frozen" : "Realtime"}
          </span>
          <span className="font-mono font-semibold text-slate-900">
            {formatUtcTimestamp(clock.now, { includeSeconds: true })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              setLocalError(null);
              void advanceBy(1, "seconds").then((ok) => {
                if (ok) setFreezeDraft(null);
              });
            }}
          >
            +1 s
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              setLocalError(null);
              void advanceBy(1, "hours").then((ok) => {
                if (ok) setFreezeDraft(null);
              });
            }}
          >
            +1 h
          </Button>

          <form
            onSubmit={handleFreezeSubmit}
            className="flex flex-wrap items-center gap-1.5"
          >
            <label htmlFor="demo-clock-freeze-input" className="sr-only">
              Freeze clock ISO UTC timestamp
            </label>
            <input
              id="demo-clock-freeze-input"
              type="text"
              value={displayedInput}
              disabled={pending}
              placeholder="2026-01-15T12:00:00Z"
              onChange={(e) => {
                setFreezeDraft(e.target.value);
                if (localError) setLocalError(null);
              }}
              className="w-48 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 shadow-xs focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300 disabled:bg-slate-100"
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={pending}
            >
              Freeze
            </Button>
          </form>

          <Button
            type="button"
            variant="secondary"
            disabled={pending || clock.mode === "realtime"}
            onClick={() => {
              setLocalError(null);
              void setRealtime().then((ok) => {
                if (ok) setFreezeDraft(null);
              });
            }}
          >
            Realtime
          </Button>
        </div>
      </div>

      {activeError ? (
        <div className="mx-auto max-w-6xl px-4 pb-2 text-xs font-medium text-red-700 sm:px-6">
          {activeError}
        </div>
      ) : null}
    </div>
  );
}
