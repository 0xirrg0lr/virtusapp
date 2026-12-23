// CM report of a Corrective ticket. The "Resolved" button opens the report editor; its draft is
// saved here as the engineer types. Confirm checks every part is filled in, generates the PDF,
// stores it and resolves the ticket. The PDF is downloaded from the record's General Info tab.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { correctiveMaintenances, correctiveReports, customers, db, maintenanceRecords, products, serviceNumbers, users } from "@/db";
import type { AuthenticatedUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { ApiError, badRequest, notFound, serialize } from "@/server/http";
import { renderCmReportPdf } from "@/server/pdf/cmReportPdf";
import { normalizeLogoDataUrl } from "@/server/pdf/logoNormalize";
import {
  CM_SEVERITY_BY_PRIORITY,
  cmReportProblems,
  cmResolutionSummary,
  type CmReportData,
  type CmRow,
} from "@/shared/cmReport";
import { isCorrectiveDone } from "@/shared/constants";
import type { CmReportMeta, CmReportPrefill, CmReportResponse } from "@/shared/types";
import { logActivity, notifyByEmail } from "./activities";
import { assertNotClosed, assertUnlocked, resolveCorrective, tabLabel } from "./corrective";

const MAX_REPORT_CHARS = 40_000_000;
const confirmer = alias(users, "report_confirmer");
const engineer = alias(users, "ticket_engineer");

type MetaRow = {
  ticketId: number;
  confirmedAt: Date | null;
  confirmedByName: string | null;
  pdfFileName: string | null;
  pdfPages: number | null;
  updatedAt: Date;
};

function toMeta(row: MetaRow): CmReportMeta {
  return serialize({
    confirmedAt: row.confirmedAt,
    confirmedByName: row.confirmedByName,
    pdfFileName: row.pdfFileName,
    pdfPages: row.pdfPages,
    updatedAt: row.updatedAt,
    // Saved after the last Confirm (a second of slack for the confirm itself).
    outdated: Boolean(row.confirmedAt && row.updatedAt.getTime() - row.confirmedAt.getTime() > 1000),
  });
}

const metaColumns = {
  ticketId: correctiveReports.ticketId,
  confirmedAt: correctiveReports.confirmedAt,
  confirmedByName: confirmer.name,
  pdfFileName: correctiveReports.pdfFileName,
  pdfPages: correctiveReports.pdfPages,
  updatedAt: correctiveReports.updatedAt,
};

/** Report state per ticket (without the report data or the PDF bytes). */
export async function reportMetas(ticketIds: number[]): Promise<Map<number, CmReportMeta>> {
  if (ticketIds.length === 0) return new Map();
  const rows = await db
    .select(metaColumns)
    .from(correctiveReports)
    .leftJoin(confirmer, eq(correctiveReports.confirmedById, confirmer.id))
    .where(inArray(correctiveReports.ticketId, ticketIds));
  return new Map(rows.map((r) => [r.ticketId, toMeta(r)]));
}

/** The ticket with what the report is pre-filled from. */
async function ticketContext(ticketId: number) {
  const [row] = await db
    .select({
      ticket: correctiveMaintenances,
      recordCode: maintenanceRecords.recordCode,
      serviceTitle: serviceNumbers.title,
      customerName: customers.name,
      customerContact: customers.contactName,
      customerEmail: customers.contactEmail,
      customerLogo: customers.logo,
      productName: products.name,
      engineerName: engineer.name,
      engineerTitle: engineer.jobTitle,
    })
    .from(correctiveMaintenances)
    .innerJoin(maintenanceRecords, eq(correctiveMaintenances.recordId, maintenanceRecords.id))
    .leftJoin(serviceNumbers, eq(correctiveMaintenances.serviceNumberId, serviceNumbers.id))
    .leftJoin(customers, eq(correctiveMaintenances.customerId, customers.id))
    .leftJoin(products, eq(correctiveMaintenances.productId, products.id))
    .leftJoin(engineer, eq(correctiveMaintenances.assigneeId, engineer.id))
    .where(eq(correctiveMaintenances.id, ticketId))
    .limit(1);
  if (!row) throw notFound("Corrective ticket not found");
  return row;
}
type Context = Awaited<ReturnType<typeof ticketContext>>;

const WIB_OFFSET = 7 * 3_600_000;
const wib = (d: Date) => new Date(d.getTime() + WIB_OFFSET).toISOString();
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

let virtusLogoUrl: string | null = null;

/** PT Virtus Technology Indonesia's logo (public/images/virtus-logo-full.png), normalized to fixed logo size. */
export async function virtusLogo(): Promise<string> {
  if (!virtusLogoUrl) {
    const png = await readFile(path.join(process.cwd(), "public", "images", "virtus-logo-full.png"));
    virtusLogoUrl = normalizeLogoDataUrl(`data:image/png;base64,${png.toString("base64")}`);
  }
  return virtusLogoUrl;
}

function normalizeLogoQuietly(url: string | undefined): string | undefined {
  if (!url) return url;
  try {
    return normalizeLogoDataUrl(url);
  } catch {
    return url;
  }
}

/**
 * Logos are filled in for the engineer: the report is written by Virtus (its logo in the vendor slot),
 * and the customer's logo comes from the customer (Customers & Partners). A logo already put in a slot
 * is kept.
 */
async function withLogos(data: CmReportData, ctx: Context): Promise<CmReportData> {
  const images = { ...(data.images ?? {}) };
  if (!images.logoVendor) images.logoVendor = await virtusLogo();
  if (!images.logoCustomer && ctx.customerLogo) images.logoCustomer = ctx.customerLogo;
  return { ...data, images };
}

/** The logos a new report starts with. */
async function prefillImages(ctx: Context): Promise<Record<string, string>> {
  return { logoVendor: await virtusLogo(), ...(ctx.customerLogo ? { logoCustomer: ctx.customerLogo } : {}) };
}

/** Start a new report with what the ticket already knows; the rest keeps the template's hints. */
export function buildPrefill(ctx: Context, now = new Date()): Omit<CmReportPrefill, "images"> {
  const t = ctx.ticket;
  const reported = wib(t.reportedAt ?? t.createdAt);
  const today = wib(now).slice(0, 10);
  const author = ctx.engineerName ?? "[Nama Engineer VTI]";
  const role = ctx.engineerTitle ?? "System Engineer";
  const fields: Record<string, string> = {
    customer: ctx.customerName ?? "",
    product: ctx.productName ?? ctx.serviceTitle ?? "",
    ticket: t.ticketCode,
    execDate: reported.slice(0, 10),
    execStart: reported.slice(11, 16),
    // Same day as reported: assume the work finishes now.
    execEnd: reported.slice(0, 10) === today ? wib(now).slice(11, 16) : "",
    severity: CM_SEVERITY_BY_PRIORITY[t.severity] ?? "",
    rootCause: t.rootCause?.trim() ?? "",
    approverOrg: ctx.customerName ?? "",
    custSignName: ctx.customerContact ?? "",
    vendorSignName: ctx.engineerName ?? "",
    vendorSignRole: ctx.engineerTitle ?? "",
    vendorSignDate: today,
    problem:
      `<p>• Gejala / Permintaan Awal: ${escapeHtml(t.description.trim()).replace(/\n/g, "<br>")}</p>` +
      "<p>• Layanan Terdampak: [Jelaskan modul/service spesifik yang terganggu atau memerlukan penyesuaian].</p>" +
      "<p>• Dampak Operasional: [Jelaskan dampak terhadap operasional bisnis/monitoring serta memastikan layanan inti lainnya tetap berjalan normal].</p>",
  };
  const revisions: CmRow[] = [
    { version: "0.1", date: today, author, role, notes: "Draft awal laporan Corrective Maintenance" },
    { version: "1.0", date: today, author, role, notes: "Dokumen final laporan Corrective Maintenance" },
  ];
  const timeline: CmRow[] = [
    {
      time: reported.slice(0, 16),
      party: ctx.customerName ? `Tim IT ${ctx.customerName}` : "[Tim IT Customer]",
      activity: `Laporan insiden ${t.ticketCode} — ${t.title} — diterima oleh tim support PT Virtus Technology Indonesia.`,
    },
    { time: "", party: "PT Virtus Tech.", activity: "Engineer VTI melakukan koordinasi awal, akses remote/onsite, dan pengecekan log serta status service sistem." },
    { time: "", party: "PT Virtus Tech.", activity: "Eksekusi tindakan perbaikan / re-konfigurasi pada komponen terdampak sesuai prosedur teknis standar." },
    { time: "", party: "VTI & Customer", activity: "Pengujian fungsionalitas, verifikasi kestabilan layanan, dan konfirmasi penyelesaian pekerjaan." },
  ];
  return { fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== "")), tables: { revisions, timeline } };
}

