import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  FixedClock,
  SystemClock,
  parseDemoClockSetting,
} from "@/server/clock";
import { assertDestructiveDbAllowed } from "@/server/destructive-guard";
import {
  AppError,
  conflictError,
  forbiddenError,
  toErrorResponse,
  unauthenticatedError,
} from "@/server/errors";
import { assertSameOrigin, parseJsonBody } from "@/server/validation";

describe("Day 1 Foundation: Clock, Errors, Validation, Destructive Guard", () => {
  const originalAllowDestructive = process.env.ALLOW_DESTRUCTIVE_DB;

  afterEach(() => {
    if (originalAllowDestructive === undefined) {
      delete process.env.ALLOW_DESTRUCTIVE_DB;
    } else {
      process.env.ALLOW_DESTRUCTIVE_DB = originalAllowDestructive;
    }
  });

  describe("Clock", () => {
    it("SystemClock returns current UTC Date", async () => {
      const clock = new SystemClock();
      const before = Date.now();
      const now = await clock.now();
      const after = Date.now();
      expect(now).toBeInstanceOf(Date);
      expect(now.getTime()).toBeGreaterThanOrEqual(before);
      expect(now.getTime()).toBeLessThanOrEqual(after);
    });

    it("FixedClock returns deterministic copy and advances cleanly", async () => {
      const clock = new FixedClock("2026-01-15T12:00:00.000Z");
      const first = await clock.now();
      expect(first.toISOString()).toBe("2026-01-15T12:00:00.000Z");

      // Mutating returned Date must not mutate clock state
      first.setUTCFullYear(2030);
      expect((await clock.now()).toISOString()).toBe("2026-01-15T12:00:00.000Z");

      clock.advanceMs(1000);
      expect((await clock.now()).toISOString()).toBe("2026-01-15T12:00:01.000Z");

      clock.set("2026-01-15T16:00:00.000Z");
      expect((await clock.now()).toISOString()).toBe("2026-01-15T16:00:00.000Z");
    });

    it("parseDemoClockSetting handles realtime, frozen, and malformed JSON", () => {
      expect(parseDemoClockSetting(null)).toEqual({ mode: "realtime" });
      expect(parseDemoClockSetting("not-json")).toEqual({ mode: "realtime" });
      expect(
        parseDemoClockSetting(
          JSON.stringify({ mode: "frozen", frozenAt: "2026-01-15T12:00:00Z" }),
        ),
      ).toEqual({
        mode: "frozen",
        frozenAt: "2026-01-15T12:00:00.000Z",
      });
    });
  });

  describe("Error handler", () => {
    it("serializes AppError with standard { error: { code, message, details } } shape", async () => {
      const err = conflictError("DUPLICATE_WARNING", "Potential duplicate found.", {
        matches: [{ id: "c1" }],
      });
      const res = toErrorResponse(err);
      expect(res.status).toBe(409);
      await expect(res.json()).resolves.toEqual({
        error: {
          code: "DUPLICATE_WARNING",
          message: "Potential duplicate found.",
          details: { matches: [{ id: "c1" }] },
        },
      });
    });

    it("maps auth errors to 401 and 403", async () => {
      expect(toErrorResponse(unauthenticatedError()).status).toBe(401);
      expect(toErrorResponse(forbiddenError()).status).toBe(403);
    });

    it("hides internal error messages and returns 500 INTERNAL_ERROR", async () => {
      const res = toErrorResponse(
        new Error("password=supersecret connection failed at pg_hba"),
      );
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({
        error: {
          code: "INTERNAL_ERROR",
          message: "An unexpected error occurred.",
          details: null,
        },
      });
    });
  });

  describe("Validation & Origin checks", () => {
    const sampleSchema = z
      .object({
        name: z.string().min(1),
      })
      .strict();

    it("returns 400 for malformed JSON", async () => {
      const req = new Request("http://localhost:3000/api/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{bad-json",
      });

      await expect(parseJsonBody(req, sampleSchema)).rejects.toMatchObject({
        status: 400,
        code: "VALIDATION_ERROR",
      });
    });

    it("returns 422 for unknown fields with strict Zod schema", async () => {
      const req = new Request("http://localhost:3000/api/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Acme", extraField: true }),
      });

      await expect(parseJsonBody(req, sampleSchema)).rejects.toMatchObject({
        status: 422,
        code: "VALIDATION_ERROR",
      });
    });

    it("assertSameOrigin allows matching origin and blocks mismatched origin", () => {
      const sameOriginReq = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
      });
      expect(() => assertSameOrigin(sameOriginReq)).not.toThrow();

      const evilOriginReq = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "https://attacker.example",
        },
      });
      expect(() => assertSameOrigin(evilOriginReq)).toThrow(AppError);
      try {
        assertSameOrigin(evilOriginReq);
      } catch (e) {
        expect((e as AppError).status).toBe(403);
        expect((e as AppError).code).toBe("FORBIDDEN");
      }
    });
  });

  describe("Destructive script guard", () => {
    it("refuses unless ALLOW_DESTRUCTIVE_DB=true", () => {
      delete process.env.ALLOW_DESTRUCTIVE_DB;
      expect(() => assertDestructiveDbAllowed("db:reset")).toThrow(
        /ALLOW_DESTRUCTIVE_DB=true/,
      );

      process.env.ALLOW_DESTRUCTIVE_DB = "false";
      expect(() => assertDestructiveDbAllowed("db:reset")).toThrow(
        /ALLOW_DESTRUCTIVE_DB=true/,
      );

      process.env.ALLOW_DESTRUCTIVE_DB = "true";
      expect(() => assertDestructiveDbAllowed("db:reset")).not.toThrow();
    });
  });
});
