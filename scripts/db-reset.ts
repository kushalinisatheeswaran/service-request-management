import { createPrismaClient } from "../src/server/db";
import { guardDevResetEnvironment } from "../src/server/seed-guard";
import { seedStageA } from "../src/server/seed-stage-a";
import { seedStageB } from "../src/server/seed-stage-b";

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

    const stageA = await seedStageA(prisma, {
      defaultPhoneRegion: verified.defaultPhoneRegion,
    });
    const stageB = await seedStageB(prisma, {
      assertExpectedReferences: true,
    });

    console.log(
      `Development database reset completed (target hash ${verified.targetEndpointHash}): ` +
        `users=${stageA.usersCreated}, customers=${stageA.customersCreated}, ` +
        `locations=${stageA.locationsCreated}, contacts=${stageA.contactsCreated}, ` +
        `requests=${stageB.requestsCreated}, stepsApplied=${stageB.stepsApplied}, ` +
        `replayVerified=${stageB.replayVerified} (${stageB.replayReference}), ` +
        `demo_clock=frozen@${stageB.demoClockFrozenAt}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Database reset failed.");
  process.exit(1);
});
