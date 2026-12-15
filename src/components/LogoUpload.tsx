"use client";

import React, { useRef, useState } from "react";
import { ImagePlus, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { MAX_LOGO_CHARS } from "@/shared/constants";

/** Logos are kept at most this size (pixels); reports print them about 2 in × 0.8 in. */
const MAX_W = 800;
const MAX_H = 320;

/**
 * Any picture the browser can open (PNG, JPEG, WebP, SVG, GIF) → a PNG data URL that fits in
 * MAX_W × MAX_H, which reports can print. Falls back to JPEG on white if the PNG is too large.
 */
export async function logoFromFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose a picture file (PNG, JPEG, WebP or SVG)");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("That picture can't be opened"));
      el.src = url;
    });
    const w = img.naturalWidth || MAX_W;
    const h = img.naturalHeight || MAX_H;
    const scale = Math.min(1, MAX_W / w, MAX_H / h);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser can't prepare the picture");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (png.length <= MAX_LOGO_CHARS) return png;
    // Very detailed pictures: JPEG on a white background (reports are printed on white).
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL("image/jpeg", 0.9);
    if (jpeg.length <= MAX_LOGO_CHARS) return jpeg;
    throw new Error("The picture is too large: use a simpler logo");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Logo box: shows the logo (new upload or the saved one) and lets the user pick a picture. */
export function LogoUpload({
  value,
  savedUrl,
  required,
  disabled,
  onChange,
  onError,
}: {
  /** A newly chosen logo (data URL), or "" while none was chosen. */
  value: string;
  /** Where the saved logo is served, when there is one. */
  savedUrl?: string | null;
  required?: boolean;
  disabled?: boolean;
  onChange: (dataUrl: string) => void;
  onError: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const shown = value || savedUrl || "";

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      onChange(await logoFromFile(file));
    } catch (err) {
      onError(err instanceof Error ? err.message : "That picture can't be used");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="space-y-1.5">
      <span className="text-[12px] font-medium text-[#4B5563]">
        Customer Logo{required && <span className="text-rose-500 ml-0.5">*</span>}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!disabled) void pick(e.dataTransfer.files?.[0]);
          }}
          className={cn(
            "flex h-[84px] w-[220px] items-center justify-center rounded-md border bg-white p-2",
            shown ? "border-[#C9D0D7]" : "border-dashed border-[#9AA5B1] hover:border-[#1668AC] hover:bg-[#F6F9FC]",
            "disabled:cursor-not-allowed"
          )}
          aria-label={shown ? "Replace the customer logo" : "Upload the customer logo"}
        >
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shown} alt="Customer logo" className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="flex flex-col items-center gap-1 text-[12px] text-[#6B7280]">
              <ImagePlus className="w-5 h-5 text-[#1668AC]" />
              {busy ? "Preparing..." : "Upload logo"}
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1 space-y-1 text-[12px] text-[#6B7280]">
          {shown && !disabled && (
            <button
              type="button"
              onClick={() => input.current?.click()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 font-medium text-[#1668AC] hover:underline"
            >
              <RefreshCw className="w-3.5 h-3.5" /> {busy ? "Preparing..." : "Replace logo"}
            </button>
          )}
          <p>PNG, JPEG, WebP or SVG. Reports for this customer (such as the CM report) use it as the customer logo.</p>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
        className="hidden"
        onChange={(e) => void pick(e.target.files?.[0])}
      />
    </div>
  );
}
