import {
  authenticateWithPassword,
  buildSessionCookieHeader,
  loginSchema,
} from "@/server/auth";
import { toErrorResponse } from "@/server/errors";
import { assertSameOrigin, parseJsonBody } from "@/server/validation";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const body = await parseJsonBody(request, loginSchema);
    const { user, token } = await authenticateWithPassword(
      body.email,
      body.password,
    );

    return Response.json(
      { user },
      {
        status: 200,
        headers: {
          "Set-Cookie": buildSessionCookieHeader(token),
        },
      },
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
