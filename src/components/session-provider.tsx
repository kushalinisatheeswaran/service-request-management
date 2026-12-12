"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  ApiError,
  apiFetch,
  type SessionUser,
} from "@/lib/api-client";

export type SessionStatus = "loading" | "authenticated" | "unauthenticated";

interface SessionContextValue {
  user: SessionUser | null;
  status: SessionStatus;
  refreshSession: () => Promise<SessionUser | null>;
  setSessionUser: (user: SessionUser | null) => void;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [status, setStatus] = useState<SessionStatus>("loading");
  const didInitializeRef = useRef(false);

  const refreshSession = useCallback(async (): Promise<SessionUser | null> => {
    try {
      const data = await apiFetch<{ user: SessionUser }>("/api/auth/me", {
        method: "GET",
        redirectOn401: false,
      });
      setUser(data.user);
      setStatus("authenticated");
      return data.user;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        setStatus("unauthenticated");
        return null;
      }
      setUser(null);
      setStatus("unauthenticated");
      return null;
    }
  }, []);

  useEffect(() => {
    if (didInitializeRef.current) return;
    didInitializeRef.current = true;
    void refreshSession();
  }, [refreshSession]);

  const setSessionUser = useCallback((nextUser: SessionUser | null) => {
    setUser(nextUser);
    setStatus(nextUser ? "authenticated" : "unauthenticated");
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch<{ ok: boolean }>("/api/auth/logout", {
        method: "POST",
        body: {},
        redirectOn401: false,
      });
    } finally {
      setUser(null);
      setStatus("unauthenticated");
      router.replace("/login");
    }
  }, [router]);

  return (
    <SessionContext.Provider
      value={{ user, status, refreshSession, setSessionUser, logout }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used inside a SessionProvider.");
  }
  return ctx;
}
