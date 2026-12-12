import { withAuth } from "@/server/auth";
import { getPrisma } from "@/server/db";
import {
  deleteCustomer,
  getCustomerById,
  updateCustomer,
  updateCustomerSchema,
} from "@/server/services/customer.service";
import { parseJsonBody } from "@/server/validation";

export const GET = withAuth<{ id: string }>(
  async (_request, { params }) => {
    const customer = await getCustomerById(getPrisma(), params.id);
    return Response.json({ customer }, { status: 200 });
  },
  { roles: ["INTAKE", "COORDINATOR"] },
);

export const PATCH = withAuth<{ id: string }>(
  async (request, { params }) => {
    const body = await parseJsonBody(request, updateCustomerSchema);
    const customer = await updateCustomer(getPrisma(), params.id, body);
    return Response.json({ customer }, { status: 200 });
  },
  { roles: ["INTAKE"] },
);

export const DELETE = withAuth<{ id: string }>(
  async (_request, { params }) => {
    await deleteCustomer(getPrisma(), params.id);
    return Response.json({ deleted: false }, { status: 409 });
  },
  { roles: ["INTAKE"] },
);
