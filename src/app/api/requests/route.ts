import { withAuth } from "@/server/auth";
import { createAppClock } from "@/server/clock";
import { getPrisma } from "@/server/db";
import {
  createRequest,
  createRequestSchema,
} from "@/server/services/request.service";
import { parseJsonBody } from "@/server/validation";

export const POST = withAuth(
  async (request, { user }) => {
    const body = await parseJsonBody(request, createRequestSchema);
    const db = getPrisma();
    const { request: created, replayed } = await createRequest(
      db,
      createAppClock(db),
      user.id,
      body,
    );

    if (replayed) {
      return Response.json(
        { request: created },
        {
          status: 200,
          headers: {
            "Idempotent-Replayed": "true",
          },
        },
      );
    }

    return Response.json({ request: created }, { status: 201 });
  },
  { roles: ["INTAKE"] },
);
