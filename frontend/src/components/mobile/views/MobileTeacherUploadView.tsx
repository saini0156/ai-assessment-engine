"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Database,
  Download,
  FileText,
  HardDrive,
  LayoutDashboard,
  Library,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UploadCloud,
  Users,
  X,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession, saveSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import {
  EmbeddedTopBanner,
  MobileBottomNav,
} from "@/components/mobile/MobileShell";
import type {
  SyllabusDocument,
  SyllabusStorageStats,
  SyllabusUploadResponse,
} from "@/types";

const ACCEPTED = [".pdf", ".txt"];
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const isAccepted = (f: File) =>
  ACCEPTED.some((ext) => f.name.toLowerCase().endsWith(ext));

const formatDocSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

const formatDocDate = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
      });
};

const ADMIN_QUICK_LINKS = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/upload-pdf", label: "Upload PDF", icon: UploadCloud },
  { href: "/admin/subjects", label: "Subjects", icon: Library },
  { href: "/admin/feedback", label: "Feedback", icon: MessageSquare },
];

export function MobileTeacherUploadView() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [allowed, setAllowed] = useState(false);

  const [subject, setSubject] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SyllabusUploadResponse | null>(null);

  // Admin PDF Manager & Uploaded Subjects parity with Desktop
  const [panelTab, setPanelTab] = useState<"documents" | "subjects">("documents");
  const [docVisibilityFilter, setDocVisibilityFilter] = useState<"all" | "public" | "private">("all");
  const [subjects, setSubjects] = useState<SubjectEntry[]>([]);
  const [loadingSubjects, setLoadingSubjects] = useState(false);
  const [subjectsError, setSubjectsError] = useState<string | null>(null);
  const [topicsFor, setTopicsFor] = useState<SubjectEntry | null>(null);
  const [documents, setDocuments] = useState<SyllabusDocument[]>([]);
  const [allSubjectNames, setAllSubjectNames] = useState<string[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [docSubjectFilter, setDocSubjectFilter] = useState("");
  const [storageStats, setStorageStats] = useState<SyllabusStorageStats | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SyllabusDocument | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadStorageStats = useCallback(async () => {
    try {
      const stats = await apiClient.getSyllabusStorageStats();
      setStorageStats(stats);
    } catch {
      /* optional stats */
    }
  }, []);

  const loadSubjects = useCallback(async () => {
    setLoadingSubjects(true);
    setSubjectsError(null);
    try {
      const raw = await apiClient.getSubjects();
      const list = normalizeSubjects(raw);
      setSubjects(list);
      const names = list.map((s) => s.name).filter(Boolean);
      setAllSubjectNames((prev) =>
        Array.from(new Set([...prev, ...names])).sort((a, b) => a.localeCompare(b))
      );
    } catch (err: any) {
      setSubjectsError(err?.message || "Failed to load uploaded subjects.");
    } finally {
      setLoadingSubjects(false);
    }
  }, []);

  const loadDocuments = useCallback(async (subjectFilter = docSubjectFilter) => {
    setLoadingDocs(true);
    setDocsError(null);
    try {
      const list = await apiClient.getSyllabusDocuments(subjectFilter || undefined);
      setDocuments(list);
      if (!subjectFilter) {
        setAllSubjectNames((prev) =>
          Array.from(
            new Set([
              ...prev,
              ...list.map((d) => d.subject).filter(Boolean),
            ])
          ).sort((a, b) => a.localeCompare(b))
        );
      }
    } catch (err: any) {
      setDocsError(err?.message || "Failed to load uploaded PDFs.");
    } finally {
      setLoadingDocs(false);
    }
  }, [docSubjectFilter]);

  useEffect(() => {
    const session = getSession();
    if (!session?.access_token) {
      setChecking(false);
      return;
    }

    let cancelled = false;
    apiClient
      .getMe()
      .then((me) => {
        if (cancelled) return;
        saveSession({ ...session, user: me });
        setAllowed(me.role === "admin");
      })
      .catch(() => {
        if (!cancelled) setAllowed(false);
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!allowed) return;
    loadStorageStats();
    loadSubjects();
  }, [allowed, loadStorageStats, loadSubjects]);

  useEffect(() => {
    if (!allowed) return;
    loadDocuments(docSubjectFilter);
  }, [allowed, docSubjectFilter, loadDocuments]);

  const subjectFilterOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...allSubjectNames,
          ...documents.map((d) => d.subject).filter(Boolean),
        ])
      ).sort((a, b) => a.localeCompare(b)),
    [allSubjectNames, documents]
  );

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !file) return;

    setUploading(true);
    setError(null);
    setResult(null);

    try {
      const res = await apiClient.uploadSyllabus(subject.trim(), file);
      setResult(res);
      setFile(null);
      setSubject("");
      await Promise.all([
        loadDocuments(docSubjectFilter),
        loadStorageStats(),
        loadSubjects(),
      ]);
    } catch (err: any) {
      setError(err?.message || "Failed to upload syllabus");
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadDocument = async (doc: SyllabusDocument) => {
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

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletingId(deleteTarget.id);
    setDocsError(null);
    try {
      await apiClient.deleteSyllabusDocument(deleteTarget.id);
      setDeleteTarget(null);
      await Promise.all([
        loadDocuments(docSubjectFilter),
        loadStorageStats(),
        loadSubjects(),
      ]);
    } catch (err: any) {
      setDocsError(err?.message || "Failed to delete document.");
    } finally {
      setDeletingId(null);
    }
  };

  const startQuiz = (subjectName: string, topicName?: string) => {
    const params = new URLSearchParams({ subject: subjectName });
    if (topicName) params.set("topic", topicName);
    router.push(`/quiz/new?${params.toString()}`);
  };

  const orderedSubjects = useMemo(() => [...subjects].reverse(), [subjects]);

  return (
    <div className="flex flex-1 flex-col">
      <EmbeddedTopBanner
        backHref="/admin"
        badge="Admin · Syllabus studio"
        title="Upload course syllabus"
        subtitle="Extract topics, browse subjects & manage PDFs"
        heightClass="h-40"
        rightSlot={<ThemeToggle variant="compact" />}
      />

      <div className="relative z-10 -mt-4 flex-1 space-y-3.5 px-4 pb-6">
        {allowed && (
          <nav
            aria-label="Admin sections"
            className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {ADMIN_QUICK_LINKS.map((item) => {
              const active = item.href === "/admin/upload-pdf";
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                    active
                      ? "border-slate-700 bg-slate-700 text-white"
                      : "border-slate-900/10 bg-white text-slate-700"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.7} />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        )}

        {checking ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-500">
            <Loader2 className="h-6 w-6 animate-spin text-slate-700" />
            <p className="mt-2 text-xs">Verifying teacher access...</p>
          </div>
        ) : !allowed ? (
          <div className="rounded-2xl border border-slate-900/[0.08] bg-white p-6 text-center">
            <ShieldAlert className="mx-auto h-8 w-8 text-amber-500" strokeWidth={1.6} />
            <h2 className="mt-3 text-base font-semibold text-slate-900">
              Admin access required
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Sign in with an admin account to upload syllabus PDFs and extract
              topic trees.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <Link
                href="/login?redirect=/admin/upload-pdf"
                className="flex h-11 items-center justify-center rounded-xl bg-slate-700 text-xs font-semibold text-white"
              >
                Log in as teacher
              </Link>
              <Link
                href="/"
                className="py-2 text-xs font-medium text-slate-500"
              >
                Back to Home
              </Link>
            </div>
          </div>
        ) : (
          <>
            <form
              onSubmit={handleUpload}
              className="space-y-3.5 rounded-2xl border border-white/80 bg-white/85 p-4 shadow-[0_8px_28px_rgba(15,23,42,0.06)] backdrop-blur-xl"
            >
              <div>
                <label
                  htmlFor="m-upload-subject"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Subject name
                </label>
                <input
                  id="m-upload-subject"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Computer Science"
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-[#f7f8fa] p-6 text-center transition-colors hover:border-slate-700">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-slate-700 shadow-sm">
                  <UploadCloud className="h-5 w-5" strokeWidth={1.6} />
                </span>
                <p className="mt-2.5 text-sm font-semibold text-slate-900">
                  {file ? file.name : "Select syllabus PDF or TXT"}
                </p>
                <p className="mt-1 text-[11px] tabular-nums text-slate-500">
                  {file
                    ? formatDocSize(file.size)
                    : "Supports .pdf and .txt · Max 10 MB, max 150 pages"}
                </p>
                <input
                  type="file"
                  accept=".pdf,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    if (!picked) return;
                    if (!isAccepted(picked)) {
                      setError("Only .pdf and .txt files are supported.");
                      return;
                    }
                    if (picked.size > MAX_FILE_BYTES) {
                      setError("File exceeds 10 MB limit. Max 10 MB, max 150 pages.");
                      return;
                    }
                    setFile(picked);
                    setError(null);
                  }}
                />
              </label>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={uploading || !subject.trim() || !file}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                {uploading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Extracting topics...
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-4 w-4" strokeWidth={1.6} />
                    Upload &amp; extract topics
                  </>
                )}
              </button>
            </form>

            {result && (
              <section className="space-y-3 rounded-2xl border border-slate-900/[0.08] bg-white p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-slate-700" strokeWidth={1.6} />
                    <h2 className="text-sm font-semibold text-slate-900">
                      {result.subject} · Topic tree
                    </h2>
                  </div>
                  <span className="text-[11px] font-semibold tabular-nums text-emerald-700">
                    {result.extracted_topics.length} topics
                  </span>
                </div>

                <ul className="space-y-2.5">
                  {result.extracted_topics.map((t) => (
                    <li
                      key={t.topic_id}
                      className="rounded-xl border border-slate-900/[0.06] bg-[#f7f8fa] p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                          <CheckCircle2
                            className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                            strokeWidth={1.6}
                          />
                          {t.topic_name}
                        </p>
                        <Link
                          href={`/quiz/new?subject=${encodeURIComponent(result.subject)}&topic=${encodeURIComponent(t.topic_name)}`}
                          className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700"
                        >
                          Quiz
                        </Link>
                      </div>
                      {t.summary && (
                        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                          {t.summary}
                        </p>
                      )}
                      {t.subtopics.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {t.subtopics.map((sub) => (
                            <span
                              key={sub}
                              className="rounded-lg border border-slate-900/[0.06] bg-white px-2 py-0.5 text-[10px] text-slate-600"
                            >
                              {sub}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Admin PDF Manager & Uploaded Subjects (parity with Desktop) */}
            <section className="space-y-3 rounded-2xl border border-slate-900/[0.08] bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    {panelTab === "documents" ? (
                      <Database className="h-4 w-4" strokeWidth={1.7} />
                    ) : (
                      <Library className="h-4 w-4" strokeWidth={1.7} />
                    )}
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      {panelTab === "documents" ? "PDF Manager" : "Uploaded Subjects"}
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      {panelTab === "documents"
                        ? "Stored files & storage usage"
                        : `${subjects.length} ${subjects.length === 1 ? "subject" : "subjects"} extracted`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    loadStorageStats();
                    if (panelTab === "documents") {
                      loadDocuments(docSubjectFilter);
                    } else {
                      loadSubjects();
                    }
                  }}
                  disabled={panelTab === "documents" ? loadingDocs : loadingSubjects}
                  aria-label={panelTab === "documents" ? "Refresh PDFs" : "Refresh subjects"}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-[#f7f8fa] text-slate-700 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${
                      (panelTab === "documents" ? loadingDocs : loadingSubjects)
                        ? "animate-spin"
                        : ""
                    }`}
                  />
                </button>
              </div>

              <div className="grid grid-cols-2 rounded-xl border border-slate-900/10 bg-[#f7f8fa] p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setPanelTab("documents")}
                  className={`min-h-[38px] rounded-lg transition-colors ${
                    panelTab === "documents"
                      ? "bg-slate-700 text-white shadow-sm"
                      : "text-slate-600"
                  }`}
                >
                  PDFs ({storageStats?.total_documents ?? documents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPanelTab("subjects")}
                  className={`min-h-[38px] rounded-lg transition-colors ${
                    panelTab === "subjects"
                      ? "bg-slate-700 text-white shadow-sm"
                      : "text-slate-600"
                  }`}
                >
                  Subjects ({subjects.length})
                </button>
              </div>

              {panelTab === "documents" ? (
                <>

              {storageStats && (
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-[#f7f8fa] px-2.5 py-2 text-center">
                    <p className="text-[10px] font-medium text-slate-500">PDFs</p>
                    <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                      {storageStats.total_documents}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#f7f8fa] px-2.5 py-2 text-center">
                    <p className="text-[10px] font-medium text-slate-500">Chunks</p>
                    <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                      {storageStats.total_chunks}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#f7f8fa] px-2.5 py-2 text-center">
                    <p className="text-[10px] font-medium text-slate-500">Text KB</p>
                    <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                      {Math.round(storageStats.total_text_kb)} KB
                    </p>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 text-[11px] font-semibold">
                  {(
                    [
                      { id: "all", label: `All (${documents.length})` },
                      {
                        id: "public",
                        label: `Public (${documents.filter((d) => !d.is_private).length})`,
                      },
                      {
                        id: "private",
                        label: `Private (${documents.filter((d) => !!d.is_private).length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDocVisibilityFilter(f.id)}
                      className={`min-h-[34px] rounded-lg transition-colors ${
                        docVisibilityFilter === f.id
                          ? "bg-slate-900 text-white"
                          : "text-slate-600"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Filter documents by subject"
                  value={docSubjectFilter}
                  onChange={(e) => setDocSubjectFilter(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-[#f7f8fa] px-3 text-xs font-medium text-slate-800 outline-none focus:border-slate-700"
                >
                  <option value="">All subjects</option>
                  {subjectFilterOptions.map((subj) => (
                    <option key={subj} value={subj}>
                      {subj}
                    </option>
                  ))}
                </select>
              </div>

              {docsError && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {docsError}
                </p>
              )}

              {loadingDocs && documents.length === 0 ? (
                <div className="space-y-2">
                  {[0, 1].map((i) => (
                    <div
                      key={i}
                      className="h-16 animate-pulse rounded-xl bg-slate-100"
                    />
                  ))}
                </div>
              ) : documents.filter((d) =>
                  docVisibilityFilter === "public"
                    ? !d.is_private
                    : docVisibilityFilter === "private"
                      ? !!d.is_private
                      : true
                ).length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-[#f7f8fa] p-4 text-center">
                  <HardDrive className="mx-auto h-5 w-5 text-slate-400" />
                  <p className="mt-1.5 text-xs font-medium text-slate-700">
                    No stored PDFs found
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {documents
                    .filter((d) =>
                      docVisibilityFilter === "public"
                        ? !d.is_private
                        : docVisibilityFilter === "private"
                          ? !!d.is_private
                          : true
                    )
                    .map((doc) => {
                    const isDownloading = downloadingId === doc.id;
                    const isDeleting = deletingId === doc.id;
                    const dateLabel = formatDocDate(doc.created_at);
                    return (
                      <li
                        key={doc.id}
                        className="rounded-xl border border-slate-900/[0.08] bg-[#f7f8fa] p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {doc.filename}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                              <span className="rounded bg-white px-1.5 py-0.5 font-medium text-slate-700">
                                {doc.subject}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 font-semibold ${
                                  doc.is_private
                                    ? "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                                    : "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                                }`}
                              >
                                {doc.is_private ? "🔒 Private" : "Public"}
                              </span>
                              {typeof doc.file_size_bytes === "number" && doc.file_size_bytes > 0 && (
                                <span>{formatDocSize(doc.file_size_bytes)}</span>
                              )}
                              {typeof doc.page_count === "number" && doc.page_count > 0 && (
                                <span>{doc.page_count}p</span>
                              )}
                              {typeof doc.chunk_count === "number" && doc.chunk_count > 0 && (
                                <span>{doc.chunk_count} chunks</span>
                              )}
                              {dateLabel && <span>{dateLabel}</span>}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDownloadDocument(doc)}
                              disabled={isDownloading || isDeleting}
                              aria-label={`Download ${doc.filename}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 disabled:opacity-50"
                            >
                              {isDownloading ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(doc)}
                              disabled={isDownloading || isDeleting}
                              aria-label={`Delete ${doc.filename}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
                </>
              ) : (
                <>
                  {subjectsError && (
                    <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                      {subjectsError}
                    </p>
                  )}

                  {loadingSubjects && subjects.length === 0 ? (
                    <div className="space-y-2">
                      {[0, 1].map((i) => (
                        <div
                          key={i}
                          className="h-24 animate-pulse rounded-xl bg-slate-100"
                        />
                      ))}
                    </div>
                  ) : orderedSubjects.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-[#f7f8fa] p-4 text-center">
                      <Library className="mx-auto h-5 w-5 text-slate-400" />
                      <p className="mt-1.5 text-xs font-medium text-slate-700">
                        No uploaded subjects yet
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {orderedSubjects.map((s) => (
                        <article
                          key={s.name}
                          className="space-y-2.5 rounded-xl border border-slate-900/[0.08] bg-[#f7f8fa] p-3.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="text-xs font-bold text-slate-900">
                                {s.displayName}
                              </h3>
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => startQuiz(s.name)}
                              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 text-[11px] font-semibold text-white"
                            >
                              Quiz
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>

                          {s.details.length > 0 && (
                            <div className="space-y-1.5">
                              {s.details.slice(0, 2).map((d) => (
                                <button
                                  key={d.id + d.name}
                                  type="button"
                                  onClick={() => startQuiz(s.name, d.name)}
                                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-900/[0.06] bg-white px-2.5 py-2 text-left text-xs font-medium text-slate-800"
                                >
                                  <span className="truncate">{d.displayName}</span>
                                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                </button>
                              ))}

                              {s.details.length > 2 && (
                                <button
                                  type="button"
                                  onClick={() => setTopicsFor(s)}
                                  className="inline-flex min-h-[36px] items-center text-xs font-semibold text-slate-700 hover:underline"
                                >
                                  View all {s.details.length} topics &rarr;
                                </button>
                              )}
                            </div>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>

      {topicsFor && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/60"
          onClick={() => setTopicsFor(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Topics in ${topicsFor.displayName}`}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85dvh] w-full max-w-md flex-col rounded-t-3xl bg-white p-5 pb-7 shadow-2xl"
          >
            <div className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-slate-200" />
            <div className="flex items-start justify-between gap-3 pb-3">
              <div className="min-w-0">
                <h3 className="truncate text-base font-bold text-slate-900">
                  {topicsFor.displayName}
                </h3>
                <p className="text-xs text-slate-500">
                  {topicsFor.topics.length} topics · Tap any topic to start a quiz
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTopicsFor(null)}
                aria-label="Close"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ul className="flex-1 space-y-2 overflow-y-auto pr-1">
              {topicsFor.details.map((d) => (
                <li key={d.id + d.name}>
                  <button
                    type="button"
                    onClick={() => startQuiz(topicsFor.name, d.name)}
                    className="w-full rounded-xl border border-slate-900/[0.08] bg-[#f7f8fa] p-3 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {d.displayName}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    </div>
                    {d.displaySummary && (
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                        {d.displaySummary}
                      </p>
                    )}
                  </button>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => startQuiz(topicsFor.name)}
              className="mt-4 flex h-11 w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-slate-900 text-xs font-semibold text-white"
            >
              Take full quiz on {topicsFor.displayName}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/60"
          onClick={() => !deletingId && setDeleteTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Delete ${deleteTarget.filename}`}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl bg-white p-5 pb-7 shadow-2xl"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200" />
            <h3 className="text-base font-bold text-slate-900">
              Delete PDF document?
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Remove <span className="font-semibold text-slate-900">{deleteTarget.filename}</span>{" "}
              ({deleteTarget.subject}) from the database and Supabase Storage?
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setDeleteTarget(null)}
                className="flex-1 rounded-xl border border-slate-200 bg-white py-2.5 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={handleConfirmDelete}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 py-2.5 text-xs font-semibold text-white disabled:opacity-60"
              >
                {deletingId === deleteTarget.id ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  "Delete PDF"
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <MobileBottomNav />
    </div>
  );
}
