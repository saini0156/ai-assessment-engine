"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { clearSession } from "@/lib/session";

export function GdprPrivacySection({
  variant = "desktop",
}: {
  variant?: "desktop" | "mobile";
}) {
  const router = useRouter();
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleDownloadData = async () => {
    setExporting(true);
    setExportNotice(null);
    try {
      const { blob, filename } = await apiClient.exportMyData();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename || "kpnexora-my-data.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportNotice({
        type: "ok",
        text: `Downloaded ${filename || "kpnexora-my-data.json"}.`,
      });
    } catch (err: any) {
      setExportNotice({
        type: "error",
        text: err?.message || "Could not export your data.",
      });
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmText.trim() !== "DELETE") {
      setDeleteError('Please type "DELETE" to confirm permanent deletion.');
      return;
    }

    setDeleting(true);
    setDeleteError(null);
    try {
      await apiClient.deleteMyAccount({
        password: deletePassword || undefined,
        confirm_text: "DELETE",
      });
      clearSession();
      try {
        sessionStorage.removeItem("mm_mobile_onboarded");
      } catch {
        /* ignore */
      }
      router.replace("/");
    } catch (err: any) {
      setDeleteError(err?.message || "Failed to delete account.");
      setDeleting(false);
    }
  };

  const isDesktop = variant === "desktop";

  return (
    <section
      aria-labelledby="privacy-data-heading"
      className={
        isDesktop
          ? "space-y-5 rounded-3xl border border-[#E1E5DF] bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:p-7"
          : "space-y-3.5 rounded-2xl border border-slate-900/[0.08] bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      }
      style={isDesktop ? { boxShadow: "var(--card-shadow)" } : undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="privacy-data-heading"
            className={
              isDesktop
                ? "text-lg font-extrabold text-[#1A2320] dark:text-white"
                : "text-sm font-semibold text-slate-900 dark:text-white"
            }
          >
            Privacy &amp; Data (GDPR)
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#5C6B64] dark:text-slate-400">
            Export a JSON copy of your profile, quiz history, and notes, or
            permanently erase your account.
          </p>
        </div>
      </div>

      {/* Export My Data */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={handleDownloadData}
          disabled={exporting || deleting}
          className={
            isDesktop
              ? "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-[#E1E5DF] bg-[#EDF1EE] px-5 py-2.5 text-sm font-semibold text-[#1A2320] transition hover:bg-[#E1E5DF] dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700 disabled:opacity-60"
              : "inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-900/10 bg-slate-100 px-4 text-xs font-semibold text-slate-900 transition hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700 disabled:opacity-60"
          }
        >
          {exporting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Preparing export...
            </>
          ) : (
            <>
              <Download className="h-4 w-4" strokeWidth={1.75} />
              Download My Data
            </>
          )}
        </button>

        {!showDeleteConfirm && (
          <button
            type="button"
            onClick={() => {
              setShowDeleteConfirm(true);
              setDeleteError(null);
            }}
            disabled={deleting}
            className={
              isDesktop
                ? "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25 disabled:opacity-60"
                : "inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25 disabled:opacity-60"
            }
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.75} />
            Delete Account
          </button>
        )}
      </div>

      {exportNotice && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-xl border p-3 text-xs font-medium ${
            exportNotice.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200"
              : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
          }`}
        >
          {exportNotice.type === "ok" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{exportNotice.text}</span>
        </div>
      )}

      {/* Permanent Account Deletion Dialog / Inline Confirmation */}
      {showDeleteConfirm && (
        <form
          onSubmit={handleDeleteAccount}
          className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/80 p-4 dark:border-rose-500/35 dark:bg-rose-950/30"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <p className="text-xs font-bold text-rose-900 dark:text-rose-200">
                Permanently delete your account?
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-rose-800 dark:text-rose-300">
                This removes your profile, quiz history, and uploaded notes. Type{" "}
                <strong className="font-mono">DELETE</strong> below to confirm.
              </p>
            </div>
          </div>

          <div>
            <label
              htmlFor={`gdpr-confirm-${variant}`}
              className="block text-[11px] font-semibold text-rose-900 dark:text-rose-200"
            >
              Type DELETE to confirm
            </label>
            <input
              id={`gdpr-confirm-${variant}`}
              type="text"
              required
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="DELETE"
              autoComplete="off"
              className="mt-1 h-10 w-full rounded-lg border border-rose-300 bg-white px-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-rose-600 focus:outline-none dark:border-rose-500/40 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label
              htmlFor={`gdpr-pw-${variant}`}
              className="block text-[11px] font-semibold text-rose-900 dark:text-rose-200"
            >
              Current password (optional for Google sign-in)
            </label>
            <input
              id={`gdpr-pw-${variant}`}
              type="password"
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              placeholder="Enter password if set"
              autoComplete="current-password"
              className="mt-1 h-10 w-full rounded-lg border border-rose-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-rose-600 focus:outline-none dark:border-rose-500/40 dark:bg-slate-900 dark:text-white"
            />
          </div>

          {deleteError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-300 bg-white/90 p-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/40 dark:bg-slate-900 dark:text-rose-300"
            >
              {deleteError}
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1 sm:flex-row">
            <button
              type="submit"
              disabled={deleting || confirmText.trim() !== "DELETE"}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deleting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4" />
                  Permanently Delete Account
                </>
              )}
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => {
                setShowDeleteConfirm(false);
                setConfirmText("");
                setDeletePassword("");
                setDeleteError(null);
              }}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
