// How a service_numbers row is presented by the API (used by the service list and by the
// Corrective / Preventive records that show their Service Number).
import type { serviceNumbers } from "@/db";
import { LICENSE_TYPES, type LicenseType } from "@/shared/constants";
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
    licenseQty: row.licenseQty ?? 0,
    licenseType: licenseTypeOf(row.licenseType),
    licensePriceIdr: row.licensePriceIdr ?? 0,
  };
}

/** A stored License Type, or null when none (or one this version doesn't know). */
export function licenseTypeOf(value: string | null | undefined): LicenseType | null {
  return (LICENSE_TYPES as readonly string[]).includes(value ?? "") ? (value as LicenseType) : null;
}
