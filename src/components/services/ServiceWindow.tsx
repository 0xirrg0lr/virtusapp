"use client";

import React, { useEffect, useState } from "react";
import { BellPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { Pill, SERVICE_STATUS_TONE } from "@/components/grid/cells";
import { RecordModal } from "@/components/RecordModal";
import { MoneyInput } from "@/components/MoneyInput";
import { FieldLabel, FormActions, inputClass } from "@/components/FormFields";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { cn, formatCurrency } from "@/lib/utils";
import { CM_OPTIONS, LICENSE_MAX_QTY, LICENSE_TYPES, MAINTENANCE_MAX_SLOTS, RECOG_STATUSES, SLA_TIERS, isUnlimitedCm } from "@/shared/constants";
import { choiceFromTypes, servicePrice, serviceStatusOf, typeChoiceProblem, typesFromChoice } from "@/shared/serviceRules";
import type { ServiceItem, ServiceSaveResponse } from "@/shared/types";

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
  solutionCategoryId: "",
  // License of the product: its price counts toward the product's Products target.
  licenseType: "",
  licenseQty: 0,
  licensePriceIdr: 0,
  // Revenue recognition, set by hand: Recog needs the date it was recognized (and closes the service).
  recogStatus: "Not Recog",
  recogDate: "",
  picUserId: "",
  notes: "",
};
type Form = typeof emptyForm;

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
    solutionCategoryId: row.solutionCategoryId ? String(row.solutionCategoryId) : "",
    licenseType: row.licenseType ?? "",
    licenseQty: row.licenseQty,
    licensePriceIdr: row.licensePriceIdr,
    recogStatus: row.recogStatus,
    recogDate: row.recogDate ? toDateInput(row.recogDate) : "",
    picUserId: row.picUserId ? String(row.picUserId) : "",
    notes: row.notes ?? "",
  };
}

