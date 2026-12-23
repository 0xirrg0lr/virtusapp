"use client";

import React, { useState } from "react";
import Link from "next/link";
import { CheckCheck, Download, FileText, Layers, RotateCcw, ShieldCheck, Ticket, Trash2 } from "lucide-react";
import { Pill, severityTone } from "@/components/grid/cells";
import { Dialog, TextButton } from "@/components/Dialog";
import { ActivityHistory } from "@/components/records/ActivityHistory";
import { FieldLabel, inputClass } from "@/components/FormFields";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { LockedNotice } from "@/components/maintenance/RecordTabs";
import { cn, formatDateTime, toLocalInput } from "@/lib/utils";
import {
  CM_CATEGORIES,
  CM_CATEGORY_NAMES,
  CM_SOURCES,
  CORRECTIVE_STAGES,
  MAINTENANCE_MAX_SLOTS,
  SEVERITIES,
  SLA_HOURS_BY_SEVERITY,
  isCorrectiveDone,
} from "@/shared/constants";
import { defaultSlaDue, slaInfo } from "@/shared/sla";
import type { CorrectiveItem, CorrectiveRecordItem, MaintenanceSlot } from "@/shared/types";

/** Stages that can be chosen in the form; Resolved / Closed go through the CM report and the actions. */
const WORK_STAGES = CORRECTIVE_STAGES.filter((s) => !isCorrectiveDone(s));
const SLA_TONE = { breached: "critical", missed: "critical", "at-risk": "high", "on-track": "normal", met: "done", none: "low" } as const;
/** With CM Option Unlimited, how many tickets one problem can be given at once (the API allows up to the max). */
const UNLIMITED_CHOICES = 20;

/** "CM 2" or "CM 2–3" for a problem that used two tickets. */
export function correctiveTabs(sequence: number | null, ticketsUsed: number | null): string {
  const n = Math.max(1, ticketsUsed ?? 1);
  if (!sequence) return "CM";
  return n > 1 ? `CM ${sequence}–${sequence + n - 1}` : `CM ${sequence}`;
}

/** "CM 4" or "CM 4–5": the tabs n tickets fill from tab k. */
const span = (k: number, n: number) => (n > 1 ? `CM ${k}–${k + n - 1}` : `CM ${k}`);
const ticketsText = (n: number) => `${n} ticket${n === 1 ? "" : "s"}`;

export const reportPagePath = (recordId: number, ticketId: number) => `/corrective/${recordId}/report/${ticketId}`;
export const reportPdfPath = (ticketId: number) => `/api/maintenance/corrective/${ticketId}/report/pdf`;

function initialForm(record: CorrectiveRecordItem, item: CorrectiveItem | null, defaultUserId?: number) {
  if (item) {
    return {
      title: item.title,
      description: item.description,
      severity: item.severity,
      status: item.status,
      category: item.category,
      subcategory: item.subcategory,
      source: item.source,
      rootCause: item.rootCause ?? "",
      resolutionDetail: item.resolutionDetail ?? "",
      dueDate: toLocalInput(item.dueDate),
      partnerId: item.partnerId ? String(item.partnerId) : "",
      assigneeId: item.assigneeId ? String(item.assigneeId) : "",
    };
  }
  return {
    title: "",
    description: "",
    severity: "High",
    status: "Reported",
    category: "Other",
    subcategory: "General",
    source: "Portal",
    rootCause: "",
    resolutionDetail: "",
    dueDate: toLocalInput(defaultSlaDue("High")),
    partnerId: record.service.partnerId ? String(record.service.partnerId) : "",
    assigneeId: defaultUserId ? String(defaultUserId) : "",
  };
}

/**
 * One "CM k" tab: log the ticket (choosing how many CM tickets the problem uses), work it, change how
 * many tickets it uses (Update Ticket), and resolve it through the CM report. A problem that uses
 * several tickets fills several tabs: the later ones show the same ticket, read-only.
 */
