// How a service_numbers row is presented by the API (used by the service list and by the
// Corrective / Preventive records that show their Service Number).
import type { serviceNumbers } from "@/db";
import { normalizeServiceTypes, serviceStatusOf } from "@/shared/serviceRules";

export type ServiceRow = typeof serviceNumbers.$inferSelect;

/**
 * Types are never null, the status is worked out right now (Closed when Recog, else from the End Date),
 * breakdown fields read as numbers.
 */
export function presentService<T extends ServiceRow>(row: T) {
  return {
    ...row,
    serviceTypes: normalizeServiceTypes(row.serviceTypes),
    status: serviceStatusOf(row),
    installPriceIdr: row.installPriceIdr ?? 0,
    pmPriceIdr: row.pmPriceIdr ?? 0,
    pmCount: row.pmCount ?? 0,
    cmPriceIdr: row.cmPriceIdr ?? 0,
    cmCount: row.cmCount ?? 0,
  };
}
