import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

export interface GuardResult {
  targetEndpointHash: string;
  devEndpointHash: string;
  testEndpointHash: string | null;
}

export interface SeedGuardInput {
  dbEnv?: string;
  devDbEnv?: string;
  nodeEnv?: string;
  demoMode?: string;
  databaseUrl?: string;
  directUrl?: string;
  devDatabaseUrl?: string;
  devDirectUrl?: string;
  testDatabaseUrl?: string;
  testDirectUrl?: string;
}

export interface ResetGuardInput extends SeedGuardInput {
  allowDestructiveDb?: string;
  argv: readonly string[];
}

export interface VerifiedDevEnvironment extends GuardResult {
  databaseUrl: string;
  defaultPhoneRegion: string;
}

export function hashDatabaseEndpoint(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  const port = parsed.port || "5432";
  const endpointIdentity = `${parsed.hostname.toLowerCase()}:${port}${parsed.pathname}`;
  return crypto
    .createHash("sha256")
    .update(endpointIdentity)
    .digest("hex")
    .slice(0, 12);
}

export function hashRawConnectionString(rawUrl: string): string {
  return crypto.createHash("sha256").update(rawUrl).digest("hex").slice(0, 12);
}

function safeEndpointAndRawHashes(
  actionLabel: string,
  rawUrl: string,
  sourceLabel: string,
): { endpointHash: string; rawHash: string } {
  try {
    return {
      endpointHash: hashDatabaseEndpoint(rawUrl),
      rawHash: hashRawConnectionString(rawUrl),
    };
  } catch {
    throw new Error(
      `Refusing to run ${actionLabel}: ${sourceLabel} is not a valid URL.`,
    );
  }
}

function assertMatchesDevEndpoint(
  actionLabel: string,
  activeUrl: string,
  devUrl: string,
  urlLabel: string,
): { targetEndpointHash: string; devEndpointHash: string } {
  const activeHashes = safeEndpointAndRawHashes(
    actionLabel,
    activeUrl,
    `active ${urlLabel}`,
  );
  const devHashes = safeEndpointAndRawHashes(
    actionLabel,
    devUrl,
    `.env ${urlLabel}`,
  );

  if (
    activeHashes.endpointHash !== devHashes.endpointHash ||
    activeHashes.rawHash !== devHashes.rawHash
  ) {
    throw new Error(
      `Refusing to run ${actionLabel}: active ${urlLabel} (${activeHashes.endpointHash}/${activeHashes.rawHash}) does not match development .env ${urlLabel} (${devHashes.endpointHash}/${devHashes.rawHash}).`,
    );
  }

  return {
    targetEndpointHash: activeHashes.endpointHash,
    devEndpointHash: devHashes.endpointHash,
  };
}

function assertNotTestEndpoint(
  actionLabel: string,
  targetUrl: string,
  testUrl: string | undefined,
  urlLabel: string,
  testLabel: string,
): string | null {
  const targetHashes = safeEndpointAndRawHashes(
    actionLabel,
    targetUrl,
    `active ${urlLabel}`,
  );

  const trimmedTestUrl = testUrl?.trim();
  if (!trimmedTestUrl) {
    return null;
  }

  const testHashes = safeEndpointAndRawHashes(
    actionLabel,
    trimmedTestUrl,
    `.env.test ${testLabel}`,
  );

  if (
    targetHashes.endpointHash === testHashes.endpointHash ||
    targetHashes.rawHash === testHashes.rawHash
  ) {
    throw new Error(
      `Refusing to run ${actionLabel}: active ${urlLabel} endpoint hash (${targetHashes.endpointHash}) matches .env.test ${testLabel} endpoint hash (${testHashes.endpointHash}).`,
    );
  }

  return testHashes.endpointHash;
}

function normalizeFlag(value: string | undefined): string {
  return value?.trim().toLowerCase() ?? "";
}

