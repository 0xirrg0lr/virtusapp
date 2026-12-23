"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BellPlus, ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { GridTabs } from "@/components/grid/DataGrid";
import { Mono, Pill, RECORD_STATUS_TONE, SERVICE_STATUS_TONE, SegmentProgress, severityTone } from "@/components/grid/cells";
import { RecordModal } from "@/components/RecordModal";
import { MoneyInput } from "@/components/MoneyInput";
import { FieldLabel, FormActions, inputClass } from "@/components/FormFields";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { cn, formatCurrency, formatDate, formatDateTime, formatShortDate } from "@/lib/utils";
import {
  CM_OPTIONS,
  LICENSE_MAX_QTY,
  LICENSE_TYPES,
  MAINTENANCE_MAX_SLOTS,
  RECOG_STATUSES,
  SLA_TIERS,
  isCorrectiveDone,
  isUnlimitedCm,
} from "@/shared/constants";
import { choiceFromTypes, servicePrice, serviceStatusOf, typeChoiceProblem, typesFromChoice } from "@/shared/serviceRules";
import type { ServiceItem, ServiceLinkedRecords, ServiceSaveResponse } from "@/shared/types";

const DAY = 86_400_000;
const toDateInput = (v: string | Date) => new Date(v).toISOString().slice(0, 10);

const emptyForm = {
  serviceNumber: "",
  pid: "",
  title: "",
  // Service Type: Installation, and/or Maintenance with Preventive and/or Corrective under it.
  installation: false,
  maintenance: false,
  preventive: false,
  corrective: false,
  slaTier: "24x7 Platinum",
  // CM Option: Standard / Managed Service use the CM amount; Unlimited has no CM limit.
  cmOption: "Standard",
  // Price Service breakdown (each part shows only while its type is ticked); the total is calculated.
  installPriceIdr: 0,
  pmPriceIdr: 0,
  pmCount: 4,
  cmPriceIdr: 0,
  cmCount: 4,
  startDate: "",
  endDate: "",
  customerId: "",
  partnerId: "",
  productId: "",
  solutionId: "",
  // License of the product: type & quantity.
  licenseType: "",
  licenseQty: 0,
  // Revenue recognition, set by hand: Recog needs the date it was recognized (and closes the service).
  recogStatus: "Not Recog",
  recogDate: "",
  notes: "",
};
type Form = typeof emptyForm;
type LinkedTab = "implementation" | "corrective" | "preventive";

function formOf(row: ServiceItem): Form {
  return {
    serviceNumber: row.serviceNumber,
    pid: row.pid ?? "",
    title: row.title,
    ...choiceFromTypes(row.serviceTypes),
    slaTier: row.slaTier,
    cmOption: row.cmOption,
    installPriceIdr: row.installPriceIdr,
    pmPriceIdr: row.pmPriceIdr,
    pmCount: row.pmCount || 4,
    cmPriceIdr: row.cmPriceIdr,
    cmCount: row.cmCount || 4,
    startDate: toDateInput(row.startDate),
    endDate: toDateInput(row.endDate),
    customerId: String(row.customerId),
    partnerId: row.partnerId ? String(row.partnerId) : "",
    productId: row.productId ? String(row.productId) : "",
    solutionId: row.solutionId ? String(row.solutionId) : "",
    licenseType: row.licenseType ?? "",
    licenseQty: row.licenseQty,
    recogStatus: row.recogStatus,
    recogDate: row.recogDate ? toDateInput(row.recogDate) : "",
    notes: row.notes ?? "",
  };
}

const checkboxClass = "h-4 w-4 shrink-0 accent-[#1668AC]";
const thClass = "px-3 py-2 text-left text-[12px] font-semibold text-[#4B5563] whitespace-nowrap";
const tdClass = "px-3 py-2 align-top text-[12.5px] text-[#2B3036]";

/**
 * The Service Number window: register a new one or open one for editing. Used by the Service Numbers
 * page and, as a pop-up on the same page, by a Corrective / Preventive record's General Info.
 */
