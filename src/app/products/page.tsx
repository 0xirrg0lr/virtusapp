"use client";

// Products & Solutions: Products (name, logo, description, Active / Not Active) with their targets of
// the year; Solutions (with optional parent Product, name, description, Active / EOL / EOS) with their
// categories; and every product's Targets (including manual Recognize - Product + Recog Service Numbers).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { DataGrid, GridPage, GridSelect, GridTabs, type GridColumn } from "@/components/grid/DataGrid";
import { DetailList } from "@/components/grid/DetailPane";
import { Pill } from "@/components/grid/cells";
import { RecordModal } from "@/components/RecordModal";
import { FieldLabel, FormActions, inputClass } from "@/components/FormFields";
import { LogoUpload } from "@/components/LogoUpload";
import { TextButton } from "@/components/Dialog";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { Achievement, TargetDialog } from "@/components/products/targets";
import { formatCurrency, formatDate } from "@/lib/utils";
import { PRODUCT_STATUSES, SOLUTION_STATUSES, SOLUTION_STATUS_LABELS } from "@/shared/constants";
import type { ProductItem, ProductTargetItem, SolutionItem } from "@/shared/types";

const PAGE_TABS = [
  { key: "products", label: "Products" },
  { key: "solutions", label: "Solutions" },
  { key: "targets", label: "Targets" },
] as const;
type PageTab = (typeof PAGE_TABS)[number]["key"];

const SOLUTION_TONE = { Active: "normal", EOL: "high", EOS: "critical" } as const;
const productLogoUrl = (p: ProductItem) => `/api/products/${p.id}/logo?v=${encodeURIComponent(p.updatedAt)}`;

async function errorOf(res: Response, fallback: string): Promise<string> {
  return ((await res.json().catch(() => ({}))) as { error?: string }).error || fallback;
}