function assertSharedDevGuardRules(
  actionLabel: string,
  input: SeedGuardInput,
): GuardResult {
  if (input.devDbEnv !== undefined) {
    const normalizedDevDbEnv = normalizeFlag(input.devDbEnv);
    if (normalizedDevDbEnv === "test") {
      throw new Error(
        `Refusing to run ${actionLabel}: development .env DB_ENV is set to "test".`,
      );
    }
    if (normalizedDevDbEnv !== "development") {
      throw new Error(
        `Refusing to run ${actionLabel}: development .env DB_ENV must be set to "development".`,
      );
    }
  }

  const normalizedDbEnv = normalizeFlag(input.dbEnv);
  if (normalizedDbEnv === "test") {
    throw new Error(
      `Refusing to run ${actionLabel}: DB_ENV is set to "test".`,
    );
  }
  if (normalizedDbEnv !== "development") {
    throw new Error(
      `Refusing to run ${actionLabel}: DB_ENV must be set to "development".`,
    );
  }

  const normalizedNodeEnv = normalizeFlag(input.nodeEnv);
  if (normalizedNodeEnv === "production") {
    throw new Error(
      `Refusing to run ${actionLabel}: NODE_ENV is set to "production".`,
    );
  }

  const normalizedDemoMode = normalizeFlag(input.demoMode);
  if (normalizedDemoMode !== "true") {
    throw new Error(
      `Refusing to run ${actionLabel}: DEMO_MODE must be set to "true".`,
    );
  }

  const targetUrl = input.databaseUrl?.trim();
  if (!targetUrl) {
    throw new Error(
      `Refusing to run ${actionLabel}: active DATABASE_URL is not configured.`,
    );
  }

  const devDatabaseUrl = input.devDatabaseUrl?.trim();
  if (!devDatabaseUrl) {
    throw new Error(
      `Refusing to run ${actionLabel}: development .env DATABASE_URL is not configured.`,
    );
  }

  const devMatch = assertMatchesDevEndpoint(
    actionLabel,
    targetUrl,
    devDatabaseUrl,
    "DATABASE_URL",
  );

  const testEndpointHash = assertNotTestEndpoint(
    actionLabel,
    targetUrl,
    input.testDatabaseUrl,
    "DATABASE_URL",
    "DATABASE_URL",
  );
  if (input.testDirectUrl?.trim()) {
    assertNotTestEndpoint(
      actionLabel,
      targetUrl,
      input.testDirectUrl,
      "DATABASE_URL",
      "DIRECT_URL",
    );
  }

  const activeDirectUrl = input.directUrl?.trim();
  const devDirectUrl = input.devDirectUrl?.trim();
  if (activeDirectUrl || devDirectUrl) {
    if (!activeDirectUrl) {
      throw new Error(
        `Refusing to run ${actionLabel}: .env DIRECT_URL is configured but active DIRECT_URL is missing.`,
      );
    }
    if (!devDirectUrl) {
      throw new Error(
        `Refusing to run ${actionLabel}: active DIRECT_URL is set but development .env DIRECT_URL is not configured.`,
      );
    }

    assertMatchesDevEndpoint(
      actionLabel,
      activeDirectUrl,
      devDirectUrl,
      "DIRECT_URL",
    );

    assertNotTestEndpoint(
      actionLabel,
      activeDirectUrl,
      input.testDirectUrl,
      "DIRECT_URL",
      "DIRECT_URL",
    );
    assertNotTestEndpoint(
      actionLabel,
      activeDirectUrl,
      input.testDatabaseUrl,
      "DIRECT_URL",
      "DATABASE_URL",
    );
  }

  return {
    targetEndpointHash: devMatch.targetEndpointHash,
    devEndpointHash: devMatch.devEndpointHash,
    testEndpointHash,
  };
}

/**
 * Pure seed safety guard executed before any database client is created.
 */
export function assertSeedDatabaseSafety(input: SeedGuardInput): GuardResult {
  return assertSharedDevGuardRules("db:seed", input);
}

/**
 * Pure reset safety guard executed before any database truncation or seed.
 */
export function assertResetDatabaseSafety(
  input: ResetGuardInput,
): GuardResult {
  const shared = assertSharedDevGuardRules("db:reset", input);

  if (input.allowDestructiveDb !== "true") {
    throw new Error(
      'Refusing to run db:reset: ALLOW_DESTRUCTIVE_DB must be set to "true".',
    );
  }

  if (!input.argv.includes("--confirm-dev-reset")) {
    throw new Error(
      "Refusing to run db:reset: explicit --confirm-dev-reset flag is required.",
    );
  }

  return shared;
}

