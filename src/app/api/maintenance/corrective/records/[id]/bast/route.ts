import { idParam, route } from "@/server/http";
import { markBast } from "@/server/services/maintenanceRecords";

/** General Info → BAST: OnGoing → BAST, once (the button is then blocked). */
export const POST = route("maintenance:write", async ({ params }) => ({ record: await markBast("corrective", idParam(params)) }));
