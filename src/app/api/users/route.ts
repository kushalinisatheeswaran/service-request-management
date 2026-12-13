import { withAuth } from "@/server/auth";
import { getPrisma } from "@/server/db";
import {
  listActiveTechnicians,
  listUsersQuerySchema,
} from "@/server/services/user.service";
import { parseSearchParams } from "@/server/validation";

export const GET = withAuth(
  async (request) => {
    parseSearchParams(new URL(request.url), listUsersQuerySchema);
    const result = await listActiveTechnicians(getPrisma());
    return Response.json(result, { status: 200 });
  },
  { roles: ["COORDINATOR"] },
);
