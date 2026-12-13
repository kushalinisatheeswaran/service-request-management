import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient, Role } from "@/generated/prisma/client";
import { SESSION_COOKIE_NAME, signSessionToken } from "@/server/auth";
import { DEMO_CLOCK_SETTING_KEY } from "@/server/clock";
import {
  createDemoClockHandlers,
  MAX_DEMO_CLOCK_ADVANCE_SECONDS,
} from "@/server/services/demo-clock.service";
import {
  computeIsoWithOffsetMs,
  formatUtcTimestamp,
} from "@/lib/request-helpers";

interface MockUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
}

function createMockClockDb(
  users: MockUser[],
  initialSettingValue?: string,
) {
  const settings = new Map<string, string>();
  if (initialSettingValue !== undefined) {
    settings.set(DEMO_CLOCK_SETTING_KEY, initialSettingValue);
  }

  const db = {
    user: {
      findUnique: vi.fn(async ({ where, select }) => {
        const found = users.find((u) => u.id === where.id);
        if (!found) return null;
        if (!select) return found;
        const out: Record<string, unknown> = {};
        for (const [key, enabled] of Object.entries(select)) {
          if (enabled) out[key] = found[key as keyof MockUser];
        }
        return out;
      }),
    },
    appSetting: {
      findUnique: vi.fn(async ({ where }) => {
        const val = settings.get(where.key);
        return val !== undefined ? { key: where.key, value: val } : null;
      }),
      upsert: vi.fn(async ({ where, create, update }) => {
        const nextVal = settings.has(where.key) ? update.value : create.value;
        settings.set(where.key, nextVal);
        return { key: where.key, value: nextVal };
      }),
    },
  };

  return {
    db: db as unknown as PrismaClient,
    settings,
  };
}

