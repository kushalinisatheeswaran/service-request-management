import { createPrismaClient } from "../src/server/db";
import { guardDevSeedEnvironment } from "../src/server/seed-guard";
import { seedStageA } from "../src/server/seed-stage-a";

async function main() {
  const verified = guardDevSeedEnvironment();
  const prisma = createPrismaClient(verified.databaseUrl);

  try {
    const summary = await seedStageA(prisma, {
      defaultPhoneRegion: verified.defaultPhoneRegion,
    });

    console.log(
      `Stage A seed completed (target hash ${verified.targetEndpointHash}): ` +
        `users=${summary.usersCreated} created/${summary.usersExisting} existing, ` +
        `customers=${summary.customersCreated} created/${summary.customersExisting} existing, ` +
        `locations=${summary.locationsCreated} created/${summary.locationsExisting} existing, ` +
        `contacts=${summary.contactsCreated} created/${summary.contactsExisting} existing, ` +
        `demo_clock=frozen@${summary.demoClockFrozenAt}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Database seed failed.");
  process.exit(1);
});