async function isLocked(ctx: Context): Promise<boolean> {
  try {
    await assertUnlocked(ctx.ticket.recordId, ctx.ticket.sequence);
    return false;
  } catch {
    return true;
  }
}

async function reportRow(ticketId: number) {
  const [row] = await db
    .select({ ...metaColumns, data: correctiveReports.data })
    .from(correctiveReports)
    .leftJoin(confirmer, eq(correctiveReports.confirmedById, confirmer.id))
    .where(eq(correctiveReports.ticketId, ticketId))
    .limit(1);
  return row ?? null;
}

export async function getCmReport(ticketId: number, user: AuthenticatedUser): Promise<CmReportResponse> {
  const ctx = await ticketContext(ticketId);
  const locked = await isLocked(ctx);
  const row = await reportRow(ticketId);
  const t = ctx.ticket;
  return {
    ticket: {
      id: t.id,
      ticketCode: t.ticketCode,
      title: t.title,
      status: t.status,
      recordId: t.recordId!,
      recordCode: ctx.recordCode,
      sequence: t.sequence ?? 1,
      ticketsUsed: Math.max(1, t.ticketsUsed ?? 1),
      customerEmail: ctx.customerEmail,
    },
    // A closed ticket's report can still be read and downloaded, but no longer changed.
    editable: hasPermission(user.permissions, "maintenance:write") && !locked && t.status !== "Closed",
    locked,
    data: row?.data ? await withLogos(row.data, ctx) : null,
    meta: row ? toMeta(row) : null,
    prefill: { ...buildPrefill(ctx), images: await prefillImages(ctx) },
  };
}

