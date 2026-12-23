"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { KpiStrip } from "@/components/dashboard/KpiCard";
import { DataGrid, GridPage, GridTabs, type GridColumn } from "@/components/grid/DataGrid";
import { Mono, Pill, severityTone } from "@/components/grid/cells";
import { ChartCard, EmptyChart } from "@/components/dashboard/ChartCard";
import { StackedBarChart } from "@/components/dashboard/BarCharts";
import { SERIES } from "@/components/dashboard/chartUtils";
import { TargetsPanel } from "@/components/dashboard/TargetsPanel";
import { percentOf } from "@/components/products/targets";
import type { ProductTargetItem } from "@/shared/types";
import { formatCurrency, formatDateTime, formatShortDate } from "@/lib/utils";

interface PicBreakdown {
  pic: string;
  total: number;
  open: number;
  done: number;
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
  byPic: {
    implementations: PicBreakdown[];
    poc: PicBreakdown[];
    preventive: PicBreakdown[];
    corrective: PicBreakdown[];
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

function toPicRows(items: PicBreakdown[] | undefined) {
  return (items ?? []).map((item) => ({
    label: item.pic,
    open: item.open,
    done: item.done,
  }));
}

export default function DashboardPage() {
  const { user, can } = useAuth();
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
  const combinedTarget = totalProductsTarget + totalServicesTarget;

  const targetBox = (label: string, target: number, achieved: number) => {
    const pct = percentOf(achieved, target);
    const hasTarget = Boolean(data) && yearTargets.length > 0 && target > 0;
    const tone = hasTarget ? achievementTone(pct) : ("neutral" as const);
    return {
      label: `Total ${label} Target ${year}`,
      value: loading && !data ? "…" : formatCurrency(target),
      note: yearTargets.length ? `Achieved ${formatCurrency(achieved)} · ${pct}%` : `No targets for ${year} yet`,
      tone,
      valueTone: tone,
      onClick: () => setTab("Target Product & Services"),
    };
  };

  const recogThisYearTotal = recog?.recogThisYear.totalIdr ?? 0;
  const recogThisYearPct = percentOf(recogThisYearTotal, combinedTarget);
  const hasCombinedTarget = Boolean(data) && yearTargets.length > 0 && combinedTarget > 0;
  const recogTone = hasCombinedTarget ? achievementTone(recogThisYearPct) : ("neutral" as const);

  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

  const impByPic = useMemo(() => toPicRows(data?.byPic?.implementations), [data]);
  const pocByPic = useMemo(() => toPicRows(data?.byPic?.poc), [data]);
  const pmByPic = useMemo(() => toPicRows(data?.byPic?.preventive), [data]);
  const cmByPic = useMemo(() => toPicRows(data?.byPic?.corrective), [data]);

  const sumPicTotal = (items: PicBreakdown[] | undefined) => (items ?? []).reduce((s, r) => s + r.total, 0);
  const impTotal = sumPicTotal(data?.byPic?.implementations);
  const pocTotal = sumPicTotal(data?.byPic?.poc);
  const pmTotal = sumPicTotal(data?.byPic?.preventive);
  const cmTotal = sumPicTotal(data?.byPic?.corrective);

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
                    value: loading && !data ? "…" : formatCurrency(recogThisYearTotal),
                    note: hasCombinedTarget
                      ? `${plural(recog?.recogThisYear.count ?? 0, "service number")} recognized · ${recogThisYearPct}%`
                      : `${plural(recog?.recogThisYear.count ?? 0, "service number")} recognized this year`,
                    tone: recogTone,
                    valueTone: recogTone,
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
                subtitle={`${plural(impTotal, "project")} · ${m?.activeImplementations ?? 0} open · ${m?.liveImplementations ?? 0} live`}
                href="/implementations"
              >
                {impByPic.length > 0 ? (
                  <StackedBarChart
                    rows={impByPic}
                    series={[
                      { key: "open", label: "Open", color: SERIES.orange },
                      { key: "done", label: "Live", color: SERIES.blue },
                    ]}
                  />
                ) : (
                  <EmptyChart message="No implementation projects yet" />
                )}
              </ChartCard>
            )}

            {can("delivery:read") && (
              <ChartCard
                title="POC Status"
                subtitle={`${plural(pocTotal, "POC")} · ${m?.activePocs ?? 0} open · ${m?.approvedPocs ?? 0} approved`}
                href="/poc"
              >
                {pocByPic.length > 0 ? (
                  <StackedBarChart
                    rows={pocByPic}
                    series={[
                      { key: "open", label: "Open", color: SERIES.orange },
                      { key: "done", label: "Decided", color: SERIES.blue },
                    ]}
                  />
                ) : (
                  <EmptyChart message="No POC records yet" />
                )}
              </ChartCard>
            )}

            {can("maintenance:read") && (
              <ChartCard
                title="Preventive Maintenance"
                subtitle={`${plural(pmTotal, "visit")} · ${m?.activePm ?? 0} open · ${m?.completedPm ?? 0} completed`}
                href="/preventive"
              >
                {pmByPic.length > 0 ? (
                  <StackedBarChart
                    rows={pmByPic}
                    series={[
                      { key: "open", label: "Open", color: SERIES.orange },
                      { key: "done", label: "Completed", color: SERIES.blue },
                    ]}
                  />
                ) : (
                  <EmptyChart message="No preventive visits yet" />
                )}
              </ChartCard>
            )}

            {can("maintenance:read") && (
              <ChartCard
                title="Corrective Maintenance"
                subtitle={`${plural(cmTotal, "ticket")} · ${m?.openCorrective ?? 0} open · ${m?.resolvedCorrective ?? 0} resolved`}
                href="/corrective"
              >
                {cmByPic.length > 0 ? (
                  <StackedBarChart
                    rows={cmByPic}
                    series={[
                      { key: "open", label: "Open", color: SERIES.orange },
                      { key: "done", label: "Resolved", color: SERIES.blue },
                    ]}
                  />
                ) : (
                  <EmptyChart message="No corrective tickets yet" />
                )}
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
