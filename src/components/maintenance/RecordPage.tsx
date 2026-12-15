"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { GridPage } from "@/components/grid/DataGrid";
import { Pill, RECORD_STATUS_TONE } from "@/components/grid/cells";
import { useAuth } from "@/components/AuthProvider";
import { OPEN_RECORD_EVENT } from "@/components/useOpenFromLink";
import { CorrectiveTicketPanel } from "@/components/maintenance/CorrectiveTicketPanel";
import { GeneralInfo } from "@/components/maintenance/GeneralInfo";
import { PreventiveVisitPanel } from "@/components/maintenance/PreventiveVisitPanel";
import { RecordTabs, type RecordTab } from "@/components/maintenance/RecordTabs";
import { formatShortDate } from "@/lib/utils";
import { isCorrectiveDone, type MaintenanceKind } from "@/shared/constants";
import type { CorrectiveRecordDetail, PreventiveRecordDetail } from "@/shared/types";

type Detail = CorrectiveRecordDetail | PreventiveRecordDetail;

/**
 * Full page of a Corrective / Preventive record (no pop-up window):
 * General Info | CM 1 | CM 2 | … (Preventive 1 | Preventive 2 | …) — a tab unlocks when the one before it is finished.
 * `?tab=info|<k>` picks the tab; `?open=<ticket or visit id>` (notification bell) opens that one's tab.
 */