export default function ProductsPage() {
  const { user, can, refreshLookups } = useAuth();
  const { notify } = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<PageTab>("products");
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [solutions, setSolutions] = useState<SolutionItem[]>([]);
  const [targets, setTargets] = useState<ProductTargetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [yearFilter, setYearFilter] = useState("ALL");

  // Windows
  const [product, setProduct] = useState<ProductItem | "new" | null>(null);
  const [solution, setSolution] = useState<SolutionItem | "new" | null>(null);
  const [targetDialog, setTargetDialog] = useState<{ target: ProductTargetItem | null; productId?: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, s, t] = await Promise.all(
        ["/api/products", "/api/solutions", "/api/product-targets"].map((u) =>
          fetch(u, { cache: "no-store" }).then((r) => (r.ok ? r.json() : { items: [] }))
        )
      );
      setProducts(p.items ?? []);
      setSolutions(s.items ?? []);
      setTargets(t.items ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  // Keep open windows in step with the reloaded lists.
  useEffect(() => {
    setProduct((cur) => (cur && cur !== "new" ? products.find((p) => p.id === cur.id) ?? null : cur));
  }, [products]);
  useEffect(() => {
    setSolution((cur) => (cur && cur !== "new" ? solutions.find((s) => s.id === cur.id) ?? null : cur));
  }, [solutions]);

  const reloadAll = async () => {
    await Promise.all([load(), refreshLookups()]);
  };

  const q = search.toLowerCase().trim();
  const productRows = useMemo(
    () => products.filter((p) => !q || `${p.name} ${p.description} ${p.status}`.toLowerCase().includes(q)),
    [products, q]
  );
  const solutionRows = useMemo(
    () =>
      solutions.filter(
        (s) => !q || `${s.name} ${s.productName ?? ""} ${s.description} ${s.status} ${s.categories.map((c) => c.name).join(" ")}`.toLowerCase().includes(q)
      ),
    [solutions, q]
  );
  const years = useMemo(() => [...new Set(targets.map((t) => t.year))].sort((a, b) => b - a), [targets]);
  const targetRows = useMemo(
    () =>
      targets.filter(
        (t) => (yearFilter === "ALL" || String(t.year) === yearFilter) && (!q || `${t.productName} ${t.year}`.toLowerCase().includes(q))
      ),
    [targets, yearFilter, q]
  );

  const deleteProduct = async (row: ProductItem | null) => {
    if (!row) return;
    const ok = await confirm({
      title: "Delete product",
      message: `Delete ${row.name}? Its targets and user assignments go with it to the Recycle Bin.${row.serviceCount ? ` ${row.serviceCount} Service Number(s) will no longer name a product.` : ""}`,
      tone: "danger",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    const res = await fetch(`/api/products/${row.id}`, { method: "DELETE" });
    if (!res.ok) return notify(await errorOf(res, "Failed to delete the product"), "error");
    notify(`${row.name} moved to the Recycle Bin`);
    setProduct(null);
    await reloadAll();
  };

  const deleteSolution = async (row: SolutionItem | null) => {
    if (!row) return;
    const ok = await confirm({
      title: "Delete solution",
      message: `Delete ${row.name} and its ${row.categories.length} categor${row.categories.length === 1 ? "y" : "ies"}? It goes to the Recycle Bin.`,
      tone: "danger",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    const res = await fetch(`/api/solutions/${row.id}`, { method: "DELETE" });
    if (!res.ok) return notify(await errorOf(res, "Failed to delete the solution"), "error");
    notify(`${row.name} moved to the Recycle Bin`);
    setSolution(null);
    await reloadAll();
  };

  const deleteTarget = async (row: ProductTargetItem | null) => {
    if (!row) return;
    if (!(await confirm({ title: "Delete target", message: `Delete the ${row.year} target of ${row.productName}?`, tone: "danger", confirmLabel: "Delete" }))) return;
    const res = await fetch(`/api/product-targets/${row.id}`, { method: "DELETE" });
    if (!res.ok) return notify(await errorOf(res, "Failed to delete the target"), "error");
    notify("Target deleted");
    await load();
  };

  const productColumns: GridColumn<ProductItem>[] = [
    {
      key: "hasLogo",
      header: "Logo",
      width: 104,
      value: (r) => (r.hasLogo ? "Yes" : "No"),
      render: (r) =>
        r.hasLogo ? (
          <span className="inline-flex h-8 w-[80px] items-center justify-center rounded border border-[#E5E7EB] bg-white px-1 py-0.5 overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={productLogoUrl(r)} alt="" loading="lazy" className="h-full w-full object-contain" />
          </span>
        ) : (
          <span className="text-[12px] text-[#9AA5B1]">—</span>
        ),
    },
    { key: "name", header: "Product Name", width: 220, wrap: true },
    { key: "description", header: "Description", width: 280, wrap: true },
    { key: "status", header: "Status", width: 110, render: (r) => <Pill tone={r.status === "Active" ? "normal" : "low"}>{r.status}</Pill> },
    { key: "serviceCount", header: "Service Numbers", width: 120, align: "right" },
    { key: "targetCount", header: "Targets", width: 80, align: "right" },
    { key: "assigned", header: "Assigned To", width: 220, wrap: true, value: (r) => r.assignedUsers.map((u) => u.name).join(", ") },
  ];

  const solutionColumns: GridColumn<SolutionItem>[] = [
    { key: "productName", header: "Product", width: 170, wrap: true, value: (r) => r.productName ?? "—" },
    { key: "name", header: "Solution", width: 210, wrap: true },
    { key: "categories", header: "Categories", width: 260, wrap: true, value: (r) => r.categories.map((c) => c.name).join(", ") },
    { key: "description", header: "Description", width: 240, wrap: true },
    {
      key: "status",
      header: "Status",
      width: 150,
      render: (r) => (
        <Pill tone={SOLUTION_TONE[r.status as keyof typeof SOLUTION_TONE] ?? "low"}>
          {SOLUTION_STATUS_LABELS[r.status as keyof typeof SOLUTION_STATUS_LABELS] ?? r.status}
        </Pill>
      ),
    },
    { key: "serviceCount", header: "Service Numbers", width: 120, align: "right" },
  ];

  const targetColumns: GridColumn<ProductTargetItem>[] = [
    { key: "productName", header: "Product", width: 190, wrap: true },
    { key: "year", header: "Year", width: 70, align: "right" },
    { key: "period", header: "Period", width: 190, value: (r) => r.startDate, render: (r) => `${formatDate(r.startDate)} – ${formatDate(r.endDate)}` },
    {
      key: "recognizedProductsIdr",
      header: "Recognize – Product",
      width: 160,
      align: "right",
      value: (r) => r.recognizedProductsIdr,
      render: (r) => <span className="tabular-nums">{formatCurrency(r.recognizedProductsIdr)}</span>,
    },
    {
      key: "products",
      header: "Products (achieved / target)",
      width: 250,
      value: (r) => r.achievedProductsIdr,
      render: (r) => <Achievement achieved={r.achievedProductsIdr} target={r.targetProductsIdr} compact />,
    },
    {
      key: "services",
      header: "Services (achieved / target)",
      width: 250,
      value: (r) => r.achievedServicesIdr,
      render: (r) => <Achievement achieved={r.achievedServicesIdr} target={r.targetServicesIdr} compact />,
    },
    { key: "recogServiceCount", header: "Recog SNs", width: 90, align: "right" },
  ];

  return (
    <AppShell>
      <GridPage>
        <section className="bg-white border border-[#D9DEE3] rounded-lg px-4 pt-3">
          <h1 className="text-[16px] font-semibold text-[#2B3036] pb-2">Products &amp; Solutions</h1>
          <GridTabs tabs={[...PAGE_TABS]} value={tab} onChange={setTab} />
        </section>

        {tab === "products" && (
          <DataGrid
            title="Products"
            columns={productColumns}
            rows={productRows}
            getRowId={(r) => r.id}
            loading={loading}
            exportName="products"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search product, description..."
            onRefresh={() => void load()}
            onOpen={(r) => setProduct(r)}
            actions={[
              { label: "New", onClick: () => setProduct("new"), hidden: !can("products:write") },
              { label: "Open", needsSelection: true, onClick: (r) => r && setProduct(r) },
              { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("products:delete"), onClick: (r) => void deleteProduct(r) },
            ]}
            detail={(r) => (
              <DetailList
                items={[
                  ["Description", r.description || "—"],
                  ["Service Numbers", String(r.serviceCount)],
                  ["Assigned To", r.assignedUsers.map((u) => u.name).join(", ") || "Nobody yet (Team → user → Product Assigned)"],
                  ["Targets", String(r.targetCount)],
                ]}
              />
            )}
          />
        )}

        {tab === "solutions" && (
          <DataGrid
            title="Solutions"
            columns={solutionColumns}
            rows={solutionRows}
            getRowId={(r) => r.id}
            loading={loading}
            exportName="solutions"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search product, solution, category..."
            onRefresh={() => void load()}
            onOpen={(r) => setSolution(r)}
            actions={[
              { label: "New", onClick: () => setSolution("new"), hidden: !can("products:write") },
              { label: "Open", needsSelection: true, onClick: (r) => r && setSolution(r) },
              { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("products:delete"), onClick: (r) => void deleteSolution(r) },
            ]}
          />
        )}

        {tab === "targets" && (
          <DataGrid
            title="Targets"
            columns={targetColumns}
            rows={targetRows}
            getRowId={(r) => r.id}
            loading={loading}
            exportName="product-targets"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search product, year..."
            onRefresh={() => void load()}
            onOpen={(r) => can("products:write") && setTargetDialog({ target: r })}
            actions={[
              { label: "New", onClick: () => setTargetDialog({ target: null }), hidden: !can("products:write") },
              { label: "Edit", needsSelection: true, hidden: !can("products:write"), onClick: (r) => r && setTargetDialog({ target: r }) },
              { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("products:write"), onClick: (r) => void deleteTarget(r) },
            ]}
            filters={
              <GridSelect
                label="Year"
                value={yearFilter}
                onChange={setYearFilter}
                options={[{ value: "ALL", label: "All years" }, ...years.map((y) => ({ value: String(y), label: String(y) }))]}
              />
            }
            emptyMessage="No targets yet. Add one per product and year."
          />
        )}
      </GridPage>

      <ProductWindow
        product={product}
        targets={product && product !== "new" ? targets.filter((t) => t.productId === product.id) : []}
        onClose={() => setProduct(null)}
        onSaved={async (saved) => {
          await reloadAll();
          setProduct(saved);
        }}
        onDelete={(p) => void deleteProduct(p)}
        onTarget={(target, productId) => setTargetDialog({ target, productId })}
        onDeleteTarget={(t) => void deleteTarget(t)}
      />

      <SolutionWindow
        solution={solution}
        products={products}
        onClose={() => setSolution(null)}
        onSaved={async (saved) => {
          await reloadAll();
          setSolution(saved);
        }}
        onDelete={(s) => void deleteSolution(s)}
      />

      <TargetDialog
        open={targetDialog !== null}
        target={targetDialog?.target ?? null}
        productId={targetDialog?.productId}
        onClose={() => setTargetDialog(null)}
        onSaved={load}
      />
    </AppShell>
  );
}

// ---- Product window: Details, then (once saved) its Targets -------------------------------------

function ProductWindow({
  product,
  targets,
  onClose,
  onSaved,
  onDelete,
  onTarget,
  onDeleteTarget,
}: {
  product: ProductItem | "new" | null;
  targets: ProductTargetItem[];
  onClose: () => void;
  onSaved: (saved: ProductItem) => Promise<void>;
  onDelete: (p: ProductItem) => void;
  onTarget: (target: ProductTargetItem | null, productId: number) => void;
  onDeleteTarget: (t: ProductTargetItem) => void;
}) {
  const { can } = useAuth();
  const { notify } = useToast();
  const existing = product && product !== "new" ? product : null;
  const [view, setView] = useState<"details" | "targets">("details");
  const [form, setForm] = useState({ name: "", description: "", status: "Active", logo: "", logoRemoved: false });
  const [saving, setSaving] = useState(false);
  const [cleanSeq, setCleanSeq] = useState(0);
  const canWrite = can("products:write");

  const openId = existing?.id ?? (product === "new" ? "new" : null);
  useEffect(() => {
    if (!openId) return;
    setView("details");
    setForm(
      existing
        ? { name: existing.name, description: existing.description, status: existing.status, logo: "", logoRemoved: false }
        : { name: "", description: "", status: "Active", logo: "", logoRemoved: false }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name,
        description: form.description,
        status: form.status,
      };
      if (form.logo) payload.logo = form.logo;
      else if (form.logoRemoved) payload.logo = null;

      const res = await fetch(existing ? `/api/products/${existing.id}` : "/api/products", {
        method: existing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return notify(data.error || "Failed to save the product", "error");
      notify(existing ? "Product updated" : `${data.item.name} added: you can now add its targets`);
      setForm((f) => ({ ...f, logo: "", logoRemoved: false }));
      setCleanSeq((n) => n + 1);
      await onSaved({
        ...data.item,
        serviceCount: existing?.serviceCount ?? 0,
        targetCount: existing?.targetCount ?? 0,
        assignedUsers: existing?.assignedUsers ?? [],
      });
      if (!existing) setView("targets");
    } finally {
      setSaving(false);
    }
  };

  return (
    <RecordModal
      open={product !== null}
      onClose={onClose}
      title={existing ? existing.name : "New Product"}
      subtitle={existing?.status}
      cleanKey={cleanSeq}
      canDelete={Boolean(existing && can("products:delete"))}
      onDelete={() => {
        if (existing) onDelete(existing);
      }}
    >
      {existing && (
        <div className="mb-4">
          <GridTabs
            tabs={[
              { key: "details", label: "Details" },
              { key: "targets", label: `Targets (${targets.length})` },
            ]}
            value={view}
            onChange={setView}
          />
        </div>
      )}

      {view === "details" && (
        <form onSubmit={save} data-record-form className="space-y-4">
          {!existing && (
            <p className="text-[12.5px] text-[#4B5563]">Enter the product first. Once it is saved, its Targets tab opens so you can add targets of the year.</p>
          )}
          <fieldset disabled={!canWrite} className="space-y-4">
            <LogoUpload
              label="Product Logo"
              helpText="PNG, JPEG, WebP or SVG. Automatically trimmed and sized to a fixed 600 × 240 frame."
              value={form.logo}
              savedUrl={existing?.hasLogo ? productLogoUrl(existing) : null}
              removed={form.logoRemoved}
              disabled={!canWrite}
              onChange={(logo) => setForm((f) => ({ ...f, logo, logoRemoved: false }))}
              onRemove={() => setForm((f) => ({ ...f, logo: "", logoRemoved: true }))}
              onError={(msg) => notify(msg, "error")}
            />
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_200px] gap-3">
              <FieldLabel label="Product Name" required>
                <input type="text" required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
              </FieldLabel>
              <FieldLabel label="Status">
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputClass}>
                  {PRODUCT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>
            <FieldLabel label="Description">
              <textarea rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputClass} />
            </FieldLabel>
          </fieldset>
          {canWrite && <FormActions onCancel={onClose} saving={saving} />}
        </form>
      )}

      {view === "targets" && existing && (
        <div className="space-y-3" data-ignore-dirty>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12.5px] text-[#4B5563]">Targets of the year for {existing.name}, reached by Recognize – Product and Recog Service Numbers.</p>
            {canWrite && (
              <TextButton tone="primary" onClick={() => onTarget(null, existing.id)}>
                <span className="inline-flex items-center gap-1.5">
                  <Plus className="w-4 h-4" /> Add target
                </span>
              </TextButton>
            )}
          </div>
          {targets.length === 0 ? (
            <p className="rounded-md border border-dashed border-[#D9DEE3] px-4 py-3 text-[12.5px] text-[#6B7280]">No targets yet.</p>
          ) : (
            <ul className="divide-y divide-[#E9ECEF] rounded-md border border-[#D9DEE3]">
              {targets.map((t) => (
                <li key={t.id} className="px-4 py-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-semibold text-[#2B3036]">
                      {t.year}{" "}
                      <span className="font-normal text-[#6B7280]">
                        · {formatDate(t.startDate)} – {formatDate(t.endDate)} · Recognize – Product {formatCurrency(t.recognizedProductsIdr)} · {t.recogServiceCount} Recog Service Number{t.recogServiceCount === 1 ? "" : "s"}
                      </span>
                    </p>
                    {canWrite && (
                      <div className="flex gap-1">
                        <button type="button" onClick={() => onTarget(t, existing.id)} aria-label="Edit target" className="p-1.5 text-[#1668AC] hover:bg-[#EDF2F6] rounded-md">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button type="button" onClick={() => onDeleteTarget(t)} aria-label="Delete target" className="p-1.5 text-[#B42318] hover:bg-[#FEF2F2] rounded-md">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                    <div>
                      <p className="text-[11.5px] font-medium text-[#6B7280] mb-0.5">Products · target {formatCurrency(t.targetProductsIdr)}</p>
                      <Achievement achieved={t.achievedProductsIdr} target={t.targetProductsIdr} />
                    </div>
                    <div>
                      <p className="text-[11.5px] font-medium text-[#6B7280] mb-0.5">Services · target {formatCurrency(t.targetServicesIdr)}</p>
                      <Achievement achieved={t.achievedServicesIdr} target={t.targetServicesIdr} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </RecordModal>
  );
}

// ---- Solution window: Details (with parent Product), then (once saved) its Categories ------------

function SolutionWindow({
  solution,
  products,
  onClose,
  onSaved,
  onDelete,
}: {
  solution: SolutionItem | "new" | null;
  products: ProductItem[];
  onClose: () => void;
  onSaved: (saved: SolutionItem) => Promise<void>;
  onDelete: (s: SolutionItem) => void;
}) {
  const { can } = useAuth();
  const { notify } = useToast();
  const confirm = useConfirm();
  const existing = solution && solution !== "new" ? solution : null;
  const [view, setView] = useState<"details" | "categories">("details");
  const [form, setForm] = useState({ productId: "", name: "", description: "", status: "Active" });
  const [newCategory, setNewCategory] = useState("");
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [cleanSeq, setCleanSeq] = useState(0);
  const canWrite = can("products:write");

  const openId = existing?.id ?? (solution === "new" ? "new" : null);
  useEffect(() => {
    if (!openId) return;
    setView("details");
    setNewCategory("");
    setRenaming(null);
    setForm(
      existing
        ? {
            productId: existing.productId ? String(existing.productId) : "",
            name: existing.name,
            description: existing.description,
            status: existing.status,
          }
        : { productId: "", name: "", description: "", status: "Active" }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  const call = async (url: string, method: string, body: unknown, done: string) => {
    setSaving(true);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to save", "error");
        return false;
      }
      notify(done);
      await onSaved(data.item as SolutionItem);
      return true;
    } finally {
      setSaving(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      productId: form.productId ? Number(form.productId) : null,
      name: form.name,
      description: form.description,
      status: form.status,
    };
    const ok = await call(
      existing ? `/api/solutions/${existing.id}` : "/api/solutions",
      existing ? "PATCH" : "POST",
      payload,
      existing ? "Solution updated" : `${form.name} saved: now add its categories`
    );
    if (ok) {
      setCleanSeq((n) => n + 1);
      if (!existing) setView("categories");
    }
  };

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!existing || !newCategory.trim()) return;
    if (await call(`/api/solutions/${existing.id}/categories`, "POST", { name: newCategory }, `Category ${newCategory.trim()} added`)) setNewCategory("");
  };

  const rename = async () => {
    if (!existing || !renaming || !renaming.name.trim()) return;
    if (await call(`/api/solutions/${existing.id}/categories/${renaming.id}`, "PATCH", { name: renaming.name }, "Category renamed")) setRenaming(null);
  };

  const removeCategory = async (c: { id: number; name: string }) => {
    if (!existing) return;
    if (!(await confirm({ title: "Delete category", message: `Delete the category ${c.name}? Service Numbers that use it keep the solution, without a category.`, tone: "danger", confirmLabel: "Delete" }))) return;
    await call(`/api/solutions/${existing.id}/categories/${c.id}`, "DELETE", undefined, `Category ${c.name} deleted`);
  };

  return (
    <RecordModal
      open={solution !== null}
      onClose={onClose}
      title={existing ? existing.name : "New Solution"}
      subtitle={existing ? [existing.productName, SOLUTION_STATUS_LABELS[existing.status as keyof typeof SOLUTION_STATUS_LABELS]].filter(Boolean).join(" · ") : undefined}
      cleanKey={cleanSeq}
      canDelete={Boolean(existing && can("products:delete"))}
      onDelete={() => {
        if (existing) onDelete(existing);
      }}
    >
      {existing && (
        <div className="mb-4">
          <GridTabs
            tabs={[
              { key: "details", label: "Details" },
              { key: "categories", label: `Categories (${existing.categories.length})` },
            ]}
            value={view}
            onChange={setView}
          />
        </div>
      )}

      {view === "details" && (
        <form onSubmit={save} data-record-form className="space-y-4">
          {!existing && <p className="text-[12.5px] text-[#4B5563]">Enter the solution first. Once it is saved, add its categories in the Categories tab.</p>}
          <fieldset disabled={!canWrite} className="space-y-4">
            <FieldLabel label="Product (Parent)">
              <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} className={inputClass}>
                <option value="">— No parent product —</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.status !== "Active" ? ` (${p.status})` : ""}
                  </option>
                ))}
              </select>
            </FieldLabel>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_200px] gap-3">
              <FieldLabel label="Solution" required>
                <input type="text" required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
              </FieldLabel>
              <FieldLabel label="Status">
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputClass}>
                  {SOLUTION_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {SOLUTION_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>
            <FieldLabel label="Description">
              <textarea rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputClass} />
            </FieldLabel>
          </fieldset>
          {canWrite && <FormActions onCancel={onClose} saving={saving} />}
        </form>
      )}

      {view === "categories" && existing && (
        <div className="space-y-3" data-ignore-dirty>
          {canWrite && (
            <form onSubmit={addCategory} className="flex items-end gap-2">
              <div className="flex-1">
                <FieldLabel label="New category">
                  <input type="text" maxLength={120} value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="e.g. Firewall" className={inputClass} />
                </FieldLabel>
              </div>
              <button type="submit" disabled={saving || !newCategory.trim()} className="h-9 px-4 rounded-md bg-[#1668AC] hover:bg-[#0F4F86] text-white text-[13px] font-medium disabled:opacity-45">
                Add
              </button>
            </form>
          )}
          {existing.categories.length === 0 ? (
            <p className="rounded-md border border-dashed border-[#D9DEE3] px-4 py-3 text-[12.5px] text-[#6B7280]">No categories yet.</p>
          ) : (
            <ul className="divide-y divide-[#E9ECEF] rounded-md border border-[#D9DEE3]">
              {existing.categories.map((c) => (
                <li key={c.id} className="flex items-center gap-2 px-3 py-2">
                  {renaming?.id === c.id ? (
                    <>
                      <input
                        autoFocus
                        value={renaming.name}
                        maxLength={120}
                        onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void rename();
                          }
                        }}
                        className={inputClass}
                      />
                      <TextButton tone="primary" onClick={() => void rename()} disabled={saving || !renaming.name.trim()}>
                        Save
                      </TextButton>
                      <TextButton onClick={() => setRenaming(null)}>Cancel</TextButton>
                    </>
                  ) : (
                    <>
                      <span className="flex-1 text-[13px] text-[#2B3036]">{c.name}</span>
                      {canWrite && (
                        <>
                          <button type="button" onClick={() => setRenaming({ id: c.id, name: c.name })} aria-label={`Rename ${c.name}`} className="p-1.5 text-[#1668AC] hover:bg-[#EDF2F6] rounded-md">
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button type="button" onClick={() => void removeCategory(c)} aria-label={`Delete ${c.name}`} className="p-1.5 text-[#B42318] hover:bg-[#FEF2F2] rounded-md">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </RecordModal>
  );
}
