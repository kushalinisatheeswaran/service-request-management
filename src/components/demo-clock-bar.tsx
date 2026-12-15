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
      className="border-b border-border-strong bg-demo-bg text-demo-fg"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded bg-espresso px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-chrome-text">
            DEMO
          </span>
          <span className="font-semibold uppercase tracking-wide text-demo-fg">
            Demo Clock
          </span>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              clock.mode === "frozen"
                ? "bg-terracotta/15 text-demo-fg ring-1 ring-terracotta/30"
                : "bg-sla-ontrack-bg text-sla-ontrack-fg ring-1 ring-sla-ontrack-fg/20"
            }`}
          >
            {clock.mode === "frozen" ? "Frozen" : "Realtime"}
          </span>
          <span className="font-mono font-semibold text-ink">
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
            +1 second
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
            +1 hour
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
              className="w-52 rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 font-mono text-xs text-ink shadow-xs transition-colors focus:border-terracotta focus:outline-none focus:ring-2 focus:ring-terracotta/25 disabled:bg-surface-subtle disabled:text-muted"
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
        <div className="mx-auto max-w-6xl px-4 pb-2 text-xs font-medium text-danger-fg sm:px-6 lg:px-8">
          {activeError}
        </div>
      ) : null}
    </div>
  );
}
