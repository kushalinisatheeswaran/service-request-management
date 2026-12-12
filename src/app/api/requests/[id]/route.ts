import { withAuth } from "@/server/auth";
import { createAppClock } from "@/server/clock";
import { getPrisma } from "@/server/db";
import {
  getRequestById,
  updateRequest,
  updateRequestSchema,
} from "@/server/services/request.service";
import { parseJsonBody } from "@/server/validation";

export const GET = withAuth<{ id: string }>(
  async (_request, { user, params }) => {
    const db = getPrisma();
    const requestRecord = await getRequestById(
      db,
      createAppClock(db),
      params.id,
      { id: user.id, role: user.role },
    );
    return Response.json({ request: requestRecord }, { status: 200 });
  },
  { roles: ["INTAKE", "COORDINATOR", "TECHNICIAN"] },
);

export const PATCH = withAuth<{ id: string }>(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request, updateRequestSchema);
    const db = getPrisma();
    const updated = await updateRequest(
      db,
      createAppClock(db),
      params.id,
      user.id,
      body,
    );
    return Response.json({ request: updated }, { status: 200 });
  },
  { roles: ["INTAKE"] },
);
