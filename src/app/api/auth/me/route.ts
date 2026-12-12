import { withAuth } from "@/server/auth";

export const GET = withAuth(async (_request, { user }) => {
  return Response.json({ user }, { status: 200 });
});
