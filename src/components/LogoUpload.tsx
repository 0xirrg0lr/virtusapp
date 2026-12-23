"use client";

import React, { useRef, useState } from "react";
import { ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { LOGO_HEIGHT, LOGO_PADDING, LOGO_WIDTH, MAX_LOGO_CHARS } from "@/shared/constants";

const MAX_SRC_SIDE = 1600;

function isBg(r: number, g: number, b: number, a: number, trimWhite: boolean): boolean {
  return a <= 12 || (trimWhite && r >= 245 && g >= 245 && b >= 245);
}

/**
 * Any picture the browser can open (PNG, JPEG, WebP, SVG, GIF) → a fixed LOGO_WIDTH × LOGO_HEIGHT
 * (600 × 240) PNG data URL with empty outer margins auto-trimmed and the logo centered inside, so
 * every customer logo displays at a uniform visual scale in tables and generated reports.
 * Falls back to JPEG on white if the PNG is too large.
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
    const natW = img.naturalWidth || LOGO_WIDTH;
    const natH = img.naturalHeight || LOGO_HEIGHT;
    const srcScale = Math.min(1, MAX_SRC_SIDE / Math.max(natW, natH));
    const sw = Math.max(1, Math.round(natW * srcScale));
    const sh = Math.max(1, Math.round(natH * srcScale));

    // Rasterize first so we can auto-trim transparent / white whitespace around the artwork.
    const tmp = document.createElement("canvas");
    tmp.width = sw;
    tmp.height = sh;
    const tctx = tmp.getContext("2d");
    if (!tctx) throw new Error("This browser can't prepare the picture");
    tctx.drawImage(img, 0, 0, sw, sh);

    let minX = 0;
    let minY = 0;
    let maxX = sw - 1;
    let maxY = sh - 1;
    try {
      const { data } = tctx.getImageData(0, 0, sw, sh);
      const corners = [0, (sw - 1) * 4, (sh - 1) * sw * 4, ((sh - 1) * sw + (sw - 1)) * 4];
      const bgCorners = corners.filter((i) => isBg(data[i], data[i + 1], data[i + 2], data[i + 3], true)).length;
      const trimWhite = bgCorners >= 3;
      let tx0 = sw;
      let ty0 = sh;
      let tx1 = -1;
      let ty1 = -1;
      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          const i = (y * sw + x) * 4;
          if (!isBg(data[i], data[i + 1], data[i + 2], data[i + 3], trimWhite)) {
            if (x < tx0) tx0 = x;
            if (x > tx1) tx1 = x;
            if (y < ty0) ty0 = y;
            if (y > ty1) ty1 = y;
          }
        }
      }
      if (tx1 >= tx0 && ty1 >= ty0) {
        minX = tx0;
        minY = ty0;
        maxX = tx1;
        maxY = ty1;
      }
    } catch {
      // Ignore pixel read errors and fall back to the full bounds.
    }

    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;
    const innerW = LOGO_WIDTH - LOGO_PADDING * 2;
    const innerH = LOGO_HEIGHT - LOGO_PADDING * 2;
    const scale = Math.min(innerW / cropW, innerH / cropH);
    const dw = Math.max(1, Math.round(cropW * scale));
    const dh = Math.max(1, Math.round(cropH * scale));
    const dx = Math.round((LOGO_WIDTH - dw) / 2);
    const dy = Math.round((LOGO_HEIGHT - dh) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = LOGO_WIDTH;
    canvas.height = LOGO_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser can't prepare the picture");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(tmp, minX, minY, cropW, cropH, dx, dy, dw, dh);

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
  label = "Customer Logo",
  helpText = "PNG, JPEG, WebP or SVG. Automatically trimmed and sized to a fixed 600 × 240 frame for tables and reports.",
  value,
  savedUrl,
  removed = false,
  required,
  disabled,
  onChange,
  onRemove,
  onError,
}: {
  label?: string;
  helpText?: string;
  /** A newly chosen logo (data URL), or "" while none was chosen. */
  value: string;
  /** Where the saved logo is served, when there is one. */
  savedUrl?: string | null;
  /** True when an optional saved logo was removed in the current edit session. */
  removed?: boolean;
  required?: boolean;
  disabled?: boolean;
  onChange: (dataUrl: string) => void;
  onRemove?: () => void;
  onError: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const shown = value || (!removed && savedUrl) || "";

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
        {label}
        {required && <span className="text-rose-500 ml-0.5">*</span>}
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
            "flex h-[88px] w-[220px] items-center justify-center rounded-md border bg-white p-1.5",
            shown ? "border-[#C9D0D7]" : "border-dashed border-[#9AA5B1] hover:border-[#1668AC] hover:bg-[#F6F9FC]",
            "disabled:cursor-not-allowed"
          )}
          aria-label={shown ? `Replace ${label.toLowerCase()}` : `Upload ${label.toLowerCase()}`}
        >
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shown} alt={label} className="h-full w-full object-contain" />
          ) : (
            <span className="flex flex-col items-center gap-1 text-[12px] text-[#6B7280]">
              <ImagePlus className="w-5 h-5 text-[#1668AC]" />
              {busy ? "Preparing..." : "Upload logo"}
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1 space-y-1 text-[12px] text-[#6B7280]">
          {shown && !disabled && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => input.current?.click()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 font-medium text-[#1668AC] hover:underline"
              >
                <RefreshCw className="w-3.5 h-3.5" /> {busy ? "Preparing..." : "Replace logo"}
              </button>
              {onRemove && !required && (
                <button
                  type="button"
                  onClick={onRemove}
                  disabled={busy}
                  className="inline-flex items-center gap-1 font-medium text-[#B42318] hover:underline"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove
                </button>
              )}
            </div>
          )}
          <p>{helpText}</p>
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
