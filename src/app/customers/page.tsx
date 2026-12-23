"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { DataGrid, GridPage, GridTabs, type GridColumn } from "@/components/grid/DataGrid";
import { DetailList } from "@/components/grid/DetailPane";
import { Mono, Pill, SERVICE_STATUS_TONE } from "@/components/grid/cells";
import { RecordModal } from "@/components/RecordModal";
import { FieldLabel, FormActions, inputClass } from "@/components/FormFields";
import { LogoUpload } from "@/components/LogoUpload";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import type { CustomerItem, CustomerLicense, PartnerItem } from "@/shared/types";

type CustomerRow = CustomerItem;
type PartnerRow = PartnerItem;

/** Names are unique per list, ignoring case and extra spaces (the server checks the same way). */
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** The products a customer has, once each: "FortiGate 100F, FortiAnalyzer". */
const productList = (licenses: CustomerLicense[]) => [...new Set(licenses.map((l) => l.productName).filter(Boolean))].join(", ");

/** "FortiGate 100F (10 × Subscription), FortiAnalyzer" — Qty summed per product and license type. */
function licenseSummary(licenses: CustomerLicense[]): string {
  const totals = new Map<string, { product: string; type: string | null; qty: number }>();
  for (const l of licenses) {
    if (!l.productName) continue;
    const key = `${l.productName}|${l.licenseType ?? ""}`;
    const entry = totals.get(key) ?? { product: l.productName, type: l.licenseType, qty: 0 };
    entry.qty += l.licenseType ? l.licenseQty : 0;
    totals.set(key, entry);
  }
  return [...totals.values()]
    .map((t) => (t.type ? `${t.product} (${t.qty.toLocaleString("id-ID")} × ${t.type})` : t.product))
    .join(", ");
}

