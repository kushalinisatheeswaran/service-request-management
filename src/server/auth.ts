import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import type { PrismaClient, Role } from "@/generated/prisma/client";
import { getPrisma } from "./db";
import {
  forbiddenError,
  toErrorResponse,
  unauthenticatedError,
} from "./errors";
import { assertSameOrigin } from "./validation";

export const SESSION_COOKIE_NAME = "srm_session";
const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours
const BCRYPT_ROUNDS = 10;

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
}

export interface AuthContext<TParams = Record<string, string>> {
  user: AuthenticatedUser;
  params: TParams;
}

export const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(256),
  })
  .strict();

function getAuthSecretBytes(): Uint8Array {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error("AUTH_SECRET environment variable is not set.");
  }
  return new TextEncoder().encode(secret);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  passwordHash: string,
): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

export async function signSessionToken(userId: string): Promise<string> {
  const secret = getAuthSecretBytes();
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(secret);
}

export async function verifySessionToken(
  token: string,
): Promise<{ userId: string } | null> {
  if (!token) return null;
  try {
    const secret = getAuthSecretBytes();
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
    });
    if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
      return null;
    }
    return { userId: payload.sub };
  } catch {
    return null;
  }
}

export function parseCookieHeader(
  cookieHeader: string | null,
): Record<string, string> {
  if (!cookieHeader) return {};
  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch {
      cookies[key] = rawValue;
    }
  }
  return cookies;
}

export function readSessionTokenFromRequest(request: Request): string | null {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const token = cookies[SESSION_COOKIE_NAME];
  return token && token.length > 0 ? token : null;
}

export function buildSessionCookieHeader(token: string): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (process.env.NODE_ENV === "production") {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function buildClearSessionCookieHeader(): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (process.env.NODE_ENV === "production") {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export async function authenticateRequest(
  request: Request,
  db: PrismaClient = getPrisma(),
): Promise<AuthenticatedUser> {
  const token = readSessionTokenFromRequest(request);
  if (!token) {
    throw unauthenticatedError("Authentication required.");
  }

  const verified = await verifySessionToken(token);
  if (!verified) {
    throw unauthenticatedError("Invalid or expired session.");
  }

  // Always load the authoritative user record from DB (do not trust token claims).
  const user = await db.user.findUnique({
    where: { id: verified.userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isActive: true,
    },
  });

  if (!user || !user.isActive) {
    throw unauthenticatedError("Invalid or inactive account.");
  }

  return user;
}

export async function authenticateWithPassword(
  email: string,
  password: string,
  db: PrismaClient = getPrisma(),
): Promise<{ user: AuthenticatedUser; token: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  const record = await db.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isActive: true,
      passwordHash: true,
    },
  });

  if (!record || !record.isActive) {
    // Run a dummy compare or return generic error without leaking existence/status.
    throw unauthenticatedError("Invalid email or password.");
  }

  const valid = await verifyPassword(password, record.passwordHash);
  if (!valid) {
    throw unauthenticatedError("Invalid email or password.");
  }

  const user: AuthenticatedUser = {
    id: record.id,
    name: record.name,
    email: record.email,
    role: record.role,
    isActive: record.isActive,
  };

  const token = await signSessionToken(user.id);
  return { user, token };
}

export interface WithAuthOptions {
  roles?: readonly Role[];
  checkOrigin?: boolean;
  db?: PrismaClient;
}

type RouteContextWithParams<TParams> = {
  params: Promise<TParams>;
};

export function withAuth<TParams = Record<string, string>>(
  handler: (
    request: Request,
    context: AuthContext<TParams>,
  ) => Promise<Response> | Response,
  options: WithAuthOptions = {},
) {
  return async (
    request: Request,
    routeContext?: RouteContextWithParams<TParams>,
  ): Promise<Response> => {
    try {
      if (options.checkOrigin !== false) {
        assertSameOrigin(request);
      }

      const db = options.db ?? getPrisma();
      const user = await authenticateRequest(request, db);

      if (options.roles && !options.roles.includes(user.role)) {
        throw forbiddenError("You do not have permission to access this resource.");
      }

      const params = routeContext?.params
        ? await routeContext.params
        : ({} as TParams);

      return await handler(request, { user, params });
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}
