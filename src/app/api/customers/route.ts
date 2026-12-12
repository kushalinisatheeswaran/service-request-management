import { withAuth } from "@/server/auth";
import { createAppClock } from "@/server/clock";
import { getPrisma } from "@/server/db";
import {
  createCustomer,
  createCustomerSchema,
  listCustomers,
  listCustomersQuerySchema,
} from "@/server/services/customer.service";
import { parseJsonBody, parseSearchParams } from "@/server/validation";

export const GET = withAuth(
  async (request) => {
    const query = parseSearchParams(
      new URL(request.url),
      listCustomersQuerySchema,
    );
    const result = await listCustomers(getPrisma(), query);
    return Response.json(result, { status: 200 });
  },
  { roles: ["INTAKE", "COORDINATOR"] },
);

export const POST = withAuth(
  async (request) => {
    const body = await parseJsonBody(request, createCustomerSchema);
    const db = getPrisma();
    const customer = await createCustomer(db, createAppClock(db), body);
    return Response.json({ customer }, { status: 201 });
  },
  { roles: ["INTAKE"] },
);
