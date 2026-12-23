"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { KpiStrip } from "@/components/dashboard/KpiCard";
import { DataGrid, GridPage, GridTabs, type GridColumn } from "@/components/grid/DataGrid";
import { Mono, Pill, RECORD_STATUS_TONE, severityTone, type PillTone } from "@/components/grid/cells";
import { ChartCard } from "@/components/dashboard/ChartCard";
import { TargetsPanel } from "@/components/dashboard/TargetsPanel";
import { percentOf } from "@/components/products/targets";
import type { RecordStatus } from "@/shared/constants";
import type { ProductTargetItem } from "@/shared/types";
import { formatCurrency, formatDateTime, formatShortDate } from "@/lib/utils";

interface OverviewRow {
  id: number;
  code: string;
  project: string;
  customer: string;
  status: string;
  detail: string | null;
  picName: string;
  href: string;
}

interface DashboardPayload {
  metrics: {
    openCorrective: number;
    resolvedCorrective: number;
    criticalOpen: number;
    activePm: number;
    completedPm: number;
    overduePm: number;
    activeImplementations: number;
    lateImplementations: number;
    liveImplementations: number;
    activePocs: number;
    overduePocs: number;
    approvedPocs: number;
    closedDealValue: number;
    openPipelineValue: number;
    activeServices: number;
    expiringServices: number;
    activeServiceValueIdr: number;
    scheduledEvents: number;
  };
  /** The server's current year (targets and Recog boxes). */
  year: number;
  recognition: Record<"recog" | "notRecog" | "recogThisYear", { count: number; totalIdr: number; productsIdr: number; servicesIdr: number }>;
  targets: { all: boolean; items: ProductTargetItem[] };
  overview: {
    all: boolean;
    implementations: OverviewRow[];
    poc: OverviewRow[];
    preventive: OverviewRow[];
    corrective: OverviewRow[];
  };
  recentCorrective: Array<{ id: number; ticketCode: string; title: string; severity: string; status: string; dueDate: string | null }>;
  upcomingPm: Array<{ id: number; planCode: string; title: string; frequency: string; status: string; scheduledDate: string }>;
  upcomingEvents: Array<{ id: number; eventCode: string; title: string; eventType: string; nextRunAt: string; status: string; recurrence: string }>;
  recentAlerts: Array<{ id: number; subject: string; deliveryMode: string; status: string; sentAt: string }>;
}

const TABS = ["Overview", "Target Product & Services", "Maintenance", "Alerts & Reminders"] as const;
type Tab = (typeof TABS)[number];

/** Achievement color scale: < 50% red, 50%–99% orange, ≥ 100% green. */
function achievementTone(pct: number): "bad" | "orange" | "good" {
  if (pct >= 100) return "good";
  if (pct >= 50) return "orange";
  return "bad";
}

function overviewStatusTone(status: string): PillTone {
  if (status in RECORD_STATUS_TONE) return RECORD_STATUS_TONE[status as RecordStatus];
  switch (status) {
    case "Go-Live":
    case "Approved":
      return "done";
    case "UAT / Staging":
    case "Active Trial":
      return "normal";
    case "Configuration":
    case "Evaluation":
      return "high";
    case "Dropped":
      return "critical";
    default:
      return "low";
  }
}

