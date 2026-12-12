import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/server/db";
import { assertDestructiveDbAllowed } from "@/server/destructive-guard";

let testPrisma: PrismaClient | null = null;

function readDevDatabaseUrl(): string | undefined {
  const devEnvPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(devEnvPath)) return undefined;
  const parsed = dotenv.parse(fs.readFileSync(devEnvPath, "utf8"));
  return parsed.DATABASE_URL?.trim();
}

export function getTestPrisma(): PrismaClient {
  if (!testPrisma) {
    const testUrl = process.env.DATABASE_URL?.trim();
    if (!testUrl) {
      throw new Error(
        "Test DATABASE_URL is not set. Configure .env.test with your Neon test branch.",
      );
    }
    const devUrl = readDevDatabaseUrl();
    if (devUrl && devUrl === testUrl) {
      throw new Error(
        "Refusing to run test DB client: .env.test DATABASE_URL matches .env DATABASE_URL.",
      );
    }
    testPrisma = createPrismaClient(testUrl);
  }
  return testPrisma;
}

export async function resetTestDatabase(db: PrismaClient = getTestPrisma()): Promise<void> {
  assertDestructiveDbAllowed("resetTestDatabase");

  const devUrl = readDevDatabaseUrl();
  const currentUrl = process.env.DATABASE_URL?.trim();
  if (devUrl && currentUrl && devUrl === currentUrl) {
    throw new Error(
      "Refusing to truncate database: test DATABASE_URL matches development .env DATABASE_URL.",
    );
  }

  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`
      TRUNCATE TABLE
        "RequestEvent",
        "Request",
        "Contact",
        "ServiceLocation",
        "Customer",
        "User",
        "AppSetting"
      RESTART IDENTITY CASCADE;
    `);
    await tx.$executeRawUnsafe(
      `ALTER SEQUENCE IF EXISTS customer_reference_seq RESTART WITH 1;`,
    );
    await tx.$executeRawUnsafe(
      `ALTER SEQUENCE IF EXISTS request_reference_seq RESTART WITH 1;`,
    );
  });
}

export async function disconnectTestPrisma(): Promise<void> {
  if (testPrisma) {
    await testPrisma.$disconnect();
    testPrisma = null;
  }
}
