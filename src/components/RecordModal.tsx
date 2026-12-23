"use client";

import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, Send, Trash2, X } from "lucide-react";
import { Dialog, TextButton } from "@/components/Dialog";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { SHELL_NAVIGATE_EVENT, ShellContext } from "@/components/shellContext";
import { formatDateTime, getInitials } from "@/lib/utils";

interface CommentRow {
  id: number;
  body: string;
  createdAt: string;
  updatedAt: string | null;
  authorId: number | null;
  authorName: string | null;
  authorJobTitle: string | null;
  authorAvatarColor: string | null;
}

interface RecordModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  entityType?: "corrective" | "preventive" | "implementation" | "poc" | "pipeline" | "customer";
  entityId?: number | null;
  canDelete?: boolean;
  onDelete?: () => Promise<void> | void;
  /** Change this value whenever the record inside the modal is saved to clear the unsaved-changes guard. */
  cleanKey?: string | number | null;
  /** Show the simple notes thread (modules without an Activity History). */
  showComments?: boolean;
  children: React.ReactNode;
}

export function RecordModal({
  open,
  title,
  subtitle,
  onClose,
  entityType,
  entityId,
  canDelete,
  onDelete,
  cleanKey,
  showComments = true,
  children,
}: RecordModalProps) {
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [dirty, setDirty] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeAfterSaveRef = useRef(false);
  const prevCleanKeyRef = useRef(cleanKey);

  // A fresh record (or reopening) starts clean.
  useEffect(() => {
    setDirty(false);
    setConfirmOpen(false);
  }, [open, entityId, title]);

  // Clear pending close-after-save whenever the modal opens or closes.
  useEffect(() => {
    closeAfterSaveRef.current = false;
  }, [open]);

  // Saving a record while keeping the modal open clears dirty (and closes if triggered from the prompt).
  useEffect(() => {
    if (prevCleanKeyRef.current === cleanKey) return;
    prevCleanKeyRef.current = cleanKey;
    setDirty(false);
    setConfirmOpen(false);
    if (closeAfterSaveRef.current) {
      closeAfterSaveRef.current = false;
      onClose();
    }
  }, [cleanKey, onClose]);

  /** Close, but ask first when the form has unsaved edits. */
  const requestClose = useCallback(() => {
    if (dirty) setConfirmOpen(true);
    else onClose();
  }, [dirty, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) requestClose();
    };
    window.addEventListener("keydown", onKey);
    // A sidebar link to this same page keeps the page mounted: close the record, as on a real page.
    window.addEventListener(SHELL_NAVIGATE_EVENT, requestClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(SHELL_NAVIGATE_EVENT, requestClose);
    };
  }, [open, requestClose]);

  // The record covers the page: the page behind it doesn't scroll (and shows no second scrollbar).
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, [open]);

  const { section } = useContext(ShellContext);

  // Any edit inside the drawer (except areas marked data-ignore-dirty) marks it dirty.
  const markDirty = (e: React.FormEvent) => {
    const target = e.target as HTMLElement;
    if (!target.closest("[data-ignore-dirty]")) {
      closeAfterSaveRef.current = false;
      setDirty(true);
    }
  };

  const saveFromPrompt = () => {
    setConfirmOpen(false);
    const form = bodyRef.current?.querySelector<HTMLFormElement>("form[data-record-form]") ?? bodyRef.current?.querySelector("form");
    if (!form) return;
    closeAfterSaveRef.current = true;
    form.requestSubmit();
  };
  const [commentText, setCommentText] = useState("");
  const [sendingComment, setSendingComment] = useState(false);
  const { user } = useAuth();
  const { notify } = useToast();
  const confirm = useConfirm();
  const [editingCommentId, setEditingCommentId] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    if (!open || !entityType || !entityId) {
      setComments([]);
      return;
    }
    fetch(`/api/comments?entityType=${entityType}&entityId=${entityId}`)
      .then((r) => (r.ok ? r.json() : { comments: [] }))
      .then((d) => setComments(d.comments ?? []))
      .catch(() => setComments([]));
  }, [open, entityType, entityId]);

  if (!open) return null;

  const startEdit = (c: CommentRow) => {
    setEditingCommentId(c.id);
    setEditText(c.body);
  };

  const saveEdit = async (id: number) => {
    if (!editText.trim()) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/comments/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: editText.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to update comment", "error");
        return;
      }
      setComments((prev) => prev.map((c) => (c.id === id ? data.comment : c)));
      setEditingCommentId(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const removeComment = async (id: number) => {
    if (!(await confirm({ title: "Delete comment", message: "Delete this comment? This cannot be undone.", tone: "danger", confirmLabel: "Delete" }))) return;
    const res = await fetch(`/api/comments/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      notify(data.error || "Failed to delete comment", "error");
      return;
    }
    setComments((prev) => prev.filter((c) => c.id !== id));
  };

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || !entityType || !entityId) return;
    setSendingComment(true);
    try {
      const res = await fetch("/api/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType,
          entityId,
          body: commentText.trim(),
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setComments((prev) => [data.comment, ...prev]);
        setCommentText("");
      }
    } finally {
      setSendingComment(false);
    }
  };

  return (
    // Full page in the content area, beside the sidebar and under the top bar, like the Corrective /
    // Preventive record pages.
    <div className="page-in fixed inset-x-0 bottom-0 top-14 lg:left-[var(--shell-left,0px)] z-[25] flex flex-col bg-[#EEF1F4] p-3 sm:p-4 transition-[left] duration-200">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex-1 min-h-0 flex flex-col bg-white border border-[#D9DEE3] rounded-lg shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 pt-4 pb-3 border-b border-[#E9ECEF] flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <button
              type="button"
              onClick={requestClose}
              className="inline-flex items-center gap-1 text-[12.5px] text-[#1668AC] hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> {section ?? "Back"}
            </button>
            <h1 className="text-[18px] font-semibold text-[#2B3036] truncate">{title}</h1>
            {subtitle && <div className="font-mono text-[12px] text-[#6B7280]">{subtitle}</div>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canDelete && onDelete && (
              <button
                type="button"
                onClick={() => void onDelete()}
                title="Delete record"
                className="p-2 rounded-md text-rose-600 hover:bg-rose-50 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={requestClose}
              title="Close (Esc)"
              aria-label="Close"
              className="p-2 rounded-md text-[#4B5563] hover:bg-black/5 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div ref={bodyRef} onInput={markDirty} onChange={markDirty} className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-6">
          {children}

          {/* Comments Thread (when editing existing record) */}
          {showComments && entityType && entityId && (
            <div data-ignore-dirty className="pt-5 border-t border-[#D9DEE3]">
              <h3 className="text-[13px] font-semibold text-[#2B3036] mb-3">
                Activity & Notes ({comments.length})
              </h3>
              <form onSubmit={submitComment} className="flex gap-2 mb-4">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Add an engineering note or customer update..."
                  className="flex-1 rounded-md border border-[#C9D0D7] px-3 py-2 text-[13px] focus:outline-none focus:border-[#1668AC]"
                />
                <button
                  type="submit"
                  disabled={sendingComment || !commentText.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#1668AC] text-white text-[12.5px] font-medium disabled:opacity-40"
                >
                  <Send className="w-3.5 h-3.5" />
                  Post
                </button>
              </form>
              <div className="space-y-3">
                {comments.length === 0 ? (
                  <p className="text-[12px] text-[#6B7280]">No notes logged yet.</p>
                ) : (
                  comments.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg border border-[#D9DEE3] bg-[#F6F7F8] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-5 h-5 rounded-full text-[9px] font-medium text-white flex items-center justify-center"
                            style={{ backgroundColor: c.authorAvatarColor || "#18181A" }}
                          >
                            {getInitials(c.authorName || "User")}
                          </span>
                          <span className="text-[12px] font-medium text-[#2B3036]">
                            {c.authorName || "Team Member"}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#6B7280]">
                          {formatDateTime(c.createdAt)}
                          {c.updatedAt && <span title={`Edited ${formatDateTime(c.updatedAt)}`}> · edited</span>}
                        </span>
                      </div>
                      {editingCommentId === c.id ? (
                        <div className="flex gap-2">
                          <input
                            type="text"
                            autoFocus
                            value={editText}
                            maxLength={2000}
                            onChange={(e) => setEditText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void saveEdit(c.id);
                              } else if (e.key === "Escape") {
                                // Cancel the edit only; don't close the record window.
                                e.preventDefault();
                                setEditingCommentId(null);
                              }
                            }}
                            aria-label="Edit comment"
                            className="flex-1 rounded-md border border-[#C9D0D7] bg-white px-2.5 py-1.5 text-[12.5px] focus:outline-none focus:border-[#1668AC]"
                          />
                          <button
                            type="button"
                            onClick={() => void saveEdit(c.id)}
                            disabled={savingEdit || !editText.trim()}
                            className="px-3 py-1.5 rounded-md bg-[#1668AC] text-white text-[12px] font-medium disabled:opacity-40"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCommentId(null)}
                            className="px-2.5 py-1.5 rounded-md text-[12px] text-[#4B5563] hover:bg-black/5"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <p className="text-[12.5px] text-[#374151] leading-relaxed">{c.body}</p>
                      )}
                      {user && c.authorId === user.id && editingCommentId !== c.id && (
                        <div className="mt-1.5 flex gap-3 text-[11.5px]">
                          <button type="button" onClick={() => startEdit(c)} className="text-[#1668AC] hover:underline">
                            Edit
                          </button>
                          <button type="button" onClick={() => void removeComment(c.id)} className="text-[#DC2626] hover:underline">
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <Dialog
        open={confirmOpen}
        title="Unsaved changes"
        onClose={() => setConfirmOpen(false)}
        width="max-w-md"
        footer={
          <>
            <TextButton onClick={() => setConfirmOpen(false)} autoFocus>
              Keep editing
            </TextButton>
            <TextButton
              tone="danger"
              onClick={() => {
                setConfirmOpen(false);
                setDirty(false);
                onClose();
              }}
            >
              Discard
            </TextButton>
            <TextButton tone="primary" onClick={saveFromPrompt}>
              Save
            </TextButton>
          </>
        }
      >
        <p className="text-[13px] text-[#4B5563]">You have changes that are not saved yet. Save them before closing?</p>
      </Dialog>
    </div>
  );
}
