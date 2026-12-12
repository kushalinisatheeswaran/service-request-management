import { withAuth } from "@/server/auth";
import { getPrisma } from "@/server/db";
import {
  createContactSchema,
  createLocationContact,
} from "@/server/services/customer.service";
import { parseJsonBody } from "@/server/validation";

export const POST = withAuth<{ id: string; locationId: string }>(
  async (request, { params }) => {
    const body = await parseJsonBody(request, createContactSchema);
    const contact = await createLocationContact(
      getPrisma(),
      params.id,
      params.locationId,
      body,
    );
    return Response.json({ contact }, { status: 201 });
  },
  { roles: ["INTAKE"] },
);
