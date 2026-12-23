"use client";

// Dashboard → Target Product & Services: each product's target of the year against what its Recog
// Service Numbers reached. People see the products assigned to them; with dashboard:all_targets
// (Super Admin, Service Manager) every product, filterable by user and team.
import React, { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { ChartCard } from "@/components/dashboard/ChartCard";
import { DataGrid, GridSelect, type GridColumn } from "@/components/grid/DataGrid";
import { Achievement, percentOf } from "@/components/products/targets";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { ProductTargetItem } from "@/shared/types";

export function TargetsPanel({ targets, all }: { targets: ProductTargetItem[]; all: boolean }) {
  const { lookups } = useAuth();
  const years = useMemo(() => [...new Set(targets.map((t) => t.year))].sort((a, b) => b - a), [targets]);
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState("");
  const [userId, setUserId] = useState("ALL");
  const [teamId, setTeamId] = useState("ALL");

  // Start on this year's targets when there are any, else the latest year.
  useEffect(() => {
    if (year && years.includes(Number(year))) return;
    setYear(years.length ? String(years.includes(thisYear) ? thisYear : years[0]) : "");
  }, [years, year, thisYear]);

  const rows = useMemo(() => {
    const teamUsers =
      teamId === "ALL" ? null : new Set((lookups?.users ?? []).filter((u) => String(u.teamId) === teamId).map((u) => u.id));
    return targets.filter(
      (t) =>
        String(t.year) === year &&
        (userId === "ALL" || t.userIds.includes(Number(userId))) &&
        (!teamUsers || t.userIds.some((id) => teamUsers.has(id)))
    );
  }, [targets, year, userId, teamId, lookups]);

  const sum = (pick: (t: ProductTargetItem) => number) => rows.reduce((n, t) => n + pick(t), 0);
  const totals = {
    targetProducts: sum((t) => t.targetProductsIdr),
    achievedProducts: sum((t) => t.achievedProductsIdr),
    targetServices: sum((t) => t.targetServicesIdr),
    achievedServices: sum((t) => t.achievedServicesIdr),
  };
  const userName = (id: number) => lookups?.users.find((u) => u.id === id)?.name;

  const columns: GridColumn<ProductTargetItem>[] = [
    { key: "productName", header: "Product", width: 200, wrap: true },
    { key: "period", header: "Period", width: 190, value: (r) => r.startDate, render: (r) => `${formatDate(r.startDate)} – ${formatDate(r.endDate)}` },
    {
      key: "products",
      header: "Products",
      width: 260,
      value: (r) => percentOf(r.achievedProductsIdr, r.targetProductsIdr),
      render: (r) => <Achievement achieved={r.achievedProductsIdr} target={r.targetProductsIdr} compact />,
    },
    {
      key: "services",
      header: "Services",
      width: 260,
      value: (r) => percentOf(r.achievedServicesIdr, r.targetServicesIdr),
      render: (r) => <Achievement achieved={r.achievedServicesIdr} target={r.targetServicesIdr} compact />,
    },
    { key: "recogServiceCount", header: "Recog SNs", width: 90, align: "right" },
    {
      key: "users",
      header: "Assigned To",
      width: 200,
      wrap: true,
      value: (r) => r.userIds.map(userName).filter(Boolean).join(", "),
    },
  ];

  return (
    <div className="space-y-4">
      <section className="bg-white border border-[#D9DEE3] rounded-lg flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
        <GridSelect
          label="Year"
          value={year}
          onChange={setYear}
          options={years.length ? years.map((y) => ({ value: String(y), label: String(y) })) : [{ value: "", label: "No targets" }]}
        />
        {all && (
          <>
            <GridSelect
              label="User"
              value={userId}
              onChange={setUserId}
              options={[{ value: "ALL", label: "All users" }, ...(lookups?.users ?? []).map((u) => ({ value: String(u.id), label: u.name }))]}
            />
            <GridSelect
              label="Team"
              value={teamId}
              onChange={setTeamId}
              options={[{ value: "ALL", label: "All teams" }, ...(lookups?.teams ?? []).map((t) => ({ value: String(t.id), label: t.name }))]}
            />
          </>
        )}
        <span className="text-[12px] text-[#6B7280]">
          {all ? "Every product's targets." : "Targets of the products assigned to you."} Reached by Recog Service Numbers with a Recog Date in the period.
        </span>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard title={`Products target${year ? ` ${year}` : ""}`} subtitle="Recognize – Product + License prices of Recog Service Numbers">
          <Achievement achieved={totals.achievedProducts} target={totals.targetProducts} />
        </ChartCard>
        <ChartCard title={`Services target${year ? ` ${year}` : ""}`} subtitle="Installation + Maintenance (PM + CM) prices of Recog Service Numbers">
          <Achievement achieved={totals.achievedServices} target={totals.targetServices} />
        </ChartCard>
      </div>

      <ChartCard
        title="Target Product & Services"
        subtitle={`${rows.length} product target${rows.length === 1 ? "" : "s"} · ${formatCurrency(totals.achievedProducts + totals.achievedServices)} reached of ${formatCurrency(totals.targetProducts + totals.targetServices)}`}
        href="/products"
        flush
      >
        <DataGrid
          embedded
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          emptyMessage={
            targets.length === 0
              ? all
                ? "No targets yet. Add them in Products & Solutions → Targets."
                : "No targets for your products yet. Products are assigned in Team → Members."
              : "No targets match these filters."
          }
        />
      </ChartCard>
    </div>
  );
}
