"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { useSession } from "@/components/session-provider";
import { canAccessCustomers } from "@/lib/auth-routing";

export default function MyWorkPage() {
  const { user } = useSession();

  useEffect(() => {
    document.title = "My Work | Service Request Management";
  }, []);

  return (
    <AppShell>
      <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-xs">
        <h1 className="text-xl font-semibold text-slate-900">My Work</h1>
        <p className="mt-2 text-sm text-slate-600">
          Assigned service requests will appear here once request management is
          enabled.
        </p>
        {user && canAccessCustomers(user.role) ? (
          <div className="mt-4">
            <Link
              href="/customers"
              className="text-sm font-medium text-slate-900 underline underline-offset-4 hover:text-slate-700"
            >
              Go to Customers
            </Link>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
