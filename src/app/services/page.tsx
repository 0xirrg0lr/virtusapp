"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { DataGrid, GridPage, GridSelect, type GridColumn } from "@/components/grid/DataGrid";
import { DetailList } from "@/components/grid/DetailPane";
import { Mono, Pill, SERVICE_STATUS_TONE } from "@/components/grid/cells";
import { ServiceWindow } from "@/components/services/ServiceWindow";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import { RECOG_STATUSES, SERVICE_STATUSES, isUnlimitedCm, type ServiceType } from "@/shared/constants";
import { serviceStatusOf, serviceTypeSummary } from "@/shared/serviceRules";
import type { ServiceItem } from "@/shared/types";
import { useOpenFromLink } from "@/components/useOpenFromLink";

type ServiceRow = ServiceItem;

const DAY = 86_400_000;
const toDateInput = (v: string | Date) => new Date(v).toISOString().slice(0, 10);

/** Installation is blue; the two maintenance kinds are grey (they sit under "Maintenance"). */
function TypeChips({ types }: { types: ServiceType[] }) {
  if (types.length === 0) return <span className="text-[#8A94A0]">—</span>;
  return (
    <span className="inline-flex items-center gap-1">
      {types.map((t) => (
        <span
          key={t}
          className={cn(
            "inline-flex h-5 items-center rounded-md px-1.5 text-[11.5px] font-medium",
            t === "Installation" ? "bg-[#DCEBFA] text-[#14507F]" : "bg-[#E4E8ED] text-[#3F4A56]"
          )}
        >
          {t}
        </span>
      ))}
    </span>
  );
}

