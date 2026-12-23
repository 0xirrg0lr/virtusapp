import { idParam, parseBody, route } from "@/server/http";
import { deleteJobTitle, updateJobTitle } from "@/server/services/jobTitles";
import { jobTitleSchema } from "@/shared/schemas";

export const PATCH = route("users:manage", async ({ req, params }) => {
  const input = await parseBody(req, jobTitleSchema.partial(), "Invalid job title update");
  return { item: await updateJobTitle(idParam(params), input) };
});

export const DELETE = route("users:manage", async ({ params }) => {
  await deleteJobTitle(idParam(params));
  return { ok: true };
});
