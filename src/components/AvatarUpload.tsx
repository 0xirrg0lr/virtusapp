"use client";

import React, { useRef, useState } from "react";
import { Camera, RefreshCw, Trash2 } from "lucide-react";
import { cn, getInitials } from "@/lib/utils";
import { AVATAR_SIZE, MAX_AVATAR_CHARS } from "@/shared/constants";

/** URL of a user's saved profile picture (versioned by updatedAt so replacements bust browser cache). */
export function userAvatarUrl(id: number, updatedAt?: string): string {
  return updatedAt ? `/api/users/${id}/avatar?v=${encodeURIComponent(updatedAt)}` : `/api/users/${id}/avatar`;
}

/** Circular user avatar: displays the profile picture when present, else colored initials. */
export function UserAvatar({
  id,
  name,
  avatarColor,
  hasAvatar,
  updatedAt,
  size = "sm",
  className,
}: {
  id: number;
  name: string;
  avatarColor?: string | null;
  hasAvatar?: boolean;
  updatedAt?: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const dims =
    size === "xs"
      ? "w-6 h-6 text-[10px]"
      : size === "sm"
        ? "w-7 h-7 text-[11px]"
        : size === "md"
          ? "w-9 h-9 text-[12px]"
          : "w-16 h-16 text-[18px]";
  const showImage = Boolean(hasAvatar) && !broken;
  return (
    <span
      className={cn(
        "rounded-full flex items-center justify-center font-semibold text-white shrink-0 overflow-hidden select-none",
        dims,
        className
      )}
      style={{ backgroundColor: avatarColor || "#475569" }}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={userAvatarUrl(id, updatedAt)}
          alt={name}
          onError={() => setBroken(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        getInitials(name || "?")
      )}
    </span>
  );
}

/**
 * Any picture the browser can open (PNG, JPEG, WebP, GIF) → a square AVATAR_SIZE × AVATAR_SIZE
 * center-cropped JPEG/PNG data URL under MAX_AVATAR_CHARS.
 */
export async function avatarFromFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose a picture file (PNG, JPEG or WebP)");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("That picture can't be opened"));
      el.src = url;
    });
    const natW = img.naturalWidth || AVATAR_SIZE;
    const natH = img.naturalHeight || AVATAR_SIZE;
    const side = Math.min(natW, natH);
    const sx = Math.floor((natW - side) / 2);
    const sy = Math.floor((natH - side) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser can't prepare the picture");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);

    const jpeg = canvas.toDataURL("image/jpeg", 0.88);
    if (jpeg.length <= MAX_AVATAR_CHARS) return jpeg;
    const smaller = canvas.toDataURL("image/jpeg", 0.72);
    if (smaller.length <= MAX_AVATAR_CHARS) return smaller;
    throw new Error("The profile picture is too large: choose a simpler image");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Profile picture upload box with circular preview, replace, and remove controls. */
export function AvatarUpload({
  name,
  avatarColor,
  value,
  savedUrl,
  removed,
  disabled,
  onChange,
  onRemove,
  onError,
}: {
  name: string;
  avatarColor?: string | null;
  /** Newly chosen data URL, or "" while keeping savedUrl. */
  value: string;
  /** Saved avatar URL if the user already has one. */
  savedUrl?: string | null;
  /** True when the user explicitly clicked Remove on an existing saved avatar. */
  removed?: boolean;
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
      onChange(await avatarFromFile(file));
    } catch (err) {
      onError(err instanceof Error ? err.message : "That picture can't be used");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="space-y-1.5">
      <span className="text-[12px] font-medium text-[#4B5563]">Profile Picture</span>
      <div className="flex items-center gap-4">
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
          className={cn(
            "relative h-16 w-16 rounded-full flex items-center justify-center overflow-hidden border border-[#C9D0D7] text-white font-semibold text-[18px] shrink-0 group",
            "disabled:cursor-not-allowed"
          )}
          style={{ backgroundColor: shown ? "#FFFFFF" : avatarColor || "#475569" }}
          aria-label={shown ? "Change profile picture" : "Upload profile picture"}
        >
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shown} alt={name || "Profile picture"} className="h-full w-full object-cover" />
          ) : (
            <span>{getInitials(name || "?")}</span>
          )}
          {!disabled && (
            <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
              <Camera className="w-5 h-5 text-white" />
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1 space-y-1 text-[12px] text-[#6B7280]">
          {!disabled && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => input.current?.click()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 font-medium text-[#1668AC] hover:underline"
              >
                <RefreshCw className="w-3.5 h-3.5" /> {busy ? "Preparing..." : shown ? "Change photo" : "Upload photo"}
              </button>
              {shown && onRemove && (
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
          <p>PNG, JPEG or WebP. Automatically center-cropped to a square avatar.</p>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => void pick(e.target.files?.[0])}
      />
    </div>
  );
}
