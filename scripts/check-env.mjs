import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const envFileArg = args.find((a) => a.startsWith("--env-file="));
const envFileName = envFileArg
  ? envFileArg.split("=")[1]
  : args.includes("--test")
    ? ".env.test"
    : ".env";

const envPath = path.resolve(process.cwd(), envFileName);
const fileVars = {};

if (fs.existsSync(envPath)) {
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let val = trimmed.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    fileVars[key] = val;
  }
}

const isSet = (key) => {
  const val = process.env[key] ?? fileVars[key];
  return typeof val === "string" && val.trim().length > 0;
};

const checks = [
  { key: "DATABASE_URL", required: true, note: "Primary PostgreSQL URL" },
  {
    key: "DIRECT_URL",
    required: false,
    note: "Optional direct URL (falls back to DATABASE_URL)",
  },
  { key: "AUTH_SECRET", required: true, note: "Session JWT signing secret" },
  { key: "DEMO_MODE", required: false, note: "Demo clock toggle (true/false)" },
  {
    key: "DEFAULT_PHONE_REGION",
    required: false,
    note: "Default phone region (defaults to US)",
  },
  {
    key: "ALLOW_DESTRUCTIVE_DB",
    required: false,
    note: "Guard for destructive DB scripts",
  },
];

console.log(`Environment check (${envFileName}: ${fs.existsSync(envPath) ? "FOUND" : "NOT_FOUND"})`);
let missingRequired = false;

for (const item of checks) {
  const present = isSet(item.key);
  if (item.required && !present) {
    missingRequired = true;
  }
  const tag = present ? "SET" : "NOT_SET";
  const reqLabel = item.required ? "required" : "optional";
  console.log(`- ${item.key}: ${tag} (${reqLabel} - ${item.note})`);
}

if (missingRequired) {
  process.exitCode = 1;
}
