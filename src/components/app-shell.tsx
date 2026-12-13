"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { UserRole } from "@/lib/api-client";
import {
  getDefaultRouteForRole,
  getNavItemsForRole,
} from "@/lib/auth-routing";
import { DemoClockBar } from "./demo-clock-bar";
import { useSession } from "./session-provider";
import { Button } from "./ui/button";

interface AppShellProps {
  allowedRoles?: readonly UserRole[];
  children: ReactNode;
}

export function AppShell({ allowedRoles, children }: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, status, logout } = useSession();
  const [loggingOut, setLoggingOut] = useState(false);

  const isAuthorized =
    status === "authenticated" &&
    user !== null &&
    (!allowedRoles || allowedRoles.includes(user.role));

  useEffect(() => {
    if (status === "unauthenticated") {
      const target =
        pathname && pathname !== "/login"
          ? `/login?next=${encodeURIComponent(pathname)}`
          : "/login";
      router.replace(target);
      return;
    }

    if (
      status === "authenticated" &&
      user &&
      allowedRoles &&
      !allowedRoles.includes(user.role)
    ) {
      router.replace(getDefaultRouteForRole(user.role));
    }
  }, [status, user, allowedRoles, pathname, router]);

  if (status === "loading" || !isAuthorized || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600 shadow-xs"
        >
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
          <span>Checking session...</span>
        </div>
      </div>
    );
  }

  const navItems = getNavItemsForRole(user.role);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-6">
            <Link
              href={getDefaultRouteForRole(user.role)}
              className="text-base font-semibold tracking-tight text-slate-900"
            >
              Service Request Management
            </Link>
            <nav aria-label="Main navigation" className="flex items-center gap-2">
              {navItems.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                      active
                        ? "bg-slate-900 text-white"
                        : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right text-xs">
              <p className="font-medium text-slate-900">{user.name}</p>
              <p className="text-slate-500">{user.role}</p>
            </div>
            <Button
              variant="secondary"
              pending={loggingOut}
              pendingText="Signing out..."
              onClick={handleLogout}
            >
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <DemoClockBar />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
