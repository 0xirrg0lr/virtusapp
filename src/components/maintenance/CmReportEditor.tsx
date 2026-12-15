"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, CheckCircle2, Circle, CircleDashed, Download, Eye, ListChecks, Lock, Save } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { GridPage } from "@/components/grid/DataGrid";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { correctiveTabs, reportPdfPath } from "@/components/maintenance/CorrectiveTicketPanel";
import { cn, formatDateTime } from "@/lib/utils";
import { CM_FIXED_FIELDS, cmChecklist, cmReportProblems, type CmProblem, type CmReportData } from "@/shared/cmReport";
import { isCorrectiveDone } from "@/shared/constants";
import type { CmReportMeta, CmReportResponse } from "@/shared/types";

const TEMPLATE_URL = "/api/maintenance/corrective/report-template?storage=off&toolbar=off";
const AUTOSAVE_MS = 2500;

type SaveState = "idle" | "pending" | "saving" | "saved" | "error";

function downloadPdf(ticketId: number) {
  const a = document.createElement("a");
  a.href = reportPdfPath(ticketId);
  a.download = "";
  document.body.append(a);
  a.click();
  a.remove();
}

/**
 * The CM report of a Corrective ticket, full page: the report editor (src/report/cm-report.html) in a
 * frame, saved as a draft while it is filled in. Only the values can be typed in (the standard template
 * text is locked), and a checklist next to it shows what still has to be filled in. Confirm checks every
 * part is filled in, generates the PDF, resolves the ticket and goes back to its CM tab.
 */
