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

interface AppShellProps {
  allowedRoles?: readonly UserRole[];
  children: ReactNode;
}

const ROLE_DISPLAY_LABELS: Record<UserRole, string> = {
  INTAKE: "Intake Specialist",
  COORDINATOR: "Service Coordinator",
  TECHNICIAN: "Field Technician",
};

function NavIcon({ href }: { href: string }) {
  if (href === "/customers") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        className="h-4 w-4 shrink-0"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M14 16v-1a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v1"
        />
        <circle cx="8.5" cy="7" r="3" />
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M17 16v-1a2.5 2.5 0 0 0-2-2.45M13.5 4.2a2.75 2.75 0 0 1 0 5.3"
        />
      </svg>
    );
  }

  if (href === "/requests/new") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        className="h-4 w-4 shrink-0"
      >
        <circle cx="10" cy="10" r="7" />
        <path strokeLinecap="round" d="M10 7v6M7 10h6" />
      </svg>
    );
  }

  if (href === "/my-work") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        className="h-4 w-4 shrink-0"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M6.5 4.5h7a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 5 15.5V6a1.5 1.5 0 0 1 1.5-1.5Z"
        />
        <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 10l1.75 1.75 3.25-3.5" />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      className="h-4 w-4 shrink-0"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M4 5.5h12M4 10h12M4 14.5h7"
      />
    </svg>
  );
}

export function AppShell({ allowedRoles, children }: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, status, logout } = useSession();
  const [loggingOut, setLoggingOut] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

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

  useEffect(() => {
    if (!mobileNavOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileNavOpen]);

  if (status === "loading" || !isAuthorized || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 text-sm font-medium text-muted shadow-xs"
        >
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-border-strong border-t-terracotta" />
          <span>Checking session...</span>
        </div>
      </div>
    );
  }

  const navItems = getNavItemsForRole(user.role);
  const homeHref = getDefaultRouteForRole(user.role);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };

  const renderSidebarBody = (isMobileDrawer: boolean) => (
    <div className="flex h-full flex-col justify-between bg-espresso text-chrome-text">
      <div>
        <div className="flex items-center justify-between gap-3 border-b border-[#533522] px-5 py-4">
          <Link
            href={homeHref}
            onClick={isMobileDrawer ? () => setMobileNavOpen(false) : undefined}
            className="flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-terracotta"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-terracotta text-white shadow-xs">
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                className="h-5 w-5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M4.5 6.5 10 3.5l5.5 3v7L10 16.5l-5.5-3v-7Z"
                />
                <path strokeLinecap="round" strokeLinejoin="round" d="M10 10v6.5M4.5 6.5 10 10l5.5-3.5" />
              </svg>
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight text-chrome-text">
                Service Request
              </p>
              <p className="truncate text-[11px] font-medium text-chrome-muted">
                Operations Console
              </p>
            </div>
          </Link>

          {isMobileDrawer ? (
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileNavOpen(false)}
              className="rounded-lg p-1.5 text-chrome-muted transition-colors hover:bg-espresso-hover hover:text-chrome-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-terracotta"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                className="h-5 w-5"
              >
                <path strokeLinecap="round" d="M5 5l10 10M15 5 5 15" />
              </svg>
            </button>
          ) : null}
        </div>

        <div className="px-3 py-5">
          <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-chrome-muted">
            Workspace
          </p>
          <nav aria-label={isMobileDrawer ? "Mobile navigation" : "Main navigation"} className="space-y-1">
            {navItems.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={
                    isMobileDrawer ? () => setMobileNavOpen(false) : undefined
                  }
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-terracotta ${
                    active
                      ? "bg-terracotta text-white shadow-xs"
                      : "text-chrome-muted hover:bg-espresso-hover hover:text-chrome-text"
                  }`}
                >
                  <NavIcon href={item.href} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </div>

      <div className="border-t border-[#533522] p-4">
        <div className="rounded-lg bg-[#2E1B0F] p-3">
          <p className="truncate text-sm font-semibold text-chrome-text">
            {user.name}
          </p>
          <p className="mt-0.5 text-xs text-chrome-muted">
            {ROLE_DISPLAY_LABELS[user.role]}
          </p>
          <span className="mt-2 inline-flex rounded border border-[#68432B] bg-espresso px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-chrome-muted">
            {user.role}
          </span>
        </div>

        <button
          type="button"
          disabled={loggingOut}
          aria-busy={loggingOut ? true : undefined}
          onClick={handleLogout}
          className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#68432B] bg-espresso-hover px-3 py-2 text-sm font-medium text-chrome-text transition-colors hover:bg-[#5E3C26] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-terracotta disabled:cursor-not-allowed disabled:opacity-60"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            className="h-4 w-4"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M8 16H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 4h3M13 13.5 16.5 10 13 6.5M16.5 10H8"
            />
          </svg>
          <span>{loggingOut ? "Signing out..." : "Sign out"}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-[#533522] lg:shadow-sm">
        {renderSidebarBody(false)}
      </aside>

      {mobileNavOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          id="mobile-sidebar-nav"
        >
          <div
            className="fixed inset-0 bg-espresso/60 backdrop-blur-[1px]"
            aria-hidden="true"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-[#533522] shadow-xl">
            {renderSidebarBody(true)}
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="flex items-center justify-between gap-3 border-b border-border bg-espresso px-4 py-3 text-chrome-text lg:hidden">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              aria-controls="mobile-sidebar-nav"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex items-center justify-center rounded-lg border border-[#68432B] bg-espresso-hover p-2 text-chrome-text transition-colors hover:bg-[#5E3C26] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-terracotta"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                className="h-5 w-5"
              >
                <path strokeLinecap="round" d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />
              </svg>
            </button>
            <Link
              href={homeHref}
              className="text-sm font-semibold tracking-tight text-chrome-text"
            >
              Service Request Management
            </Link>
          </div>
          <span className="rounded border border-[#68432B] bg-[#2E1B0F] px-2 py-0.5 font-mono text-[11px] font-medium text-chrome-muted">
            {user.role}
          </span>
        </header>

        <DemoClockBar />

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
