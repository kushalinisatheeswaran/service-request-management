import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient, Role } from "@/generated/prisma/client";
import {
  SESSION_COOKIE_NAME,
  authenticateWithPassword,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  hashPassword,
  parseCookieHeader,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  withAuth,
} from "@/server/auth";

function createMockDb(users: Array<{
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  passwordHash: string;
}>): PrismaClient {
  return {
    user: {
      findUnique: vi.fn(async ({ where, select }) => {
        const found = users.find(
          (u) =>
            (where.id && u.id === where.id) ||
            (where.email && u.email === where.email),
        );
        if (!found) return null;
        if (!select) return found;
        const projected: Record<string, unknown> = {};
        for (const [key, enabled] of Object.entries(select)) {
          if (enabled) {
            projected[key] = found[key as keyof typeof found];
          }
        }
        return projected;
      }),
    },
  } as unknown as PrismaClient;
}

describe("Day 1 Auth: Password Hashing, JWT Session, and withAuth Wrapper", () => {
  const originalSecret = process.env.AUTH_SECRET;

  beforeEach(() => {
    process.env.AUTH_SECRET = "test-only-auth-secret-minimum-32-chars-long";
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.AUTH_SECRET;
    } else {
      process.env.AUTH_SECRET = originalSecret;
    }
  });

  it("hashes and verifies passwords with bcryptjs", async () => {
    const hash = await hashPassword("DemoPass123!");
    expect(hash).not.toBe("DemoPass123!");
    await expect(verifyPassword("DemoPass123!", hash)).resolves.toBe(true);
    await expect(verifyPassword("WrongPass!", hash)).resolves.toBe(false);
  });

  it("signs and verifies session JWTs and rejects tampered tokens", async () => {
    const token = await signSessionToken("user-123");
    await expect(verifySessionToken(token)).resolves.toEqual({ userId: "user-123" });
    await expect(verifySessionToken(`${token}tampered`)).resolves.toBeNull();
    await expect(verifySessionToken("")).resolves.toBeNull();
  });

  it("builds httpOnly SameSite=Lax cookies and parses Cookie headers", () => {
    const header = buildSessionCookieHeader("abc.def.ghi");
    expect(header).toContain(`${SESSION_COOKIE_NAME}=abc.def.ghi`);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");

    const parsed = parseCookieHeader(`other=1; ${SESSION_COOKIE_NAME}=abc.def.ghi`);
    expect(parsed[SESSION_COOKIE_NAME]).toBe("abc.def.ghi");

    const cleared = buildClearSessionCookieHeader();
    expect(cleared).toContain("Max-Age=0");
  });

  it("withAuth rejects missing cookie with 401 UNAUTHENTICATED", async () => {
    const db = createMockDb([]);
    const handler = withAuth(
      async () => Response.json({ ok: true }),
      { db },
    );

    const res = await handler(new Request("http://localhost:3000/api/auth/me"));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("UNAUTHENTICATED");
  });

  it("withAuth loads user from DB and rejects inactive users with 401", async () => {
    const passwordHash = await hashPassword("Pass123!");
    const db = createMockDb([
      {
        id: "u-inactive",
        name: "Inactive User",
        email: "inactive@example.test",
        role: "INTAKE",
        isActive: false,
        passwordHash,
      },
    ]);
    const token = await signSessionToken("u-inactive");
    const handler = withAuth(
      async () => Response.json({ ok: true }),
      { db },
    );

    const res = await handler(
      new Request("http://localhost:3000/api/auth/me", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("withAuth enforces roles from DB and passes awaited dynamic params", async () => {
    const passwordHash = await hashPassword("Pass123!");
    const db = createMockDb([
      {
        id: "u-intake",
        name: "Intake Staff",
        email: "intake@example.test",
        role: "INTAKE",
        isActive: true,
        passwordHash,
      },
    ]);
    const token = await signSessionToken("u-intake");

    const coordOnly = withAuth<{ id: string }>(
      async (_req, { user, params }) => Response.json({ user, params }),
      { roles: ["COORDINATOR"], db },
    );

    const forbiddenRes = await coordOnly(
      new Request("http://localhost:3000/api/requests/r1", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      }),
      { params: Promise.resolve({ id: "r1" }) },
    );
    expect(forbiddenRes.status).toBe(403);
    expect((await forbiddenRes.json()).error.code).toBe("FORBIDDEN");

    const intakeAllowed = withAuth<{ id: string }>(
      async (_req, { user, params }) => Response.json({ user, params }),
      { roles: ["INTAKE"], db },
    );

    const okRes = await intakeAllowed(
      new Request("http://localhost:3000/api/requests/r1", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      }),
      { params: Promise.resolve({ id: "r1" }) },
    );
    expect(okRes.status).toBe(200);
    await expect(okRes.json()).resolves.toEqual({
      user: {
        id: "u-intake",
        name: "Intake Staff",
        email: "intake@example.test",
        role: "INTAKE",
        isActive: true,
      },
      params: { id: "r1" },
    });
  });

  it("authenticateWithPassword returns generic error and omits passwordHash", async () => {
    const passwordHash = await hashPassword("CorrectPass123!");
    const db = createMockDb([
      {
        id: "u-1",
        name: "Coordinator",
        email: "coord@example.test",
        role: "COORDINATOR",
        isActive: true,
        passwordHash,
      },
      {
        id: "u-2",
        name: "Disabled",
        email: "disabled@example.test",
        role: "TECHNICIAN",
        isActive: false,
        passwordHash,
      },
    ]);

    const success = await authenticateWithPassword(
      "  COORD@example.test ",
      "CorrectPass123!",
      db,
    );
    expect(success.user).toEqual({
      id: "u-1",
      name: "Coordinator",
      email: "coord@example.test",
      role: "COORDINATOR",
      isActive: true,
    });
    expect("passwordHash" in success.user).toBe(false);

    await expect(
      authenticateWithPassword("coord@example.test", "WrongPass!", db),
    ).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
      message: "Invalid email or password.",
    });

    await expect(
      authenticateWithPassword("missing@example.test", "CorrectPass123!", db),
    ).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
      message: "Invalid email or password.",
    });

    await expect(
      authenticateWithPassword("disabled@example.test", "CorrectPass123!", db),
    ).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
      message: "Invalid email or password.",
    });
  });
});