export default function DashboardPage() {
  const { user, can } = useAuth();
  const router = useRouter();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [tab, setTab] = useState<Tab>("Overview");
  const [loading, setLoading] = useState(true);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    void loadDashboard();
  }, [user, loadDashboard]);

  const m = data?.metrics;
  const recog = data?.recognition;

  // This year's targets (the ones the user may see) against what Recog Service Numbers reached.
  const year = data?.year ?? new Date().getFullYear();
  const yearTargets = (data?.targets.items ?? []).filter((t) => t.year === year);
  const sumTargets = (pick: (t: ProductTargetItem) => number) => yearTargets.reduce((n, t) => n + pick(t), 0);
  const totalProductsTarget = sumTargets((t) => t.targetProductsIdr);
  const achievedProducts = sumTargets((t) => t.achievedProductsIdr);
  const totalServicesTarget = sumTargets((t) => t.targetServicesIdr);
  const achievedServices = sumTargets((t) => t.achievedServicesIdr);

  const targetBox = (label: string, target: number, achieved: number) => {
    const pct = percentOf(achieved, target);
    const hasTarget = Boolean(data) && yearTargets.length > 0 && target > 0;
    const progressTone = hasTarget ? achievementTone(pct) : ("neutral" as const);
    return {
      label: `Total ${label} Target ${year}`,
      value:
        loading && !data ? (
          "…"
        ) : (
          <span className="inline-flex flex-wrap items-baseline gap-x-2">
            <span>{formatCurrency(achieved)}</span>
            {yearTargets.length > 0 && <span className="text-[15px] font-semibold">· {pct}%</span>}
          </span>
        ),
      valueTone: progressTone,
      note: yearTargets.length ? `Target ${formatCurrency(target)}` : `No targets for ${year} yet`,
      tone: (yearTargets.length ? "dark" : "neutral") as "dark" | "neutral",
      onClick: () => setTab("Target Product & Services"),
    };
  };

  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

  const overview = data?.overview;
  const showAllPics = overview?.all ?? false;
  const overviewScope = showAllPics ? "all PICs" : "assigned to you";
  const overviewCols: GridColumn<OverviewRow>[] = [
    {
      key: "project",
      header: "Project & Customer",
      width: 320,
      wrap: true,
      value: (r) => `${r.project} ${r.customer}`,
      render: (r) => (
        <div className="leading-snug">
          <Link href={r.href} className="font-medium text-[#1668AC] hover:underline">
            {r.project}
          </Link>
          <span className="text-[#6B7280]"> · {r.customer}</span>
          {showAllPics && <div className="text-[11px] text-[#6B7280]">PIC: {r.picName}</div>}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      width: 150,
      value: (r) => r.status,
      render: (r) => (
        <div className="flex flex-col items-start gap-0.5">
          <Pill tone={overviewStatusTone(r.status)}>{r.status}</Pill>
          {r.detail && <span className="text-[11px] text-[#6B7280]">{r.detail}</span>}
        </div>
      ),
    },
  ];

  const openRow = (r: OverviewRow) => router.push(r.href);

  const incidentCols: GridColumn<DashboardPayload["recentCorrective"][number]>[] = [
    { key: "ticketCode", header: "Incident", width: 120, render: (r) => <Mono>{r.ticketCode}</Mono> },
    { key: "severity", header: "Priority", width: 100, render: (r) => <Pill tone={severityTone(r.severity)}>{r.severity}</Pill> },
    { key: "title", header: "Summary", width: 260, wrap: true },
    { key: "status", header: "Status", width: 110 },
    { key: "dueDate", header: "SLA Due", width: 100, value: (r) => r.dueDate ?? "", render: (r) => formatShortDate(r.dueDate) },
  ];
  const pmCols: GridColumn<DashboardPayload["upcomingPm"][number]>[] = [
    { key: "planCode", header: "Plan", width: 120, render: (r) => <Mono>{r.planCode}</Mono> },
    { key: "frequency", header: "Frequency", width: 110 },
    { key: "title", header: "Summary", width: 260, wrap: true },
    { key: "status", header: "Status", width: 110 },
    { key: "scheduledDate", header: "Scheduled", width: 100, render: (r) => formatShortDate(r.scheduledDate) },
  ];
  const eventCols: GridColumn<DashboardPayload["upcomingEvents"][number]>[] = [
    { key: "eventCode", header: "Event", width: 110, render: (r) => <Mono>{r.eventCode}</Mono> },
    { key: "title", header: "Summary", width: 240, wrap: true },
    { key: "recurrence", header: "Recurrence", width: 100 },
    { key: "nextRunAt", header: "Next Run", width: 160, render: (r) => formatDateTime(r.nextRunAt) },
  ];
  const alertCols: GridColumn<DashboardPayload["recentAlerts"][number]>[] = [
    { key: "sentAt", header: "Sent On", width: 160, render: (r) => formatDateTime(r.sentAt) },
    { key: "subject", header: "Subject", width: 260, wrap: true },
    { key: "deliveryMode", header: "Delivery", width: 90 },
    { key: "status", header: "Status", width: 90 },
  ];

  const impRows = overview?.implementations ?? [];
  const pocRows = overview?.poc ?? [];
  const pmRows = overview?.preventive ?? [];
  const cmRows = overview?.corrective ?? [];

  return (
    <AppShell>
      <GridPage>
        <KpiStrip
          items={[
            {
              label: "Open CM",
              value: m?.openCorrective ?? 0,
              note: m && m.criticalOpen > 0 ? `${m.criticalOpen} critical` : `${m?.resolvedCorrective ?? 0} resolved`,
              tone: m && m.criticalOpen > 0 ? "bad" : "neutral",
              href: "/corrective",
            },
            {
              label: "Open PM",
              value: m?.activePm ?? 0,
              note: m && m.overduePm > 0 ? `${m.overduePm} overdue` : `${m?.completedPm ?? 0} visits completed`,
              tone: m && m.overduePm > 0 ? "warn" : "neutral",
              href: "/preventive",
            },
            {
              label: "Open Implementation",
              value: m?.activeImplementations ?? 0,
              note: m && m.lateImplementations > 0 ? `${m.lateImplementations} past target go-live` : `${m?.liveImplementations ?? 0} live`,
              tone: m && m.lateImplementations > 0 ? "warn" : "neutral",
              href: "/implementations",
            },
            {
              label: "Open POC",
              value: m?.activePocs ?? 0,
              note: m && m.overduePocs > 0 ? `${m.overduePocs} review overdue` : `${m?.approvedPocs ?? 0} approved`,
              tone: m && m.overduePocs > 0 ? "warn" : "neutral",
              href: "/poc",
            },
          ]}
        />

        <KpiStrip
          items={[
            targetBox("Products", totalProductsTarget, achievedProducts),
            targetBox("Services", totalServicesTarget, achievedServices),
            ...(can("services:read")
              ? [
                  {
                    label: `Recog ${year}`,
                    value: loading && !data ? "…" : formatCurrency(recog?.recogThisYear.totalIdr ?? 0),
                    note: `${plural(recog?.recogThisYear.count ?? 0, "service number")} recognized this year`,
                    href: "/services",
                  },
                  {
                    label: "Not Recog",
                    value: loading && !data ? "…" : formatCurrency(recog?.notRecog.totalIdr ?? 0),
                    note: `${plural(recog?.notRecog.count ?? 0, "service number")} not recognized yet`,
                    tone: (recog?.notRecog.count ?? 0) > 0 ? ("warn" as const) : ("neutral" as const),
                    href: "/services",
                  },
                ]
              : []),
          ]}
        />

        <GridTabs tabs={TABS.map((t) => ({ key: t, label: t }))} value={tab} onChange={setTab} />

        {tab === "Overview" && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {can("delivery:read") && (
              <ChartCard
                title="Implementation Status"
                subtitle={`${plural(impRows.length, "project")} · ${overviewScope}`}
                href="/implementations"
                flush
              >
                <DataGrid
                  embedded
                  columns={overviewCols}
                  rows={impRows}
                  getRowId={(r) => r.id}
                  onOpen={openRow}
                  maxHeight="320px"
                  emptyMessage={showAllPics ? "No implementation projects yet" : "No implementations assigned to you"}
                />
              </ChartCard>
            )}

            {can("delivery:read") && (
              <ChartCard
                title="POC Status"
                subtitle={`${plural(pocRows.length, "POC")} · ${overviewScope}`}
                href="/poc"
                flush
              >
                <DataGrid
                  embedded
                  columns={overviewCols}
                  rows={pocRows}
                  getRowId={(r) => r.id}
                  onOpen={openRow}
                  maxHeight="320px"
                  emptyMessage={showAllPics ? "No POC records yet" : "No POCs assigned to you"}
                />
              </ChartCard>
            )}

            {can("maintenance:read") && (
              <ChartCard
                title="Preventive Maintenance"
                subtitle={`${plural(pmRows.length, "record")} · ${overviewScope}`}
                href="/preventive"
                flush
              >
                <DataGrid
                  embedded
                  columns={overviewCols}
                  rows={pmRows}
                  getRowId={(r) => r.id}
                  onOpen={openRow}
                  maxHeight="320px"
                  emptyMessage={showAllPics ? "No preventive records yet" : "No preventive maintenance assigned to you"}
                />
              </ChartCard>
            )}

            {can("maintenance:read") && (
              <ChartCard
                title="Corrective Maintenance"
                subtitle={`${plural(cmRows.length, "record")} · ${overviewScope}`}
                href="/corrective"
                flush
              >
                <DataGrid
                  embedded
                  columns={overviewCols}
                  rows={cmRows}
                  getRowId={(r) => r.id}
                  onOpen={openRow}
                  maxHeight="320px"
                  emptyMessage={showAllPics ? "No corrective records yet" : "No corrective maintenance assigned to you"}
                />
              </ChartCard>
            )}
          </div>
        )}

        {tab === "Target Product & Services" && <TargetsPanel targets={data?.targets.items ?? []} all={data?.targets.all ?? false} />}

        {tab === "Maintenance" && (
          <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
            <ChartCard title="Open incidents" flush href="/corrective">
              <DataGrid embedded columns={incidentCols} rows={data?.recentCorrective ?? []} getRowId={(r) => r.id} rowTone={(r) => (r.severity === "Critical" ? "critical" : undefined)} />
            </ChartCard>
            <ChartCard title="Upcoming preventive maintenance" flush href="/preventive">
              <DataGrid embedded columns={pmCols} rows={data?.upcomingPm ?? []} getRowId={(r) => r.id} />
            </ChartCard>
          </div>
        )}

        {tab === "Alerts & Reminders" && (
          <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
            <ChartCard flush title={`Scheduled reminders (${m?.scheduledEvents ?? 0})`} href="/events">
              <DataGrid embedded columns={eventCols} rows={data?.upcomingEvents ?? []} getRowId={(r) => r.id} />
            </ChartCard>
            <ChartCard title="Recent email alerts" flush href="/events">
              <DataGrid embedded columns={alertCols} rows={data?.recentAlerts ?? []} getRowId={(r) => r.id} rowTone={(r) => (r.status === "Failed" ? "critical" : undefined)} />
            </ChartCard>
          </div>
        )}
      </GridPage>
    </AppShell>
  );
}
