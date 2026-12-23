import React from "react";
import Link from "next/link";

type Tone = "good" | "bad" | "warn" | "orange" | "dark" | "neutral";

const TONE: Record<Tone, string> = {
  good: "text-[#15803D]",
  bad: "text-[#D92023]",
  warn: "text-[#B45309]",
  orange: "text-[#EA580C]",
  dark: "text-[#2B3036]",
  neutral: "text-[#6B7280]",
};

const VALUE_TONE: Record<Tone, string> = {
  good: "text-[#15803D]",
  bad: "text-[#D92023]",
  warn: "text-[#B45309]",
  orange: "text-[#EA580C]",
  dark: "text-[#2B3036]",
  neutral: "text-[#2B3036]",
};

export interface Kpi {
  label: string;
  value: React.ReactNode;
  note?: string;
  tone?: Tone;
  /** Optional tone for the main figure (defaults to dark neutral text). */
  valueTone?: Tone;
  /** Page the box opens; or `onClick` (e.g. switch the dashboard tab). */
  href?: string;
  onClick?: () => void;
}

const COLUMNS: Record<number, string> = { 1: "xl:grid-cols-1", 2: "xl:grid-cols-2", 3: "xl:grid-cols-3", 4: "xl:grid-cols-4" };

/**
 * One panel of up to four figures separated by rules (two per row on smaller screens). Each cell draws
 * its right and bottom rule; the grid is pulled 1px past the panel so the outer ones are clipped.
 */
export function KpiStrip({ items }: { items: Kpi[] }) {
  if (items.length === 0) return null;
  const cell = "block w-full text-left px-5 py-4 border-r border-b border-[#E9ECEF] hover:bg-[#F6F7F8] transition-colors";
  return (
    <section className="bg-white border border-[#D9DEE3] rounded-lg overflow-hidden">
      <div className={`grid grid-cols-2 ${COLUMNS[Math.min(items.length, 4)]} -mr-px -mb-px`}>
        {items.map((k) => {
          const body = (
            <>
              <div className="text-[12.5px] text-[#4B5563]">{k.label}</div>
              <div className={`mt-1 text-[26px] leading-tight font-semibold tabular-nums break-words ${VALUE_TONE[k.valueTone ?? "neutral"]}`}>
                {k.value}
              </div>
              <div className={`mt-0.5 text-[12px] min-h-4 ${TONE[k.tone ?? "neutral"]}`}>{k.note ?? ""}</div>
            </>
          );
          return k.href ? (
            <Link key={k.label} href={k.href} className={cell}>
              {body}
            </Link>
          ) : (
            <button key={k.label} type="button" onClick={k.onClick} className={cell}>
              {body}
            </button>
          );
        })}
      </div>
    </section>
  );
}
