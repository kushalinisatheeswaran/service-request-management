import { createPrismaClient } from "../src/server/db";
import { guardDevSeedEnvironment } from "../src/server/seed-guard";
import { seedStageA } from "../src/server/seed-stage-a";
import { seedStageB } from "../src/server/seed-stage-b";

async function main() {
  const verified = guardDevSeedEnvironment();
  const prisma = createPrismaClient(verified.databaseUrl);

  try {
    const stageA = await seedStageA(prisma, {
      defaultPhoneRegion: verified.defaultPhoneRegion,
    });
    const stageB = await seedStageB(prisma, {
      assertExpectedReferences: false,
    });

    console.log(
      `Stage A seed completed (target hash ${verified.targetEndpointHash}): ` +
        `users=${stageA.usersCreated} created/${stageA.usersExisting} existing, ` +
        `customers=${stageA.customersCreated} created/${stageA.customersExisting} existing, ` +
        `locations=${stageA.locationsCreated} created/${stageA.locationsExisting} existing, ` +
        `contacts=${stageA.contactsCreated} created/${stageA.contactsExisting} existing.`,
    );
    console.log(
      `Stage B seed completed: ` +
        `requests=${stageB.requestsCreated} created/${stageB.requestsExisting} existing, ` +
        `stepsApplied=${stageB.stepsApplied}, ` +
        `replayVerified=${stageB.replayVerified} (${stageB.replayReference}), ` +
        `demo_clock=frozen@${stageB.demoClockFrozenAt}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Database seed failed.");
  process.exit(1);
});
