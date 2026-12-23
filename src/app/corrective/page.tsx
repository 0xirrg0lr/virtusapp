"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { DataGrid, GridPage, GridSelect, type GridColumn } from "@/components/grid/DataGrid";
import { DetailList } from "@/components/grid/DetailPane";
import { Mono, Pill, RECORD_STATUS_TONE, severityTone } from "@/components/grid/cells";
import { useAuth } from "@/components/AuthProvider";
import { formatDate, formatDateTime } from "@/lib/utils";
import { slaInfo, type SlaState } from "@/shared/sla";
import type { CorrectiveRecordItem } from "@/shared/types";

type Row = CorrectiveRecordItem;

const VIEWS = [
  { value: "open", label: "Open tickets" },
  { value: "breached", label: "SLA breached" },
  { value: "all", label: "All records" },
];

const SLA_TONE: Record<SlaState, "critical" | "high" | "normal" | "low" | "done"> = {
  breached: "critical",
  missed: "critical",
  "at-risk": "high",
  "on-track": "normal",
  met: "done",
  none: "low",
};

/**
 * Corrective Maintenance: one record per Service Number that includes Corrective (created from the
 * service). Opening a record shows General Info | CM 1 … N on a full page.
 */
export default function CorrectivePage() {
  const { user } = useAuth();
  const router = useRouter();
  const [items, setItems] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [view, setView] = useState("all");
  const [now, setNow] = useState(() => Date.now());

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/maintenance/corrective/records", { cache: "no-store" });
      if (res.ok) setItems((await res.json()).items ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void loadItems();
  }, [user, loadItems]);

  // SLA countdowns tick once a minute.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Old links (/corrective?open=<ticket id>) still land on the ticket's record.
  useEffect(() => {
    const open = new URLSearchParams(window.location.search).get("open");
    if (!open || items.length === 0) return;
    const record = items.find((r) => r.current?.id === Number(open));
    if (record) router.replace(`/corrective/${record.id}?open=${open}`);
  }, [items, router]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return items.filter((r) => {
      if (view === "open" && !r.current) return false;
      if (view === "breached" && (!r.current || slaInfo(r.current, now).state !== "breached")) return false;
      if (!q) return true;
      return [r.recordCode, r.service.serviceNumber, r.service.pid, r.service.title, r.service.customerName, r.current?.ticketCode, r.current?.title, r.current?.assigneeName]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [items, view, search, now]);

  const open = (r: Row | null) => r && router.push(`/corrective/${r.id}`);

  const columns: GridColumn<Row>[] = [
    { key: "recordCode", header: "Record", width: 125, render: (r) => <Mono>{r.recordCode}</Mono> },
    { key: "serviceNumber", header: "Service Number", width: 140, value: (r) => r.service.serviceNumber },
    { key: "customer", header: "Customer", width: 160, value: (r) => r.service.customerName },
    { key: "serviceName", header: "Service Name", width: 220, wrap: true, value: (r) => r.service.title },
    {
      key: "tickets",
      header: "Tickets",
      width: 120,
      value: (r) => r.used,
      render: (r) => (
        <span className="tabular-nums">
          {r.used} / {r.unlimited ? "∞" : r.quota} logged
        </span>
      ),
    },
    {
      key: "current",
      header: "Current Ticket",
      width: 230,
      wrap: true,
      value: (r) => (r.current ? `CM ${r.current.sequence} · ${r.current.title}` : ""),
      render: (r) =>
        r.current ? (
          <span>
            <span className="text-[#6B7280]">CM {r.current.sequence} · </span>
            {r.current.title}
          </span>
        ) : (
          <span className="text-[#6B7280]">{r.used === 0 ? "No tickets yet" : "All finished"}</span>
        ),
    },
    {
      key: "status",
      header: "Status",
      width: 120,
      render: (r) => <Pill tone={RECORD_STATUS_TONE[r.status]}>{r.status}</Pill>,
    },
    { key: "statusDate", header: "Date", width: 115, value: (r) => r.statusDate.slice(0, 10), render: (r) => formatDate(r.statusDate) },
    { key: "itemStatus", header: "Ticket Status", width: 120, value: (r) => r.current?.status ?? "" },
    {
      key: "priority",
      header: "Priority",
      width: 100,
      value: (r) => r.current?.severity ?? "",
      render: (r) => (r.current ? <Pill tone={severityTone(r.current.severity)}>{r.current.severity}</Pill> : null),
    },
    {
      key: "sla",
      header: "SLA",
      width: 170,
      value: (r) => (r.current ? slaInfo(r.current, now).minutesLeft ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER),
      render: (r) => {
        if (!r.current) return null;
        const sla = slaInfo(r.current, now);
        return (
          <Pill tone={SLA_TONE[sla.state]} className="min-w-0">
            <span title={r.current.dueDate ? `Target ${formatDateTime(r.current.dueDate)}` : undefined}>{sla.label}</span>
          </Pill>
        );
      },
    },
    { key: "engineer", header: "Engineer", width: 140, value: (r) => r.current?.assigneeName ?? "Unassigned" },
    { key: "endDate", header: "Contract End", width: 120, value: (r) => r.service.endDate, render: (r) => formatDate(r.service.endDate) },
  ];

  return (
    <AppShell>
      <GridPage>
        <DataGrid
          title="Corrective Maintenance"
          columns={columns}
          rows={filtered}
          getRowId={(r) => r.id}
          exportName="corrective-maintenance"
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search record, service, customer, ticket..."
          onRefresh={() => void loadItems()}
          loading={loading}
          emptyMessage={
            items.length === 0
              ? "No Corrective records yet. Tick Maintenance → Corrective on a Service Number to add one."
              : "No records in this view"
          }
          onOpen={open}
          rowTone={(r) => (r.current && (r.current.severity === "Critical" || slaInfo(r.current, now).state === "breached") ? "critical" : undefined)}
          actions={[{ label: "Open", needsSelection: true, onClick: open }]}
          filters={<GridSelect label="View" value={view} onChange={setView} options={VIEWS} />}
          detail={(r) => (
            <DetailList
              items={[
                ["Service Number", `${r.service.serviceNumber}${r.service.pid ? ` · PID ${r.service.pid}` : ""}`],
                ["Customer", r.service.customerName],
                ["Partner", r.service.partnerName],
                ["Product", r.service.productName],
                ["Tickets", `${r.used} of ${r.quota} logged · ${r.done} resolved / closed`],
                ["Status", `${r.status} · ${formatDate(r.statusDate)}`],
                ["Current Ticket", r.current ? `${r.current.ticketCode} · ${r.current.status}` : "—"],
                ["Engineer", r.current?.assigneeName ?? "Unassigned"],
                ["Contract", `${formatDate(r.service.startDate)} – ${formatDate(r.service.endDate)}`],
              ]}
            />
          )}
        />
      </GridPage>
    </AppShell>
  );
}
