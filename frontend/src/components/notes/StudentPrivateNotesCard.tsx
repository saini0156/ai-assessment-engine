"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Crown,
  Download,
  FileText,
  Headphones,
  Loader2,
  Lock,
  Phone,
  Plus,
  Sparkles,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { apiClient, ApiError } from "@/lib/api";
import { getSession } from "@/lib/session";
import type { SyllabusDocument, UploadQuotaResponse } from "@/types";

const ACCEPTED = [".pdf", ".txt"];
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const isAccepted = (f: File) =>
  ACCEPTED.some((ext) => f.name.toLowerCase().endsWith(ext));

const formatSize = (bytes?: number | null) => {
  if (!bytes || bytes <= 0) return "";
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export function StudentPrivateNotesCard({
  variant = "mobile",
  onUploaded,
  onPlayPodcast,
}: {
  variant?: "desktop" | "mobile";
  onUploaded?: () => void;
  onPlayPodcast?: (doc: SyllabusDocument) => void;
}) {
  const [quota, setQuota] = useState<UploadQuotaResponse | null>(null);
  const [docs, setDocs] = useState<SyllabusDocument[]>([]);
  const [featureUnavailable, setFeatureUnavailable] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [subject, setSubject] = useState("");
  const [phone, setPhone] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [hitUpgradeLimit, setHitUpgradeLimit] = useState(false);

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [loadingState, setLoadingState] = useState(true);

  const loadNotesState = useCallback(async () => {
    const session = getSession();
    if (!session?.access_token) {
      setLoadingState(false);
      return;
    }

    const [quotaRes, docsRes] = await Promise.allSettled([
      apiClient.getUploadQuota(),
      apiClient.getMyDocuments(),
    ]);

    if (quotaRes.status === "fulfilled") {
      setQuota(quotaRes.value);
      setFeatureUnavailable(false);
    } else if (
      quotaRes.reason instanceof ApiError &&
      (quotaRes.reason.status === 404 || quotaRes.reason.status === 405)
    ) {
      setFeatureUnavailable(true);
      setLoadingState(false);
      return;
    }

    if (docsRes.status === "fulfilled") {
      setDocs(Array.isArray(docsRes.value) ? docsRes.value : []);
    }
    setLoadingState(false);
  }, []);

  useEffect(() => {
    void loadNotesState();
  }, [loadNotesState]);

  const isDesktop = variant === "desktop";

  if (loadingState && !quota && !featureUnavailable) {
    return (
      <div
        aria-hidden="true"
        className={
          isDesktop
            ? "h-28 animate-pulse rounded-3xl border border-[#E1E5DF] bg-white dark:border-slate-800 dark:bg-slate-900"
            : "h-28 animate-pulse rounded-[24px]"
        }
        style={isDesktop ? undefined : { backgroundColor: "var(--ob-soft)" }}
      />
    );
  }

  if (featureUnavailable || !quota) {
    return null;
  }

  const canUpload =
    typeof quota.can_upload === "boolean"
      ? quota.can_upload
      : quota.can_upload_free || !quota.free_upload_used;
  const needsUpgrade = hitUpgradeLimit || !canUpload;
  const remainingLabel =
    typeof quota.pdfs_remaining === "number"
      ? `${quota.pdfs_remaining} PDF${quota.pdfs_remaining === 1 ? "" : "s"} remaining`
      : null;

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError(null);
    setUploadSuccess(null);

    const cleanSubject = subject.trim();
    if (!cleanSubject) {
      setUploadError("Please enter a subject name for your notes.");
      return;
    }
    if (!file) {
      setUploadError("Please select a PDF or text file.");
      return;
    }

    let cleanPhone: string | undefined;
    if (!quota.has_phone) {
      const digits = phone.replace(/\D/g, "");
      if (!/^\d{10}$/.test(digits)) {
        setUploadError("Please enter a valid 10-digit mobile number.");
        return;
      }
      cleanPhone = digits;
    }

    setUploading(true);
    try {
      const res = await apiClient.uploadMyPdf(cleanSubject, file, cleanPhone);
      setUploadSuccess(
        `Uploaded "${res.subject || cleanSubject}" privately. Ready for quizzes!`
      );
      setSubject("");
      setFile(null);
      setPhone("");
      setShowForm(false);
      await loadNotesState();
      onUploaded?.();
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 402) {
        setHitUpgradeLimit(true);
        setShowForm(false);
      } else {
        setUploadError(err?.message || "Failed to upload private notes.");
      }
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (doc: SyllabusDocument) => {
    setDownloadingId(doc.id);
    setDocsError(null);
    try {
      const url = await apiClient.getSyllabusDocumentDownloadUrl(doc.id);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      setDocsError(err?.message || "Could not get download link.");
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = async (doc: SyllabusDocument) => {
    setDeletingId(doc.id);
    setDocsError(null);
    try {
      await apiClient.deleteSyllabusDocument(doc.id);
      await loadNotesState();
      onUploaded?.();
    } catch (err: any) {
      setDocsError(err?.message || "Failed to delete note.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section
      aria-label="My Private Notes"
      className={
        isDesktop
          ? "rounded-3xl border border-[#E1E5DF] bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          : "rounded-[24px] p-4"
      }
      style={
        isDesktop
          ? { boxShadow: "var(--card-shadow)" }
          : {
              backgroundColor: "var(--ob-card)",
              border: "1px solid var(--ob-border)",
              color: "var(--ob-text)",
            }
      }
    >
      {/* Header + Free Upload Badge / Action */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={
                isDesktop
                  ? "inline-flex items-center gap-1 rounded-full bg-[#2F3E46] px-2.5 py-0.5 text-[10px] font-semibold text-white dark:bg-amber-500/20 dark:text-amber-300"
                  : "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
              }
              style={
                isDesktop
                  ? undefined
                  : {
                      backgroundColor: "var(--ob-soft)",
                      color: "var(--ob-text)",
                      border: "1px solid var(--ob-border)",
                    }
              }
            >
              <Lock className="h-3 w-3" />
              Private Notes
            </span>
            {quota.is_pro && (
              <span
                className={
                  isDesktop
                    ? "inline-flex items-center gap-1 rounded-full bg-[#52796F]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#2F3E46] dark:bg-indigo-500/20 dark:text-indigo-200"
                    : "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
                }
                style={
                  isDesktop
                    ? undefined
                    : {
                        backgroundColor: "var(--ob-ok-soft)",
                        color: "var(--ob-ok)",
                      }
                }
              >
                <Crown className="h-3 w-3" />
                {quota.plan_name || "Pro Active"}
                {remainingLabel ? ` · ${remainingLabel}` : ""}
              </span>
            )}
            {!quota.is_pro && quota.can_upload_free && (
              <span
                className={
                  isDesktop
                    ? "inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                    : "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
                }
                style={
                  isDesktop
                    ? undefined
                    : {
                        backgroundColor: "var(--ob-ok-soft)",
                        color: "var(--ob-ok)",
                      }
                }
              >
                <Sparkles className="h-3 w-3" />
                {remainingLabel || "1 Free PDF"}
              </span>
            )}
            {needsUpgrade && (
              <span
                className={
                  isDesktop
                    ? "inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                    : "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
                }
                style={
                  isDesktop
                    ? undefined
                    : {
                        backgroundColor: "var(--ob-warn-soft)",
                        color: "var(--ob-warn)",
                      }
                }
              >
                <Crown className="h-3 w-3" />
                Pro Required
              </span>
            )}
          </div>
          <p
            className={
              isDesktop
                ? "mt-1.5 text-xs text-[#5C6B64] dark:text-slate-300"
                : "mt-1.5 text-xs"
            }
            style={isDesktop ? undefined : { color: "var(--ob-muted)" }}
          >
            Upload your own study notes PDF for private AI quizzes &amp; audio.
          </p>
        </div>

        {canUpload && !hitUpgradeLimit && (
          <button
            type="button"
            onClick={() => {
              setShowForm((s) => !s);
              setUploadError(null);
            }}
            className={
              isDesktop
                ? "inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full bg-[#2F3E46] px-4 text-xs font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                : "tap-btn inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-extrabold"
            }
            style={
              isDesktop
                ? undefined
                : {
                    backgroundColor: "var(--ob-pill)",
                    color: "var(--ob-pill-fg)",
                  }
            }
          >
            <Plus className="h-3.5 w-3.5" />
            {showForm ? "Close" : "Upload PDF"}
          </button>
        )}
      </div>

      {/* Upload Success */}
      {uploadSuccess && (
        <div
          role="status"
          className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{uploadSuccess}</span>
        </div>
      )}

      {/* Upgrade Plan CTA when Quota Reached or 402 */}
      {needsUpgrade && (
        <div
          className="mt-3 flex flex-col justify-between gap-3 rounded-2xl p-3.5 sm:flex-row sm:items-center"
          style={
            isDesktop
              ? undefined
              : {
                  backgroundColor: "var(--ob-soft)",
                  border: "1px solid var(--ob-border)",
                }
          }
        >
          <div className="flex items-start gap-2.5">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
              style={{
                backgroundColor: "var(--ob-warn-soft)",
                color: "var(--ob-warn)",
              }}
            >
              <Crown className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-bold">
                {quota.is_pro ? "Plan PDF limit reached" : "Free PDF upload limit reached"}
              </p>
              <p className="mt-0.5 text-[11px]" style={{ color: "var(--ob-muted)" }}>
                {quota.reason ||
                  "Upgrade your KP Nexora Study Plan to upload more private PDFs & AI podcasts."}
              </p>
            </div>
          </div>
          <Link
            href="/plans"
            className="tap-btn inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-extrabold shadow-sm"
            style={{
              backgroundColor: "var(--ob-pill)",
              color: "var(--ob-pill-fg)",
            }}
          >
            {quota.is_pro ? "Upgrade Plan" : "Upgrade to Pro"}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Upload Form */}
      {showForm && canUpload && !hitUpgradeLimit && (
        <form
          onSubmit={handleUpload}
          className={
            isDesktop
              ? "mt-3.5 space-y-3 rounded-2xl border border-[#E1E5DF] bg-[#EDF1EE] p-4 dark:border-slate-700 dark:bg-slate-800/60"
              : "mt-3.5 space-y-3 rounded-2xl p-3.5"
          }
          style={
            isDesktop
              ? undefined
              : {
                  backgroundColor: "var(--ob-soft)",
                  border: "1px solid var(--ob-border)",
                }
          }
        >
          <div>
            <label
              htmlFor={`pn-subject-${variant}`}
              className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200"
            >
              Subject / Title
            </label>
            <input
              id={`pn-subject-${variant}`}
              type="text"
              required
              maxLength={100}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Organic Chemistry Notes"
              className={
                isDesktop
                  ? "mt-1 h-10 w-full rounded-xl border border-[#E1E5DF] bg-white px-3 text-xs text-[#1A2320] placeholder:text-[#5C6B64]/60 focus:border-[#2F3E46] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  : "mt-1 h-10 w-full rounded-xl px-3 text-xs focus:outline-none"
              }
              style={
                isDesktop
                  ? undefined
                  : {
                      backgroundColor: "var(--ob-card)",
                      color: "var(--ob-text)",
                      border: "1px solid var(--ob-border)",
                    }
              }
            />
          </div>

          {!quota.has_phone && (
            <div>
              <label
                htmlFor={`pn-phone-${variant}`}
                className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200"
              >
                Mobile number (10 digits, required once for free upload)
              </label>
              <div className="relative mt-1">
                <Phone className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id={`pn-phone-${variant}`}
                  type="tel"
                  inputMode="numeric"
                  required
                  maxLength={14}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="9876543210"
                  className={
                    isDesktop
                      ? "h-10 w-full rounded-xl border border-[#E1E5DF] bg-white pl-9 pr-3 text-xs text-[#1A2320] placeholder:text-[#5C6B64]/60 focus:border-[#2F3E46] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      : "h-10 w-full rounded-xl pl-9 pr-3 text-xs focus:outline-none"
                  }
                  style={
                    isDesktop
                      ? undefined
                      : {
                          backgroundColor: "var(--ob-card)",
                          color: "var(--ob-text)",
                          border: "1px solid var(--ob-border)",
                        }
                  }
                />
              </div>
            </div>
          )}

          <label
            className={
              isDesktop
                ? "flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-[#52796F]/45 bg-white p-4 text-center transition hover:border-[#2F3E46] dark:border-slate-600 dark:bg-slate-900"
                : "flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed p-4 text-center transition"
            }
            style={
              isDesktop
                ? undefined
                : {
                    backgroundColor: "var(--ob-card)",
                    borderColor: "var(--ob-border-hi)",
                  }
            }
          >
            <UploadCloud
              className="h-5 w-5"
              style={isDesktop ? undefined : { color: "var(--ob-text)" }}
            />
            <p className="mt-1.5 text-xs font-semibold">
              {file ? file.name : "Choose PDF or TXT file"}
            </p>
            <p
              className="mt-0.5 text-[10px]"
              style={isDesktop ? undefined : { color: "var(--ob-muted)" }}
            >
              {file
                ? formatSize(file.size)
                : "Supports digital, scanned & handwritten PDFs · Max 10 MB, 150 pages"}
            </p>
            {!file && (
              <p
                className="mt-0.5 text-[10px] opacity-80"
                style={isDesktop ? undefined : { color: "var(--ob-muted)" }}
              >
                OCR scans up to 30 pages · Visible only to you
              </p>
            )}
            <input
              type="file"
              accept=".pdf,.txt"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (!picked) return;
                if (!isAccepted(picked)) {
                  setUploadError("Only .pdf and .txt files are supported.");
                  return;
                }
                if (picked.size > MAX_FILE_BYTES) {
                  setUploadError("File exceeds 10 MB limit.");
                  return;
                }
                setFile(picked);
                setUploadError(null);
              }}
            />
          </label>

          {uploadError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
            >
              {uploadError}
            </div>
          )}

          <button
            type="submit"
            disabled={uploading || !file || !subject.trim()}
            className={
              isDesktop
                ? "flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[#2F3E46] text-xs font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 disabled:opacity-50"
                : "tap-btn flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full text-xs font-extrabold disabled:opacity-50"
            }
            style={
              isDesktop
                ? undefined
                : {
                    backgroundColor: "var(--ob-pill)",
                    color: "var(--ob-pill-fg)",
                  }
            }
          >
            {uploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Uploading &amp; extracting topics...
              </>
            ) : (
              <>
                <UploadCloud className="h-4 w-4" />
                Upload Private Notes
              </>
            )}
          </button>
        </form>
      )}

      {/* My Uploaded Notes List */}
      {docs.length > 0 && (
        <div className="mt-3.5 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            My Uploaded Notes ({docs.length})
          </p>

          {docsError && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {docsError}
            </p>
          )}

          <ul className="space-y-2">
            {docs.map((doc) => {
              const busy = downloadingId === doc.id || deletingId === doc.id;
              return (
                <li
                  key={doc.id}
                  className={
                    isDesktop
                      ? "flex items-center justify-between gap-2 rounded-2xl border border-[#E1E5DF] bg-[#EDF1EE] px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/70"
                      : "flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5"
                  }
                  style={
                    isDesktop
                      ? undefined
                      : {
                          backgroundColor: "var(--ob-soft)",
                          border: "1px solid var(--ob-border)",
                        }
                  }
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-slate-700 shadow-sm dark:bg-slate-900 dark:text-amber-400">
                      <FileText className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {doc.filename}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {doc.subject}
                        {doc.file_size_bytes ? ` · ${formatSize(doc.file_size_bytes)}` : ""}
                        {doc.page_count ? ` · ${doc.page_count}p` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {onPlayPodcast && (
                      <button
                        type="button"
                        onClick={() => onPlayPodcast(doc)}
                        aria-label={`Play podcast for ${doc.filename}`}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: "var(--s8-sage-soft)",
                          color: "var(--s8-sage)",
                          border: "1px solid var(--s8-sage-border)",
                        }}
                      >
                        <Headphones className="h-3.5 w-3.5" />
                        Audio
                      </button>
                    )}
                    <Link
                      href={`/quiz/new?subject=${encodeURIComponent(doc.subject)}`}
                      className="inline-flex min-h-[34px] items-center rounded-lg bg-[#2F3E46] px-2.5 text-[11px] font-semibold text-white hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950"
                    >
                      Quiz
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleDownload(doc)}
                      disabled={busy}
                      aria-label={`Download ${doc.filename}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 disabled:opacity-50"
                    >
                      {downloadingId === doc.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(doc)}
                      disabled={busy}
                      aria-label={`Delete ${doc.filename}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 disabled:opacity-50"
                    >
                      {deletingId === doc.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
