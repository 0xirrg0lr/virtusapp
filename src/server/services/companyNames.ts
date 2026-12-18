// Customers and Business Partners each need a unique name: "PT Maju Jaya", " PT  Maju Jaya " and
// "PT MAJU JAYA" are the same company. (A company may still be both a customer and a partner.)
import { and, ne, sql } from "drizzle-orm";
import { businessPartners, customers, db } from "@/db";

/** How a name is stored: trimmed, with inner runs of spaces collapsed to one. */
export const tidyName = (name: string) => name.trim().replace(/\s+/g, " ");

const TABLES = {
  customers: { table: customers, one: "customer" },
  business_partners: { table: businessPartners, one: "business partner" },
} as const;
export type CompanyTable = keyof typeof TABLES;

export const isCompanyTable = (table: string): table is CompanyTable => table in TABLES;

/** `db` or a transaction. */
type Reader = Pick<typeof db, "select">;

/**
 * The customer (or partner) that already has this name, ignoring case and extra spaces, or null.
 * `exceptId` leaves out the record being edited.
 */
export async function findNameClash(
  kind: CompanyTable,
  name: string,
  exceptId?: number,
  reader: Reader = db
): Promise<{ code: string; name: string } | null> {
  const t = TABLES[kind].table;
  const key = tidyName(name).toLowerCase();
  const [clash] = await reader
    .select({ code: t.code, name: t.name })
    .from(t)
    .where(
      and(
        sql`lower(regexp_replace(btrim(${t.name}), '[[:space:]]+', ' ', 'g')) = ${key}`,
        exceptId !== undefined ? ne(t.id, exceptId) : undefined
      )
    )
    .limit(1);
  return clash ?? null;
}

/** "A customer named “PT Maju Jaya” already exists (CUST-004)". */
export function nameTakenMessage(kind: CompanyTable, clash: { code: string; name: string }): string {
  return `A ${TABLES[kind].one} named “${clash.name}” already exists (${clash.code})`;
}