export function CorrectiveTicketPanel({
  record,
  slot,
  isLast,
  available,
  extendable,
  onChanged,
  onOpenTab,
}: {
  record: CorrectiveRecordItem;
  slot: MaintenanceSlot<CorrectiveItem>;
  /** The last logged ticket (only that one may be deleted, so tabs stay in order). */
  isLast: boolean;
  /** Free tabs from this one on (how many tickets a new problem can use). */
  available: number;
  /** Free tabs right after this ticket's tabs (how many more tickets Update Ticket can add). */
  extendable: number;
  onChanged: () => Promise<void>;
  onOpenTab: (sequence: number) => void;
}) {
  const { user, lookups, can } = useAuth();
  const { notify } = useToast();
  const confirm = useConfirm();
  const canWrite = can("maintenance:write");
  const item = slot.item;
  const k = slot.sequence;
  const continuation = Boolean(item && slot.part > 1);
  const done = Boolean(item && isCorrectiveDone(item.status));
  // Closed is final: the details can be read but no longer changed, reopened or deleted.
  const closed = item?.status === "Closed";
  const editable = canWrite && !slot.locked;
  const formEditable = editable && !continuation && !closed;
  const used = Math.max(1, item?.ticketsUsed ?? 1);
  const unlimited = record.unlimited;
  // How many tickets a new problem here can use, and the most an existing one can be changed to.
  const canUse = unlimited ? UNLIMITED_CHOICES : Math.max(1, available);
  // Unlimited: the last ticket can grow freely; one with a ticket after it only into the free tabs between them.
  const maxUpdate = unlimited && isLast ? Math.min(MAINTENANCE_MAX_SLOTS, used + UNLIMITED_CHOICES) : used + extendable;
  // Fewer tickets only while no ticket comes after this one (tabs stay in order).
  const minUpdate = isLast ? 1 : used;

  const [form, setForm] = useState(() => initialForm(record, item, user?.id));
  const [dueTouched, setDueTouched] = useState(Boolean(item));
  const [saving, setSaving] = useState(false);
  const [action, setAction] = useState<null | "close" | "reopen">(null);
  const [actionText, setActionText] = useState("");
  // "Log CM k" asks how many CM tickets the problem uses, and why; Update Ticket changes it later.
  const [logOpen, setLogOpen] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [ticketCount, setTicketCount] = useState(1);
  const [ticketReason, setTicketReason] = useState("");

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  const body = () => ({
    title: form.title,
    description: form.description,
    severity: form.severity,
    // Resolved / Closed go through the CM report and the actions, not the form.
    ...(!done && { status: form.status }),
    category: form.category,
    subcategory: form.subcategory,
    source: form.source,
    rootCause: form.rootCause || null,
    ...(done && { resolutionDetail: form.resolutionDetail || null }),
    dueDate: form.dueDate ? new Date(form.dueDate).toISOString() : null,
    partnerId: form.partnerId ? Number(form.partnerId) : null,
    assigneeId: form.assigneeId ? Number(form.assigneeId) : null,
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item) {
      setTicketCount(1);
      setTicketReason("");
      setLogOpen(true);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/maintenance/corrective/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to save the ticket", "error");
        return;
      }
      notify(`${correctiveTabs(item.sequence, item.ticketsUsed)} updated`);
      await onChanged();
    } finally {
      setSaving(false);
    }
  };

  const logTicket = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/maintenance/corrective", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body(), recordId: record.id, sequence: k, ticketsUsed: ticketCount, ticketsReason: ticketReason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to log the ticket", "error");
        return;
      }
      notify(`${correctiveTabs(k, ticketCount)} logged as ${data.item.ticketCode}`);
      setLogOpen(false);
      await onChanged();
    } finally {
      setSaving(false);
    }
  };

  const openUpdate = () => {
    setTicketCount(used);
    setTicketReason(item?.ticketsReason ?? "");
    setUpdateOpen(true);
  };

  const updateTickets = async () => {
    if (!item) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/maintenance/corrective/${item.id}/tickets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticketsUsed: ticketCount, ticketsReason: ticketReason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not update the ticket", "error");
        return;
      }
      notify(ticketCount === used ? `${item.ticketCode} updated` : `${item.ticketCode} now uses ${ticketsText(ticketCount)} (${span(k, ticketCount)})`);
      setUpdateOpen(false);
      await onChanged();
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item || !action) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/maintenance/corrective/${item.id}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "close" ? { note: actionText } : { reason: actionText }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || `Could not ${action} the ticket`, "error");
        return;
      }
      notify(`${item.ticketCode} ${action === "close" ? "closed" : "reopened"}`);
      setAction(null);
      await onChanged();
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!item) return;
    const ok = await confirm({
      title: `Delete ${item.ticketCode}`,
      message: `Delete ${item.ticketCode} (${correctiveTabs(item.sequence, item.ticketsUsed)})? It goes to the Recycle Bin with its history and CM report.`,
      tone: "danger",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    const res = await fetch(`/api/maintenance/corrective/${item.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.error || "Could not delete the ticket", "error");
      return;
    }
    notify(`${item.ticketCode} deleted`);
    await onChanged();
  };

  const sla = item ? slaInfo(item, Date.now()) : null;
  const report = item?.report ?? null;
  const pdfReady = Boolean(report?.confirmedAt);
  const buttonClass = "inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-[12.5px] font-semibold uppercase tracking-[0.02em] transition-colors";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-[#2B3036]">
            CM {k}
            {unlimited ? <span className="font-normal text-[#6B7280]"> · unlimited</span> : <> of {record.quota}</>}
            {item && <span className="ml-2 font-normal text-[#6B7280] tabular-nums">{item.ticketCode}</span>}
          </h2>
          {item ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#6B7280]">
              <Pill tone={done ? "done" : "normal"}>{item.status}</Pill>
              <Pill tone={severityTone(item.severity)}>{item.severity}</Pill>
              {sla && <Pill tone={SLA_TONE[sla.state]} className="min-w-0">{sla.label}</Pill>}
              <span>Logged {formatDateTime(item.createdAt)}</span>
            </div>
          ) : (
            <p className="mt-1 text-[12.5px] text-[#6B7280]">Not logged yet. The SLA clock starts when you log it.</p>
          )}
        </div>
        {item && (
          <div className="flex flex-wrap gap-1">
            {editable && !done && (
              <Link href={reportPagePath(record.id, item.id)} className={cn(buttonClass, "bg-[#1668AC] text-white hover:bg-[#0F4F86]")}>
                <CheckCheck className="w-4 h-4" /> Resolved
              </Link>
            )}
            {pdfReady && (
              <a href={reportPdfPath(item.id)} download className={cn(buttonClass, "text-[#1668AC] hover:bg-[#EDF2F6]")}>
                <Download className="w-4 h-4" /> CM Report
              </a>
            )}
            {editable && done && !closed && (
              <Link href={reportPagePath(record.id, item.id)} className={cn(buttonClass, "text-[#1668AC] hover:bg-[#EDF2F6]")}>
                <FileText className="w-4 h-4" /> {pdfReady ? "Edit Report" : "Create Report"}
              </Link>
            )}
            {editable && !continuation && !closed && (
              <TextButton onClick={openUpdate}>
                <span className="inline-flex items-center gap-1.5">
                  <Ticket className="w-4 h-4" /> Update Ticket
                </span>
              </TextButton>
            )}
            {editable && item.status === "Resolved" && (
              <TextButton
                onClick={() => {
                  setActionText("");
                  setAction("close");
                }}
              >
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" /> Close
                </span>
              </TextButton>
            )}
            {editable && item.status === "Resolved" && (
              <TextButton
                onClick={() => {
                  setActionText("");
                  setAction("reopen");
                }}
              >
                <span className="inline-flex items-center gap-1.5">
                  <RotateCcw className="w-4 h-4" /> Reopen
                </span>
              </TextButton>
            )}
            {editable && isLast && !continuation && !closed && can("maintenance:delete") && (
              <TextButton tone="danger" onClick={() => void remove()}>
                <span className="inline-flex items-center gap-1.5">
                  <Trash2 className="w-4 h-4" /> Delete
                </span>
              </TextButton>
            )}
          </div>
        )}
      </div>

      {slot.locked && <LockedNotice>CM {k} opens once CM {k - 1} is resolved or closed.</LockedNotice>}

      {item && used > 1 && (
        <div className="flex items-start gap-2.5 rounded-md border border-[#BFD7EA] bg-[#EEF5FB] px-3.5 py-2.5 text-[12.5px] text-[#1F3B57]">
          <Layers className="w-4 h-4 mt-px shrink-0 text-[#1668AC]" />
          <div className="space-y-0.5">
            <p>
              {continuation ? (
                <>
                  CM {k} is part of <strong>{item.ticketCode}</strong>, logged on{" "}
                  <button type="button" onClick={() => onOpenTab(item.sequence!)} className="font-semibold text-[#1668AC] underline underline-offset-2">
                    CM {item.sequence}
                  </button>
                  : one problem that uses {used} CM tickets ({correctiveTabs(item.sequence, used)}). Its details are copied here; edit them on CM {item.sequence}.
                </>
              ) : (
                <>
                  This problem uses <strong>{used} CM tickets</strong>: {correctiveTabs(item.sequence, used)} show the same ticket.
                </>
              )}
            </p>
            {item.ticketsReason && <p className="text-[#4B5563]">Reason: {item.ticketsReason}</p>}
          </div>
        </div>
      )}

      {item && !done && report && !continuation && (
        <p className="text-[12px] text-[#6B7280]">CM report draft saved {formatDateTime(report.updatedAt)}. Press Resolved to finish it.</p>
      )}

      {action && item && (
        <form onSubmit={runAction} className="space-y-3 rounded-md border border-[#BFD7EA] bg-[#F5F9FD] p-4">
          <h3 className="text-[13px] font-semibold text-[#2B3036]">{action === "close" ? `Close ${item.ticketCode}` : `Reopen ${item.ticketCode}`}</h3>
          <FieldLabel label={action === "close" ? "Note (optional)" : "Reason"} required={action !== "close"}>
            <textarea
              rows={4}
              required={action !== "close"}
              minLength={action === "close" ? undefined : 5}
              maxLength={2000}
              value={actionText}
              onChange={(e) => setActionText(e.target.value)}
              placeholder={action === "close" ? "e.g. Customer confirmed by phone." : "e.g. Customer reports the link dropped again at 14:20."}
              className={inputClass}
            />
          </FieldLabel>
          <p className="text-[12px] text-[#6B7280]">
            {action === "reopen"
              ? `The ticket goes back to Diagnosing with a fresh SLA target${k < record.quota ? ", and the next CM tab locks again until it is resolved" : ""}. Press Resolved again to update the CM report.`
              : "Close once the customer has confirmed the fix. A closed ticket is final: it can't be changed, reopened or deleted afterwards."}
          </p>
          <div className="flex justify-end gap-1">
            <TextButton onClick={() => setAction(null)}>Cancel</TextButton>
            <TextButton type="submit" tone="primary" disabled={saving || (action !== "close" && actionText.trim().length < 5)}>
              {saving ? "Saving..." : action === "close" ? "Close ticket" : "Reopen"}
            </TextButton>
          </div>
        </form>
      )}

      <form onSubmit={submit} className="space-y-4">
        {closed && (
          <p className="text-[12.5px] text-[#4B5563]">
            {item!.ticketCode} is closed{item!.closedAt ? ` (${formatDateTime(item!.closedAt)})` : ""}: its details are kept as they are and can no longer be changed.
          </p>
        )}
        <fieldset disabled={!formEditable} className={cn("space-y-4", !formEditable && "opacity-60")}>
          {/* Title and symptom on the left; classification and handling in two columns beside them. */}
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-3">
            <div className="lg:col-start-1 lg:row-start-1">
              <FieldLabel label="Corrective Title" required>
                <input type="text" required value={form.title} onChange={(e) => set("title", e.target.value)} className={inputClass} />
              </FieldLabel>
            </div>
            <div className="lg:col-start-1 lg:row-start-2 lg:row-span-3 flex flex-col [&>label]:flex [&>label]:flex-1 [&>label]:flex-col">
              <FieldLabel label="Symptom & Description" required>
                <textarea
                  rows={6}
                  required
                  value={form.description}
                  onChange={(e) => set("description", e.target.value)}
                  className={cn(inputClass, "flex-1 resize-y")}
                />
              </FieldLabel>
            </div>

            <div className="lg:col-start-2 lg:row-start-1">
              <FieldLabel label="Category" required>
                <select
                  value={form.category}
                  onChange={(e) => setForm((f) => ({ ...f, category: e.target.value, subcategory: CM_CATEGORIES[e.target.value]?.[0] ?? "General" }))}
                  className={inputClass}
                >
                  {CM_CATEGORY_NAMES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>
            <div className="lg:col-start-2 lg:row-start-2">
              <FieldLabel label="Sub Category" required>
                <select value={form.subcategory} onChange={(e) => set("subcategory", e.target.value)} className={inputClass}>
                  {(CM_CATEGORIES[form.category] ?? ["General"]).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>
            <div className="lg:col-start-2 lg:row-start-3">
              <FieldLabel label="Priority">
                <select
                  value={form.severity}
                  onChange={(e) => {
                    const severity = e.target.value;
                    // A new ticket follows the priority's default SLA until the date is edited by hand.
                    setForm((f) => ({ ...f, severity, dueDate: !item && !dueTouched ? toLocalInput(defaultSlaDue(severity)) : f.dueDate }));
                  }}
                  className={inputClass}
                >
                  {SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {s} ({SLA_HOURS_BY_SEVERITY[s]}h SLA)
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>
            <div className="lg:col-start-2 lg:row-start-4">
              <FieldLabel label="SLA Target">
                <input
                  type="datetime-local"
                  value={form.dueDate}
                  onChange={(e) => {
                    setDueTouched(true);
                    set("dueDate", e.target.value);
                  }}
                  className={inputClass}
                />
              </FieldLabel>
            </div>

            <div className="lg:col-start-3 lg:row-start-1">
              <FieldLabel label="Status">
                {done ? (
                  <input value={form.status} disabled className={`${inputClass} bg-[#F6F7F8]`} />
                ) : (
                  <select value={form.status} onChange={(e) => set("status", e.target.value)} className={inputClass}>
                    {WORK_STAGES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                )}
              </FieldLabel>
            </div>
            <div className="lg:col-start-3 lg:row-start-2">
              <FieldLabel label="Assigned Engineer">
                <select value={form.assigneeId} onChange={(e) => set("assigneeId", e.target.value)} className={inputClass}>
                  <option value="">— Unassigned —</option>
                  {(lookups?.users ?? []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>
            <div className="lg:col-start-3 lg:row-start-3">
              <FieldLabel label="Source" required>
                <select value={form.source} onChange={(e) => set("source", e.target.value)} className={inputClass}>
                  {CM_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>
            <div className="lg:col-start-3 lg:row-start-4">
              <FieldLabel label="Escalation Partner">
                <select value={form.partnerId} onChange={(e) => set("partnerId", e.target.value)} className={inputClass}>
                  <option value="">— None —</option>
                  {(lookups?.partners ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>
          </div>

          <FieldLabel label="Root Cause Analysis">
            <textarea rows={5} value={form.rootCause} onChange={(e) => set("rootCause", e.target.value)} className={inputClass} placeholder="Hardware fault, ISP degradation, config drift..." />
          </FieldLabel>
          <FieldLabel label="Resolution Detail" required={done}>
            {done ? (
              <textarea rows={9} required value={form.resolutionDetail} onChange={(e) => set("resolutionDetail", e.target.value)} className={inputClass} />
            ) : (
              <textarea
                rows={9}
                disabled
                value=""
                placeholder="Filled in from the CM report when the ticket is resolved (press Resolved)."
                className={cn(inputClass, "bg-[#F6F7F8]")}
              />
            )}
          </FieldLabel>
        </fieldset>

        {formEditable && (
          <div className="flex justify-end">
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-md bg-[#1668AC] hover:bg-[#0F4F86] text-white text-[13px] font-medium disabled:opacity-45">
              {saving ? "Saving..." : item ? `Save ${correctiveTabs(item.sequence, item.ticketsUsed)}` : `Log CM ${k}`}
            </button>
          </div>
        )}
      </form>

      {item && !continuation && <ActivityHistory entityType="corrective" entityId={item.id} canEdit={editable} />}

      <Dialog
        open={logOpen}
        title={`Log CM ${k}`}
        onClose={() => setLogOpen(false)}
        footer={
          <>
            <TextButton onClick={() => setLogOpen(false)}>Cancel</TextButton>
            <TextButton tone="primary" onClick={() => void logTicket()} disabled={saving || ticketReason.trim().length < 5}>
              {saving ? "Saving..." : "Confirm"}
            </TextButton>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="rounded-md border border-[#D9DEE3] bg-[#F6F7F8] px-3.5 py-2.5 text-[13px] text-[#2B3036]">
            {unlimited ? (
              <>
                Tickets available: <strong>Unlimited</strong>
                <span className="text-[#6B7280]"> (CM Option Unlimited on {record.service.serviceNumber})</span>
              </>
            ) : (
              <>
                Tickets available: <strong className="tabular-nums">{available}</strong> of {record.quota}
                <span className="text-[#6B7280]"> ({available > 1 ? `CM ${k}–${k + available - 1} are` : `CM ${k} is`} free)</span>
              </>
            )}
          </div>
          <FieldLabel label="Tickets used to solve this problem" required>
            <select value={ticketCount} onChange={(e) => setTicketCount(Number(e.target.value))} className={inputClass}>
              {Array.from({ length: canUse }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {ticketsText(n)} ({span(k, n)})
                </option>
              ))}
            </select>
          </FieldLabel>
          <FieldLabel label={`Why does this problem use ${ticketsText(ticketCount)}?`} required>
            <textarea
              rows={3}
              required
              minLength={5}
              maxLength={2000}
              value={ticketReason}
              onChange={(e) => setTicketReason(e.target.value)}
              placeholder={
                ticketCount > 1
                  ? "e.g. Two sites affected: core switch at HQ and the branch router both need on-site repair."
                  : "e.g. Single link failure on one site, fixed remotely."
              }
              className={inputClass}
            />
          </FieldLabel>
          <p className="text-[12px] text-[#6B7280]">
            {ticketCount > 1
              ? `${span(k + 1, ticketCount - 1)} will show a copy of this ticket's details and open together with CM ${k}. The next free tab unlocks once the ticket is resolved.`
              : "The next CM tab unlocks once this ticket is resolved."}
          </p>
        </div>
      </Dialog>

      {item && (
        <Dialog
          open={updateOpen}
          title={`Update Ticket · ${item.ticketCode}`}
          onClose={() => setUpdateOpen(false)}
          footer={
            <>
              <TextButton onClick={() => setUpdateOpen(false)}>Cancel</TextButton>
              <TextButton tone="primary" onClick={() => void updateTickets()} disabled={saving || ticketReason.trim().length < 5}>
                {saving ? "Saving..." : "Confirm"}
              </TextButton>
            </>
          }
        >
          <div className="space-y-3.5">
            <div className="rounded-md border border-[#D9DEE3] bg-[#F6F7F8] px-3.5 py-2.5 text-[13px] text-[#2B3036] space-y-0.5">
              <p>
                Tickets used now: <strong className="tabular-nums">{used}</strong> <span className="text-[#6B7280]">({span(k, used)})</span>
              </p>
              <p>
                Tickets available:{" "}
                {unlimited ? (
                  <strong>Unlimited</strong>
                ) : (
                  <>
                    <strong className="tabular-nums">{maxUpdate}</strong>
                    <span className="text-[#6B7280]">
                      {" "}
                      ({used} used by this ticket{extendable > 0 ? ` + ${span(k + used, extendable)} free` : ", no free tab right after it"})
                    </span>
                  </>
                )}
              </p>
            </div>
            <FieldLabel label="Tickets used to solve this problem" required>
              <select value={ticketCount} onChange={(e) => setTicketCount(Number(e.target.value))} className={inputClass}>
                {Array.from({ length: maxUpdate - minUpdate + 1 }, (_, i) => minUpdate + i).map((n) => (
                  <option key={n} value={n}>
                    {ticketsText(n)} ({span(k, n)}){n === used ? " · current" : ""}
                  </option>
                ))}
              </select>
            </FieldLabel>
            {!isLast && (
              <p className="text-[12px] text-[#6B7280]">A later CM ticket comes after this one, so it can't use fewer tickets (tabs stay in order).</p>
            )}
            <FieldLabel label={`Why does this problem use ${ticketsText(ticketCount)}?`} required>
              <textarea
                rows={3}
                required
                minLength={5}
                maxLength={2000}
                value={ticketReason}
                onChange={(e) => setTicketReason(e.target.value)}
                placeholder="e.g. The branch router also failed and needs a second on-site visit."
                className={inputClass}
              />
            </FieldLabel>
            {ticketCount !== used && (
              <p className="text-[12px] text-[#1F3B57]">
                {ticketCount > used
                  ? `${span(k + used, ticketCount - used)} will show this ticket too.`
                  : `${span(k + ticketCount, used - ticketCount)} will be free again.`}{" "}
                The change and the reason are recorded in the Activity History.
              </p>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
