import { withAuth } from "@/server/auth";
import { getPrisma } from "@/server/db";
import {
  createCustomerLocation,
  createLocationSchema,
  listCustomerLocations,
} from "@/server/services/customer.service";
import { parseJsonBody } from "@/server/validation";

export const GET = withAuth<{ id: string }>(
  async (_request, { params }) => {
    const result = await listCustomerLocations(getPrisma(), params.id);
    return Response.json(result, { status: 200 });
  },
  { roles: ["INTAKE", "COORDINATOR"] },
);

export const POST = withAuth<{ id: string }>(
  async (request, { params }) => {
    const body = await parseJsonBody(request, createLocationSchema);
    const location = await createCustomerLocation(getPrisma(), params.id, body);
    return Response.json({ location }, { status: 201 });
  },
  { roles: ["INTAKE"] },
);