export function ServiceWindow({
  open,
  service,
  suggestedNumber,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** The service to edit; null registers a new one. */
  service: ServiceItem | null;
  /** Preview number offered for a new service (read-only; server assigns next sequential number). */
  suggestedNumber?: string;
  onClose: () => void;
  /** After a successful save (the window has already closed). */
  onSaved: () => Promise<void> | void;
}) {
  const { lookups, can } = useAuth();
  const { notify } = useToast();
  const router = useRouter();
  const [form, setForm] = useState<Form>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [linked, setLinked] = useState<ServiceLinkedRecords | null>(null);
  const [loadingLinked, setLoadingLinked] = useState(false);
  const [linkedTab, setLinkedTab] = useState<LinkedTab>("implementation");
  const editing = service;

  // Fill the form each time the window opens.
  useEffect(() => {
    if (!open) return;
    setForm(
      service
        ? formOf(service)
        : {
            ...emptyForm,
            serviceNumber: suggestedNumber ?? "",
            startDate: toDateInput(new Date()),
            endDate: toDateInput(new Date(Date.now() + 365 * DAY)),
            customerId: lookups?.customers[0]?.id ? String(lookups.customers[0].id) : "",
            productId: lookups?.products[0]?.id ? String(lookups.products[0].id) : "",
          }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, service]);

  // Load linked Implementation, Corrective, and Preventive records for existing Service Numbers.
  useEffect(() => {
    if (!open || !editing?.id) {
      setLinked(null);
      setLoadingLinked(false);
      return;
    }
    let cancelled = false;
    setLoadingLinked(true);
    fetch(`/api/services/${editing.id}/linked`, { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<ServiceLinkedRecords>) : null))
      .then((data) => {
        if (!cancelled) setLinked(data);
      })
      .catch(() => {
        if (!cancelled) setLinked(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingLinked(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, editing?.id, editing?.updatedAt]);

  const problem = typeChoiceProblem(form);
  /** What the status will be once saved: Closed when Recog, otherwise it follows the End Date. */
  const formStatus = form.endDate ? serviceStatusOf({ endDate: form.endDate, recogStatus: form.recogStatus }) : "Active";
  /** Live total of the breakdown, exactly as the server will store it. */
  const formPrice = servicePrice({ serviceTypes: typesFromChoice(form), ...form });
  const showPm = form.maintenance && form.preventive;
  const showCm = form.maintenance && form.corrective;
  const cmUnlimited = isUnlimitedCm(form.cmOption);
  /** A license belongs to a Product. */
  const licensed = Boolean(form.licenseType);

  // Automatic bottom tabs based on checked Service Types:
  // Installation → Implementation; Maintenance+Corrective → Corrective; Maintenance+Preventive → Preventive.
  const linkedTabs = useMemo(() => {
    const tabs: Array<{ key: LinkedTab; label: string }> = [];
    if (form.installation) {
      const n = linked?.implementations.length ?? 0;
      tabs.push({ key: "implementation", label: editing ? `Implementation (${n})` : "Implementation" });
    }
    if (showCm) {
      const n = linked?.corrective.tickets.length ?? 0;
      tabs.push({ key: "corrective", label: editing && linked?.corrective.record ? `Corrective (${n})` : "Corrective" });
    }
    if (showPm) {
      const n = linked?.preventive.visits.length ?? 0;
      tabs.push({ key: "preventive", label: editing && linked?.preventive.record ? `Preventive (${n})` : "Preventive" });
    }
    return tabs;
  }, [form.installation, showCm, showPm, editing, linked]);

  useEffect(() => {
    if (linkedTabs.length > 0 && !linkedTabs.some((t) => t.key === linkedTab)) {
      setLinkedTab(linkedTabs[0].key);
    }
  }, [linkedTabs, linkedTab]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem) {
      notify(problem, "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        pid: form.pid.trim() || null,
        title: form.title,
        serviceTypes: typesFromChoice(form),
        slaTier: form.slaTier,
        cmOption: form.cmOption,
        installPriceIdr: Number(form.installPriceIdr) || 0,
        pmPriceIdr: Number(form.pmPriceIdr) || 0,
        pmCount: Number(form.pmCount) || 0,
        cmPriceIdr: Number(form.cmPriceIdr) || 0,
        cmCount: cmUnlimited ? 0 : Number(form.cmCount) || 0,
        startDate: form.startDate,
        endDate: form.endDate,
        customerId: Number(form.customerId),
        partnerId: form.partnerId ? Number(form.partnerId) : null,
        productId: form.productId ? Number(form.productId) : null,
        solutionId: form.solutionId ? Number(form.solutionId) : null,
        licenseType: form.licenseType || null,
        licenseQty: form.licenseType ? Number(form.licenseQty) || 0 : 0,
        recogStatus: form.recogStatus,
        recogDate: form.recogStatus === "Recog" ? form.recogDate : null,
        notes: form.notes || null,
      };
      const res = await fetch(editing ? `/api/services/${editing.id}` : "/api/services", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data: Partial<ServiceSaveResponse> & { error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to save service number", "error");
        return;
      }
      const assigned = data.assigned ?? [];
      const nowClosed = Boolean(editing) && form.recogStatus === "Recog" && editing?.recogStatus !== "Recog";
      notify(
        `${editing ? "Service number updated." : "Service number registered."}${
          assigned.length ? ` Added to ${assigned.map((a) => `${a.menu} (${a.code})`).join(" and ")}.` : ""
        }${nowClosed ? " Status Closed: its Corrective / Preventive records are now PO/Closed." : ""}`
      );
      if (data.notes?.length) notify(data.notes.join(" "), "error");
      onClose();
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const availableSolutions = (lookups?.solutions ?? []).filter(
    (s) => !form.productId || !s.productId || String(s.productId) === form.productId || String(s.id) === form.solutionId
  );

  return (
    <RecordModal
      open={open}
      onClose={onClose}
      title={editing ? editing.title : "Register Service Number"}
      titleBadge={<Pill tone={SERVICE_STATUS_TONE[formStatus]}>{formStatus}</Pill>}
      subtitle={editing?.serviceNumber}
    >
      <form onSubmit={handleSave} data-record-form className="space-y-4">
        {/* Top 3-column detail layout:
            Col 1: Service Number, PID, Customer, Partner
            Col 2: Product, Solution, License Type, License Qty
            Col 3: Start Date, End Date, Recog, Recog Date */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-3">
          {/* Column 1 */}
          <div className="space-y-3">
            <FieldLabel label="Service Number">
              <input
                type="text"
                value={form.serviceNumber}
                disabled
                readOnly
                className={cn(inputClass, "bg-[#F6F7F8] text-[#6B7280] cursor-not-allowed")}
              />
            </FieldLabel>
            <FieldLabel label="PID">
              <input
                type="text"
                maxLength={64}
                value={form.pid}
                onChange={(e) => set("pid", e.target.value)}
                placeholder="Project ID"
                className={inputClass}
              />
            </FieldLabel>
            <FieldLabel label="Customer" required>
              <select required value={form.customerId} onChange={(e) => set("customerId", e.target.value)} className={inputClass}>
                <option value="">— Select —</option>
                {(lookups?.customers ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </FieldLabel>
            <FieldLabel label="Partner">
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

          {/* Column 2 */}
          <div className="space-y-3">
            <FieldLabel label="Product" required={licensed}>
              <select
                value={form.productId}
                required={licensed}
                onChange={(e) => {
                  const productId = e.target.value;
                  const curSol = (lookups?.solutions ?? []).find((s) => String(s.id) === form.solutionId);
                  const keepSolution = !curSol || !productId || !curSol.productId || String(curSol.productId) === productId;
                  setForm((f) => ({
                    ...f,
                    productId,
                    ...(keepSolution ? {} : { solutionId: "" }),
                  }));
                }}
                className={inputClass}
              >
                <option value="">— Select —</option>
                {(lookups?.products ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.status !== "Active" ? ` (${p.status})` : ""}
                  </option>
                ))}
              </select>
            </FieldLabel>
            <FieldLabel label="Solution">
              <select
                value={form.solutionId}
                onChange={(e) => {
                  const solutionId = e.target.value;
                  const chosen = (lookups?.solutions ?? []).find((s) => String(s.id) === solutionId);
                  setForm((f) => ({
                    ...f,
                    solutionId,
                    ...(chosen?.productId && !f.productId ? { productId: String(chosen.productId) } : {}),
                  }));
                }}
                className={inputClass}
              >
                <option value="">— Select —</option>
                {availableSolutions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.status !== "Active" ? ` (${s.status})` : ""}
                  </option>
                ))}
              </select>
            </FieldLabel>
            <FieldLabel label="License Type">
              <select
                value={form.licenseType}
                onChange={(e) => {
                  const licenseType = e.target.value;
                  // A type needs a Qty (start at 1); no type means no Qty.
                  setForm((f) => ({ ...f, licenseType, licenseQty: licenseType ? f.licenseQty || 1 : 0 }));
                }}
                className={inputClass}
              >
                <option value="">— None —</option>
                {LICENSE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t === "NFR" ? "NFR (Not For Resale)" : t}
                  </option>
                ))}
              </select>
            </FieldLabel>
            <FieldLabel label="License Qty" required={Boolean(form.licenseType)}>
              <input
                type="number"
                min={form.licenseType ? 1 : 0}
                max={LICENSE_MAX_QTY}
                required={Boolean(form.licenseType)}
                disabled={!form.licenseType}
                value={form.licenseType ? form.licenseQty : ""}
                placeholder={form.licenseType ? undefined : "Choose a type first"}
                onChange={(e) => set("licenseQty", Number(e.target.value))}
                className={inputClass}
              />
            </FieldLabel>
          </div>

          {/* Column 3 */}
          <div className="space-y-3">
            <FieldLabel label="Start Date" required>
              <input type="date" required value={form.startDate} onChange={(e) => set("startDate", e.target.value)} className={inputClass} />
            </FieldLabel>
            <FieldLabel label="End Date" required>
              <input
                type="date"
                required
                min={form.startDate || undefined}
                value={form.endDate}
                onChange={(e) => set("endDate", e.target.value)}
                className={inputClass}
              />
            </FieldLabel>
            <FieldLabel label="Recog">
              <select
                value={form.recogStatus}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    recogStatus: e.target.value,
                    recogDate: e.target.value === "Recog" ? f.recogDate || toDateInput(new Date()) : "",
                  }))
                }
                className={inputClass}
              >
                {RECOG_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </FieldLabel>
            <FieldLabel label="Recog Date" required={form.recogStatus === "Recog"}>
              <input
                type="date"
                required={form.recogStatus === "Recog"}
                disabled={form.recogStatus !== "Recog"}
                value={form.recogDate}
                onChange={(e) => set("recogDate", e.target.value)}
                className={inputClass}
              />
            </FieldLabel>
          </div>
        </div>

        <FieldLabel label="Service Name" required>
          <input type="text" required value={form.title} onChange={(e) => set("title", e.target.value)} className={inputClass} />
        </FieldLabel>

        <fieldset className="space-y-1.5">
          <legend className="text-[12px] font-medium text-[#4B5563]">
            Service Type<span className="text-rose-500 ml-0.5">*</span>
          </legend>
          <div className="rounded-md border border-[#C9D0D7] px-3.5 py-3 space-y-2.5">
            <label className="flex items-center gap-2.5 text-[13px] text-[#2B3036]">
              <input
                type="checkbox"
                className={checkboxClass}
                checked={form.installation}
                onChange={(e) => set("installation", e.target.checked)}
              />
              <span className="font-medium">Installation</span>
              <span className="text-[12px] text-[#6B7280]">added to the Implementation menu</span>
            </label>
            <label className="flex items-center gap-2.5 text-[13px] text-[#2B3036]">
              <input
                type="checkbox"
                className={checkboxClass}
                checked={form.maintenance}
                onChange={(e) => {
                  const checked = e.target.checked;
                  // Unticking Maintenance clears its two kinds so nothing hidden is saved.
                  setForm((f) => ({ ...f, maintenance: checked, ...(checked ? {} : { preventive: false, corrective: false }) }));
                }}
              />
              <span className="font-medium">Maintenance</span>
              <span className="text-[12px] text-[#6B7280]">choose Preventive, Corrective, or both</span>
            </label>
            {form.maintenance && (
              <div className="ml-[7px] space-y-2.5 border-l-2 border-[#E4E8ED] pl-5">
                <label className="flex items-center gap-2.5 text-[13px] text-[#2B3036]">
                  <input
                    type="checkbox"
                    className={checkboxClass}
                    checked={form.preventive}
                    onChange={(e) => set("preventive", e.target.checked)}
                  />
                  <span className="font-medium">Preventive</span>
                  <span className="text-[12px] text-[#6B7280]">added to the Preventive menu</span>
                </label>
                <label className="flex items-center gap-2.5 text-[13px] text-[#2B3036]">
                  <input
                    type="checkbox"
                    className={checkboxClass}
                    checked={form.corrective}
                    onChange={(e) => set("corrective", e.target.checked)}
                  />
                  <span className="font-medium">Corrective</span>
                  <span className="text-[12px] text-[#6B7280]">available in the Corrective menu</span>
                </label>
              </div>
            )}
          </div>
          {problem ? (
            // Plain guidance until a choice is started; amber when Maintenance is ticked with nothing under it.
            <p className={cn("text-[12px]", form.installation || form.maintenance ? "text-[#B45309]" : "text-[#6B7280]")}>{problem}</p>
          ) : (
            editing && (
              <p className="text-[12px] text-[#6B7280]">
                Types you tick now are added to their menu when you save. Unticking a type does not delete records already created.
              </p>
            )
          )}
        </fieldset>

        {/* SLA Tier & CM Option appear ONLY when Maintenance → Corrective is checked. */}
        {showCm && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel label="SLA Tier">
              <select value={form.slaTier} onChange={(e) => set("slaTier", e.target.value)} className={inputClass}>
                {SLA_TIERS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </FieldLabel>
            <FieldLabel label="CM Option">
              <select value={form.cmOption} onChange={(e) => set("cmOption", e.target.value)} className={inputClass}>
                {CM_OPTIONS.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </FieldLabel>
          </div>
        )}

        <fieldset className="space-y-1.5">
          <legend className="text-[12px] font-medium text-[#4B5563]">Price Service</legend>
          <div className="rounded-md border border-[#C9D0D7] px-3.5 py-3 space-y-3">
            {!form.installation && !showPm && !showCm && (
              <p className="text-[12.5px] text-[#6B7280]">Tick a Service Type above to enter its price.</p>
            )}
            {form.installation && (
              <FieldLabel label="Installation Total Price (IDR)">
                <MoneyInput value={form.installPriceIdr} onChange={(v) => set("installPriceIdr", v)} />
              </FieldLabel>
            )}
            {showPm && (
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_170px] gap-3">
                <FieldLabel label="PM Price (IDR)">
                  <MoneyInput value={form.pmPriceIdr} onChange={(v) => set("pmPriceIdr", v)} />
                </FieldLabel>
                <FieldLabel label="Amount of PM (visits)" required>
                  <input
                    type="number"
                    required
                    min={1}
                    max={MAINTENANCE_MAX_SLOTS}
                    value={form.pmCount}
                    onChange={(e) => set("pmCount", Number(e.target.value))}
                    className={inputClass}
                  />
                </FieldLabel>
              </div>
            )}
            {showCm && (
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_170px] gap-3">
                <FieldLabel label="CM Price (IDR)">
                  <MoneyInput value={form.cmPriceIdr} onChange={(v) => set("cmPriceIdr", v)} />
                </FieldLabel>
                {cmUnlimited ? (
                  <div className="space-y-1.5">
                    <span className="text-[12px] font-medium text-[#4B5563]">Amount of CM (tickets)</span>
                    <div className="flex min-h-[36px] items-center text-[13px] text-[#2B3036]">Unlimited (CM Option)</div>
                  </div>
                ) : (
                  <FieldLabel label="Amount of CM (tickets)" required>
                    <input
                      type="number"
                      required
                      min={1}
                      max={MAINTENANCE_MAX_SLOTS}
                      value={form.cmCount}
                      onChange={(e) => set("cmCount", Number(e.target.value))}
                      className={inputClass}
                    />
                  </FieldLabel>
                )}
              </div>
            )}
            {(showPm || showCm) && (
              <p className="text-[12px] text-[#6B7280]">
                The amounts set the tabs on this service&apos;s records:
                {showPm && ` Preventive 1–${form.pmCount || 0} (visits spread over the contract)`}
                {showPm && showCm && ";"}
                {showCm && (cmUnlimited ? " CM tabs as needed (unlimited)" : ` CM 1–${form.cmCount || 0}`)}.
              </p>
            )}
            <dl className="border-t border-[#E9ECEF] pt-2.5 space-y-1 text-[13px]">
              {form.installation && (
                <div className="flex justify-between gap-4">
                  <dt className="text-[#4B5563]">Installation</dt>
                  <dd className="tabular-nums">{formatCurrency(formPrice.install)}</dd>
                </div>
              )}
              {(showPm || showCm) && (
                <div className="flex justify-between gap-4">
                  <dt className="text-[#4B5563]">Maintenance (PM + CM)</dt>
                  <dd className="tabular-nums">{formatCurrency(formPrice.maintenance)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4 font-semibold text-[#2B3036]">
                <dt>Total Price Service</dt>
                <dd className="tabular-nums">{formatCurrency(formPrice.total)}</dd>
              </div>
            </dl>
          </div>
        </fieldset>

        {editing && (
          <button
            type="button"
            onClick={() => router.push(`/events?ref=${editing.serviceNumber}`)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-md border border-[#C9D0D7] py-2 text-[12.5px] font-medium text-[#2B3036] hover:bg-[#F6F7F8]"
          >
            <BellPlus className="w-4 h-4" />
            Schedule Renewal Email Reminder for {editing.serviceNumber}
          </button>
        )}

        {can("services:write") && <FormActions onCancel={onClose} saving={saving} disabled={Boolean(problem)} />}
      </form>

      {/* Automatic bottom tabs generated from checked Service Types */}
      {linkedTabs.length > 0 && (
        <section data-ignore-dirty className="pt-5 border-t border-[#D9DEE3] space-y-3">
          <GridTabs tabs={linkedTabs} value={linkedTab} onChange={setLinkedTab} />

          {loadingLinked ? (
            <div className="rounded-md border border-[#D9DEE3] px-4 py-4 text-[12.5px] text-[#6B7280]">Loading linked records...</div>
          ) : (
            <>
              {linkedTab === "implementation" && (
                <ImplementationLinkedTable
                  editing={Boolean(editing)}
                  rows={linked?.implementations ?? []}
                  onNavigate={onClose}
                />
              )}
              {linkedTab === "corrective" && (
                <CorrectiveLinkedTable
                  editing={Boolean(editing)}
                  data={linked?.corrective ?? { record: null, tickets: [] }}
                  onNavigate={onClose}
                />
              )}
              {linkedTab === "preventive" && (
                <PreventiveLinkedTable
                  editing={Boolean(editing)}
                  data={linked?.preventive ?? { record: null, visits: [] }}
                  onNavigate={onClose}
                />
              )}
            </>
          )}
        </section>
      )}
    </RecordModal>
  );
}

function ImplementationLinkedTable({
  editing,
  rows,
  onNavigate,
}: {
  editing: boolean;
  rows: ServiceLinkedRecords["implementations"];
  onNavigate: () => void;
}) {
  if (!editing || rows.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-[#D9DEE3] px-4 py-3 text-[12.5px] text-[#6B7280]">
        {editing
          ? "No Implementation project linked to this Service Number yet. Save after checking Installation to create one automatically."
          : "Save this Service Number to automatically create a linked Implementation project."}
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-md border border-[#D9DEE3] bg-white">
      <table className="min-w-full border-collapse">
        <thead className="bg-[#F6F7F8] border-b border-[#D9DEE3]">
          <tr>
            <th className={thClass}>Project</th>
            <th className={thClass}>Summary</th>
            <th className={thClass}>Type</th>
            <th className={thClass}>Phase</th>
            <th className={thClass}>Progress</th>
            <th className={thClass}>Milestones</th>
            <th className={thClass}>Target Go-Live</th>
            <th className={thClass}>Lead</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E9ECEF]">
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-[#F8FAFC]">
              <td className={`${tdClass} whitespace-nowrap`}>
                <Link
                  href={`/implementations?open=${r.id}`}
                  onClick={onNavigate}
                  className="inline-flex items-center gap-1 font-medium text-[#1668AC] hover:underline"
                >
                  <Mono>{r.projectCode}</Mono>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              </td>
              <td className={`${tdClass} min-w-[200px]`}>{r.title}</td>
              <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{r.projectType}</td>
              <td className={`${tdClass} whitespace-nowrap`}>
                <Pill tone={r.status === "Go-Live" ? "done" : "normal"}>{r.status}</Pill>
              </td>
              <td className={`${tdClass} whitespace-nowrap`}>
                <span className="inline-flex items-center gap-2">
                  <SegmentProgress ratio={r.progressPct / 100} />
                  <span className="tabular-nums">{r.progressPct}%</span>
                </span>
              </td>
              <td className={`${tdClass} whitespace-nowrap tabular-nums text-[#4B5563]`}>
                {r.milestonesDone}/{r.milestonesTotal}
              </td>
              <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{formatShortDate(r.targetGoLive)}</td>
              <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{r.leadName ?? "Unassigned"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CorrectiveLinkedTable({
  editing,
  data,
  onNavigate,
}: {
  editing: boolean;
  data: ServiceLinkedRecords["corrective"];
  onNavigate: () => void;
}) {
  const { record, tickets } = data;
  if (!editing || (!record && tickets.length === 0)) {
    return (
      <p className="rounded-md border border-dashed border-[#D9DEE3] px-4 py-3 text-[12.5px] text-[#6B7280]">
        {editing
          ? "No Corrective Maintenance record linked to this Service Number yet. Save after checking Maintenance → Corrective to create one automatically."
          : "Save this Service Number to automatically create a linked Corrective Maintenance record."}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {record && (
        <div className="overflow-x-auto rounded-md border border-[#D9DEE3] bg-white">
          <table className="min-w-full border-collapse">
            <thead className="bg-[#F6F7F8] border-b border-[#D9DEE3]">
              <tr>
                <th className={thClass}>Corrective Record</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Status Date</th>
                <th className={thClass}>Tickets Logged</th>
                <th className={thClass}>Resolved / Closed</th>
                <th className={`${thClass} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody>
              <tr className="hover:bg-[#F8FAFC]">
                <td className={`${tdClass} whitespace-nowrap`}>
                  <Link
                    href={`/corrective/${record.id}`}
                    onClick={onNavigate}
                    className="inline-flex items-center gap-1 font-medium text-[#1668AC] hover:underline"
                  >
                    <Mono>{record.recordCode}</Mono>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </td>
                <td className={`${tdClass} whitespace-nowrap`}>
                  <Pill tone={RECORD_STATUS_TONE[record.status]}>{record.status}</Pill>
                </td>
                <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{formatDate(record.statusDate)}</td>
                <td className={`${tdClass} whitespace-nowrap tabular-nums`}>
                  {record.used} / {record.unlimited ? "∞" : record.quota}
                </td>
                <td className={`${tdClass} whitespace-nowrap tabular-nums text-[#4B5563]`}>{record.done}</td>
                <td className={`${tdClass} whitespace-nowrap text-right`}>
                  <Link href={`/corrective/${record.id}`} onClick={onNavigate} className="font-medium text-[#1668AC] hover:underline">
                    Open Record
                  </Link>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {tickets.length === 0 ? (
        <p className="text-[12px] text-[#6B7280]">No corrective tickets logged yet. Open the Corrective record to log a ticket.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-[#D9DEE3] bg-white">
          <table className="min-w-full border-collapse">
            <thead className="bg-[#F6F7F8] border-b border-[#D9DEE3]">
              <tr>
                <th className={thClass}>CM</th>
                <th className={thClass}>Ticket</th>
                <th className={thClass}>Summary</th>
                <th className={thClass}>Priority</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Engineer</th>
                <th className={thClass}>Due / Resolved</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E9ECEF]">
              {tickets.map((t) => {
                const href = t.recordId ? `/corrective/${t.recordId}${t.sequence ? `?tab=${t.sequence}` : ""}` : `/corrective?open=${t.id}`;
                return (
                  <tr key={t.id} className="hover:bg-[#F8FAFC]">
                    <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>
                      {t.sequence ? (t.ticketsUsed > 1 ? `CM ${t.sequence}–${t.sequence + t.ticketsUsed - 1}` : `CM ${t.sequence}`) : "—"}
                    </td>
                    <td className={`${tdClass} whitespace-nowrap`}>
                      <Link href={href} onClick={onNavigate} className="inline-flex items-center gap-1 font-medium text-[#1668AC] hover:underline">
                        <Mono>{t.ticketCode}</Mono>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    </td>
                    <td className={`${tdClass} min-w-[180px]`}>{t.title}</td>
                    <td className={`${tdClass} whitespace-nowrap`}>
                      <Pill tone={severityTone(t.severity)}>{t.severity}</Pill>
                    </td>
                    <td className={`${tdClass} whitespace-nowrap`}>
                      <Pill tone={isCorrectiveDone(t.status) ? "done" : "normal"}>{t.status}</Pill>
                    </td>
                    <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{t.assigneeName ?? "Unassigned"}</td>
                    <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>
                      {t.resolvedAt ? formatDateTime(t.resolvedAt) : t.dueDate ? formatDateTime(t.dueDate) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PreventiveLinkedTable({
  editing,
  data,
  onNavigate,
}: {
  editing: boolean;
  data: ServiceLinkedRecords["preventive"];
  onNavigate: () => void;
}) {
  const { record, visits } = data;
  if (!editing || (!record && visits.length === 0)) {
    return (
      <p className="rounded-md border border-dashed border-[#D9DEE3] px-4 py-3 text-[12.5px] text-[#6B7280]">
        {editing
          ? "No Preventive Maintenance record linked to this Service Number yet. Save after checking Maintenance → Preventive to create one automatically."
          : "Save this Service Number to automatically create a linked Preventive Maintenance record."}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {record && (
        <div className="overflow-x-auto rounded-md border border-[#D9DEE3] bg-white">
          <table className="min-w-full border-collapse">
            <thead className="bg-[#F6F7F8] border-b border-[#D9DEE3]">
              <tr>
                <th className={thClass}>Preventive Record</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Status Date</th>
                <th className={thClass}>Visits Completed</th>
                <th className={`${thClass} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody>
              <tr className="hover:bg-[#F8FAFC]">
                <td className={`${tdClass} whitespace-nowrap`}>
                  <Link
                    href={`/preventive/${record.id}`}
                    onClick={onNavigate}
                    className="inline-flex items-center gap-1 font-medium text-[#1668AC] hover:underline"
                  >
                    <Mono>{record.recordCode}</Mono>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </td>
                <td className={`${tdClass} whitespace-nowrap`}>
                  <Pill tone={RECORD_STATUS_TONE[record.status]}>{record.status}</Pill>
                </td>
                <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{formatDate(record.statusDate)}</td>
                <td className={`${tdClass} whitespace-nowrap tabular-nums`}>
                  {record.done} / {record.quota} completed
                </td>
                <td className={`${tdClass} whitespace-nowrap text-right`}>
                  <Link href={`/preventive/${record.id}`} onClick={onNavigate} className="font-medium text-[#1668AC] hover:underline">
                    Open Record
                  </Link>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {visits.length === 0 ? (
        <p className="text-[12px] text-[#6B7280]">No preventive visits scheduled yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-[#D9DEE3] bg-white">
          <table className="min-w-full border-collapse">
            <thead className="bg-[#F6F7F8] border-b border-[#D9DEE3]">
              <tr>
                <th className={thClass}>Visit</th>
                <th className={thClass}>Plan Code</th>
                <th className={thClass}>Summary</th>
                <th className={thClass}>Scheduled</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Engineer</th>
                <th className={thClass}>Completed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E9ECEF]">
              {visits.map((v) => {
                const href = v.recordId ? `/preventive/${v.recordId}${v.sequence ? `?tab=${v.sequence}` : ""}` : `/preventive?open=${v.id}`;
                return (
                  <tr key={v.id} className="hover:bg-[#F8FAFC]">
                    <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{v.sequence ? `Preventive ${v.sequence}` : "—"}</td>
                    <td className={`${tdClass} whitespace-nowrap`}>
                      <Link href={href} onClick={onNavigate} className="inline-flex items-center gap-1 font-medium text-[#1668AC] hover:underline">
                        <Mono>{v.planCode}</Mono>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    </td>
                    <td className={`${tdClass} min-w-[180px]`}>{v.title}</td>
                    <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{formatDateTime(v.scheduledDate)}</td>
                    <td className={`${tdClass} whitespace-nowrap`}>
                      <Pill tone={v.status === "Completed" ? "done" : "normal"}>{v.status}</Pill>
                    </td>
                    <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{v.assigneeName ?? "Unassigned"}</td>
                    <td className={`${tdClass} whitespace-nowrap text-[#4B5563]`}>{v.lastCompletedAt ? formatDateTime(v.lastCompletedAt) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
