import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

const PRESERVED_CALLER_FLAGS = new Set(["ALLOW_DESTRUCTIVE_DB"]);

const testEnvPath = path.resolve(process.cwd(), ".env.test");
if (!fs.existsSync(testEnvPath)) {
  throw new Error(
    "Missing .env.test file. Integration tests require .env.test configured with the Neon testing branch.",
  );
}

const devEnvPath = path.resolve(process.cwd(), ".env");
const testVars = dotenv.parse(fs.readFileSync(testEnvPath, "utf8"));

// Remove any .env-only keys that may have been loaded earlier unless explicitly preserved.
if (fs.existsSync(devEnvPath)) {
  const devVars = dotenv.parse(fs.readFileSync(devEnvPath, "utf8"));
  for (const key of Object.keys(devVars)) {
    if (!(key in testVars) && !PRESERVED_CALLER_FLAGS.has(key)) {
      delete process.env[key];
    }
  }
}

for (const [key, value] of Object.entries(testVars)) {
  if (PRESERVED_CALLER_FLAGS.has(key) && process.env[key] !== undefined) {
    continue;
  }
  process.env[key] = value;
}

// Integration tests target .env.test exclusively; establish DB_ENV="test" when .env.test omits it
// so .env's DB_ENV="development" never blocks or leaks into the integration project.
process.env.DB_ENV = testVars.DB_ENV?.trim() || "test";
