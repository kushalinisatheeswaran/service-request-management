import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";

export const listUsersQuerySchema = z
  .object({
    role: z.enum(["TECHNICIAN"], {
      message: "role is required and must be TECHNICIAN.",
    }),
  })
  .strict();

export interface TechnicianSummaryDto {
  id: string;
  name: string;
}

/**
 * Returns active technicians ordered deterministically by name then id,
 * exposing only public identifier and display name.
 */
export async function listActiveTechnicians(
  db: PrismaClient,
): Promise<{ items: TechnicianSummaryDto[] }> {
  const items = await db.user.findMany({
    where: {
      role: "TECHNICIAN",
      isActive: true,
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
    },
  });

  return { items };
}
