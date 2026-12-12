import { createPrismaClient } from "../src/server/db";
import { guardDevResetEnvironment } from "../src/server/seed-guard";
import { seedStageA } from "../src/server/seed-stage-a";

async function main() {
  const verified = guardDevResetEnvironment(process.argv.slice(2));
  const prisma = createPrismaClient(verified.databaseUrl);

  try {
    await prisma.$transaction(async (tx) => {
      // Truncate only application tables; _prisma_migrations is intentionally preserved.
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
      await tx.$executeRawUnsafe(
        `ALTER SEQUENCE IF EXISTS "RequestEvent_id_seq" RESTART WITH 1;`,
      );
    });

    const summary = await seedStageA(prisma, {
      defaultPhoneRegion: verified.defaultPhoneRegion,
    });

    console.log(
      `Development database reset and Stage A seed completed (target hash ${verified.targetEndpointHash}): ` +
        `users=${summary.usersCreated}, customers=${summary.customersCreated}, ` +
        `locations=${summary.locationsCreated}, contacts=${summary.contactsCreated}, ` +
        `demo_clock=frozen@${summary.demoClockFrozenAt}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Database reset failed.");
  process.exit(1);
});
