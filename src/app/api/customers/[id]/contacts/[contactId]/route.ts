import { badRequest, idParam, parseBody, route } from "@/server/http";
import { deleteCustomerContact, updateCustomerContact } from "@/server/services/customers";
import { customerContactSchema } from "@/shared/schemas";

const contactIdParam = (params: Record<string, string>) => {
  const id = Number(params.contactId);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid contact ID");
  return id;
};

export const PATCH = route("customers:write", async ({ req, params }) => {
  const input = await parseBody(req, customerContactSchema.partial(), "Invalid contact update");
  return { item: await updateCustomerContact(idParam(params), contactIdParam(params), input) };
});

export const DELETE = route("customers:write", async ({ params }) => {
  return { item: await deleteCustomerContact(idParam(params), contactIdParam(params)) };
});
