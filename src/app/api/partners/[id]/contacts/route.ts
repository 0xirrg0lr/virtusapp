import { created, idParam, parseBody, route } from "@/server/http";
import { addPartnerContact } from "@/server/services/customers";
import { partnerContactSchema } from "@/shared/schemas";

export const POST = route("customers:write", async ({ req, params }) => {
  const input = await parseBody(req, partnerContactSchema, "Invalid contact details");
  return created({ item: await addPartnerContact(idParam(params), input) });
});