function readOptionalEnvFile(fullPath: string): Record<string, string> | null {
  if (!fs.existsSync(fullPath)) {
    return null;
  }
  return dotenv.parse(fs.readFileSync(fullPath, "utf8"));
}

export interface LoadedDevEnvFiles {
  effectiveEnv: Record<string, string | undefined>;
  devEnv: Record<string, string>;
  testEnv: Record<string, string> | null;
}

/**
 * Deliberately reads .env (required) and .env.test (if present) without
 * mutating process.env or overwriting shell-provided values.
 */
export function loadDevEnvFiles(
  cwd: string = process.cwd(),
  processEnv: Record<string, string | undefined> = process.env,
): LoadedDevEnvFiles {
  const devEnvPath = path.resolve(cwd, ".env");
  const devEnv = readOptionalEnvFile(devEnvPath);
  if (!devEnv) {
    throw new Error(
      "Refusing to run development database command: .env file was not found.",
    );
  }

  const testEnvPath = path.resolve(cwd, ".env.test");
  const testEnv = readOptionalEnvFile(testEnvPath);

  const effectiveEnv: Record<string, string | undefined> = { ...devEnv };
  for (const [key, value] of Object.entries(processEnv)) {
    if (value !== undefined) {
      effectiveEnv[key] = value;
    }
  }

  return { effectiveEnv, devEnv, testEnv };
}

function toSeedGuardInput(loaded: LoadedDevEnvFiles): SeedGuardInput {
  const normalizedEffectiveNodeEnv = normalizeFlag(
    loaded.effectiveEnv.NODE_ENV,
  );
  const normalizedDevNodeEnv = normalizeFlag(loaded.devEnv.NODE_ENV);

  return {
    dbEnv: loaded.effectiveEnv.DB_ENV,
    devDbEnv: loaded.devEnv.DB_ENV ?? "",
    nodeEnv:
      normalizedEffectiveNodeEnv === "production" ||
      normalizedDevNodeEnv === "production"
        ? "production"
        : loaded.effectiveEnv.NODE_ENV,
    demoMode: loaded.effectiveEnv.DEMO_MODE,
    databaseUrl: loaded.effectiveEnv.DATABASE_URL,
    directUrl: loaded.effectiveEnv.DIRECT_URL,
    devDatabaseUrl: loaded.devEnv.DATABASE_URL,
    devDirectUrl: loaded.devEnv.DIRECT_URL,
    testDatabaseUrl: loaded.testEnv?.DATABASE_URL,
    testDirectUrl: loaded.testEnv?.DIRECT_URL,
  };
}

export function guardDevSeedEnvironment(options?: {
  cwd?: string;
  processEnv?: Record<string, string | undefined>;
}): VerifiedDevEnvironment {
  const loaded = loadDevEnvFiles(options?.cwd, options?.processEnv);
  const input = toSeedGuardInput(loaded);
  const guardResult = assertSeedDatabaseSafety(input);

  return {
    ...guardResult,
    databaseUrl: input.databaseUrl!.trim(),
    defaultPhoneRegion:
      loaded.effectiveEnv.DEFAULT_PHONE_REGION?.trim() || "LK",
  };
}

export function guardDevResetEnvironment(
  argv: readonly string[],
  options?: {
    cwd?: string;
    processEnv?: Record<string, string | undefined>;
  },
): VerifiedDevEnvironment {
  const loaded = loadDevEnvFiles(options?.cwd, options?.processEnv);
  const baseInput = toSeedGuardInput(loaded);
  const guardResult = assertResetDatabaseSafety({
    ...baseInput,
    allowDestructiveDb: loaded.effectiveEnv.ALLOW_DESTRUCTIVE_DB,
    argv,
  });

  return {
    ...guardResult,
    databaseUrl: baseInput.databaseUrl!.trim(),
    defaultPhoneRegion:
      loaded.effectiveEnv.DEFAULT_PHONE_REGION?.trim() || "LK",
  };
}