const checkboxClass = "h-4 w-4 shrink-0 accent-[#1668AC]";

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
  onDelete,
}: {
  open: boolean;
  /** The service to edit; null registers a new one. */
  service: ServiceItem | null;
  /** Number offered for a new service. */
  suggestedNumber?: string;
  onClose: () => void;
  /** After a successful save (the window has already closed). */
  onSaved: () => Promise<void> | void;
  /** Offer Delete in the window (Service Numbers page only). */
  onDelete?: () => Promise<void> | void;
}) {
  const { user, lookups, can } = useAuth();
  const { notify } = useToast();
  const router = useRouter();
  const [form, setForm] = useState<Form>(emptyForm);
  const [saving, setSaving] = useState(false);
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
            picUserId: user ? String(user.id) : "",
          }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, service]);

  const problem = typeChoiceProblem(form);
  /** What the status will be once saved: Closed when Recog, otherwise it follows the End Date. */
  const formStatus = form.endDate ? serviceStatusOf({ endDate: form.endDate, recogStatus: form.recogStatus }) : "Active";
  /** Live total of the breakdown, exactly as the server will store it. */
  const formPrice = servicePrice({ serviceTypes: typesFromChoice(form), ...form });
  const showPm = form.maintenance && form.preventive;
  const showCm = form.maintenance && form.corrective;
  const cmUnlimited = isUnlimitedCm(form.cmOption);
  /** A license (type or price) belongs to a Product. */
  const licensed = Boolean(form.licenseType || form.licensePriceIdr);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem) {
      notify(problem, "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        serviceNumber: form.serviceNumber,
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
        solutionCategoryId: form.solutionId && form.solutionCategoryId ? Number(form.solutionCategoryId) : null,
        licenseType: form.licenseType || null,
        licenseQty: form.licenseType ? Number(form.licenseQty) || 0 : 0,
        licensePriceIdr: Number(form.licensePriceIdr) || 0,
        recogStatus: form.recogStatus,
        recogDate: form.recogStatus === "Recog" ? form.recogDate : null,
        picUserId: form.picUserId ? Number(form.picUserId) : null,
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
  const solutionCategories = (lookups?.solutions ?? []).find((s) => String(s.id) === form.solutionId)?.categories ?? [];

  return (
    <RecordModal
      open={open}
      onClose={onClose}
      title={editing ? editing.title : "Register Service Number"}
      subtitle={editing?.serviceNumber}
      canDelete={Boolean(editing && onDelete && can("services:delete"))}
      onDelete={onDelete}
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FieldLabel label="Service Number" required>
            <input
              type="text"
              required
              value={form.serviceNumber}
              onChange={(e) => set("serviceNumber", e.target.value)}
              className={inputClass}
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
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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

        <fieldset className="space-y-1.5">
          <legend className="text-[12px] font-medium text-[#4B5563]">Product, Solution &amp; License</legend>
          <div className="rounded-md border border-[#C9D0D7] px-3.5 py-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                      ...(keepSolution ? {} : { solutionId: "", solutionCategoryId: "" }),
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
                      solutionCategoryId: "",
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
              <FieldLabel label="Category">
                <select
                  value={form.solutionCategoryId}
                  disabled={!form.solutionId || solutionCategories.length === 0}
                  onChange={(e) => set("solutionCategoryId", e.target.value)}
                  className={inputClass}
                >
                  <option value="">{form.solutionId && solutionCategories.length === 0 ? "— No categories —" : "— Select —"}</option>
                  {solutionCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
              <FieldLabel label="Product / License Price (IDR)">
                <MoneyInput value={form.licensePriceIdr} onChange={(v) => set("licensePriceIdr", v)} />
              </FieldLabel>
            </div>
            <p className="text-[12px] text-[#6B7280]">
              The License price counts toward the product&apos;s <strong>Products</strong> target; Installation and Maintenance count toward its{" "}
              <strong>Services</strong> target. The customer&apos;s page lists the products and licenses from their Service Numbers.
            </p>
          </div>
        </fieldset>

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
              <div className="flex justify-between gap-4">
                <dt className="text-[#4B5563]">Products (License)</dt>
                <dd className="tabular-nums">{formatCurrency(formPrice.products)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#4B5563]">Services (Installation + Maintenance)</dt>
                <dd className="tabular-nums">{formatCurrency(formPrice.services)}</dd>
              </div>
              {form.maintenance && (
                <div className="flex justify-between gap-4 pl-3 text-[12.5px]">
                  <dt className="text-[#6B7280]">of which Maintenance (PM + CM)</dt>
                  <dd className="tabular-nums text-[#6B7280]">{formatCurrency(formPrice.maintenance)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4 font-semibold text-[#2B3036]">
                <dt>Total Price Service</dt>
                <dd className="tabular-nums">{formatCurrency(formPrice.total)}</dd>
              </div>
            </dl>
          </div>
        </fieldset>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <span className="text-[12px] font-medium text-[#4B5563]">Status</span>
            <div className="flex min-h-[36px] items-center">
              <Pill tone={SERVICE_STATUS_TONE[formStatus]}>{formStatus}</Pill>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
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
        </div>
        <p className="-mt-2 text-[12px] text-[#6B7280]">
          Status is automatic: Active when created, Expiring Soon once 3 months or less are left to the End Date, Expired when the End Date is
          reached, and Closed once Recog is set (its Corrective / Preventive records then become PO/Closed).
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
        <p className="-mt-2 text-[12px] text-[#6B7280]">
          Recog: the revenue is recognized. Its prices count on the Dashboard and toward the product&apos;s target for the period holding the Recog
          Date (License → Products; Installation + Maintenance → Services).
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FieldLabel label="Assigned PIC">
            <select value={form.picUserId} onChange={(e) => set("picUserId", e.target.value)} className={inputClass}>
              <option value="">— Unassigned —</option>
              {(lookups?.users ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </FieldLabel>
        </div>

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
    </RecordModal>
  );
}
