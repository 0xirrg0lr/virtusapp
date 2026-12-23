"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { DataGrid, GridPage, GridSelect, type GridColumn } from "@/components/grid/DataGrid";
import { DetailList } from "@/components/grid/DetailPane";
import { Mono, Pill, RECORD_STATUS_TONE } from "@/components/grid/cells";
import { useAuth } from "@/components/AuthProvider";
import { formatDate, formatDateTime } from "@/lib/utils";
import { pmScheduleInfo, type PmScheduleState } from "@/shared/pm";
import type { PreventiveRecordItem } from "@/shared/types";

type Row = PreventiveRecordItem;

const VIEWS = [
  { value: "open", label: "Visits to do" },
  { value: "week", label: "Due in 7 days" },
  { value: "overdue", label: "Overdue" },
  { value: "all", label: "All records" },
];

const SCHEDULE_TONE: Record<PmScheduleState, "critical" | "high" | "normal" | "low" | "done"> = {
  overdue: "critical",
  late: "critical",
  "due-today": "high",
  "due-soon": "high",
  upcoming: "normal",
  "on-time": "done",
};

/**
 * Preventive Maintenance: one record per Service Number that includes Preventive (created from the
 * service, its visits planned over the contract). Opening a record shows General Info | Preventive 1 … N.
 */
export default function PreventivePage() {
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
      const res = await fetch("/api/maintenance/preventive/records", { cache: "no-store" });
      if (res.ok) setItems((await res.json()).items ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void loadItems();
  }, [user, loadItems]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Old links (/preventive?open=<visit id>) still land on the visit's record.
  useEffect(() => {
    const open = new URLSearchParams(window.location.search).get("open");
    if (!open || items.length === 0) return;
    const record = items.find((r) => r.current?.id === Number(open));
    if (record) router.replace(`/preventive/${record.id}?open=${open}`);
  }, [items, router]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    const weekAhead = now + 7 * 86_400_000;
    return items.filter((r) => {
      if (view === "open" && !r.current) return false;
      if (view === "overdue" && (!r.current || pmScheduleInfo(r.current, now).state !== "overdue")) return false;
      if (view === "week" && (!r.current || new Date(r.current.scheduledDate).getTime() > weekAhead)) return false;
      if (!q) return true;
      return [r.recordCode, r.service.serviceNumber, r.service.pid, r.service.title, r.service.customerName, r.current?.planCode, r.current?.assigneeName]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [items, view, search, now]);

  const open = (r: Row | null) => r && router.push(`/preventive/${r.id}`);

  const columns: GridColumn<Row>[] = [
    { key: "recordCode", header: "Record", width: 125, render: (r) => <Mono>{r.recordCode}</Mono> },
    { key: "serviceNumber", header: "Service Number", width: 140, value: (r) => r.service.serviceNumber },
    { key: "customer", header: "Customer", width: 160, value: (r) => r.service.customerName },
    { key: "serviceName", header: "Service Name", width: 220, wrap: true, value: (r) => r.service.title },
    {
      key: "visits",
      header: "Visits",
      width: 130,
      value: (r) => r.done,
      render: (r) => (
        <span className="tabular-nums">
          {r.done} / {r.quota} completed
        </span>
      ),
    },
    {
      key: "next",
      header: "Next Visit",
      width: 200,
      value: (r) => r.current?.scheduledDate ?? "",
      render: (r) =>
        r.current ? (
          <span>
            <span className="text-[#6B7280]">Preventive {r.current.sequence} · </span>
            {formatDateTime(r.current.scheduledDate)}
          </span>
        ) : (
          <span className="text-[#6B7280]">{r.used === 0 ? "No visits planned" : "All completed"}</span>
        ),
    },
    {
      key: "schedule",
      header: "Schedule",
      width: 150,
      value: (r) => (r.current ? new Date(r.current.scheduledDate).getTime() : Number.MAX_SAFE_INTEGER),
      render: (r) => {
        if (!r.current) return null;
        const s = pmScheduleInfo(r.current, now);
        return (
          <Pill tone={SCHEDULE_TONE[s.state]} className="min-w-0">
            {s.label}
          </Pill>
        );
      },
    },
    {
      key: "status",
      header: "Status",
      width: 120,
      render: (r) => <Pill tone={RECORD_STATUS_TONE[r.status]}>{r.status}</Pill>,
    },
    { key: "statusDate", header: "Date", width: 115, value: (r) => r.statusDate.slice(0, 10), render: (r) => formatDate(r.statusDate) },
    { key: "itemStatus", header: "Visit Status", width: 120, value: (r) => r.current?.status ?? "" },
    { key: "engineer", header: "Engineer", width: 140, value: (r) => r.current?.assigneeName ?? "Unassigned" },
    { key: "endDate", header: "Contract End", width: 120, value: (r) => r.service.endDate, render: (r) => formatDate(r.service.endDate) },
  ];

  return (
    <AppShell>
      <GridPage>
        <DataGrid
          title="Preventive Maintenance"
          columns={columns}
          rows={filtered}
          getRowId={(r) => r.id}
          exportName="preventive-maintenance"
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search record, service, customer..."
          onRefresh={() => void loadItems()}
          loading={loading}
          emptyMessage={
            items.length === 0
              ? "No Preventive records yet. Tick Maintenance → Preventive on a Service Number to add one."
              : "No records in this view"
          }
          onOpen={open}
          rowTone={(r) => (r.current && pmScheduleInfo(r.current, now).state === "overdue" ? "critical" : undefined)}
          actions={[{ label: "Open", needsSelection: true, onClick: open }]}
          filters={<GridSelect label="View" value={view} onChange={setView} options={VIEWS} />}
          detail={(r) => (
            <DetailList
              items={[
                ["Service Number", `${r.service.serviceNumber}${r.service.pid ? ` · PID ${r.service.pid}` : ""}`],
                ["Customer", r.service.customerName],
                ["Product", r.service.productName],
                ["Visits", `${r.done} of ${r.quota} completed`],
                ["Status", `${r.status} · ${formatDate(r.statusDate)}`],
                ["Next Visit", r.current ? `${r.current.planCode} · ${formatDateTime(r.current.scheduledDate)} · ${r.current.status}` : "—"],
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
