import { idParam, notFound, route } from "@/server/http";
import { productLogo } from "@/server/services/products";
import { parseDataUrl } from "@/server/pdf/images";

/** The product's logo picture (normalized fixed 600 × 240 PNG/JPEG). */
export const GET = route("products:read", async ({ params }) => {
  const logo = await productLogo(idParam(params));
  const picture = logo ? parseDataUrl(logo) : null;
  if (!picture) throw notFound("This product has no logo yet");
  return new Response(new Uint8Array(picture.bytes), {
    headers: {
      "Content-Type": picture.mime,
      "Content-Length": String(picture.bytes.length),
      "Cache-Control": "private, no-cache",
    },
  });
});