function checkSize(data: CmReportData): void {
  if (JSON.stringify(data).length > MAX_REPORT_CHARS) {
    throw new ApiError(413, "The report is too large: use smaller screenshots or fewer of them");
  }
}

async function editableContext(ticketId: number) {
  const ctx = await ticketContext(ticketId);
  assertNotClosed(ctx.ticket);
  await assertUnlocked(ctx.ticket.recordId, ctx.ticket.sequence);
  return ctx;
}

/** Save the draft (no checks on completeness). */
export async function saveCmReportDraft(ticketId: number, data: CmReportData): Promise<{ meta: CmReportMeta }> {
  await editableContext(ticketId);
  checkSize(data);
  const now = new Date();
  await db
    .insert(correctiveReports)
    .values({ ticketId, data, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: correctiveReports.ticketId, set: { data, updatedAt: now } });
  const row = await reportRow(ticketId);
  return { meta: toMeta(row!) };
}

/**
 * Confirm: every part of the report must be filled in. Generates the PDF, stores it with the report,
 * and resolves the ticket if it is still open (the report's root cause and actions become the
 * resolution detail). Confirming again later regenerates the PDF.
 */
export async function confirmCmReport(ticketId: number, input: { data: CmReportData; notifyCustomer: boolean }, actor: AuthenticatedUser) {
  const ctx = await editableContext(ticketId);
  const raw = await withLogos(input.data, ctx);
  const data: CmReportData = {
    ...raw,
    images: {
      ...(raw.images ?? {}),
      ...(raw.images?.logoCustomer ? { logoCustomer: normalizeLogoQuietly(raw.images.logoCustomer)! } : {}),
      ...(raw.images?.logoVendor ? { logoVendor: normalizeLogoQuietly(raw.images.logoVendor)! } : {}),
    },
  };
  checkSize(data);
  const problems = cmReportProblems(data);
  if (problems.length) {
    throw badRequest(`${problems.length} part${problems.length === 1 ? " of the report is" : "s of the report are"} still empty or a template hint`, { problems });
  }
  if (input.notifyCustomer && !ctx.customerEmail) throw badRequest("This ticket has no customer contact email to notify");

  const t = ctx.ticket;
  const fileName = `CM-Report-${t.ticketCode}.pdf`;
  const { pdf, pages } = renderCmReportPdf(data, {
    title: `Laporan Corrective Maintenance ${t.ticketCode}`,
    subject: t.title,
    author: data.fields.vendor,
  });
  const now = new Date();
  const values = { data, pdf, pdfFileName: fileName, pdfPages: pages, confirmedAt: now, confirmedById: actor.id, updatedAt: now };
  await db
    .insert(correctiveReports)
    .values({ ticketId, ...values, createdAt: now })
    .onConflictDoUpdate({ target: correctiveReports.ticketId, set: values });

  const wasOpen = !isCorrectiveDone(t.status);
  await logActivity({
    entityType: "corrective",
    entityId: t.id,
    type: "Update",
    category: "CM Report",
    subject: `${t.ticketCode} CM report ${wasOpen ? "confirmed" : "updated"}: ${fileName} (${pages} pages)`,
    body: `${tabLabel(t.sequence, t.ticketsUsed)} of ${ctx.recordCode}`,
    actorId: actor.id,
  });

  let item;
  if (wasOpen) {
    item = await resolveCorrective(
      t.id,
      { resolutionDetail: cmResolutionSummary(data, fileName), notifyCustomer: input.notifyCustomer },
      actor.id,
      { fileName, pdf }
    );
  } else {
    item = serialize(t);
    if (input.notifyCustomer && ctx.customerEmail) {
      await notifyByEmail({
        entityType: "corrective",
        entityId: t.id,
        to: [ctx.customerEmail],
        subject: `Updated Corrective Maintenance report for ${t.ticketCode}`,
        body: [
          `Dear ${ctx.customerContact || ctx.customerName || "Customer"},`,
          "",
          `Please find attached the updated Corrective Maintenance report for ${t.ticketCode} — "${t.title}".`,
          "",
          "Regards,",
          "Virtus Management Service Team",
        ].join("\n"),
        actorId: actor.id,
        attachments: [{ filename: fileName, content: pdf, contentType: "application/pdf" }],
      });
    }
  }
  const row = await reportRow(ticketId);
  return { item, meta: toMeta(row!), pages, resolved: wasOpen };
}

export async function getCmReportPdf(ticketId: number): Promise<{ fileName: string; bytes: Buffer }> {
  const [row] = await db
    .select({ pdf: correctiveReports.pdf, fileName: correctiveReports.pdfFileName })
    .from(correctiveReports)
    .where(eq(correctiveReports.ticketId, ticketId))
    .limit(1);
  if (!row?.pdf) throw notFound("This ticket has no confirmed CM report yet");
  return { fileName: row.fileName ?? `CM-Report-${ticketId}.pdf`, bytes: row.pdf };
}

// ---- The editor page -------------------------------------------------------------------------

let template: string | null = null;

/** The report editor (src/report/cm-report.html), served to the report page's frame. */
export async function cmReportTemplate(): Promise<string> {
  if (template === null || process.env.NODE_ENV !== "production") {
    template = await readFile(path.join(process.cwd(), "src", "report", "cm-report.html"), "utf8");
  }
  return template;
}
