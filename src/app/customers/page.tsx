"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { DataGrid, GridPage, GridTabs, type GridColumn } from "@/components/grid/DataGrid";
import { DetailList } from "@/components/grid/DetailPane";
import { Mono, Pill, SERVICE_STATUS_TONE } from "@/components/grid/cells";
import { RecordModal } from "@/components/RecordModal";
import { Dialog, TextButton } from "@/components/Dialog";
import { FieldLabel, FormActions, inputClass } from "@/components/FormFields";
import { LogoUpload } from "@/components/LogoUpload";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatCurrency, formatDate } from "@/lib/utils";
import { serviceTypeSummary } from "@/shared/serviceRules";
import type { CustomerContactRecord, CustomerItem, CustomerLicense, PartnerContactRecord, PartnerItem } from "@/shared/types";

type CustomerRow = CustomerItem;
type PartnerRow = PartnerItem;

/** Names are unique per list, ignoring case and extra spaces (the server checks the same way). */
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** The products a customer has, once each: "Ivanti, FortiAnalyzer". */
const productList = (licenses: CustomerLicense[]) => [...new Set(licenses.map((l) => l.productName).filter(Boolean))].join(", ");

/** "Ivanti (10 × Subscription)" — Qty summed per product and license type. */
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

/** Customer → History tab: every service bought by this customer (Service Numbers). */
function CustomerServiceHistory({ services }: { services: CustomerLicense[] }) {
  return (
    <section className="border border-[#D9DEE3] rounded-lg overflow-hidden" data-ignore-dirty>
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#D9DEE3] bg-[#F6F7F8]">
        <h3 className="text-[13px] font-semibold text-[#2B3036]">Service Purchase History ({services.length})</h3>
        <span className="text-[11.5px] text-[#6B7280]">All services registered under this customer</span>
      </header>
      {services.length === 0 ? (
        <p className="px-3 py-4 text-[12.5px] text-[#6B7280]">No services purchased by this customer yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-[12.5px]">
            <thead>
              <tr className="text-left text-[#4B5563] border-b border-[#E9ECEF] bg-white">
                <th className="px-3 py-2 font-medium">Service Number</th>
                <th className="px-3 py-2 font-medium">PID</th>
                <th className="px-3 py-2 font-medium">Service Name</th>
                <th className="px-3 py-2 font-medium">Service Type</th>
                <th className="px-3 py-2 font-medium">Product &amp; Solution</th>
                <th className="px-3 py-2 font-medium">License</th>
                <th className="px-3 py-2 font-medium text-right">Price Service</th>
                <th className="px-3 py-2 font-medium">Contract Period</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Recog</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E9ECEF] bg-white">
              {services.map((s) => (
                <tr key={s.serviceId} className="align-top hover:bg-[#F8FAFC]">
                  <td className="px-3 py-2 whitespace-nowrap">
                    <Link href={`/services?open=${s.serviceId}`} className="font-medium text-[#1668AC] hover:underline">
                      <Mono>{s.serviceNumber}</Mono>
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-[#4B5563] whitespace-nowrap">{s.pid || "—"}</td>
                  <td className="px-3 py-2 text-[#2B3036]">
                    <div>{s.serviceTitle}</div>
                    {s.picName && <div className="text-[11px] text-[#6B7280]">PIC: {s.picName}</div>}
                  </td>
                  <td className="px-3 py-2 text-[#4B5563]">{serviceTypeSummary(s.serviceTypes) || "—"}</td>
                  <td className="px-3 py-2 text-[#2B3036]">
                    <div>{s.productName ?? "—"}</div>
                    {(s.solutionName || s.solutionCategoryName) && (
                      <div className="text-[11px] text-[#6B7280]">{[s.solutionName, s.solutionCategoryName].filter(Boolean).join(" · ")}</div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-[#4B5563] whitespace-nowrap">
                    {s.licenseType ? `${s.licenseQty.toLocaleString("id-ID")} × ${s.licenseType}` : "—"}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-[#2B3036] whitespace-nowrap">{formatCurrency(s.priceIdr)}</td>
                  <td className="px-3 py-2 text-[#4B5563] whitespace-nowrap">
                    {formatDate(s.startDate)} – {formatDate(s.endDate)}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <Pill tone={SERVICE_STATUS_TONE[s.serviceStatus]}>{s.serviceStatus}</Pill>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <Pill tone={s.recogStatus === "Recog" ? "done" : "low"}>{s.recogStatus}</Pill>
                    {s.recogDate && <div className="mt-0.5 text-[11px] text-[#6B7280]">{formatDate(s.recogDate)}</div>}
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
  const { user, can, refreshLookups } = useAuth();
  const { notify } = useToast();
  const confirm = useConfirm();
  const canWrite = can("customers:write");
  const [tab, setTab] = useState<"customers" | "partners">("customers");
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [partners, setPartners] = useState<PartnerRow[]>([]);
  const [search, setSearch] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [customerView, setCustomerView] = useState<"details" | "contact" | "history">("details");
  const [partnerView, setPartnerView] = useState<"details" | "contact">("details");
  const [editingCustomer, setEditingCustomer] = useState<CustomerRow | null>(null);
  const [editingPartner, setEditingPartner] = useState<PartnerRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [cleanSeq, setCleanSeq] = useState(0);

  const [custForm, setCustForm] = useState({
    name: "",
    industry: "",
    tier: "Enterprise",
    status: "Active",
    // A newly chosen logo (data URL); "" keeps the saved one.
    logo: "",
  });

  const [partnerForm, setPartnerForm] = useState({
    name: "",
    partnerType: "Vendor / Principal",
    tier: "Gold",
    specialization: "",
    status: "Active",
  });

  // Contact Add / Edit dialogs
  const [custContactDialog, setCustContactDialog] = useState<{ contact: CustomerContactRecord | null } | null>(null);
  const [custContactForm, setCustContactForm] = useState({ name: "", email: "", phone: "", address: "", isPrimary: false });
  const [partnerContactDialog, setPartnerContactDialog] = useState<{ contact: PartnerContactRecord | null } | null>(null);
  const [partnerContactForm, setPartnerContactForm] = useState({ name: "", email: "", escalationEmail: "", phone: "", isPrimary: false });
  const [contactSaving, setContactSaving] = useState(false);

  const loadAll = useCallback(async () => {
    const [cRes, pRes] = await Promise.all([
      fetch("/api/customers", { cache: "no-store" }),
      fetch("/api/partners", { cache: "no-store" }),
    ]);
    if (cRes.ok) {
      const cData = await cRes.json();
      setCustomers(cData.items ?? []);
    }
    if (pRes.ok) {
      const pData = await pRes.json();
      setPartners(pData.items ?? []);
    }
  }, []);

  useEffect(() => {
    if (user) void loadAll();
  }, [user, loadAll]);

  // Keep open record windows in sync with latest server state.
  useEffect(() => {
    setEditingCustomer((cur) => (cur ? customers.find((c) => c.id === cur.id) ?? cur : null));
  }, [customers]);
  useEffect(() => {
    setEditingPartner((cur) => (cur ? partners.find((p) => p.id === cur.id) ?? cur : null));
  }, [partners]);

  const filteredCustomers = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return customers;
    return customers.filter((c) =>
      `${c.code} ${c.name} ${c.industry} ${c.contactName} ${c.contactEmail} ${c.contacts.map((ct) => `${ct.name} ${ct.email}`).join(" ")}`
        .toLowerCase()
        .includes(q)
    );
  }, [customers, search]);

  const filteredPartners = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return partners;
    return partners.filter((p) =>
      `${p.code} ${p.name} ${p.partnerType} ${p.specialization} ${p.contactName} ${p.contacts.map((ct) => `${ct.name} ${ct.email}`).join(" ")}`
        .toLowerCase()
        .includes(q)
    );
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
      setCustomerView("details");
      setCustForm({ name: "", industry: "", tier: "Enterprise", status: "Active", logo: "" });
    } else {
      setEditingPartner(null);
      setEditingCustomer(null);
      setPartnerView("details");
      setPartnerForm({ name: "", partnerType: "Vendor / Principal", tier: "Gold", specialization: "", status: "Active" });
    }
    setModalOpen(true);
  };

  const openEditCustomer = (c: CustomerRow) => {
    setTab("customers");
    setEditingCustomer(c);
    setEditingPartner(null);
    setCustomerView("details");
    setCustForm({ name: c.name, industry: c.industry, tier: c.tier, status: c.status, logo: "" });
    setModalOpen(true);
  };

  const openEditPartner = (p: PartnerRow) => {
    setTab("partners");
    setEditingPartner(p);
    setEditingCustomer(null);
    setPartnerView("details");
    setPartnerForm({
      name: p.name,
      partnerType: p.partnerType,
      tier: p.tier,
      specialization: p.specialization,
      status: p.status,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tab === "customers" && customerClash) {
      notify(`A customer named "${customerClash.name}" already exists (${customerClash.code})`, "error");
      return;
    }
    if (tab === "partners" && partnerClash) {
      notify(`A business partner named "${partnerClash.name}" already exists (${partnerClash.code})`, "error");
      return;
    }
    if (tab === "customers" && !editingCustomer && !custForm.logo) {
      notify("Upload the customer's logo first", "error");
      return;
    }
    setSaving(true);
    try {
      if (tab === "customers") {
        const res = await fetch(editingCustomer ? `/api/customers/${editingCustomer.id}` : "/api/customers", {
          method: editingCustomer ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: custForm.name,
            industry: custForm.industry,
            tier: custForm.tier,
            status: custForm.status,
            ...(custForm.logo ? { logo: custForm.logo } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          notify(data.error || "Failed to save customer", "error");
          return;
        }
        const saved = data.item as CustomerRow;
        notify(editingCustomer ? "Customer updated" : "Customer added: you can now add contacts in the Contact tab");
        setCleanSeq((n) => n + 1);
        await Promise.all([loadAll(), refreshLookups()]);
        setCustForm((f) => ({ ...f, logo: "" }));
        if (!editingCustomer) {
          setEditingCustomer(saved);
          setCustomerView("contact");
        } else {
          setEditingCustomer(saved);
        }
      } else {
        const res = await fetch(editingPartner ? `/api/partners/${editingPartner.id}` : "/api/partners", {
          method: editingPartner ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: partnerForm.name,
            partnerType: partnerForm.partnerType,
            tier: partnerForm.tier,
            specialization: partnerForm.specialization,
            status: partnerForm.status,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          notify(data.error || "Failed to save business partner", "error");
          return;
        }
        const saved = data.item as PartnerRow;
        notify(editingPartner ? "Business partner updated" : "Business partner added: you can now add contacts in the Contact tab");
        setCleanSeq((n) => n + 1);
        await Promise.all([loadAll(), refreshLookups()]);
        if (!editingPartner) {
          setEditingPartner(saved);
          setPartnerView("contact");
        } else {
          setEditingPartner(saved);
        }
      }
    } finally {
      setSaving(false);
    }
  };

  // ---- Customer Contact CRUD -------------------------------------------------

  const openCustContact = (contact: CustomerContactRecord | null) => {
    setCustContactForm(
      contact
        ? {
            name: contact.name,
            email: contact.email,
            phone: contact.phone ?? "",
            address: contact.address ?? "",
            isPrimary: contact.isPrimary,
          }
        : {
            name: "",
            email: "",
            phone: "",
            address: "",
            isPrimary: (editingCustomer?.contacts.length ?? 0) === 0,
          }
    );
    setCustContactDialog({ contact });
  };

  const saveCustContact = async () => {
    if (!editingCustomer || !custContactDialog) return;
    setContactSaving(true);
    try {
      const existing = custContactDialog.contact;
      const res = await fetch(
        existing ? `/api/customers/${editingCustomer.id}/contacts/${existing.id}` : `/api/customers/${editingCustomer.id}/contacts`,
        {
          method: existing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: custContactForm.name,
            email: custContactForm.email,
            phone: custContactForm.phone || null,
            address: custContactForm.address || null,
            isPrimary: custContactForm.isPrimary,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to save contact", "error");
        return;
      }
      notify(existing ? "Contact updated" : "Contact added");
      setCustContactDialog(null);
      setEditingCustomer(data.item as CustomerRow);
      await loadAll();
    } finally {
      setContactSaving(false);
    }
  };

  const deleteCustContact = async (c: CustomerContactRecord) => {
    if (!editingCustomer) return;
    if (!(await confirm({ title: "Delete contact", message: `Remove ${c.name} (${c.email}) from ${editingCustomer.name}?`, tone: "danger", confirmLabel: "Delete" }))) return;
    const res = await fetch(`/api/customers/${editingCustomer.id}/contacts/${c.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.error || "Failed to delete contact", "error");
      return;
    }
    notify("Contact removed");
    setEditingCustomer(data.item as CustomerRow);
    await loadAll();
  };

  // ---- Partner Contact CRUD --------------------------------------------------

  const openPartnerContact = (contact: PartnerContactRecord | null) => {
    setPartnerContactForm(
      contact
        ? {
            name: contact.name,
            email: contact.email,
            escalationEmail: contact.escalationEmail ?? "",
            phone: contact.phone ?? "",
            isPrimary: contact.isPrimary,
          }
        : {
            name: "",
            email: "",
            escalationEmail: "",
            phone: "",
            isPrimary: (editingPartner?.contacts.length ?? 0) === 0,
          }
    );
    setPartnerContactDialog({ contact });
  };

  const savePartnerContact = async () => {
    if (!editingPartner || !partnerContactDialog) return;
    setContactSaving(true);
    try {
      const existing = partnerContactDialog.contact;
      const res = await fetch(
        existing ? `/api/partners/${editingPartner.id}/contacts/${existing.id}` : `/api/partners/${editingPartner.id}/contacts`,
        {
          method: existing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: partnerContactForm.name,
            email: partnerContactForm.email,
            escalationEmail: partnerContactForm.escalationEmail || null,
            phone: partnerContactForm.phone || null,
            isPrimary: partnerContactForm.isPrimary,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to save contact", "error");
        return;
      }
      notify(existing ? "Contact updated" : "Contact added");
      setPartnerContactDialog(null);
      setEditingPartner(data.item as PartnerRow);
      await loadAll();
    } finally {
      setContactSaving(false);
    }
  };

  const deletePartnerContact = async (c: PartnerContactRecord) => {
    if (!editingPartner) return;
    if (!(await confirm({ title: "Delete contact", message: `Remove ${c.name} (${c.email}) from ${editingPartner.name}?`, tone: "danger", confirmLabel: "Delete" }))) return;
    const res = await fetch(`/api/partners/${editingPartner.id}/contacts/${c.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.error || "Failed to delete contact", "error");
      return;
    }
    notify("Contact removed");
    setEditingPartner(data.item as PartnerRow);
    await loadAll();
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
    { key: "contactName", header: "Primary Contact", width: 160, value: (r) => r.contactName || "—" },
    { key: "contactEmail", header: "Contact Email", width: 210, value: (r) => r.contactEmail || "—" },
    { key: "contactPhone", header: "Phone", width: 140, value: (r) => r.contactPhone || "—" },
    { key: "serviceCount", header: "Services", width: 90, align: "right" },
    ...(can("services:read")
      ? [{ key: "products", header: "Products", width: 200, wrap: true, value: (r: CustomerRow) => productList(r.licenses) } satisfies GridColumn<CustomerRow>]
      : []),
  ];

  const partnerColumns: GridColumn<PartnerRow>[] = [
    { key: "code", header: "Code", width: 110, render: (r) => <Mono>{r.code}</Mono> },
    { key: "name", header: "Partner", width: 200 },
    { key: "partnerType", header: "Type", width: 140 },
    { key: "tier", header: "Tier", width: 110 },
    { key: "status", header: "Status", width: 120, render: (r) => statusPill(r.status) },
    { key: "specialization", header: "Specialization", width: 220, wrap: true },
    { key: "contactName", header: "Primary Contact", width: 160, value: (r) => r.contactName || "—" },
    { key: "contactEmail", header: "Contact Email", width: 210, value: (r) => r.contactEmail || "—" },
    { key: "escalationEmail", header: "Escalation", width: 210, value: (r) => r.escalationEmail || "—" },
    { key: "contactPhone", header: "Phone", width: 140, value: (r) => r.contactPhone || "—" },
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
              { label: "New", onClick: openCreate, hidden: !canWrite },
              { label: "Open", needsSelection: true, onClick: (r) => r && openEditCustomer(r) },
              { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("customers:delete"), onClick: (r) => void deleteCustomer(r) },
            ]}
            detail={(r) => (
              <DetailList
                items={[
                  ["Customer", r.name],
                  ["Primary Contact", r.contactName || "—"],
                  ["Contact Email", r.contactEmail || "—"],
                  ["Phone", r.contactPhone || "—"],
                  ["Address", r.address || "—"],
                  ["Contacts Recorded", String(r.contacts.length)],
                  ["Services Purchased", String(r.serviceCount)],
                  ...(can("services:read") ? ([["Products & Licenses", licenseSummary(r.licenses)]] as Array<[string, string]>) : []),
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
            searchPlaceholder="Search partner, specialization, contact..."
            onRefresh={() => void loadAll()}
            onOpen={(r) => openEditPartner(r)}
            actions={[
              { label: "New", onClick: openCreate, hidden: !canWrite },
              { label: "Open", needsSelection: true, onClick: (r) => r && openEditPartner(r) },
              { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("customers:delete"), onClick: (r) => void deletePartner(r) },
            ]}
            detail={(r) => (
              <DetailList
                items={[
                  ["Partner", r.name],
                  ["Primary Contact", r.contactName || "—"],
                  ["Contact Email", r.contactEmail || "—"],
                  ["Escalation Email", r.escalationEmail || "—"],
                  ["Phone", r.contactPhone || "—"],
                  ["Contacts Recorded", String(r.contacts.length)],
                  ["Specialization", r.specialization],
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
        cleanKey={cleanSeq}
        showComments={tab === "customers" && customerView === "details"}
        canDelete={Boolean((editingCustomer || editingPartner) && can("customers:delete"))}
        onDelete={handleDelete}
      >
        {tab === "customers" ? (
          <>
            {editingCustomer && (
              <div className="mb-4">
                <GridTabs
                  tabs={[
                    { key: "details", label: "Details" },
                    { key: "contact", label: `Contact (${editingCustomer.contacts.length})` },
                    ...(can("services:read") ? [{ key: "history" as const, label: `History (${editingCustomer.licenses.length})` }] : []),
                  ]}
                  value={customerView}
                  onChange={setCustomerView}
                />
              </div>
            )}

            {customerView === "details" && (
              <form onSubmit={handleSave} data-record-form className="space-y-4">
                {!editingCustomer && (
                  <p className="text-[12.5px] text-[#4B5563]">
                    Save the customer details first. Once saved, the <strong>Contact</strong> and <strong>History</strong> tabs will open.
                  </p>
                )}
                <LogoUpload
                  value={custForm.logo}
                  savedUrl={editingCustomer?.hasLogo ? logoUrl(editingCustomer) : null}
                  required={!editingCustomer}
                  disabled={!canWrite}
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
                    disabled={!canWrite}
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
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <FieldLabel label="Industry" required>
                    <input
                      type="text"
                      required
                      disabled={!canWrite}
                      value={custForm.industry}
                      onChange={(e) => setCustForm({ ...custForm, industry: e.target.value })}
                      className={inputClass}
                    />
                  </FieldLabel>
                  <FieldLabel label="Tier">
                    <select
                      disabled={!canWrite}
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
                      disabled={!canWrite}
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
                {canWrite && (
                  <FormActions onCancel={() => setModalOpen(false)} saving={saving} disabled={Boolean(customerClash)} />
                )}
              </form>
            )}

            {customerView === "contact" && editingCustomer && (
              <div className="space-y-3" data-ignore-dirty>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12.5px] text-[#4B5563]">
                    Contacts for <strong>{editingCustomer.name}</strong>. The primary contact email is used for report &amp; notification emails.
                  </p>
                  {canWrite && (
                    <TextButton tone="primary" onClick={() => openCustContact(null)}>
                      <span className="inline-flex items-center gap-1.5">
                        <Plus className="w-4 h-4" /> Add
                      </span>
                    </TextButton>
                  )}
                </div>
                <div className="border border-[#D9DEE3] rounded-lg overflow-hidden bg-white">
                  {editingCustomer.contacts.length === 0 ? (
                    <p className="px-4 py-4 text-[12.5px] text-[#6B7280]">No contacts recorded yet. Click Add to record a customer contact.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[680px] text-[12.5px]">
                        <thead>
                          <tr className="text-left text-[#4B5563] border-b border-[#E9ECEF] bg-[#F6F7F8]">
                            <th className="px-3 py-2 font-medium">Primary Contact</th>
                            <th className="px-3 py-2 font-medium">Contact Email</th>
                            <th className="px-3 py-2 font-medium">Phone</th>
                            <th className="px-3 py-2 font-medium">Address</th>
                            {canWrite && <th className="px-3 py-2 font-medium text-right w-24">Actions</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E9ECEF]">
                          {editingCustomer.contacts.map((c) => (
                            <tr key={c.id} className="align-top hover:bg-[#F8FAFC]">
                              <td className="px-3 py-2 text-[#2B3036] font-medium">
                                <div className="flex items-center gap-2">
                                  <span>{c.name}</span>
                                  {c.isPrimary && <Pill tone="done" className="min-w-0 h-5 px-2 text-[11px]">Primary</Pill>}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-[#4B5563]">{c.email}</td>
                              <td className="px-3 py-2 text-[#4B5563] whitespace-nowrap">{c.phone || "—"}</td>
                              <td className="px-3 py-2 text-[#4B5563]">{c.address || "—"}</td>
                              {canWrite && (
                                <td className="px-3 py-2 text-right whitespace-nowrap">
                                  <button type="button" onClick={() => openCustContact(c)} aria-label={`Edit ${c.name}`} className="p-1.5 text-[#1668AC] hover:bg-[#EDF2F6] rounded-md">
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button type="button" onClick={() => void deleteCustContact(c)} aria-label={`Delete ${c.name}`} className="p-1.5 text-[#B42318] hover:bg-[#FEF2F2] rounded-md">
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {customerView === "history" && editingCustomer && can("services:read") && (
              <CustomerServiceHistory services={editingCustomer.licenses} />
            )}
          </>
        ) : (
          <>
            {editingPartner && (
              <div className="mb-4">
                <GridTabs
                  tabs={[
                    { key: "details", label: "Details" },
                    { key: "contact", label: `Contact (${editingPartner.contacts.length})` },
                  ]}
                  value={partnerView}
                  onChange={setPartnerView}
                />
              </div>
            )}

            {partnerView === "details" && (
              <form onSubmit={handleSave} data-record-form className="space-y-4">
                {!editingPartner && (
                  <p className="text-[12.5px] text-[#4B5563]">
                    Save the business partner details first. Once saved, the <strong>Contact</strong> tab opens to record contacts.
                  </p>
                )}
                <FieldLabel label="Partner Name" required>
                  <input
                    type="text"
                    required
                    disabled={!canWrite}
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
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <FieldLabel label="Partner Type">
                    <select
                      disabled={!canWrite}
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
                      disabled={!canWrite}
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
                      disabled={!canWrite}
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
                    disabled={!canWrite}
                    value={partnerForm.specialization}
                    onChange={(e) => setPartnerForm({ ...partnerForm, specialization: e.target.value })}
                    className={inputClass}
                  />
                </FieldLabel>
                {canWrite && (
                  <FormActions onCancel={() => setModalOpen(false)} saving={saving} disabled={Boolean(partnerClash)} />
                )}
              </form>
            )}

            {partnerView === "contact" && editingPartner && (
              <div className="space-y-3" data-ignore-dirty>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12.5px] text-[#4B5563]">
                    Contacts for <strong>{editingPartner.name}</strong> (primary contact, email, escalation and phone).
                  </p>
                  {canWrite && (
                    <TextButton tone="primary" onClick={() => openPartnerContact(null)}>
                      <span className="inline-flex items-center gap-1.5">
                        <Plus className="w-4 h-4" /> Add
                      </span>
                    </TextButton>
                  )}
                </div>
                <div className="border border-[#D9DEE3] rounded-lg overflow-hidden bg-white">
                  {editingPartner.contacts.length === 0 ? (
                    <p className="px-4 py-4 text-[12.5px] text-[#6B7280]">No contacts recorded yet. Click Add to record a business partner contact.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[680px] text-[12.5px]">
                        <thead>
                          <tr className="text-left text-[#4B5563] border-b border-[#E9ECEF] bg-[#F6F7F8]">
                            <th className="px-3 py-2 font-medium">Primary Contact</th>
                            <th className="px-3 py-2 font-medium">Contact Email</th>
                            <th className="px-3 py-2 font-medium">Escalation / TAC Email</th>
                            <th className="px-3 py-2 font-medium">Phone</th>
                            {canWrite && <th className="px-3 py-2 font-medium text-right w-24">Actions</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E9ECEF]">
                          {editingPartner.contacts.map((c) => (
                            <tr key={c.id} className="align-top hover:bg-[#F8FAFC]">
                              <td className="px-3 py-2 text-[#2B3036] font-medium">
                                <div className="flex items-center gap-2">
                                  <span>{c.name}</span>
                                  {c.isPrimary && <Pill tone="done" className="min-w-0 h-5 px-2 text-[11px]">Primary</Pill>}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-[#4B5563]">{c.email}</td>
                              <td className="px-3 py-2 text-[#4B5563]">{c.escalationEmail || "—"}</td>
                              <td className="px-3 py-2 text-[#4B5563] whitespace-nowrap">{c.phone || "—"}</td>
                              {canWrite && (
                                <td className="px-3 py-2 text-right whitespace-nowrap">
                                  <button type="button" onClick={() => openPartnerContact(c)} aria-label={`Edit ${c.name}`} className="p-1.5 text-[#1668AC] hover:bg-[#EDF2F6] rounded-md">
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button type="button" onClick={() => void deletePartnerContact(c)} aria-label={`Delete ${c.name}`} className="p-1.5 text-[#B42318] hover:bg-[#FEF2F2] rounded-md">
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </RecordModal>

      {/* Customer Contact Dialog */}
      <Dialog
        open={custContactDialog !== null}
        title={custContactDialog?.contact ? "Edit Customer Contact" : "Add Customer Contact"}
        onClose={() => setCustContactDialog(null)}
        footer={
          <>
            <TextButton onClick={() => setCustContactDialog(null)}>Cancel</TextButton>
            <TextButton
              tone="primary"
              disabled={contactSaving || custContactForm.name.trim().length < 2 || !custContactForm.email.trim()}
              onClick={() => void saveCustContact()}
            >
              {contactSaving ? "Saving..." : "Save"}
            </TextButton>
          </>
        }
      >
        <div className="space-y-3">
          <FieldLabel label="Primary Contact" required>
            <input
              type="text"
              required
              value={custContactForm.name}
              onChange={(e) => setCustContactForm({ ...custContactForm, name: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel label="Contact Email" required>
              <input
                type="email"
                required
                value={custContactForm.email}
                onChange={(e) => setCustContactForm({ ...custContactForm, email: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
            <FieldLabel label="Phone">
              <input
                type="text"
                value={custContactForm.phone}
                onChange={(e) => setCustContactForm({ ...custContactForm, phone: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
          </div>
          <FieldLabel label="Address">
            <input
              type="text"
              value={custContactForm.address}
              onChange={(e) => setCustContactForm({ ...custContactForm, address: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
          <label className="flex items-center gap-2 text-[13px] text-[#2B3036]">
            <input
              type="checkbox"
              checked={custContactForm.isPrimary}
              onChange={(e) => setCustContactForm({ ...custContactForm, isPrimary: e.target.checked })}
            />
            Set as primary contact (used for email notifications &amp; CM reports)
          </label>
        </div>
      </Dialog>

      {/* Business Partner Contact Dialog */}
      <Dialog
        open={partnerContactDialog !== null}
        title={partnerContactDialog?.contact ? "Edit Partner Contact" : "Add Partner Contact"}
        onClose={() => setPartnerContactDialog(null)}
        footer={
          <>
            <TextButton onClick={() => setPartnerContactDialog(null)}>Cancel</TextButton>
            <TextButton
              tone="primary"
              disabled={contactSaving || partnerContactForm.name.trim().length < 2 || !partnerContactForm.email.trim()}
              onClick={() => void savePartnerContact()}
            >
              {contactSaving ? "Saving..." : "Save"}
            </TextButton>
          </>
        }
      >
        <div className="space-y-3">
          <FieldLabel label="Primary Contact" required>
            <input
              type="text"
              required
              value={partnerContactForm.name}
              onChange={(e) => setPartnerContactForm({ ...partnerContactForm, name: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel label="Contact Email" required>
              <input
                type="email"
                required
                value={partnerContactForm.email}
                onChange={(e) => setPartnerContactForm({ ...partnerContactForm, email: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
            <FieldLabel label="Escalation / TAC Email">
              <input
                type="email"
                value={partnerContactForm.escalationEmail}
                onChange={(e) => setPartnerContactForm({ ...partnerContactForm, escalationEmail: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
          </div>
          <FieldLabel label="Phone">
            <input
              type="text"
              value={partnerContactForm.phone}
              onChange={(e) => setPartnerContactForm({ ...partnerContactForm, phone: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
          <label className="flex items-center gap-2 text-[13px] text-[#2B3036]">
            <input
              type="checkbox"
              checked={partnerContactForm.isPrimary}
              onChange={(e) => setPartnerContactForm({ ...partnerContactForm, isPrimary: e.target.checked })}
            />
            Set as primary contact
          </label>
        </div>
      </Dialog>
    </AppShell>
  );
}