export function CmReportEditor() {
  const params = useParams<{ id: string; ticketId: string }>();
  const recordId = Number(params.id);
  const ticketId = Number(params.ticketId);
  const router = useRouter();
  const { user } = useAuth();
  const { notify } = useToast();

  const frame = useRef<HTMLIFrameElement>(null);
  const [info, setInfo] = useState<CmReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<CmReportMeta | null>(null);
  const [ready, setReady] = useState(false);
  const [save, setSave] = useState<SaveState>("idle");
  const [guides, setGuides] = useState(true);
  const [missingCount, setMissingCount] = useState<number | null>(null);
  const [notifyCustomer, setNotifyCustomer] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** The report as it is in the editor now (for the checklist). */
  const [snapshot, setSnapshot] = useState<CmReportData | null>(null);

  const latest = useRef<CmReportData | null>(null);
  const dirty = useRef(false);
  const skipChanges = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitingForData = useRef<((data: CmReportData | null) => void) | null>(null);

  const apiBase = `/api/maintenance/corrective/${ticketId}/report`;

  useEffect(() => {
    if (!user || !Number.isInteger(ticketId) || ticketId <= 0) return;
    void (async () => {
      const res = await fetch(apiBase, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || "Could not open the CM report");
        return;
      }
      setInfo(body);
      setMeta(body.meta);
    })();
  }, [user, ticketId, apiBase]);

  /** Where the editor starts: the saved draft, or the template with what the ticket already knows. */
  const start = useMemo<CmReportData | null>(
    () => (info ? info.data ?? { fields: info.prefill.fields, images: info.prefill.images, tables: info.prefill.tables } : null),
    [info]
  );

  const post = useCallback((message: unknown) => frame.current?.contentWindow?.postMessage(message, window.location.origin), []);

  const saveNow = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current || !latest.current) return true;
    const data = latest.current;
    dirty.current = false;
    setSave("saving");
    const res = await fetch(apiBase, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      dirty.current = true;
      setSave("error");
      notify(body.error || "Could not save the draft", "error");
      return false;
    }
    setMeta(body.meta);
    setSave(dirty.current ? "pending" : "saved");
    return true;
  }, [apiBase, notify]);

  // Messages from the editor frame.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== window.location.origin) return;
      const m = (e.data ?? {}) as { type?: string; data?: CmReportData };
      if (m.type === "cm:ready" && info && start) {
        // Loading the data (and locking the template text) produces one change: skip it.
        skipChanges.current = 1;
        post({ type: "cm:setData", data: start });
        post({ type: "cm:setEditable", value: info.editable });
        if (info.editable) {
          post({ type: "cm:setLocked", keys: CM_FIXED_FIELDS });
          post({ type: "cm:guides", value: true });
        }
        setReady(true);
      } else if (m.type === "cm:change" && m.data) {
        latest.current = m.data;
        setSnapshot(m.data);
        if (skipChanges.current > 0) {
          skipChanges.current -= 1;
          return;
        }
        if (!info?.editable) return;
        dirty.current = true;
        setSave("pending");
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void saveNow(), AUTOSAVE_MS);
      } else if (m.type === "cm:data") {
        waitingForData.current?.(m.data ?? null);
        waitingForData.current = null;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [info, start, post, saveNow]);

  // Leaving with unsaved edits.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  const currentData = useCallback(
    () =>
      new Promise<CmReportData | null>((resolve) => {
        const fallback = setTimeout(() => {
          waitingForData.current = null;
          resolve(latest.current);
        }, 4000);
        waitingForData.current = (data) => {
          clearTimeout(fallback);
          resolve(data);
        };
        post({ type: "cm:getData" });
      }),
    [post]
  );

  const showProblems = (found: CmProblem[]) => {
    setMissingCount(found.length);
    post({ type: "cm:highlight", targets: found.map((p) => p.target) });
    if (found[0]) post({ type: "cm:focus", target: found[0].target });
  };

  const backHref = info ? `/corrective/${recordId}?tab=${info.ticket.sequence}` : `/corrective/${recordId}`;

  const confirm = async () => {
    if (!info) return;
    const data = await currentData();
    if (!data) {
      notify("The report editor is not ready yet", "error");
      return;
    }
    setSnapshot(data);
    const found = cmReportProblems(data);
    if (found.length) {
      showProblems(found);
      notify(`${found.length} part${found.length === 1 ? " still needs" : "s still need"} filling in before Confirm`, "error");
      return;
    }
    setMissingCount(null);
    post({ type: "cm:highlight", targets: [] });
    setConfirming(true);
    try {
      if (timer.current) clearTimeout(timer.current);
      const res = await fetch(`${apiBase}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data, notifyCustomer }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const serverProblems = body.details?.problems as CmProblem[] | undefined;
        if (serverProblems?.length) showProblems(serverProblems);
        notify(body.error || "Could not confirm the report", "error");
        return;
      }
      dirty.current = false;
      latest.current = data;
      setSave("saved");
      notify(
        body.resolved
          ? `${info.ticket.ticketCode} resolved — CM report PDF downloaded (${body.pages} pages)`
          : `CM report PDF updated and downloaded (${body.pages} pages)`
      );
      downloadPdf(ticketId);
      // Back to the ticket's CM tab.
      router.push(backHref);
    } finally {
      setConfirming(false);
    }
  };

  const goBack = async () => {
    if (await saveNow()) router.push(backHref);
  };

  const checklist = useMemo(() => {
    const data = snapshot ?? start;
    return data ? cmChecklist(data) : [];
  }, [snapshot, start]);
  const required = checklist.filter((c) => c.state !== "optional");
  const filled = required.filter((c) => c.state === "done").length;

  if (error) {
    return (
      <AppShell>
        <GridPage>
          <section className="bg-white border border-[#D9DEE3] rounded-lg p-6 space-y-3">
            <p className="text-[14px] text-[#2B3036]">{error}</p>
            <Link href={backHref} className="text-[13px] text-[#1668AC] hover:underline">
              Back to the Corrective record
            </Link>
          </section>
        </GridPage>
      </AppShell>
    );
  }

  const t = info?.ticket;
  const tabs = t ? correctiveTabs(t.sequence, t.ticketsUsed) : "";
  const done = t ? isCorrectiveDone(t.status) : false;
  const saveLabel =
    save === "saving" ? "Saving draft…" : save === "pending" ? "Unsaved changes" : save === "error" ? "Draft not saved" : meta ? `Draft saved ${formatDateTime(meta.updatedAt)}` : "Not saved yet";

  return (
    <AppShell>
      <GridPage>
        <section className="bg-white border border-[#D9DEE3] rounded-lg shadow-[0_1px_2px_rgba(16,24,40,0.04)] min-w-0">
          <div className="px-5 pt-4 pb-3 space-y-2">
            <button type="button" onClick={() => void goBack()} className="inline-flex items-center gap-1 text-[12.5px] text-[#1668AC] hover:underline">
              <ArrowLeft className="w-3.5 h-3.5" /> {t ? `${t.recordCode} · ${tabs}` : "Corrective record"}
            </button>
            {t ? (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="text-[18px] font-semibold text-[#2B3036]">
                    CM Report · {t.ticketCode} — {t.title}
                  </h1>
                  <p className="text-[12.5px] text-[#6B7280]">
                    {tabs} · {t.status}
                    {t.ticketsUsed > 1 ? ` · uses ${t.ticketsUsed} CM tickets` : ""} ·{" "}
                    <span className={cn(save === "error" && "text-[#B42318]", save === "pending" && "text-[#B45309]")}>{saveLabel}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGuides((g) => !g);
                      post({ type: "cm:guides", value: !guides });
                    }}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#C9D0D7] text-[12.5px] font-medium text-[#4B5563] hover:bg-[#EEF1F4]"
                  >
                    <Eye className="w-4 h-4" /> {guides ? "Hide fields" : "Show fields"}
                  </button>
                  {info.editable && (
                    <button
                      type="button"
                      onClick={() => {
                        dirty.current = dirty.current || Boolean(latest.current && !meta);
                        void saveNow();
                      }}
                      disabled={!ready || save === "saving"}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#C9D0D7] text-[12.5px] font-medium text-[#4B5563] hover:bg-[#EEF1F4] disabled:opacity-45"
                    >
                      <Save className="w-4 h-4" /> Save draft
                    </button>
                  )}
                  {meta?.confirmedAt && (
                    <a
                      href={reportPdfPath(ticketId)}
                      download
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#C9D0D7] text-[12.5px] font-medium text-[#1668AC] hover:bg-[#EEF1F4]"
                    >
                      <Download className="w-4 h-4" /> Download PDF
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div className="skeleton h-5 w-80 rounded-md" aria-label="Loading" />
            )}
          </div>

          {info && (
            <div className="px-5 pb-4 space-y-3">
              {!info.editable && (
                <div className="flex items-start gap-2 rounded-md border border-[#D9DEE3] bg-[#F3F4F6] px-3.5 py-2.5 text-[12.5px] text-[#4B5563]">
                  <Lock className="w-4 h-4 mt-px shrink-0 text-[#6B7280]" />
                  <span>
                    {info.locked
                      ? `${tabs} is locked until the CM tab before it is resolved, so its report can't be edited yet.`
                      : "You can read this report, but your role can't edit it."}
                  </span>
                </div>
              )}

              {meta?.confirmedAt && (
                <p className="text-[12.5px] text-[#4B5563]">
                  PDF generated {formatDateTime(meta.confirmedAt)}
                  {meta.confirmedByName ? ` by ${meta.confirmedByName}` : ""}
                  {meta.pdfPages ? ` (${meta.pdfPages} pages)` : ""}.
                  {meta.outdated && <span className="text-[#B45309]"> The report was edited since: press Confirm to update the PDF.</span>}
                </p>
              )}

              {missingCount !== null && missingCount > 0 && (
                <p className="flex items-center gap-2 rounded-md border border-[#F5C2C0] bg-[#FEF3F2] px-4 py-2.5 text-[12.5px] font-semibold text-[#7A271A]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {missingCount} part{missingCount === 1 ? " is" : "s are"} still empty or a template hint ([…]). They are marked in red in the report and
                  in the checklist.
                </p>
              )}

              {info.editable && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#BFD7EA] bg-[#F5F9FD] px-4 py-3">
                  <div className="space-y-1 text-[12.5px] text-[#1F3B57]">
                    <p>
                      Type in the outlined fields only: titles, headings and the standard paragraphs are fixed.{" "}
                      {done
                        ? "Confirm checks that every part is filled in and generates the PDF again."
                        : `Confirm checks that every part is filled in, generates the PDF, marks ${tabs} Resolved and goes back to it.`}
                    </p>
                    <label className={cn("flex items-center gap-2", t?.customerEmail ? "text-[#2B3036]" : "text-[#8A94A0]")}>
                      <input
                        type="checkbox"
                        disabled={!t?.customerEmail}
                        checked={notifyCustomer && Boolean(t?.customerEmail)}
                        onChange={(e) => setNotifyCustomer(e.target.checked)}
                      />
                      {done ? "Email the updated report to the customer" : "Email the customer the resolution with the PDF attached"}
                      {t?.customerEmail ? ` (${t.customerEmail})` : " (no customer contact email)"}
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => void confirm()}
                    disabled={!ready || confirming}
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-md bg-[#1668AC] hover:bg-[#0F4F86] text-white text-[13px] font-semibold disabled:opacity-45"
                  >
                    <CheckCircle2 className="w-4 h-4" /> {confirming ? "Generating PDF…" : "Confirm"}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {info && (
          <div className={cn("grid gap-3", info.editable && "xl:grid-cols-[minmax(0,1fr)_300px]")}>
            <iframe
              ref={frame}
              src={info.editable ? TEMPLATE_URL : `${TEMPLATE_URL}&mode=view`}
              title={`CM report ${info.ticket.ticketCode}`}
              className="w-full min-h-[600px] border border-[#D9DEE3] rounded-lg bg-[#E6EAF0]"
              style={{ height: "calc(100vh - 140px)" }}
            />
            {info.editable && (
              <aside
                className="bg-white border border-[#D9DEE3] rounded-lg overflow-hidden flex flex-col min-h-0 xl:sticky xl:top-3 self-start w-full"
                style={{ maxHeight: "calc(100vh - 140px)" }}
                aria-label="What to fill in"
              >
                <div className="px-4 pt-3 pb-2.5 border-b border-[#E9ECEF] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#2B3036]">
                      <ListChecks className="w-4 h-4 text-[#1668AC]" /> What to fill in
                    </h2>
                    <span className="text-[12px] tabular-nums text-[#4B5563]">
                      {filled} / {required.length}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#E9ECEF] overflow-hidden">
                    <div
                      className={cn("h-full rounded-full", filled === required.length ? "bg-[#0F7B5A]" : "bg-[#1668AC]")}
                      style={{ width: `${required.length ? (filled / required.length) * 100 : 0}%` }}
                    />
                  </div>
                  <p className="text-[11.5px] text-[#6B7280]">Click an item to go to it in the report.</p>
                </div>
                <ul className="overflow-y-auto py-1.5">
                  {checklist.map((c, i) => (
                    <li key={i}>
                      <button
                        type="button"
                        onClick={() => post({ type: "cm:focus", target: c.target })}
                        className="w-full flex items-start gap-2 px-4 py-1.5 text-left text-[12.5px] hover:bg-[#F5F9FD]"
                      >
                        {c.state === "done" ? (
                          <CheckCircle2 className="w-4 h-4 mt-px shrink-0 text-[#0F7B5A]" />
                        ) : c.state === "missing" ? (
                          <Circle className="w-4 h-4 mt-px shrink-0 text-[#D92D20]" />
                        ) : (
                          <CircleDashed className="w-4 h-4 mt-px shrink-0 text-[#8A94A0]" />
                        )}
                        <span className="min-w-0">
                          <span className={cn(c.state === "done" ? "text-[#4B5563]" : c.state === "missing" ? "text-[#2B3036] font-medium" : "text-[#6B7280]")}>
                            {c.label}
                          </span>
                          {(c.detail || c.state === "optional") && (
                            <span className={cn("block text-[11.5px]", c.state === "missing" ? "text-[#B42318]" : "text-[#8A94A0]")}>
                              {c.state === "optional" ? "Optional" : c.detail}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>
            )}
          </div>
        )}
      </GridPage>
    </AppShell>
  );
}
