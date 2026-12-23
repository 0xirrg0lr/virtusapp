import { parseBody, route } from "@/server/http";
import { updateOwnProfile } from "@/server/services/users";
import { profileUpdateSchema } from "@/shared/schemas";

/** Any signed-in user may edit their own first / last name and profile picture. */
export const PATCH = route(null, async ({ req, user }) => {
  const input = await parseBody(req, profileUpdateSchema);
  const result = await updateOwnProfile(user.id, input);
  return { ok: true, ...result };
});