export default function ServicesPage() {
  const { user, can, refreshLookups } = useAuth();
  const { notify } = useToast();
  const confirm = useConfirm();
  const [items, setItems] = useState<ServiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [recogFilter, setRecogFilter] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [now, setNow] = useState(() => Date.now());

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceRow | null>(null);

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/services", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setItems(data.items ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void loadItems();
  }, [user, loadItems]);

  // Status follows the End Date, so keep it current while the page stays open.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const statusOf = useCallback((r: ServiceRow) => serviceStatusOf(r, now), [now]);
  const daysLeft = useCallback((end: string) => Math.ceil((new Date(end).getTime() - now) / DAY), [now]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return items.filter((s) => {
      if (statusFilter !== "ALL" && statusOf(s) !== statusFilter) return false;
      if (typeFilter !== "ALL" && !s.serviceTypes.includes(typeFilter as ServiceType)) return false;
      if (recogFilter !== "ALL" && s.recogStatus !== recogFilter) return false;
      if (!q) return true;
      return [s.serviceNumber, s.pid, s.title, s.customerName, s.partnerName, s.productName, s.solutionName, s.slaTier, s.recogStatus, serviceTypeSummary(s.serviceTypes)]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [items, statusFilter, typeFilter, recogFilter, search, statusOf]);

  const suggestedNumber = useMemo(() => {
    const year = new Date().getFullYear();
    const prefix = `SRV-${year}-`;
    let max = 1000;
    for (const s of items) {
      if (!s.serviceNumber.startsWith(prefix)) continue;
      const n = Number.parseInt(s.serviceNumber.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
    return `${prefix}${max + 1}`;
  }, [items]);

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (row: ServiceRow) => {
    setEditing(row);
    setModalOpen(true);
  };

  // Deep link from the notification bell: <page>?open=<id> opens that record.
  useOpenFromLink(items, openEdit);

  const deleteRow = async (row: ServiceRow | null) => {
    if (!row || !(await confirm({ title: "Delete service number", message: `Delete ${row.serviceNumber}? It goes to the Recycle Bin with its Preventive / Corrective records.`, tone: "danger", confirmLabel: "Delete" }))) return;
    const res = await fetch(`/api/services/${row.id}`, { method: "DELETE" });
    if (res.ok) {
      notify("Service number removed");
      await Promise.all([loadItems(), refreshLookups()]);
    } else {
      notify("Missing permission to delete", "error");
    }
  };

  const columns: GridColumn<ServiceRow>[] = [
    { key: "serviceNumber", header: "Service Number", width: 140, render: (r) => <Mono>{r.serviceNumber}</Mono> },
    { key: "pid", header: "PID", width: 110 },
    { key: "customerName", header: "Customer", width: 170 },
    { key: "partnerName", header: "Partner", width: 150 },
    { key: "title", header: "Service Name", width: 240, wrap: true },
    {
      key: "serviceTypes",
      header: "Service Type",
      width: 240,
      value: (r) => serviceTypeSummary(r.serviceTypes),
      render: (r) => <TypeChips types={r.serviceTypes} />,
    },
    {
      key: "status",
      header: "Status",
      width: 130,
      value: (r) => statusOf(r),
      render: (r) => <Pill tone={SERVICE_STATUS_TONE[statusOf(r)]}>{statusOf(r)}</Pill>,
    },
    { key: "priceIdr", header: "Price Service", width: 140, align: "right", render: (r) => formatCurrency(r.priceIdr) },
    { key: "startDate", header: "Start Date", width: 120, value: (r) => toDateInput(r.startDate), render: (r) => formatDate(r.startDate) },
    {
      key: "endDate",
      header: "End Date",
      width: 130,
      value: (r) => toDateInput(r.endDate),
      render: (r) => {
        const d = daysLeft(r.endDate);
        const soon = d >= 0 && d <= 30;
        return (
          <span className={cn("inline-flex items-center gap-1.5", soon && "text-[#B45309] font-medium")}>
            {formatDate(r.endDate)}
            {soon && <AlertTriangle className="w-3.5 h-3.5" />}
          </span>
        );
      },
    },
    { key: "productName", header: "Product", width: 170 },
    { key: "licenseType", header: "License Type", width: 120, value: (r) => r.licenseType ?? "" },
    {
      key: "licenseQty",
      header: "License Qty",
      width: 100,
      align: "right",
      value: (r) => (r.licenseType ? r.licenseQty : 0),
      render: (r) => (r.licenseType ? r.licenseQty.toLocaleString("id-ID") : ""),
    },
    {
      key: "solutionName",
      header: "Solution",
      width: 190,
      value: (r) => r.solutionName ?? "",
    },
    {
      key: "recogStatus",
      header: "Recog",
      width: 110,
      render: (r) => <Pill tone={r.recogStatus === "Recog" ? "done" : "low"}>{r.recogStatus}</Pill>,
    },
    {
      key: "recogDate",
      header: "Recog Date",
      width: 120,
      value: (r) => (r.recogDate ? toDateInput(r.recogDate) : ""),
      render: (r) => (r.recogDate ? formatDate(r.recogDate) : "—"),
    },
    {
      key: "slaTier",
      header: "SLA Tier",
      width: 120,
      value: (r) => (r.serviceTypes.includes("Corrective") ? r.slaTier : ""),
      render: (r) => (r.serviceTypes.includes("Corrective") ? r.slaTier : "—"),
    },
    {
      key: "cmOption",
      header: "CM Option",
      width: 130,
      value: (r) => (r.serviceTypes.includes("Corrective") ? r.cmOption : ""),
      render: (r) => (r.serviceTypes.includes("Corrective") ? r.cmOption : "—"),
    },
  ];

  return (
    <AppShell>
      <GridPage>
        <DataGrid
          title="Service Numbers"
          columns={columns}
          rows={filtered}
          getRowId={(r) => r.id}
          exportName="service-numbers"
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search number, PID, customer, partner, name..."
          loading={loading}
          onRefresh={() => void loadItems()}
          onOpen={(r) => openEdit(r)}
          actions={[
            { label: "New", onClick: openCreate, hidden: !can("services:write") },
            { label: "Open", needsSelection: true, onClick: (r) => r && openEdit(r) },
            { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("services:delete"), onClick: (r) => void deleteRow(r) },
          ]}
          filters={
            <>
              <GridSelect
                label="Service type"
                value={typeFilter}
                onChange={setTypeFilter}
                options={[
                  { value: "ALL", label: "All types" },
                  { value: "Installation", label: "Installation" },
                  { value: "Preventive", label: "Maintenance · Preventive" },
                  { value: "Corrective", label: "Maintenance · Corrective" },
                ]}
              />
              <GridSelect
                label="Status"
                value={statusFilter}
                onChange={setStatusFilter}
                options={["ALL", ...SERVICE_STATUSES].map((s) => ({ value: s, label: s === "ALL" ? "All statuses" : s }))}
              />
              <GridSelect
                label="Recog"
                value={recogFilter}
                onChange={setRecogFilter}
                options={["ALL", ...RECOG_STATUSES].map((s) => ({ value: s, label: s === "ALL" ? "Recog & Not Recog" : s }))}
              />
            </>
          }
          detail={(r) => {
            const d = daysLeft(r.endDate);
            return (
              <DetailList
                items={[
                  ["Customer", r.customerName],
                  ["Partner", r.partnerName],
                  ["PID", r.pid],
                  ["Service Type", serviceTypeSummary(r.serviceTypes)],
                  ["Product", r.productName],
                  ["License", r.licenseType ? `${r.licenseQty.toLocaleString("id-ID")} × ${r.licenseType}` : null],
                  ["Solution", r.solutionName],
                  ["Recog", r.recogStatus === "Recog" && r.recogDate ? `Recog · ${formatDate(r.recogDate)}` : "Not Recog"],
                  ...(r.serviceTypes.includes("Corrective")
                    ? ([
                        ["SLA Tier", r.slaTier],
                        ["CM Option", r.cmOption],
                      ] as Array<[string, string]>)
                    : []),
                  [
                    "Price Breakdown",
                    [
                      r.serviceTypes.includes("Installation") && `Installation ${formatCurrency(r.installPriceIdr)}`,
                      r.serviceTypes.includes("Preventive") && `PM ${formatCurrency(r.pmPriceIdr)} (${r.pmCount} visits)`,
                      r.serviceTypes.includes("Corrective") &&
                        `CM ${formatCurrency(r.cmPriceIdr)} (${isUnlimitedCm(r.cmOption) ? "unlimited tickets" : `${r.cmCount} tickets`})`,
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  ],
                  ["Contract", `${formatDate(r.startDate)} – ${formatDate(r.endDate)}`],
                  ["Days Remaining", d > 0 ? String(d) : "Expired"],
                  ["Notes", r.notes],
                ]}
              />
            );
          }}
        />
      </GridPage>

      <ServiceWindow
        open={modalOpen}
        service={editing}
        suggestedNumber={suggestedNumber}
        onClose={() => setModalOpen(false)}
        onSaved={async () => {
          await Promise.all([loadItems(), refreshLookups()]);
        }}
      />
    </AppShell>
  );
}
