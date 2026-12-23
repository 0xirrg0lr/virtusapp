import { created, parseBody, route } from "@/server/http";
import { createJobTitle, ensureDefaultJobTitles, listJobTitles } from "@/server/services/jobTitles";
import { jobTitleSchema } from "@/shared/schemas";

export const GET = route("users:read", async () => {
  await ensureDefaultJobTitles();
  return { items: await listJobTitles() };
});

export const POST = route("users:manage", async ({ req }) => {
  const input = await parseBody(req, jobTitleSchema, "Invalid job title");
  return created({ item: await createJobTitle(input) });
});
