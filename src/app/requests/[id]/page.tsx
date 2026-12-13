import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { RequestDetailClient } from "@/components/requests/request-detail-client";

async function RequestDetailResolver({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <AppShell allowedRoles={["INTAKE", "COORDINATOR", "TECHNICIAN"]}>
      <RequestDetailClient requestId={id} />
    </AppShell>
  );
}

export default function RequestDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">
          Loading request...
        </div>
      }
    >
      <RequestDetailResolver params={params} />
    </Suspense>
  );
}
