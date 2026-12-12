import { SESSION_COOKIE_NAME } from "@/server/auth";

export function makeJsonRequest(
  url: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  body: unknown,
  options: {
    cookie?: string;
    origin?: string;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(options.headers);
  headers.set("content-type", "application/json");
  if (options.cookie) {
    headers.set("cookie", options.cookie);
  }
  if (options.origin) {
    headers.set("origin", options.origin);
  }

  return new Request(url, {
    method,
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export function makeAuthRequest(
  url: string,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  cookie?: string,
  body?: unknown,
): Request {
  const headers = new Headers();
  if (cookie) {
    headers.set("cookie", cookie);
  }
  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }

  return new Request(url, {
    method,
    headers,
    body:
      body === undefined
        ? undefined
        : typeof body === "string"
          ? body
          : JSON.stringify(body),
  });
}

export function extractSessionCookie(response: Response): string {
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) {
    throw new Error("Response did not include a Set-Cookie header.");
  }
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  if (!match) {
    throw new Error(`Response Set-Cookie did not contain ${SESSION_COOKIE_NAME}.`);
  }
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}
