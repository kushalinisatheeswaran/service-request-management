import { z } from "zod";
import type { PrismaClient, Role } from "@/generated/prisma/client";
import { withAuth } from "@/server/auth";
import {
  DEMO_CLOCK_SETTING_KEY,
  isDemoModeEnabled,
  parseDemoClockSetting,
  type DemoClockSetting,
} from "@/server/clock";
import { getPrisma } from "@/server/db";
import { notFoundError, toErrorResponse } from "@/server/errors";
import { parseJsonBody } from "@/server/validation";

export const DEMO_CLOCK_ALLOWED_ROLES: readonly Role[] = [
  "INTAKE",
  "COORDINATOR",
  "TECHNICIAN",
];

export const MAX_DEMO_CLOCK_ADVANCE_SECONDS = 315_360_000; // 10 years (3650 * 86400 s)

const UNIT_MULTIPLIERS_SECONDS = {
  seconds: 1,
  minutes: 60,
  hours: 3600,
} as const;

// Requires ISO-8601 timestamp with explicit timezone offset ("Z" or "+/-HH:mm").
const ISO_TIMESTAMP_WITH_TZ_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i;

export function parseIsoTimestampWithTimezone(raw: string): Date | null {
  const trimmed = raw.trim();
  const match = ISO_TIMESTAMP_WITH_TZ_REGEX.exec(trimmed);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;

  if (hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const calCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calCheck.getUTCFullYear() !== year ||
    calCheck.getUTCMonth() + 1 !== month ||
    calCheck.getUTCDate() !== day
  ) {
    return null;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const realtimeActionSchema = z
  .object({
    action: z.literal("realtime"),
  })
  .strict();

const freezeActionSchema = z
  .object({
    action: z.literal("freeze"),
    frozenAt: z
      .string()
      .trim()
      .min(1, "frozenAt is required.")
      .max(64, "frozenAt is too long.")
      .refine((val) => parseIsoTimestampWithTimezone(val) !== null, {
        message:
          "frozenAt must be a valid ISO-8601 timestamp with an explicit timezone (e.g. 2026-01-15T12:00:00Z or +05:30).",
      }),
  })
  .strict();

const advanceActionSchema = z
  .object({
    action: z.literal("advance"),
    amount: z
      .number()
      .int("amount must be a whole integer.")
      .min(1, "amount must be at least 1."),
    unit: z.enum(["seconds", "minutes", "hours"]),
  })
  .strict()
  .superRefine((val, ctx) => {
    const durationSeconds = val.amount * UNIT_MULTIPLIERS_SECONDS[val.unit];
    if (
      !Number.isSafeInteger(durationSeconds) ||
      durationSeconds > MAX_DEMO_CLOCK_ADVANCE_SECONDS
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amount"],
        message: `Advance duration must not exceed ${MAX_DEMO_CLOCK_ADVANCE_SECONDS} seconds.`,
      });
    }
  });

export const updateDemoClockSchema = z.discriminatedUnion("action", [
  realtimeActionSchema,
  freezeActionSchema,
  advanceActionSchema,
]);

export type UpdateDemoClockInput = z.infer<typeof updateDemoClockSchema>;

export interface DemoClockStateDto {
  enabled: true;
  mode: "realtime" | "frozen";
  frozenAt: string | null;
  now: string;
}

export async function getDemoClockState(
  db: PrismaClient,
  nowFn: () => Date = () => new Date(),
): Promise<DemoClockStateDto> {
  const row = await db.appSetting.findUnique({
    where: { key: DEMO_CLOCK_SETTING_KEY },
    select: { value: true },
  });
  const parsed = parseDemoClockSetting(row?.value);

  if (parsed.mode === "frozen" && parsed.frozenAt) {
    return {
      enabled: true,
      mode: "frozen",
      frozenAt: parsed.frozenAt,
      now: parsed.frozenAt,
    };
  }

  return {
    enabled: true,
    mode: "realtime",
    frozenAt: null,
    now: nowFn().toISOString(),
  };
}

export async function updateDemoClockState(
  db: PrismaClient,
  input: UpdateDemoClockInput,
  nowFn: () => Date = () => new Date(),
): Promise<DemoClockStateDto> {
  let nextSetting: DemoClockSetting;

  if (input.action === "realtime") {
    nextSetting = { mode: "realtime" };
  } else if (input.action === "freeze") {
    const parsedDate = parseIsoTimestampWithTimezone(input.frozenAt);
    if (!parsedDate) {
      throw new Error("Unexpected invalid timestamp after schema validation.");
    }
    nextSetting = {
      mode: "frozen",
      frozenAt: parsedDate.toISOString(),
    };
  } else {
    const existingRow = await db.appSetting.findUnique({
      where: { key: DEMO_CLOCK_SETTING_KEY },
      select: { value: true },
    });
    const current = parseDemoClockSetting(existingRow?.value);
    const baseTime =
      current.mode === "frozen" && current.frozenAt
        ? new Date(current.frozenAt)
        : nowFn();
    const deltaMs = input.amount * UNIT_MULTIPLIERS_SECONDS[input.unit] * 1000;
    const nextDate = new Date(baseTime.getTime() + deltaMs);
    nextSetting = {
      mode: "frozen",
      frozenAt: nextDate.toISOString(),
    };
  }

  const serialized = JSON.stringify(nextSetting);
  await db.appSetting.upsert({
    where: { key: DEMO_CLOCK_SETTING_KEY },
    create: {
      key: DEMO_CLOCK_SETTING_KEY,
      value: serialized,
    },
    update: {
      value: serialized,
    },
  });

  if (nextSetting.mode === "frozen" && nextSetting.frozenAt) {
    return {
      enabled: true,
      mode: "frozen",
      frozenAt: nextSetting.frozenAt,
      now: nextSetting.frozenAt,
    };
  }

  return {
    enabled: true,
    mode: "realtime",
    frozenAt: null,
    now: nowFn().toISOString(),
  };
}

export interface DemoClockHandlerDeps {
  getDb?: () => PrismaClient;
  nowFn?: () => Date;
  demoModeCheck?: () => boolean;
}

/**
 * Builds GET and POST handlers for /api/demo/clock.
 * Enforces the DEMO_MODE gate BEFORE authentication so disabled deployments
 * return 404 even to unauthenticated callers.
 */
export function createDemoClockHandlers(deps: DemoClockHandlerDeps = {}) {
  const getDb = deps.getDb ?? getPrisma;
  const nowFn = deps.nowFn ?? (() => new Date());
  const isEnabled = deps.demoModeCheck ?? isDemoModeEnabled;

  async function GET(request: Request): Promise<Response> {
    if (!isEnabled()) {
      return toErrorResponse(notFoundError("Not found."));
    }

    const db = getDb();
    const guarded = withAuth(
      async () => {
        const clock = await getDemoClockState(db, nowFn);
        return Response.json(clock, { status: 200 });
      },
      { roles: DEMO_CLOCK_ALLOWED_ROLES, db },
    );

    return guarded(request);
  }

  async function POST(request: Request): Promise<Response> {
    if (!isEnabled()) {
      return toErrorResponse(notFoundError("Not found."));
    }

    const db = getDb();
    const guarded = withAuth(
      async (req) => {
        const body = await parseJsonBody(req, updateDemoClockSchema);
        const clock = await updateDemoClockState(db, body, nowFn);
        return Response.json(clock, { status: 200 });
      },
      { roles: DEMO_CLOCK_ALLOWED_ROLES, db },
    );

    return guarded(request);
  }

  return { GET, POST };
}
