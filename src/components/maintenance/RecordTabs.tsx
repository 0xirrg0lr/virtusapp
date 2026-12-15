"use client";

import React from "react";
import { CheckCircle2, Info, Lock } from "lucide-react";
import { cn } from "@/lib/utils";

export interface RecordTab {
  key: string;
  label: string;
  /** Small line under the label, e.g. the ticket status or "Not logged". */
  hint?: string;
  /** Greyed out: the previous tab isn't finished yet (still clickable to look at). */
  locked?: boolean;
  done?: boolean;
}

/**
 * Tab strip of a Corrective / Preventive record: General Info | Corrective 1 | Corrective 2 | …
 * A locked tab shows a padlock; a finished one a check mark.
 */
export function RecordTabs({ tabs, value, onChange }: { tabs: RecordTab[]; value: string; onChange: (key: string) => void }) {
  return (
    <div className="flex overflow-x-auto border-b border-[#D9DEE3]" role="tablist">
      {tabs.map((t) => {
        const active = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.key)}
            title={t.locked ? "Locked until the previous one is finished" : undefined}
            className={cn(
              "relative shrink-0 px-4 py-2.5 rounded-t-md text-left transition-colors",
              active ? "bg-white" : "hover:bg-[#F6F7F8]",
              t.locked && !active && "opacity-60"
            )}
          >
            <span
              className={cn(
                "flex items-center gap-1.5 text-[13.5px] whitespace-nowrap",
                active ? "text-[#1668AC] font-semibold" : "text-[#2B3036]"
              )}
            >
              {t.key === "info" && <Info className="w-3.5 h-3.5" />}
              {t.locked && <Lock className="w-3.5 h-3.5 text-[#8A94A0]" aria-label="Locked" />}
              {t.done && !t.locked && <CheckCircle2 className="w-3.5 h-3.5 text-[#0F7B5A]" aria-label="Finished" />}
              {t.label}
            </span>
            {t.hint && <span className="block text-[11px] text-[#6B7280] whitespace-nowrap">{t.hint}</span>}
            {active && <span className="absolute left-0 right-0 -bottom-px h-[3px] rounded-t-full bg-[#1668AC]" />}
          </button>
        );
      })}
    </div>
  );
}

/** Grey banner on a locked tab. */
export function LockedNotice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-[#D9DEE3] bg-[#F3F4F6] px-3.5 py-2.5 text-[12.5px] text-[#4B5563]">
      <Lock className="w-4 h-4 mt-px shrink-0 text-[#6B7280]" />
      <span>{children}</span>
    </div>
  );
}
