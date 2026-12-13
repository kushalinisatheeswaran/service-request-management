"use client";

import { AppShell } from "@/components/app-shell";
import { RequestQueueView } from "@/components/requests/request-queue-view";

export default function MyWorkPage() {
  return (
    <AppShell allowedRoles={["TECHNICIAN"]}>
      <RequestQueueView mode="my-work" />
    </AppShell>
  );
}
