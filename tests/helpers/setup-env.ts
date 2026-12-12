import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

const testEnvPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(testEnvPath)) {
  dotenv.config({ path: testEnvPath, override: true });
}
