import { buildClearSessionCookieHeader } from "@/server/auth";
import { toErrorResponse } from "@/server/errors";
import { assertSameOrigin } from "@/server/validation";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    return Response.json(
      { ok: true },
      {
        status: 200,
        headers: {
          "Set-Cookie": buildClearSessionCookieHeader(),
        },
      },
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
