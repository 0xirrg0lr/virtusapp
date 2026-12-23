"use client";

import React, { useEffect, useState } from "react";
import { Dialog, TextButton } from "@/components/Dialog";
import { FieldLabel, inputClass } from "@/components/FormFields";
import { MoneyInput } from "@/components/MoneyInput";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { cn, formatCurrency } from "@/lib/utils";
import type { ProductTargetItem } from "@/shared/types";

/** Share of a target reached, in whole percent (0 when there is no target). */
export function percentOf(achieved: number, target: number): number {
  return target > 0 ? Math.round((achieved / target) * 100) : 0;
}

/** "Rp 120.000.000 of Rp 200.000.000" with a bar and the percentage. */
export function Achievement({ achieved, target, compact = false }: { achieved: number; target: number; compact?: boolean }) {
  const pct = percentOf(achieved, target);
  const tone = pct >= 100 ? "bg-[#1F8A5B]" : pct >= 50 ? "bg-[#1668AC]" : "bg-[#D97706]";
  return (
    <div className={cn("min-w-0", compact ? "space-y-0.5" : "space-y-1")}>
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span className="truncate text-[#2B3036] tabular-nums">
          {formatCurrency(achieved)} <span className="text-[#6B7280]">of {formatCurrency(target)}</span>
        </span>
        <span className="shrink-0 font-semibold tabular-nums text-[#2B3036]">{target > 0 ? `${pct}%` : "—"}</span>
      </div>
      <div className="h-1.5 rounded-full bg-[#E4E8ED] overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
}

const dateOnly = (iso: string) => iso.slice(0, 10);

/** Add or edit a product's target of the year. `productId` fixes the product (opened from a product). */
export function TargetDialog({
  open,
  target,
  productId,
  onClose,
  onSaved,
}: {
  open: boolean;
  target: ProductTargetItem | null;
  productId?: number;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { lookups } = useAuth();
  const { notify } = useToast();
  const thisYear = new Date().getFullYear();
  const blank = (year: number) => ({
    productId: productId ? String(productId) : "",
    year,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    targetProductsIdr: 0,
    recognizedProductsIdr: 0,
    targetServicesIdr: 0,
  });
  const [form, setForm] = useState(() => blank(thisYear));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(
      target
        ? {
            productId: String(target.productId),
            year: target.year,
            startDate: dateOnly(target.startDate),
            endDate: dateOnly(target.endDate),
            targetProductsIdr: target.targetProductsIdr,
            recognizedProductsIdr: target.recognizedProductsIdr,
            targetServicesIdr: target.targetServicesIdr,
          }
        : blank(thisYear)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target]);

  /** A new year moves the period along with it while it is still the whole calendar year. */
  const setYear = (year: number) =>
    setForm((f) => ({
      ...f,
      year,
      ...(f.startDate === `${f.year}-01-01` && f.endDate === `${f.year}-12-31` && { startDate: `${year}-01-01`, endDate: `${year}-12-31` }),
    }));

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(target ? `/api/product-targets/${target.id}` : "/api/product-targets", {
        method: target ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, productId: Number(form.productId), year: Number(form.year) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to save the target", "error");
        return;
      }
      notify(target ? "Target updated" : "Target added");
      onClose();
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  const valid = Boolean(form.productId) && form.year >= 2000 && form.startDate && form.endDate && form.endDate >= form.startDate;
  return (
    <Dialog
      open={open}
      title={target ? `Target ${target.year} · ${target.productName}` : "New target"}
      onClose={onClose}
      footer={
        <>
          <TextButton onClick={onClose}>Cancel</TextButton>
          <TextButton tone="primary" onClick={() => void save()} disabled={saving || !valid}>
            {saving ? "Saving..." : "Save"}
          </TextButton>
        </>
      }
    >
      <div className="space-y-3.5">
        <FieldLabel label="Product" required>
          <select
            value={form.productId}
            disabled={Boolean(productId)}
            onChange={(e) => setForm({ ...form, productId: e.target.value })}
            className={inputClass}
          >
            <option value="">— Choose a product —</option>
            {(lookups?.products ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.status !== "Active" ? ` (${p.status})` : ""}
              </option>
            ))}
          </select>
        </FieldLabel>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <FieldLabel label="Year" required>
            <input type="number" min={2000} max={2100} value={form.year} onChange={(e) => setYear(Number(e.target.value))} className={inputClass} />
          </FieldLabel>
          <FieldLabel label="Start date" required>
            <input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className={inputClass} />
          </FieldLabel>
          <FieldLabel label="End date" required>
            <input type="date" value={form.endDate} min={form.startDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} className={inputClass} />
          </FieldLabel>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FieldLabel label="Target of the year – Products">
            <MoneyInput value={form.targetProductsIdr} onChange={(v) => setForm({ ...form, targetProductsIdr: v })} />
          </FieldLabel>
          <FieldLabel label="Recognize – Product">
            <MoneyInput value={form.recognizedProductsIdr} onChange={(v) => setForm({ ...form, recognizedProductsIdr: v })} />
          </FieldLabel>
        </div>
        <FieldLabel label="Target of the year – Services">
          <MoneyInput value={form.targetServicesIdr} onChange={(v) => setForm({ ...form, targetServicesIdr: v })} />
        </FieldLabel>
        <p className="text-[12px] text-[#6B7280]">
          <strong>Products</strong> achievement combines <strong>Recognize – Product</strong> above plus License prices of Recog Service Numbers in the
          period. <strong>Services</strong> achievement comes from Installation and Maintenance (PM + CM) prices of those Recog Service Numbers.
        </p>
      </div>
    </Dialog>
  );
}
