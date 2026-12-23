import { idParam, route } from "@/server/http";
import { getServiceLinkedRecords } from "@/server/services/serviceNumbers";

export const GET = route("services:read", async ({ params }) => getServiceLinkedRecords(idParam(params)));
