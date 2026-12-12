import "dotenv/config";
import { assertDestructiveDbAllowed } from "../src/server/destructive-guard";
import { createPrismaClient } from "../src/server/db";

async function main() {
  assertDestructiveDbAllowed("db:reset");

  const prisma = createPrismaClient();
  try {
    await prisma.$transaction(async (tx) => {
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

    console.log("Database reset completed (tables truncated and sequences restarted).");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Database reset failed.");
  process.exit(1);
});
