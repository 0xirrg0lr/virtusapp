// Service-number rules shared by the UI and the server: the status that follows the End Date,
// how the Service Type choices are stored and described, the price breakdown, and when Preventive visits fall.
import {
  MAINTENANCE_TYPES,
  SERVICE_EXPIRING_MONTHS,
  SERVICE_TYPES,
  type ServiceStatus,
  type ServiceType,
} from "./constants";

/** `from` plus N calendar months (UTC); the day is clamped to the target month's last day: 31 Aug + 3 → 30 Nov. */
export function addMonthsUtc(from: Date | number, months: number): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** A service ending on or before this moment is "Expiring Soon" (or already expired). */
export function expiringHorizon(now: Date | number = Date.now()): Date {
  return addMonthsUtc(now, SERVICE_EXPIRING_MONTHS);
}

/**
 * Where the contract stands by its End Date:
 *  - Expired       once the End Date is reached
 *  - Expiring Soon when 3 months or less are left to the End Date
 *  - Active        otherwise (every new service starts here)
 */
export function serviceStatus(endDate: Date | string | number, now: Date | number = Date.now()): ServiceStatus {
  const end = new Date(endDate).getTime();
  const at = new Date(now).getTime();
  if (end <= at) return "Expired";
  return end <= expiringHorizon(at).getTime() ? "Expiring Soon" : "Active";
}

/**
 * A service's Status, never chosen by hand: Closed once it is Recog (revenue recognized), otherwise
 * the End Date decides (see serviceStatus).
 */
export function serviceStatusOf(
  s: { endDate: Date | string | number; recogStatus?: string | null },
  now: Date | number = Date.now()
): ServiceStatus {
  return s.recogStatus === "Recog" ? "Closed" : serviceStatus(s.endDate, now);
}

/** Known types only, no duplicates, always in the canonical order (also accepts a null column). */
export function normalizeServiceTypes(types: readonly string[] | null | undefined): ServiceType[] {
  const wanted = new Set(types ?? []);
  return SERVICE_TYPES.filter((t) => wanted.has(t));
}

/** The Service Type checkboxes as the form shows them: Maintenance is the parent of Preventive and Corrective. */
export interface ServiceTypeChoice {
  installation: boolean;
  maintenance: boolean;
  preventive: boolean;
  corrective: boolean;
}

export function choiceFromTypes(types: readonly string[] | null | undefined): ServiceTypeChoice {
  const t = normalizeServiceTypes(types);
  const preventive = t.includes("Preventive");
  const corrective = t.includes("Corrective");
  return { installation: t.includes("Installation"), maintenance: preventive || corrective, preventive, corrective };
}

/** What gets saved. Preventive / Corrective only count while Maintenance is ticked; "Maintenance" itself is never stored. */
export function typesFromChoice(c: ServiceTypeChoice): ServiceType[] {
  return normalizeServiceTypes([
    c.installation && "Installation",
    c.maintenance && c.preventive && "Preventive",
    c.maintenance && c.corrective && "Corrective",
  ].filter((t): t is string => Boolean(t)));
}

/** Why the current choice can't be saved, or null when it is fine. */
export function typeChoiceProblem(c: ServiceTypeChoice): string | null {
  if (!c.installation && !c.maintenance) return "Choose Installation, Maintenance, or both.";
  if (c.maintenance && !c.preventive && !c.corrective) return "Maintenance needs Preventive, Corrective, or both.";
  return null;
}

/** "Installation", "Maintenance (Preventive + Corrective)", "Installation + Maintenance (Corrective)"; "" when none. */
export function serviceTypeSummary(types: readonly string[] | null | undefined): string {
  const t = normalizeServiceTypes(types);
  const maintenance = MAINTENANCE_TYPES.filter((m) => t.includes(m));
  return [t.includes("Installation") && "Installation", maintenance.length > 0 && `Maintenance (${maintenance.join(" + ")})`]
    .filter(Boolean)
    .join(" + ");
}

/**
 * Price Service breakdown. Installation, PM and CM only count while their type is ticked; the License
 * price (the product itself) always counts.
 *  - products = License                              → the product's Products target
 *  - services = Installation + Maintenance (PM + CM) → the product's Services target
 *  - total    = products + services
 */
export function servicePrice(p: {
  serviceTypes: readonly string[] | null | undefined;
  licensePriceIdr?: number | null;
  installPriceIdr?: number | null;
  pmPriceIdr?: number | null;
  cmPriceIdr?: number | null;
}): { license: number; install: number; pm: number; cm: number; maintenance: number; products: number; services: number; total: number } {
  const t = normalizeServiceTypes(p.serviceTypes);
  const license = Number(p.licensePriceIdr) || 0;
  const install = t.includes("Installation") ? Number(p.installPriceIdr) || 0 : 0;
  const pm = t.includes("Preventive") ? Number(p.pmPriceIdr) || 0 : 0;
  const cm = t.includes("Corrective") ? Number(p.cmPriceIdr) || 0 : 0;
  const services = install + pm + cm;
  return { license, install, pm, cm, maintenance: pm + cm, products: license, services, total: license + services };
}

/**
 * `n` Preventive visit dates spread evenly over `from` → `end`: visit k falls in the middle of the
 * k-th of n equal periods (4 visits in a year ≈ mid-Feb, mid-May, mid-Aug, mid-Nov), at 09:00 WIB.
 * Using the middle keeps visits off the contract's first and last day.
 */
export function spreadVisitDates(from: Date | string | number, end: Date | string | number, n: number): Date[] {
  const a = new Date(from).getTime();
  const b = Math.max(new Date(end).getTime(), a);
  const dates: Date[] = [];
  for (let k = 1; k <= n; k++) {
    const d = new Date(a + ((b - a) * (k - 0.5)) / n);
    d.setUTCHours(2, 0, 0, 0); // 09:00 WIB
    dates.push(d);
  }
  return dates;
}
