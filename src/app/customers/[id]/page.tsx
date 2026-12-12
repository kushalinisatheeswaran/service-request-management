import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { CustomerDetailClient } from "@/components/customers/customer-detail-client";

async function CustomerDetailResolver({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <AppShell allowedRoles={["INTAKE", "COORDINATOR"]}>
      <CustomerDetailClient customerId={id} />
    </AppShell>
  );
}

export default function CustomerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">
          Loading customer...
        </div>
      }
    >
      <CustomerDetailResolver params={params} />
    </Suspense>
  );
}