function makeAuthRequest(
  url: string,
  options: {
    method?: "GET" | "POST";
    token?: string;
    body?: unknown;
    origin?: string;
  } = {},
): Request {
  const headers: Record<string, string> = {
    Host: "localhost:3000",
  };
  if (options.token) {
    headers.Cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(options.token)}`;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.origin) {
    headers.Origin = options.origin;
  }
  return new Request(url, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

describe("Day 5 Stage 1 – Demo Clock API & Client Helpers", () => {
  const originalSecret = process.env.AUTH_SECRET;
  const originalDemoMode = process.env.DEMO_MODE;

  const sampleUsers: MockUser[] = [
    {
      id: "user-intake",
      name: "Demo Intake",
      email: "intake@service-demo.example",
      role: "INTAKE",
      isActive: true,
    },
    {
      id: "user-coord",
      name: "Demo Coordinator",
      email: "coordinator@service-demo.example",
      role: "COORDINATOR",
      isActive: true,
    },
    {
      id: "user-tech",
      name: "Demo Tech 1",
      email: "technician1@service-demo.example",
      role: "TECHNICIAN",
      isActive: true,
    },
    {
      id: "user-inactive",
      name: "Inactive Tech",
      email: "inactive.tech@service-demo.example",
      role: "TECHNICIAN",
      isActive: false,
    },
  ];

  beforeEach(() => {
    process.env.AUTH_SECRET = "test-only-auth-secret-minimum-32-chars-long";
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = originalSecret;

    if (originalDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = originalDemoMode;
  });

  it("returns 404 (not 401) for unauthenticated and authenticated calls when DEMO_MODE is unset or not true", async () => {
    const { db } = createMockClockDb(sampleUsers);
    const { GET, POST } = createDemoClockHandlers({ getDb: () => db });
    const intakeToken = await signSessionToken("user-intake");

    for (const flagValue of [undefined, "false", "TRUE", "1"]) {
      if (flagValue === undefined) delete process.env.DEMO_MODE;
      else process.env.DEMO_MODE = flagValue;

      const unauthGet = await GET(makeAuthRequest("http://localhost:3000/api/demo/clock"));
      expect(unauthGet.status).toBe(404);
      expect((await unauthGet.json()).error.code).toBe("NOT_FOUND");

      const unauthPost = await POST(
        makeAuthRequest("http://localhost:3000/api/demo/clock", {
          method: "POST",
          body: { action: "realtime" },
        }),
      );
      expect(unauthPost.status).toBe(404);
      expect((await unauthPost.json()).error.code).toBe("NOT_FOUND");

      const authGet = await GET(
        makeAuthRequest("http://localhost:3000/api/demo/clock", {
          token: intakeToken,
        }),
      );
      expect(authGet.status).toBe(404);
    }
  });

  it("returns 401 for unauthenticated or inactive callers when DEMO_MODE='true'", async () => {
    process.env.DEMO_MODE = "true";
    const { db } = createMockClockDb(sampleUsers);
    const { GET, POST } = createDemoClockHandlers({ getDb: () => db });

    const unauthGet = await GET(makeAuthRequest("http://localhost:3000/api/demo/clock"));
    expect(unauthGet.status).toBe(401);
    expect((await unauthGet.json()).error.code).toBe("UNAUTHENTICATED");

    const unauthPost = await POST(
      makeAuthRequest("http://localhost:3000/api/demo/clock", {
        method: "POST",
        body: { action: "realtime" },
      }),
    );
    expect(unauthPost.status).toBe(401);
    expect((await unauthPost.json()).error.code).toBe("UNAUTHENTICATED");

    const inactiveToken = await signSessionToken("user-inactive");
    const inactiveRes = await GET(
      makeAuthRequest("http://localhost:3000/api/demo/clock", {
        token: inactiveToken,
      }),
    );
    expect(inactiveRes.status).toBe(401);
  });

  it("allows INTAKE, COORDINATOR, and TECHNICIAN on GET and POST, enforcing same-origin on POST", async () => {
    process.env.DEMO_MODE = "true";
    const fixedSystemNow = new Date("2026-01-15T12:00:00.000Z");
    const { db } = createMockClockDb(sampleUsers);
    const { GET, POST } = createDemoClockHandlers({
      getDb: () => db,
      nowFn: () => fixedSystemNow,
    });

    for (const userId of ["user-intake", "user-coord", "user-tech"]) {
      const token = await signSessionToken(userId);

      const postRealtime = await POST(
        makeAuthRequest("http://localhost:3000/api/demo/clock", {
          method: "POST",
          token,
          body: { action: "realtime" },
        }),
      );
      expect(postRealtime.status).toBe(200);

      const getRes = await GET(
        makeAuthRequest("http://localhost:3000/api/demo/clock", { token }),
      );
      expect(getRes.status).toBe(200);
      expect(await getRes.json()).toEqual({
        enabled: true,
        mode: "realtime",
        frozenAt: null,
        now: "2026-01-15T12:00:00.000Z",
      });

      const postRes = await POST(
        makeAuthRequest("http://localhost:3000/api/demo/clock", {
          method: "POST",
          token,
          body: { action: "freeze", frozenAt: "2026-01-15T14:00:00Z" },
        }),
      );
      expect(postRes.status).toBe(200);
      expect((await postRes.json()).frozenAt).toBe("2026-01-15T14:00:00.000Z");
    }

    const token = await signSessionToken("user-intake");
    const crossOriginPost = await POST(
      makeAuthRequest("http://localhost:3000/api/demo/clock", {
        method: "POST",
        token,
        origin: "https://evil.example",
        body: { action: "realtime" },
      }),
    );
    expect(crossOriginPost.status).toBe(403);
    expect((await crossOriginPost.json()).error.code).toBe("FORBIDDEN");
  });

  it("rejects invalid actions, unknown fields, and invalid or timezone-free freeze timestamps with 422", async () => {
    process.env.DEMO_MODE = "true";
    const { db } = createMockClockDb(sampleUsers);
    const { POST } = createDemoClockHandlers({ getDb: () => db });
    const token = await signSessionToken("user-coord");

    const invalidBodies: unknown[] = [
      { action: "reset" },
      { action: "realtime", extra: "bad" },
      { action: "freeze", frozenAt: "2026-01-15T12:00:00Z", extra: 1 },
      { action: "advance", amount: 5, unit: "seconds", unknownField: true },
      // Timezone-free timestamps
      { action: "freeze", frozenAt: "2026-01-15T12:00:00" },
      { action: "freeze", frozenAt: "2026-01-15 12:00:00" },
      { action: "freeze", frozenAt: "2026-01-15" },
      // Invalid calendar dates & malformed strings
      { action: "freeze", frozenAt: "2026-02-30T12:00:00Z" },
      { action: "freeze", frozenAt: "2026-01-15T25:00:00Z" },
      { action: "freeze", frozenAt: "not-a-timestamp" },
      { action: "freeze", frozenAt: "" },
    ];

    for (const body of invalidBodies) {
      const res = await POST(
        makeAuthRequest("http://localhost:3000/api/demo/clock", {
          method: "POST",
          token,
          body,
        }),
      );
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("normalizes timezone-aware freeze timestamps with toISOString()", async () => {
    process.env.DEMO_MODE = "true";
    const { db, settings } = createMockClockDb(sampleUsers);
    const { POST } = createDemoClockHandlers({ getDb: () => db });
    const token = await signSessionToken("user-intake");

    const res = await POST(
      makeAuthRequest("http://localhost:3000/api/demo/clock", {
        method: "POST",
        token,
        body: { action: "freeze", frozenAt: "2026-01-15T17:30:00+05:30" },
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      enabled: true,
      mode: "frozen",
      frozenAt: "2026-01-15T12:00:00.000Z",
      now: "2026-01-15T12:00:00.000Z",
    });
    expect(JSON.parse(settings.get(DEMO_CLOCK_SETTING_KEY)!)).toEqual({
      mode: "frozen",
      frozenAt: "2026-01-15T12:00:00.000Z",
    });
  });

  it("rejects zero, negative, decimal, non-numeric, excessive advance amounts, and unknown units with 422", async () => {
    process.env.DEMO_MODE = "true";
    const { db } = createMockClockDb(sampleUsers);
    const { POST } = createDemoClockHandlers({ getDb: () => db });
    const token = await signSessionToken("user-coord");

    const badAdvances: unknown[] = [
      { action: "advance", amount: 0, unit: "seconds" },
      { action: "advance", amount: -10, unit: "seconds" },
      { action: "advance", amount: 1.5, unit: "minutes" },
      { action: "advance", amount: "5", unit: "hours" },
      {
        action: "advance",
        amount: MAX_DEMO_CLOCK_ADVANCE_SECONDS + 1,
        unit: "seconds",
      },
      { action: "advance", amount: 100_000, unit: "hours" },
      { action: "advance", amount: 1, unit: "days" },
    ];

    for (const body of badAdvances) {
      const res = await POST(
        makeAuthRequest("http://localhost:3000/api/demo/clock", {
          method: "POST",
          token,
          body,
        }),
      );
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("enforces the exact 315,360,000-second maximum across seconds, minutes, and hours", async () => {
    process.env.DEMO_MODE = "true";
    const baseMs = Date.parse("2026-01-15T12:00:00.000Z");

    const maxValidCases: Array<{
      amount: number;
      unit: "seconds" | "minutes" | "hours";
      expectedIso: string;
    }> = [
      {
        amount: 315_360_000,
        unit: "seconds",
        expectedIso: new Date(baseMs + 315_360_000 * 1000).toISOString(),
      },
      {
        amount: 5_256_000,
        unit: "minutes",
        expectedIso: new Date(baseMs + 5_256_000 * 60 * 1000).toISOString(),
      },
      {
        amount: 87_600,
        unit: "hours",
        expectedIso: new Date(baseMs + 87_600 * 3600 * 1000).toISOString(),
      },
    ];

    const token = await signSessionToken("user-coord");

    for (const c of maxValidCases) {
      const { db } = createMockClockDb(
        sampleUsers,
        JSON.stringify({ mode: "frozen", frozenAt: "2026-01-15T12:00:00.000Z" }),
      );
      const { POST } = createDemoClockHandlers({ getDb: () => db });

      const okRes = await POST(
        makeAuthRequest("http://localhost:3000/api/demo/clock", {
          method: "POST",
          token,
          body: { action: "advance", amount: c.amount, unit: c.unit },
        }),
      );
      expect(okRes.status).toBe(200);
      expect((await okRes.json()).frozenAt).toBe(c.expectedIso);

      const overRes = await POST(
        makeAuthRequest("http://localhost:3000/api/demo/clock", {
          method: "POST",
          token,
          body: { action: "advance", amount: c.amount + 1, unit: c.unit },
        }),
      );
      expect(overRes.status).toBe(422);
      expect((await overRes.json()).error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("advances cleanly from realtime and frozen modes and returns to realtime", async () => {
    process.env.DEMO_MODE = "true";
    let currentSystemMs = Date.parse("2026-01-15T10:00:00.000Z");
    const { db } = createMockClockDb(sampleUsers);
    const { GET, POST } = createDemoClockHandlers({
      getDb: () => db,
      nowFn: () => new Date(currentSystemMs),
    });
    const token = await signSessionToken("user-tech");

    // 1. Advance from realtime by +15 minutes -> freezes at 10:15:00Z
    const advFromRealtime = await POST(
      makeAuthRequest("http://localhost:3000/api/demo/clock", {
        method: "POST",
        token,
        body: { action: "advance", amount: 15, unit: "minutes" },
      }),
    );
    expect(advFromRealtime.status).toBe(200);
    expect(await advFromRealtime.json()).toEqual({
      enabled: true,
      mode: "frozen",
      frozenAt: "2026-01-15T10:15:00.000Z",
      now: "2026-01-15T10:15:00.000Z",
    });

    // 2. Advance from frozen by +2 hours and +1 second -> 12:15:01Z
    const advHours = await POST(
      makeAuthRequest("http://localhost:3000/api/demo/clock", {
        method: "POST",
        token,
        body: { action: "advance", amount: 2, unit: "hours" },
      }),
    );
    expect((await advHours.json()).frozenAt).toBe("2026-01-15T12:15:00.000Z");

    const advSec = await POST(
      makeAuthRequest("http://localhost:3000/api/demo/clock", {
        method: "POST",
        token,
        body: { action: "advance", amount: 1, unit: "seconds" },
      }),
    );
    expect((await advSec.json()).frozenAt).toBe("2026-01-15T12:15:01.000Z");

    // 3. Return to realtime
    currentSystemMs = Date.parse("2026-01-15T13:45:00.000Z");
    const resetRes = await POST(
      makeAuthRequest("http://localhost:3000/api/demo/clock", {
        method: "POST",
        token,
        body: { action: "realtime" },
      }),
    );
    expect(resetRes.status).toBe(200);
    expect(await resetRes.json()).toEqual({
      enabled: true,
      mode: "realtime",
      frozenAt: null,
      now: "2026-01-15T13:45:00.000Z",
    });

    const getRes = await GET(
      makeAuthRequest("http://localhost:3000/api/demo/clock", { token }),
    );
    expect(await getRes.json()).toEqual({
      enabled: true,
      mode: "realtime",
      frozenAt: null,
      now: "2026-01-15T13:45:00.000Z",
    });
  });

  it("formats UTC timestamps with seconds and computes quick-jump ISO offsets cleanly", () => {
    expect(
      formatUtcTimestamp("2026-01-15T12:00:01.000Z", { includeSeconds: true }),
    ).toBe("2026-01-15 12:00:01 UTC");

    const dueAt = "2026-01-15T12:00:00.000Z";
    expect(computeIsoWithOffsetMs(dueAt, -1000)).toBe(
      "2026-01-15T11:59:59.000Z",
    );
    expect(computeIsoWithOffsetMs(dueAt, 0)).toBe("2026-01-15T12:00:00.000Z");
    expect(computeIsoWithOffsetMs(dueAt, 1000)).toBe(
      "2026-01-15T12:00:01.000Z",
    );
    expect(computeIsoWithOffsetMs("invalid", 1000)).toBeNull();
  });
});
