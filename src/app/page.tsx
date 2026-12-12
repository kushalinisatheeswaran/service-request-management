"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/components/session-provider";
import { getDefaultRouteForRole } from "@/lib/auth-routing";

export default function HomePage() {
  const router = useRouter();
  const { user, status } = useSession();

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login");
      return;
    }
    if (status === "authenticated" && user) {
      router.replace(getDefaultRouteForRole(user.role));
    }
  }, [status, user, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600 shadow-xs"
      >
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
        <span>Loading workspace...</span>
      </div>
    </div>
  );
}
