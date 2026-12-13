"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useSession } from "@/components/session-provider";
import { ApiError, apiFetch, getSafeUserErrorMessage } from "@/lib/api-client";

export interface DemoClockClientState {
  enabled: true;
  mode: "realtime" | "frozen";
  frozenAt: string | null;
  now: string;
}

interface DemoClockContextValue {
  enabled: boolean;
  clock: DemoClockClientState | null;
  clockRevision: number;
  pending: boolean;
  error: string | null;
  clearError: () => void;
  refreshClock: () => Promise<void>;
  setRealtime: () => Promise<boolean>;
  freezeAt: (frozenAtIso: string) => Promise<boolean>;
  advanceBy: (
    amount: number,
    unit: "seconds" | "minutes" | "hours",
  ) => Promise<boolean>;
}

const DemoClockContext = createContext<DemoClockContextValue | null>(null);

export function DemoClockProvider({ children }: { children: ReactNode }) {
  const { status: sessionStatus, user } = useSession();

  const [enabled, setEnabled] = useState(false);
  const [clock, setClock] = useState<DemoClockClientState | null>(null);
  const [clockRevision, setClockRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAuthenticated = sessionStatus === "authenticated" && user !== null;

  const refreshClock = useCallback(async () => {
    if (!isAuthenticated) {
      setEnabled(false);
      setClock(null);
      setError(null);
      return;
    }

    try {
      const data = await apiFetch<DemoClockClientState>("/api/demo/clock", {
        method: "GET",
        redirectOn401: false,
      });
      if (data?.enabled === true) {
        setEnabled(true);
        setClock(data);
        setError(null);
      } else {
        setEnabled(false);
        setClock(null);
        setError(null);
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 401)) {
        setEnabled(false);
        setClock(null);
        setError(null);
        return;
      }
      // Keep bar hidden if unavailable without disrupting normal navigation.
      setEnabled(false);
      setClock(null);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void Promise.resolve().then(() => {
      void refreshClock();
    });
  }, [refreshClock]);

  const mutateClock = useCallback(
    async (
      body:
        | { action: "realtime" }
        | { action: "freeze"; frozenAt: string }
        | {
            action: "advance";
            amount: number;
            unit: "seconds" | "minutes" | "hours";
          },
    ): Promise<boolean> => {
      setPending(true);
      setError(null);
      try {
        const updated = await apiFetch<DemoClockClientState>("/api/demo/clock", {
          method: "POST",
          body,
        });
        setEnabled(true);
        setClock(updated);
        setClockRevision((prev) => prev + 1);
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setEnabled(false);
          setClock(null);
          return false;
        }
        setError(getSafeUserErrorMessage(err));
        return false;
      } finally {
        setPending(false);
      }
    },
    [],
  );

  const setRealtime = useCallback(
    () => mutateClock({ action: "realtime" }),
    [mutateClock],
  );

  const freezeAt = useCallback(
    (frozenAtIso: string) =>
      mutateClock({ action: "freeze", frozenAt: frozenAtIso }),
    [mutateClock],
  );

  const advanceBy = useCallback(
    (amount: number, unit: "seconds" | "minutes" | "hours") =>
      mutateClock({ action: "advance", amount, unit }),
    [mutateClock],
  );

  const clearError = useCallback(() => setError(null), []);

  return (
    <DemoClockContext.Provider
      value={{
        enabled,
        clock,
        clockRevision,
        pending,
        error,
        clearError,
        refreshClock,
        setRealtime,
        freezeAt,
        advanceBy,
      }}
    >
      {children}
    </DemoClockContext.Provider>
  );
}

export function useDemoClock(): DemoClockContextValue {
  const ctx = useContext(DemoClockContext);
  if (!ctx) {
    throw new Error("useDemoClock must be used inside a DemoClockProvider.");
  }
  return ctx;
}
