import { withAuth } from "@/server/auth";
import { createAppClock } from "@/server/clock";
import { getPrisma } from "@/server/db";
import {
  transitionRequestSchema,
  transitionRequestStatus,
} from "@/server/services/request.service";
import { parseJsonBody } from "@/server/validation";

export const PATCH = withAuth<{ id: string }>(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request, transitionRequestSchema);
    const db = getPrisma();
    const updated = await transitionRequestStatus(
      db,
      createAppClock(db),
      params.id,
      { id: user.id, role: user.role },
      body,
    );
    return Response.json({ request: updated }, { status: 200 });
  },
  { roles: ["INTAKE", "COORDINATOR", "TECHNICIAN"] },
);
