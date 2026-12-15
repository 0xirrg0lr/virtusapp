"use client";

import React, { useState } from "react";
import { CheckCheck, CheckSquare, Plus, Square, X } from "lucide-react";
import { Pill } from "@/components/grid/cells";
import { TextButton } from "@/components/Dialog";
import { ActivityHistory } from "@/components/records/ActivityHistory";
import { FieldLabel, inputClass } from "@/components/FormFields";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { LockedNotice } from "@/components/maintenance/RecordTabs";
import { cn, formatDateTime, toLocalInput } from "@/lib/utils";
import { PM_CATEGORIES, PM_CATEGORY_NAMES, PREVENTIVE_STAGES } from "@/shared/constants";
import { pmScheduleInfo } from "@/shared/pm";
import type { ChecklistItem, MaintenanceSlot, PreventiveItem, PreventiveRecordItem } from "@/shared/types";

/** Stages chosen in the form; "Completed" goes through Complete visit. */
const WORK_STAGES = PREVENTIVE_STAGES.filter((s) => s !== "Completed");
const SCHEDULE_TONE = { overdue: "critical", late: "critical", "due-today": "high", "due-soon": "high", upcoming: "normal", "on-time": "done" } as const;

/** One "Preventive k" tab: the planned visit, its checklist, and Complete visit. */
export function PreventiveVisitPanel({
  record,
  slot,
  onChanged,
}: {
  record: PreventiveRecordItem;
  slot: MaintenanceSlot<PreventiveItem>;
  onChanged: () => Promise<void>;
}) {
  const { lookups, can } = useAuth();
  const { notify } = useToast();
  const canWrite = can("maintenance:write");
  const visit = slot.item;
  const k = slot.sequence;
  const completed = visit?.status === "Completed";
  const editable = canWrite && !slot.locked && Boolean(visit);

  const [form, setForm] = useState(() => ({
    title: visit?.title ?? "",
    description: visit?.description ?? "",
    status: visit?.status ?? "Scheduled",
    category: visit?.category ?? "Other",
    subcategory: visit?.subcategory ?? "General",
    scheduledDate: toLocalInput(visit?.scheduledDate),
    completionNotes: visit?.completionNotes ?? "",
    checklist: (visit?.checklist ?? []) as ChecklistItem[],
    assigneeId: visit?.assigneeId ? String(visit.assigneeId) : "",
  }));
  const [newStep, setNewStep] = useState("");
  const [saving, setSaving] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [findings, setFindings] = useState("");
  const [notifyCustomer, setNotifyCustomer] = useState(Boolean(record.service.customerEmail));

  if (!visit) {
    return (
      <div className="space-y-3">
        <h2 className="text-[15px] font-semibold text-[#2B3036]">
          Preventive {k} of {record.quota}
        </h2>
        <p className="text-[13px] text-[#6B7280]">This visit isn&apos;t planned yet. Save the Service Number again to plan visits for its PM amount.</p>
      </div>
    );
  }

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const addStep = () => {
    if (!newStep.trim()) return;
    set("checklist", [...form.checklist, { id: `chk-${Date.now()}`, label: newStep.trim(), done: false }]);
    setNewStep("");
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/maintenance/preventive/${visit.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title,
          description: form.description,
          ...(!completed && { status: form.status }),
          category: form.category,
          subcategory: form.subcategory,
          scheduledDate: form.scheduledDate ? new Date(form.scheduledDate).toISOString() : visit.scheduledDate,
          ...(completed && { completionNotes: form.completionNotes || null }),
          checklist: form.checklist,
          assigneeId: form.assigneeId ? Number(form.assigneeId) : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to save the visit", "error");
        return;
      }
      notify(`Preventive ${k} updated`);
      await onChanged();
    } finally {
      setSaving(false);
    }
  };

  const complete = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/maintenance/preventive/${visit.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completionNotes: findings, scheduleNext: false, notifyCustomer: notifyCustomer && Boolean(record.service.customerEmail) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not complete the visit", "error");
        return;
      }
      notify(`${visit.planCode} completed${k < record.quota ? ` · Preventive ${k + 1} is open` : ""}`);
      setCompleting(false);
      await onChanged();
    } finally {
      setSaving(false);
    }
  };

  const schedule = pmScheduleInfo(visit, Date.now());
  const openChecks = form.checklist.filter((c) => !c.done);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-[#2B3036]">
            Preventive {k} of {record.quota}
            <span className="ml-2 font-normal text-[#6B7280] tabular-nums">{visit.planCode}</span>
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#6B7280]">
            <Pill tone={completed ? "done" : "normal"}>{visit.status}</Pill>
            {!slot.locked && <Pill tone={SCHEDULE_TONE[schedule.state]} className="min-w-0">{schedule.label}</Pill>}
            <span>Visit {formatDateTime(visit.scheduledDate)}</span>
          </div>
        </div>
        {editable && !completed && (
          <TextButton
            tone="primary"
            onClick={() => {
              setFindings(visit.completionNotes ?? "");
              setCompleting(true);
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              <CheckCheck className="w-4 h-4" /> Complete visit
            </span>
          </TextButton>
        )}
      </div>

      {slot.locked && (
        <LockedNotice>
          Preventive {k} opens once Preventive {k - 1} is completed. Its date is planned and can be changed then.
        </LockedNotice>
      )}

      {completing && (
        <form onSubmit={complete} className="space-y-3 rounded-md border border-[#BFD7EA] bg-[#F5F9FD] p-4">
          <h3 className="text-[13px] font-semibold text-[#2B3036]">Complete {visit.planCode}</h3>
          {openChecks.length > 0 && (
            <p className="text-[12.5px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-md px-3 py-2">
              {openChecks.length} checklist step(s) not ticked: {openChecks.map((c) => c.label).join(", ")}. Explain in the report, or tick and save them first.
            </p>
          )}
          <FieldLabel label="Findings & actions performed" required>
            <textarea
              rows={4}
              required
              minLength={5}
              maxLength={5000}
              value={findings}
              onChange={(e) => setFindings(e.target.value)}
              placeholder="e.g. Battery self-test passed, load 42%, firmware updated to 3.1.2, no alarms in the last 90 days."
              className={inputClass}
            />
          </FieldLabel>
          <label className={cn("flex items-start gap-2 text-[13px]", record.service.customerEmail ? "text-[#2B3036]" : "text-[#8A94A0]")}>
            <input
              type="checkbox"
              className="mt-0.5"
              disabled={!record.service.customerEmail}
              checked={notifyCustomer && Boolean(record.service.customerEmail)}
              onChange={(e) => setNotifyCustomer(e.target.checked)}
            />
            <span>
              Email the PM report to the customer
              {record.service.customerEmail ? ` (${record.service.customerEmail})` : " (no customer contact email)"}
            </span>
          </label>
          <p className="text-[12px] text-[#6B7280]">{k < record.quota ? `Completing opens Preventive ${k + 1}.` : "This is the last planned visit."}</p>
          <div className="flex justify-end gap-1">
            <TextButton onClick={() => setCompleting(false)}>Cancel</TextButton>
            <TextButton type="submit" tone="primary" disabled={saving || findings.trim().length < 5}>
              {saving ? "Completing..." : "Complete visit"}
            </TextButton>
          </div>
        </form>
      )}

      <form onSubmit={save} className="space-y-4">
        <fieldset disabled={!editable} className={cn("space-y-4", !editable && "opacity-60")}>
          <FieldLabel label="Visit Title" required>
            <input type="text" required value={form.title} onChange={(e) => set("title", e.target.value)} className={inputClass} />
          </FieldLabel>
          <FieldLabel label="Scope & Description" required>
            <textarea rows={3} required value={form.description} onChange={(e) => set("description", e.target.value)} className={inputClass} />
          </FieldLabel>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel label="Category" required>
              <select
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value, subcategory: PM_CATEGORIES[e.target.value]?.[0] ?? "General" }))}
                className={inputClass}
              >
                {PM_CATEGORY_NAMES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </FieldLabel>
            <FieldLabel label="Item Type" required>
              <select value={form.subcategory} onChange={(e) => set("subcategory", e.target.value)} className={inputClass}>
                {(PM_CATEGORIES[form.category] ?? ["General"]).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </FieldLabel>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FieldLabel label="Visit Date & Time" required>
              <input type="datetime-local" required value={form.scheduledDate} onChange={(e) => set("scheduledDate", e.target.value)} className={inputClass} />
            </FieldLabel>
            <FieldLabel label="Status">
              {completed ? (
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

          <section className="border border-[#D9DEE3] rounded-lg overflow-hidden">
            <header className="flex items-center justify-between px-3 py-2 border-b border-[#D9DEE3] bg-[#F6F7F8]">
              <h3 className="text-[13px] font-semibold text-[#2B3036]">
                Inspection Checklist ({form.checklist.filter((c) => c.done).length}/{form.checklist.length})
              </h3>
            </header>
            <ul className="divide-y divide-[#E9ECEF]">
              {form.checklist.map((c) => (
                <li key={c.id} className="flex items-center gap-2 px-3 py-1.5">
                  <button
                    type="button"
                    onClick={() => set("checklist", form.checklist.map((x) => (x.id === c.id ? { ...x, done: !x.done } : x)))}
                    aria-pressed={c.done}
                    className="flex flex-1 items-center gap-2.5 text-left text-[13px] py-0.5"
                  >
                    {c.done ? <CheckSquare className="w-4 h-4 text-[#1668AC] shrink-0" /> : <Square className="w-4 h-4 text-[#8A94A0] shrink-0" />}
                    <span className={c.done ? "line-through text-[#6B7280]" : "text-[#2B3036]"}>{c.label}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove step ${c.label}`}
                    onClick={() => set("checklist", form.checklist.filter((x) => x.id !== c.id))}
                    className="p-1 text-[#8A94A0] hover:text-[#B42318]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
              {form.checklist.length === 0 && <li className="px-3 py-2 text-[12.5px] text-[#6B7280]">No steps yet.</li>}
            </ul>
            <div className="flex gap-2 p-2 border-t border-[#E9ECEF]">
              <input
                type="text"
                value={newStep}
                onChange={(e) => setNewStep(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addStep();
                  }
                }}
                placeholder="Add a checklist step…"
                className={inputClass}
              />
              <button
                type="button"
                onClick={addStep}
                className="px-3 rounded-md border border-[#C9D0D7] text-[12.5px] font-medium hover:bg-[#EEF1F4] shrink-0 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          </section>

          {completed && (
            <FieldLabel label="Completion Report" required>
              <textarea rows={3} required value={form.completionNotes} onChange={(e) => set("completionNotes", e.target.value)} className={inputClass} />
            </FieldLabel>
          )}
        </fieldset>

        {editable && (
          <div className="flex justify-end">
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-md bg-[#1668AC] hover:bg-[#0F4F86] text-white text-[13px] font-medium disabled:opacity-45">
              {saving ? "Saving..." : `Save Preventive ${k}`}
            </button>
          </div>
        )}
      </form>

      <ActivityHistory entityType="preventive" entityId={visit.id} canEdit={editable} />
    </div>
  );
}
