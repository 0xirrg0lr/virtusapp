import { hasPermission } from "@/lib/rbac";
import { created, parseBody, route } from "@/server/http";
import { createCustomer, listCustomers } from "@/server/services/customers";
import { customerCreateSchema } from "@/shared/schemas";

// Products & licenses come from Service Numbers, so they are only listed for people who may see those.
export const GET = route("customers:read", async ({ user }) => ({
  items: await listCustomers(hasPermission(user.permissions, "services:read")),
}));

export const POST = route("customers:write", async ({ req, user }) => {
  const input = await parseBody(req, customerCreateSchema);
  return created({ item: await createCustomer(input, user.id) });
});
