import { z } from "zod";
import {
  forbiddenError,
  malformedJsonError,
  validationError,
} from "./errors";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isMutatingMethod(method: string): boolean {
  return MUTATING_METHODS.has(method.toUpperCase());
}

function resolveExpectedOrigin(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const host = forwardedHost ?? request.headers.get("host");
  if (host) {
    const forwardedProto = request.headers.get("x-forwarded-proto");
    let protocol = forwardedProto;
    if (!protocol) {
      try {
        protocol = new URL(request.url).protocol.replace(":", "");
      } catch {
        protocol = "http";
      }
    }
    return `${protocol}://${host}`;
  }

  return new URL(request.url).origin;
}

export function assertSameOrigin(request: Request): void {
  if (!isMutatingMethod(request.method)) {
    return;
  }

  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    throw forbiddenError("Cross-site requests are not allowed.");
  }

  const expectedOrigin = resolveExpectedOrigin(request);
  const configuredOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const allowedOrigins = new Set<string>([expectedOrigin]);

  if (configuredOrigin) {
    try {
      allowedOrigins.add(new URL(configuredOrigin).origin);
    } catch {
      // Ignore invalid optional NEXT_PUBLIC_APP_URL
    }
  }

  const originHeader = request.headers.get("origin");
  if (originHeader) {
    let parsedOrigin: string;
    try {
      parsedOrigin = new URL(originHeader).origin;
    } catch {
      throw forbiddenError("Invalid Origin header.");
    }
    if (!allowedOrigins.has(parsedOrigin)) {
      throw forbiddenError("Request origin is not allowed.");
    }
    return;
  }

  const refererHeader = request.headers.get("referer");
  if (refererHeader) {
    let parsedRefererOrigin: string;
    try {
      parsedRefererOrigin = new URL(refererHeader).origin;
    } catch {
      throw forbiddenError("Invalid Referer header.");
    }
    if (!allowedOrigins.has(parsedRefererOrigin)) {
      throw forbiddenError("Request referer origin is not allowed.");
    }
  }
}

export async function parseJsonBody<TSchema extends z.ZodTypeAny>(
  request: Request,
  schema: TSchema,
): Promise<z.infer<TSchema>> {
  let rawBody: unknown;
  try {
    const text = await request.text();
    if (!text.trim()) {
      throw malformedJsonError("Request body cannot be empty.");
    }
    rawBody = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw malformedJsonError("Malformed JSON request body.");
    }
    throw error;
  }

  const result = schema.safeParse(rawBody);
  if (!result.success) {
    throw validationError("Validation failed.", {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
        code: issue.code,
      })),
    });
  }

  return result.data;
}

export function parseSearchParams<TSchema extends z.ZodTypeAny>(
  url: URL,
  schema: TSchema,
): z.infer<TSchema> {
  const raw: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    raw[key] = value;
  }

  const result = schema.safeParse(raw);
  if (!result.success) {
    throw validationError("Invalid query parameters.", {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
        code: issue.code,
      })),
    });
  }

  return result.data;
}
