import { idParam, notFound, route } from "@/server/http";
import { customerLogo } from "@/server/services/customers";
import { parseDataUrl } from "@/server/pdf/images";

/** The customer's logo picture (shown in the customer window; reports take it from the database). */
export const GET = route("customers:read", async ({ params }) => {
  const logo = await customerLogo(idParam(params));
  const picture = logo ? parseDataUrl(logo) : null;
  if (!picture) throw notFound("This customer has no logo yet");
  return new Response(new Uint8Array(picture.bytes), {
    headers: {
      "Content-Type": picture.mime,
      "Content-Length": String(picture.bytes.length),
      "Cache-Control": "private, no-cache",
    },
  });
});
