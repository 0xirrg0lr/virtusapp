import { idParam, notFound, route } from "@/server/http";
import { userAvatar } from "@/server/services/users";
import { parseDataUrl } from "@/server/pdf/images";

/** Any signed-in user may fetch a teammate's profile picture for avatar badges. */
export const GET = route(null, async ({ params }) => {
  const avatar = await userAvatar(idParam(params));
  const picture = avatar ? parseDataUrl(avatar) : null;
  if (!picture) throw notFound("This user has no profile picture yet");
  return new Response(new Uint8Array(picture.bytes), {
    headers: {
      "Content-Type": picture.mime,
      "Content-Length": String(picture.bytes.length),
      "Cache-Control": "private, no-cache",
    },
  });
});
