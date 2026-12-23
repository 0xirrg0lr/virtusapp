import { created, idParam, parseBody, route } from "@/server/http";
import { addCustomerContact } from "@/server/services/customers";
import { customerContactSchema } from "@/shared/schemas";

export const POST = route("customers:write", async ({ req, params }) => {
  const input = await parseBody(req, customerContactSchema, "Invalid contact details");
  return created({ item: await addCustomerContact(idParam(params), input) });
});
