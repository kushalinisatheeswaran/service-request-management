import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/server/db";
import { assertDestructiveDbAllowed } from "@/server/destructive-guard";

let testPrisma: PrismaClient | null = null;
let safetyVerified = false;

function readEnvFile(fileName: string): Record<string, string> {
  const fullPath = path.resolve(process.cwd(), fileName);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Required environment file "${fileName}" was not found.`);
  }
  return dotenv.parse(fs.readFileSync(fullPath, "utf8"));
}

function hashEndpoint(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  const endpointIdentity = `${parsed.hostname.toLowerCase()}${parsed.pathname}`;
  return crypto
    .createHash("sha256")
    .update(endpointIdentity)
    .digest("hex")
    .slice(0, 12);
}

function hashRawValue(rawUrl: string): string {
  return crypto.createHash("sha256").update(rawUrl).digest("hex").slice(0, 12);
}

export function assertTestDatabaseSafety(): {
  devEndpointHash: string;
  testEndpointHash: string;
} {
  if (process.env.DB_ENV !== "test") {
    throw new Error(
      'Refusing to run integration tests: DB_ENV must be set to "test".',
    );
  }

  assertDestructiveDbAllowed("integration tests");

  const testEnv = readEnvFile(".env.test");
  const devEnv = readEnvFile(".env");

  const testFileUrl = testEnv.DATABASE_URL?.trim();
  const activeUrl = process.env.DATABASE_URL?.trim();
  const devFileUrl = devEnv.DATABASE_URL?.trim();

  if (!testFileUrl || !activeUrl) {
    throw new Error(
      "Refusing to run integration tests: .env.test DATABASE_URL is not configured.",
    );
  }

  if (!devFileUrl) {
    throw new Error(
      "Refusing to run integration tests: .env DATABASE_URL is missing, so endpoint separation cannot be verified.",
    );
  }

  if (hashRawValue(activeUrl) !== hashRawValue(testFileUrl)) {
    throw new Error(
      "Refusing to run integration tests: active DATABASE_URL does not match .env.test.",
    );
  }

  const devEndpointHash = hashEndpoint(devFileUrl);
  const testEndpointHash = hashEndpoint(testFileUrl);

  if (
    devEndpointHash === testEndpointHash ||
    hashRawValue(devFileUrl) === hashRawValue(testFileUrl)
  ) {
    throw new Error(
      `Refusing to run integration tests: testing database endpoint hash (${testEndpointHash}) matches development database endpoint hash (${devEndpointHash}).`,
    );
  }

  const testDirect = testEnv.DIRECT_URL?.trim();
  const devDirect = devEnv.DIRECT_URL?.trim();
  if (testDirect && devDirect) {
    const devDirectHash = hashEndpoint(devDirect);
    const testDirectHash = hashEndpoint(testDirect);
    if (devDirectHash === testDirectHash) {
      throw new Error(
        `Refusing to run integration tests: testing DIRECT_URL endpoint hash (${testDirectHash}) matches development DIRECT_URL endpoint hash (${devDirectHash}).`,
      );
    }
  }

  safetyVerified = true;
  return { devEndpointHash, testEndpointHash };
}

export function getTestPrisma(): PrismaClient {
  if (!safetyVerified) {
    assertTestDatabaseSafety();
  }
  if (!testPrisma) {
    const testUrl = process.env.DATABASE_URL?.trim();
    if (!testUrl) {
      throw new Error("Test DATABASE_URL is not set.");
    }
    testPrisma = createPrismaClient(testUrl);
  }
  return testPrisma;
}

export async function disconnectTestPrisma(): Promise<void> {
  if (testPrisma) {
    await testPrisma.$disconnect();
    testPrisma = null;
  }
}
