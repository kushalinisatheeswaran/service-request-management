import { withAuth } from "@/server/auth";
import { createAppClock } from "@/server/clock";
import { getPrisma } from "@/server/db";
import {
  createRequest,
  createRequestSchema,
  listRequests,
  listRequestsQuerySchema,
} from "@/server/services/request.service";
import { parseJsonBody, parseSearchParams } from "@/server/validation";

export const GET = withAuth(
  async (request, { user }) => {
    const query = parseSearchParams(
      new URL(request.url),
      listRequestsQuerySchema,
    );
    const db = getPrisma();
    const result = await listRequests(
      db,
      createAppClock(db),
      { id: user.id, role: user.role },
      query,
    );
    return Response.json(result, { status: 200 });
  },
  { roles: ["INTAKE", "COORDINATOR", "TECHNICIAN"] },
);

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
