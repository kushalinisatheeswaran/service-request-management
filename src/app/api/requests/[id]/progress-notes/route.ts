import { withAuth } from "@/server/auth";
import { createAppClock } from "@/server/clock";
import { getPrisma } from "@/server/db";
import {
  addProgressNote,
  addProgressNoteSchema,
} from "@/server/services/request.service";
import { parseJsonBody } from "@/server/validation";

export const POST = withAuth<{ id: string }>(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request, addProgressNoteSchema);
    const db = getPrisma();
    const updated = await addProgressNote(
      db,
      createAppClock(db),
      params.id,
      user.id,
      body,
    );
    return Response.json({ request: updated }, { status: 201 });
  },
  { roles: ["TECHNICIAN"] },
);