export function RecordPage({ kind }: { kind: MaintenanceKind }) {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const { user, can, refreshLookups } = useAuth();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("info");
  const [visited, setVisited] = useState<Set<string>>(() => new Set(["info"]));
  const initialTabDone = useRef(false);

  const noun = kind === "corrective" ? "Corrective" : "Preventive";
  /** Tab names: CM 1, CM 2 … on a Corrective record. */
  const tabNoun = kind === "corrective" ? "CM" : "Preventive";
  const listPath = `/${kind}`;

  const load = useCallback(async () => {
    const res = await fetch(`/api/maintenance/${kind}/records/${id}`, { cache: "no-store" });
    if (res.ok) {
      setData(await res.json());
      setError(null);
    } else {
      setError((await res.json().catch(() => ({}))).error || "Record not found");
    }
  }, [kind, id]);

  useEffect(() => {
    if (user && Number.isInteger(id) && id > 0) void load();
  }, [user, id, load]);

  const choose = useCallback((key: string) => {
    setTab(key);
    setVisited((v) => (v.has(key) ? v : new Set(v).add(key)));
    window.history.replaceState(null, "", `${window.location.pathname}?tab=${key}`);
  }, []);

  /** Tab of the ticket / visit with this id. */
  const tabOfItem = useCallback(
    (itemId: number) => {
      const slot = (data?.slots as Array<{ sequence: number; item: { id: number } | null }> | undefined)?.find((s) => s.item?.id === itemId);
      return slot ? String(slot.sequence) : null;
    },
    [data]
  );

  // First load: open the tab named in the address (?tab=2) or holding the item from the bell (?open=<id>).
  useEffect(() => {
    if (!data || initialTabDone.current) return;
    initialTabDone.current = true;
    const q = new URLSearchParams(window.location.search);
    const fromOpen = q.get("open") ? tabOfItem(Number(q.get("open"))) : null;
    const wanted = fromOpen ?? q.get("tab");
    if (wanted && (wanted === "info" || data.slots.some((s) => String(s.sequence) === wanted))) choose(wanted);
  }, [data, tabOfItem, choose]);

  // The bell, when this page is already open.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const key = tabOfItem((e as CustomEvent<{ id: number }>).detail.id);
      if (key) choose(key);
    };
    window.addEventListener(OPEN_RECORD_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_RECORD_EVENT, onOpen);
  }, [tabOfItem, choose]);

  const reload = useCallback(async () => {
    await Promise.all([load(), refreshLookups()]);
  }, [load, refreshLookups]);

  if (error) {
    return (
      <AppShell>
        <GridPage>
          <section className="bg-white border border-[#D9DEE3] rounded-lg p-6 space-y-3">
            <p className="text-[14px] text-[#2B3036]">{error}</p>
            <Link href={listPath} className="text-[13px] text-[#1668AC] hover:underline">
              Back to {noun} Maintenance
            </Link>
          </section>
        </GridPage>
      </AppShell>
    );
  }

  const record = data?.record;
  const tabs: RecordTab[] = [{ key: "info", label: "General Info", hint: record?.recordCode }];
  if (data) {
    for (const s of data.slots) {
      const item = s.item as { status: string; scheduledDate?: string; sequence: number | null } | null;
      const done = Boolean(item && (kind === "corrective" ? isCorrectiveDone(item.status) : item.status === "Completed"));
      const hint = !item
        ? s.locked
          ? "Locked"
          : kind === "corrective"
            ? "Not logged"
            : "Not planned"
        : kind === "preventive" && item.scheduledDate
          ? `${item.status} · ${formatShortDate(item.scheduledDate)}`
          : s.part > 1
            ? `${item.status} · with ${tabNoun} ${item.sequence}`
            : item.status;
      tabs.push({ key: String(s.sequence), label: `${tabNoun} ${s.sequence}`, hint, locked: s.locked, done });
    }
  }

  // Only the last logged ticket can be deleted (tabs stay in order).
  const lastItemId = (() => {
    const logged = (data?.slots ?? []).filter((s) => s.item) as Array<{ item: { id: number; sequence: number | null } }>;
    return logged.reduce<{ id: number; sequence: number } | null>(
      (best, s) => ((s.item.sequence ?? 0) > (best?.sequence ?? 0) ? { id: s.item.id, sequence: s.item.sequence ?? 0 } : best),
      null
    )?.id;
  })();
  /** Free tabs from `sequence` on, up to the CM amount (how many tickets a new problem can use). */
  const freeFrom = (sequence: number) => {
    let n = 0;
    for (const s of data?.slots ?? []) if (s.sequence >= sequence && s.sequence <= (record?.quota ?? 0) && !s.item && s.sequence === sequence + n) n++;
    return n;
  };
  const tickets =
    kind === "corrective" && data
      ? [...new Map((data as CorrectiveRecordDetail).slots.filter((s) => s.item).map((s) => [s.item!.id, s.item!])).values()]
      : [];

  return (
    <AppShell>
      <GridPage>
        <section className="bg-white border border-[#D9DEE3] rounded-lg shadow-[0_1px_2px_rgba(16,24,40,0.04)] min-w-0">
          <div className="px-5 pt-4 pb-3 space-y-1">
            <Link href={listPath} className="inline-flex items-center gap-1 text-[12.5px] text-[#1668AC] hover:underline">
              <ArrowLeft className="w-3.5 h-3.5" /> {noun} Maintenance
            </Link>
            {record ? (
              <>
                <h1 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[18px] font-semibold text-[#2B3036]">
                  <span>
                    {record.recordCode} · {record.service.serviceNumber} — {record.service.title}
                  </span>
                  <Pill tone={RECORD_STATUS_TONE[record.status]} className="font-semibold">
                    {record.status}
                  </Pill>
                </h1>
                <p className="text-[12.5px] text-[#6B7280]">
                  {record.service.customerName ?? "No customer"} ·{" "}
                  {kind === "corrective"
                    ? `${record.used} ${record.unlimited ? "(unlimited)" : `of ${record.quota}`} CM tickets used · ${record.done} resolved / closed`
                    : `${record.done} of ${record.quota} preventive visits completed`}
                </p>
              </>
            ) : (
              <div className="skeleton h-5 w-80 rounded-md" aria-label="Loading" />
            )}
          </div>

          {data && record && (
            <>
              <RecordTabs tabs={tabs} value={tab} onChange={choose} />
              <div className="p-5">
                {/* Visited tabs stay mounted (hidden) so unsaved edits survive switching tabs. */}
                <div hidden={tab !== "info"}>
                  <GeneralInfo
                    record={record}
                    used={record.used}
                    done={record.done}
                    tickets={tickets}
                    canWrite={can("maintenance:write")}
                    onOpenTab={(n) => choose(String(n))}
                    onChanged={reload}
                  />
                </div>
                {data.slots.map((s) => {
                  const key = String(s.sequence);
                  if (!visited.has(key)) return null;
                  const item = s.item as { id: number; updatedAt: string } | null;
                  const panelKey = `${key}-${item?.id ?? "new"}-${item?.updatedAt ?? ""}`;
                  return (
                    <div key={key} hidden={tab !== key}>
                      {kind === "corrective" ? (
                        <CorrectiveTicketPanel
                          key={panelKey}
                          record={(data as CorrectiveRecordDetail).record}
                          slot={(data as CorrectiveRecordDetail).slots[s.sequence - 1]}
                          isLast={Boolean(s.item) && s.item?.id === lastItemId}
                          available={freeFrom(s.sequence)}
                          extendable={(() => {
                            const t = (data as CorrectiveRecordDetail).slots[s.sequence - 1].item;
                            return t ? freeFrom((t.sequence ?? s.sequence) + Math.max(1, t.ticketsUsed ?? 1)) : 0;
                          })()}
                          onChanged={reload}
                          onOpenTab={(n) => choose(String(n))}
                        />
                      ) : (
                        <PreventiveVisitPanel
                          key={panelKey}
                          record={(data as PreventiveRecordDetail).record}
                          slot={(data as PreventiveRecordDetail).slots[s.sequence - 1]}
                          onChanged={reload}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </GridPage>
    </AppShell>
  );
}
