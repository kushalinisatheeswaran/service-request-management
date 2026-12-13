"use client";

import { AppShell } from "@/components/app-shell";
import { RequestQueueView } from "@/components/requests/request-queue-view";

export default function RequestsQueuePage() {
  return (
    <AppShell allowedRoles={["INTAKE", "COORDINATOR"]}>
      <RequestQueueView mode="queue" />
    </AppShell>
  );
}
