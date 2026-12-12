import type { PrismaClient } from "@/generated/prisma/client";

export const DEMO_CLOCK_SETTING_KEY = "demo_clock";

export interface DemoClockSetting {
  mode: "realtime" | "frozen";
  frozenAt?: string;
}

export interface Clock {
  now(): Promise<Date>;
}

export class SystemClock implements Clock {
  async now(): Promise<Date> {
    return new Date();
  }
}

export class FixedClock implements Clock {
  private currentMs: number;

  constructor(initial: Date | string) {
    const parsed = typeof initial === "string" ? new Date(initial) : initial;
    if (Number.isNaN(parsed.getTime())) {
      throw new Error("Invalid initial timestamp for FixedClock");
    }
    this.currentMs = parsed.getTime();
  }

  async now(): Promise<Date> {
    return new Date(this.currentMs);
  }

  set(next: Date | string): void {
    const parsed = typeof next === "string" ? new Date(next) : next;
    if (Number.isNaN(parsed.getTime())) {
      throw new Error("Invalid timestamp for FixedClock.set");
    }
    this.currentMs = parsed.getTime();
  }

  advanceMs(ms: number): void {
    this.currentMs += ms;
  }
}

export function parseDemoClockSetting(raw: string | null | undefined): DemoClockSetting {
  if (!raw) {
    return { mode: "realtime" };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<DemoClockSetting>;
    if (parsed.mode === "frozen" && typeof parsed.frozenAt === "string") {
      const date = new Date(parsed.frozenAt);
      if (!Number.isNaN(date.getTime())) {
        return { mode: "frozen", frozenAt: date.toISOString() };
      }
    }
  } catch {
    // Fall back to realtime if setting is malformed
  }
  return { mode: "realtime" };
}

export class DbDemoClock implements Clock {
  constructor(private readonly prisma: PrismaClient) {}

  async now(): Promise<Date> {
    const setting = await this.prisma.appSetting.findUnique({
      where: { key: DEMO_CLOCK_SETTING_KEY },
      select: { value: true },
    });
    const parsed = parseDemoClockSetting(setting?.value);
    if (parsed.mode === "frozen" && parsed.frozenAt) {
      return new Date(parsed.frozenAt);
    }
    return new Date();
  }
}

export function isDemoModeEnabled(): boolean {
  return process.env.DEMO_MODE === "true";
}

export function createAppClock(prisma: PrismaClient): Clock {
  if (isDemoModeEnabled()) {
    return new DbDemoClock(prisma);
  }
  return new SystemClock();
}