/** The customer's products and licenses, one row per Service Number (read-only: edited on the service). */
function CustomerLicenses({ licenses }: { licenses: CustomerLicense[] }) {
  return (
    <section className="border border-[#D9DEE3] rounded-lg overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#D9DEE3] bg-[#F6F7F8]">
        <h3 className="text-[13px] font-semibold text-[#2B3036]">Products &amp; Licenses ({licenses.length})</h3>
        <span className="text-[11.5px] text-[#6B7280]">From the customer&apos;s Service Numbers; edit them there</span>
      </header>
      {licenses.length === 0 ? (
        <p className="px-3 py-3 text-[12.5px] text-[#6B7280]">No Service Numbers yet. A Service Number&apos;s Product, Solution and License show here.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-[12.5px]">
            <thead>
              <tr className="text-left text-[#4B5563] border-b border-[#E9ECEF]">
                <th className="px-3 py-1.5 font-medium">Product</th>
                <th className="px-3 py-1.5 font-medium">Solution</th>
                <th className="px-3 py-1.5 font-medium">License Type</th>
                <th className="px-3 py-1.5 font-medium text-right">License Qty</th>
                <th className="px-3 py-1.5 font-medium">Service Number</th>
                <th className="px-3 py-1.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E9ECEF]">
              {licenses.map((l) => (
                <tr key={l.serviceId} className="align-top">
                  <td className="px-3 py-1.5 text-[#2B3036]">
                    {l.productName ?? "—"}
                    {l.productSku && <span className="ml-1 text-[#6B7280]">({l.productSku})</span>}
                  </td>
                  <td className="px-3 py-1.5 text-[#4B5563]">{[l.solutionName, l.solutionCategoryName].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-3 py-1.5 text-[#4B5563]">{l.licenseType ?? "—"}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-[#2B3036]">{l.licenseType ? l.licenseQty.toLocaleString("id-ID") : "—"}</td>
                  <td className="px-3 py-1.5">
                    <Link href={`/services?open=${l.serviceId}`} className="text-[#1668AC] hover:underline">
                      <Mono>{l.serviceNumber}</Mono>
                    </Link>
                    <div className="text-[#6B7280]">{l.serviceTitle}</div>
                  </td>
                  <td className="px-3 py-1.5">
                    <Pill tone={SERVICE_STATUS_TONE[l.serviceStatus]}>{l.serviceStatus}</Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The saved logo (the version changes the address whenever the customer is saved). */
const logoUrl = (c: CustomerRow) => `/api/customers/${c.id}/logo?v=${encodeURIComponent(c.updatedAt)}`;

export default function CustomersPartnersPage() {
  const { user, lookups, can, refreshLookups } = useAuth();
  const { notify } = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<"customers" | "partners">("customers");
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [partners, setPartners] = useState<PartnerRow[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [onlyMine, setOnlyMine] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRow | null>(null);
  const [editingPartner, setEditingPartner] = useState<PartnerRow | null>(null);
  const [saving, setSaving] = useState(false);

  const [custForm, setCustForm] = useState({
    name: "",
    industry: "",
    tier: "Enterprise",
    status: "Active",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    address: "",
    notes: "",
    managerId: "",
    // A newly chosen logo (data URL); "" keeps the saved one.
    logo: "",
  });

  const [partnerForm, setPartnerForm] = useState({
    name: "",
    partnerType: "Vendor / Principal",
    tier: "Gold",
    specialization: "",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    escalationEmail: "",
    address: "",
    status: "Active",
    notes: "",
  });

  const loadAll = useCallback(async () => {
    const [cRes, pRes] = await Promise.all([
      fetch("/api/customers", { cache: "no-store" }),
      fetch("/api/partners", { cache: "no-store" }),
    ]);
    if (cRes.ok) {
      const cData = await cRes.json();
      setCustomers(cData.items ?? []);
      if (!selectedId && cData.items?.[0]) setSelectedId(cData.items[0].id);
    }
    if (pRes.ok) {
      const pData = await pRes.json();
      setPartners(pData.items ?? []);
    }
  }, [selectedId]);

  useEffect(() => {
    if (user) void loadAll();
  }, [user, loadAll]);

  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (onlyMine && user && c.managerId !== user.id) return false;
      const q = search.toLowerCase().trim();
      if (!q) return true;
      return `${c.code} ${c.name} ${c.industry} ${c.contactName} ${c.contactEmail}`
        .toLowerCase()
        .includes(q);
    });
  }, [customers, onlyMine, user, search]);

  const filteredPartners = useMemo(() => {
    return partners.filter((p) => {
      const q = search.toLowerCase().trim();
      if (!q) return true;
      return `${p.code} ${p.name} ${p.partnerType} ${p.specialization} ${p.contactName}`
        .toLowerCase()
        .includes(q);
    });
  }, [partners, search]);

  // Another customer / partner with the same name (shown under the name and blocks Save).
  const customerClash = useMemo(() => {
    const key = nameKey(custForm.name);
    return key ? customers.find((c) => c.id !== editingCustomer?.id && nameKey(c.name) === key) ?? null : null;
  }, [customers, custForm.name, editingCustomer]);
  const partnerClash = useMemo(() => {
    const key = nameKey(partnerForm.name);
    return key ? partners.find((p) => p.id !== editingPartner?.id && nameKey(p.name) === key) ?? null : null;
  }, [partners, partnerForm.name, editingPartner]);

  const openCreate = () => {
    if (tab === "customers") {
      setEditingCustomer(null);
      setEditingPartner(null);
      setCustForm({
        name: "",
        industry: "",
        tier: "Enterprise",
        status: "Active",
        contactName: "",
        contactEmail: "",
        contactPhone: "",
        address: "",
        notes: "",
        managerId: user ? String(user.id) : "",
        logo: "",
      });
    } else {
      setEditingPartner(null);
      setEditingCustomer(null);
      setPartnerForm({
        name: "",
        partnerType: "Vendor / Principal",
        tier: "Gold",
        specialization: "",
        contactName: "",
        contactEmail: "",
        contactPhone: "",
        escalationEmail: "",
        address: "",
        status: "Active",
        notes: "",
      });
    }
    setModalOpen(true);
  };

  const openEditCustomer = (c: CustomerRow) => {
    setEditingCustomer(c);
    setEditingPartner(null);
    setCustForm({
      name: c.name,
      industry: c.industry,
      tier: c.tier,
      status: c.status,
      contactName: c.contactName,
      contactEmail: c.contactEmail,
      contactPhone: c.contactPhone ?? "",
      address: c.address ?? "",
      notes: c.notes ?? "",
      managerId: c.managerId ? String(c.managerId) : "",
      logo: "",
    });
    setModalOpen(true);
  };

  const openEditPartner = (p: PartnerRow) => {
    setEditingPartner(p);
    setEditingCustomer(null);
    setPartnerForm({
      name: p.name,
      partnerType: p.partnerType,
      tier: p.tier,
      specialization: p.specialization,
      contactName: p.contactName,
      contactEmail: p.contactEmail,
      contactPhone: p.contactPhone ?? "",
      escalationEmail: p.escalationEmail ?? "",
      address: p.address ?? "",
      status: p.status,
      notes: p.notes ?? "",
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (tab === "customers") {
        // A new customer needs its logo first: reports take the customer logo from here.
        if (!editingCustomer && !custForm.logo) {
          notify("Upload the customer's logo first", "error");
          return;
        }
        const { logo, ...fields } = custForm;
        const res = await fetch(
          editingCustomer ? `/api/customers/${editingCustomer.id}` : "/api/customers",
          {
            method: editingCustomer ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...fields,
              ...(logo && { logo }),
              managerId: custForm.managerId ? Number(custForm.managerId) : null,
            }),
          }
        );
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          notify(data.error || "Failed to save customer", "error");
          return;
        }
        notify(editingCustomer ? "Customer updated" : "Customer added");
      } else {
        const res = await fetch(
          editingPartner ? `/api/partners/${editingPartner.id}` : "/api/partners",
          {
            method: editingPartner ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(partnerForm),
          }
        );
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          notify(data.error || "Failed to save business partner", "error");
          return;
        }
        notify(editingPartner ? "Business partner updated" : "Business partner added");
      }
      setModalOpen(false);
      await Promise.all([loadAll(), refreshLookups()]);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (tab === "customers" && editingCustomer) {
      const res = await fetch(`/api/customers/${editingCustomer.id}`, { method: "DELETE" });
      if (res.ok) {
        notify("Customer deleted");
        setModalOpen(false);
        await Promise.all([loadAll(), refreshLookups()]);
      }
    } else if (tab === "partners" && editingPartner) {
      const res = await fetch(`/api/partners/${editingPartner.id}`, { method: "DELETE" });
      if (res.ok) {
        notify("Partner deleted");
        setModalOpen(false);
        await Promise.all([loadAll(), refreshLookups()]);
      }
    }
  };

  const activeCustomersCount = customers.filter((c) => c.status === "Active").length;
  const activePct =
    customers.length > 0 ? Math.round((activeCustomersCount / customers.length) * 100) : 100;

  const deleteCustomer = async (row: CustomerRow | null) => {
    if (!row || !(await confirm({ title: "Delete customer", message: `Delete ${row.name}? It goes to the Recycle Bin with its service numbers and records.`, tone: "danger", confirmLabel: "Delete" }))) return;
    const res = await fetch(`/api/customers/${row.id}`, { method: "DELETE" });
    if (res.ok) {
      notify("Customer deleted");
      await Promise.all([loadAll(), refreshLookups()]);
    } else {
      notify("Unable to delete customer", "error");
    }
  };

  const deletePartner = async (row: PartnerRow | null) => {
    if (!row || !(await confirm({ title: "Delete partner", message: `Delete ${row.name}? It goes to the Recycle Bin.`, tone: "danger", confirmLabel: "Delete" }))) return;
    const res = await fetch(`/api/partners/${row.id}`, { method: "DELETE" });
    if (res.ok) {
      notify("Partner deleted");
      await Promise.all([loadAll(), refreshLookups()]);
    } else {
      notify("Unable to delete partner", "error");
    }
  };

  const statusPill = (status: string) => (
    <Pill tone={status === "Active" ? "normal" : status === "Inactive" || status === "Churned" ? "critical" : "low"}>{status}</Pill>
  );

  const customerColumns: GridColumn<CustomerRow>[] = [
    { key: "code", header: "Code", width: 110, render: (r) => <Mono>{r.code}</Mono> },
    {
      key: "hasLogo",
      header: "Logo",
      width: 104,
      value: (r) => (r.hasLogo ? "Yes" : "No"),
      render: (r) =>
        r.hasLogo ? (
          <span className="inline-flex h-8 w-[80px] items-center justify-center rounded border border-[#E5E7EB] bg-white px-1 py-0.5 overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logoUrl(r)} alt="" loading="lazy" className="h-full w-full object-contain" />
          </span>
        ) : (
          <span className="text-[12px] font-medium text-[#B45309]">Missing</span>
        ),
    },
    { key: "name", header: "Customer", width: 200 },
    { key: "industry", header: "Industry", width: 150 },
    { key: "tier", header: "Tier", width: 110 },
    { key: "status", header: "Status", width: 130, render: (r) => statusPill(r.status) },
    { key: "contactName", header: "Contact", width: 160 },
    { key: "contactEmail", header: "Email", width: 220 },
    { key: "contactPhone", header: "Phone", width: 150 },
    { key: "serviceCount", header: "Services", width: 90, align: "right" },
    ...(can("services:read")
      ? [{ key: "products", header: "Products", width: 220, wrap: true, value: (r: CustomerRow) => productList(r.licenses) } satisfies GridColumn<CustomerRow>]
      : []),
    { key: "managerName", header: "Account Manager", width: 160 },
  ];

  const partnerColumns: GridColumn<PartnerRow>[] = [
    { key: "code", header: "Code", width: 110, render: (r) => <Mono>{r.code}</Mono> },
    { key: "name", header: "Partner", width: 200 },
    { key: "partnerType", header: "Type", width: 130 },
    { key: "tier", header: "Tier", width: 110 },
    { key: "status", header: "Status", width: 130, render: (r) => statusPill(r.status) },
    { key: "specialization", header: "Specialization", width: 220, wrap: true },
    { key: "contactName", header: "Contact", width: 160 },
    { key: "contactEmail", header: "Email", width: 220 },
    { key: "escalationEmail", header: "Escalation", width: 220 },
  ];

  return (
    <AppShell>
      <GridPage>
        <GridTabs
          tabs={[
            { key: "customers", label: `Customers (${filteredCustomers.length})` },
            { key: "partners", label: `Business Partners (${filteredPartners.length})` },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === "customers" ? (
          <DataGrid
            key="customers"
            title="Customers"
            columns={customerColumns}
            rows={filteredCustomers}
            getRowId={(r) => r.id}
            exportName="customers"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search customer, industry, contact..."
            onRefresh={() => void loadAll()}
            onOpen={(r) => openEditCustomer(r)}
            actions={[
              { label: "New", onClick: openCreate, hidden: !can("customers:write") },
              { label: "Open", needsSelection: true, onClick: (r) => r && openEditCustomer(r) },
              { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("customers:delete"), onClick: (r) => void deleteCustomer(r) },
              { label: "My Accounts", active: onlyMine, onClick: () => setOnlyMine((m) => !m) },
            ]}
            detail={(r) => (
              <DetailList
                items={[
                  ["Customer", r.name],
                  ["Customer Location", r.address],
                  ["Email", r.contactEmail],
                  ["Phone", r.contactPhone],
                  ["Contact", r.contactName],
                  ["Account Manager", r.managerName],
                  ["Active Services", String(r.serviceCount)],
                  ...(can("services:read") ? ([["Products & Licenses", licenseSummary(r.licenses)]] as Array<[string, string]>) : []),
                  ["Notes", r.notes],
                ]}
              />
            )}
          />
        ) : (
          <DataGrid
            key="partners"
            title="Business Partners"
            columns={partnerColumns}
            rows={filteredPartners}
            getRowId={(r) => r.id}
            exportName="business-partners"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search partner, specialization..."
            onRefresh={() => void loadAll()}
            onOpen={(r) => openEditPartner(r)}
            actions={[
              { label: "New", onClick: openCreate, hidden: !can("customers:write") },
              { label: "Open", needsSelection: true, onClick: (r) => r && openEditPartner(r) },
              { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("customers:delete"), onClick: (r) => void deletePartner(r) },
            ]}
            detail={(r) => (
              <DetailList
                items={[
                  ["Partner", r.name],
                  ["Address", r.address],
                  ["Email", r.contactEmail],
                  ["Phone", r.contactPhone],
                  ["Escalation Email", r.escalationEmail],
                  ["Specialization", r.specialization],
                  ["Notes", r.notes],
                ]}
              />
            )}
          />
        )}
      </GridPage>

      <RecordModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          tab === "customers"
            ? editingCustomer?.name || "New Customer"
            : editingPartner?.name || "New Business Partner"
        }
        subtitle={tab === "customers" ? editingCustomer?.code : editingPartner?.code}
        entityType={tab === "customers" ? "customer" : undefined}
        entityId={tab === "customers" ? editingCustomer?.id : undefined}
        canDelete={Boolean((editingCustomer || editingPartner) && can("customers:delete"))}
        onDelete={handleDelete}
      >
        {tab === "customers" ? (
          <form onSubmit={handleSave} className="space-y-4">
            <LogoUpload
              value={custForm.logo}
              savedUrl={editingCustomer?.hasLogo ? logoUrl(editingCustomer) : null}
              required={!editingCustomer}
              disabled={!can("customers:write")}
              onChange={(logo) => setCustForm((f) => ({ ...f, logo }))}
              onError={(message) => notify(message, "error")}
            />
            {editingCustomer && !editingCustomer.hasLogo && !custForm.logo && (
              <p className="-mt-2 text-[12px] text-[#B45309]">This customer has no logo yet: upload one so its reports carry it.</p>
            )}
            <FieldLabel label="Company Name" required>
              <input
                type="text"
                required
                value={custForm.name}
                onChange={(e) => setCustForm({ ...custForm, name: e.target.value })}
                aria-invalid={Boolean(customerClash)}
                className={inputClass}
              />
            </FieldLabel>
            {customerClash && (
              <p className="-mt-2 text-[12px] text-[#B42318]">
                A customer named “{customerClash.name}” already exists ({customerClash.code}). Customer names must be unique.
              </p>
            )}
            <div className="grid grid-cols-3 gap-3">
              <FieldLabel label="Industry" required>
                <input
                  type="text"
                  required
                  value={custForm.industry}
                  onChange={(e) => setCustForm({ ...custForm, industry: e.target.value })}
                  className={inputClass}
                />
              </FieldLabel>
              <FieldLabel label="Tier">
                <select
                  value={custForm.tier}
                  onChange={(e) => setCustForm({ ...custForm, tier: e.target.value })}
                  className={inputClass}
                >
                  <option value="Enterprise">Enterprise</option>
                  <option value="Mid-Market">Mid-Market</option>
                  <option value="SMB">SMB</option>
                </select>
              </FieldLabel>
              <FieldLabel label="Status">
                <select
                  value={custForm.status}
                  onChange={(e) => setCustForm({ ...custForm, status: e.target.value })}
                  className={inputClass}
                >
                  <option value="Active">Active</option>
                  <option value="Onboarding">Onboarding</option>
                  <option value="Prospect">Prospect</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </FieldLabel>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <FieldLabel label="Primary Contact" required>
                <input
                  type="text"
                  required
                  value={custForm.contactName}
                  onChange={(e) => setCustForm({ ...custForm, contactName: e.target.value })}
                  className={inputClass}
                />
              </FieldLabel>
              <FieldLabel label="Contact Email" required>
                <input
                  type="email"
                  required
                  value={custForm.contactEmail}
                  onChange={(e) => setCustForm({ ...custForm, contactEmail: e.target.value })}
                  className={inputClass}
                />
              </FieldLabel>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <FieldLabel label="Phone">
                <input
                  type="text"
                  value={custForm.contactPhone}
                  onChange={(e) => setCustForm({ ...custForm, contactPhone: e.target.value })}
                  className={inputClass}
                />
              </FieldLabel>
              <FieldLabel label="Account Manager">
                <select
                  value={custForm.managerId}
                  onChange={(e) => setCustForm({ ...custForm, managerId: e.target.value })}
                  className={inputClass}
                >
                  <option value="">— Unassigned —</option>
                  {(lookups?.users ?? []).map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
              </FieldLabel>
            </div>
            <FieldLabel label="Address">
              <input
                type="text"
                value={custForm.address}
                onChange={(e) => setCustForm({ ...custForm, address: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
            <FieldLabel label="Notes">
              <textarea
                rows={2}
                value={custForm.notes}
                onChange={(e) => setCustForm({ ...custForm, notes: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
            {can("customers:write") && (
              <FormActions onCancel={() => setModalOpen(false)} saving={saving} disabled={Boolean(customerClash)} />
            )}
          </form>
        ) : (
          <form onSubmit={handleSave} className="space-y-4">
            <FieldLabel label="Partner Name" required>
              <input
                type="text"
                required
                value={partnerForm.name}
                onChange={(e) => setPartnerForm({ ...partnerForm, name: e.target.value })}
                aria-invalid={Boolean(partnerClash)}
                className={inputClass}
              />
            </FieldLabel>
            {partnerClash && (
              <p className="-mt-2 text-[12px] text-[#B42318]">
                A business partner named “{partnerClash.name}” already exists ({partnerClash.code}). Partner names must be unique.
              </p>
            )}
            <div className="grid grid-cols-3 gap-3">
              <FieldLabel label="Partner Type">
                <select
                  value={partnerForm.partnerType}
                  onChange={(e) => setPartnerForm({ ...partnerForm, partnerType: e.target.value })}
                  className={inputClass}
                >
                  <option value="Vendor / Principal">Vendor / Principal</option>
                  <option value="System Integrator">System Integrator</option>
                  <option value="Reseller">Reseller</option>
                  <option value="Subcontractor">Subcontractor</option>
                </select>
              </FieldLabel>
              <FieldLabel label="Tier">
                <select
                  value={partnerForm.tier}
                  onChange={(e) => setPartnerForm({ ...partnerForm, tier: e.target.value })}
                  className={inputClass}
                >
                  <option value="Platinum">Platinum</option>
                  <option value="Gold">Gold</option>
                  <option value="Silver">Silver</option>
                  <option value="Authorized">Authorized</option>
                </select>
              </FieldLabel>
              <FieldLabel label="Status">
                <select
                  value={partnerForm.status}
                  onChange={(e) => setPartnerForm({ ...partnerForm, status: e.target.value })}
                  className={inputClass}
                >
                  <option value="Active">Active</option>
                  <option value="Onboarding">Onboarding</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </FieldLabel>
            </div>
            <FieldLabel label="Specialization / Solutions" required>
              <input
                type="text"
                required
                value={partnerForm.specialization}
                onChange={(e) => setPartnerForm({ ...partnerForm, specialization: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
            <div className="grid grid-cols-2 gap-3">
              <FieldLabel label="Primary Contact" required>
                <input
                  type="text"
                  required
                  value={partnerForm.contactName}
                  onChange={(e) => setPartnerForm({ ...partnerForm, contactName: e.target.value })}
                  className={inputClass}
                />
              </FieldLabel>
              <FieldLabel label="Contact Email" required>
                <input
                  type="email"
                  required
                  value={partnerForm.contactEmail}
                  onChange={(e) => setPartnerForm({ ...partnerForm, contactEmail: e.target.value })}
                  className={inputClass}
                />
              </FieldLabel>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <FieldLabel label="Escalation / TAC Email">
                <input
                  type="email"
                  value={partnerForm.escalationEmail}
                  onChange={(e) => setPartnerForm({ ...partnerForm, escalationEmail: e.target.value })}
                  className={inputClass}
                />
              </FieldLabel>
              <FieldLabel label="Phone">
                <input
                  type="text"
                  value={partnerForm.contactPhone}
                  onChange={(e) => setPartnerForm({ ...partnerForm, contactPhone: e.target.value })}
                  className={inputClass}
                />
              </FieldLabel>
            </div>
            <FieldLabel label="Notes">
              <textarea
                rows={2}
                value={partnerForm.notes}
                onChange={(e) => setPartnerForm({ ...partnerForm, notes: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
            {can("customers:write") && (
              <FormActions onCancel={() => setModalOpen(false)} saving={saving} disabled={Boolean(partnerClash)} />
            )}
          </form>
        )}
        {tab === "customers" && editingCustomer && can("services:read") && <CustomerLicenses licenses={editingCustomer.licenses} />}
      </RecordModal>
    </AppShell>
  );
}
