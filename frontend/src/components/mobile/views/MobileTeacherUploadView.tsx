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
  Headphones,
  Library,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession, saveSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import { AudioPodcastPlayer } from "@/components/notes/AudioPodcastPlayer";
import type {
  PodcastEpisodeListItem,
  PodcastEpisodeResponse,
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
  const [panelTab, setPanelTab] = useState<"documents" | "subjects" | "podcasts">("documents");
  const [docVisibilityFilter, setDocVisibilityFilter] = useState<"all" | "public" | "private">("all");
  const [adminPodcasts, setAdminPodcasts] = useState<PodcastEpisodeListItem[]>([]);
  const [loadingPodcasts, setLoadingPodcasts] = useState(false);
  const [activeAdminEpisode, setActiveAdminEpisode] = useState<PodcastEpisodeResponse | null>(null);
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
  const [podcastingId, setPodcastingId] = useState<string | null>(null);
  const [podcastNotice, setPodcastNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SyllabusDocument | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadAdminPodcasts = useCallback(async () => {
    setLoadingPodcasts(true);
    try {
      const eps = await apiClient.listPodcastEpisodes({ scope: "admin" });
      setAdminPodcasts(Array.isArray(eps) ? eps : []);
    } catch {
      try {
        const lib = await apiClient.getPodcastLibrary();
        setAdminPodcasts(lib.admin_podcasts ?? []);
      } catch {
        setAdminPodcasts([]);
      }
    } finally {
      setLoadingPodcasts(false);
    }
  }, []);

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
    loadAdminPodcasts();
  }, [allowed, loadStorageStats, loadSubjects, loadAdminPodcasts]);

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

  const handleGenerateAdminPodcast = async (doc: SyllabusDocument) => {
    setPodcastingId(doc.id);
    setDocsError(null);
    setPodcastNotice(null);
    try {
      const ep = await apiClient.generatePodcast({
        document_id: doc.id,
        language: "Hinglish",
      });
      setPodcastNotice(`Official podcast ready: "${ep.title}"`);
      setActiveAdminEpisode(ep);
      await loadAdminPodcasts();
    } catch (err: any) {
      setDocsError(err?.message || "Failed to generate official podcast.");
    } finally {
      setPodcastingId(null);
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
      <div className="flex-1 space-y-4">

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
              className="anim-enter space-y-3.5 rounded-[22px] p-4"
              style={{
                backgroundColor: "var(--s8-surface)",
                border: "1px solid var(--s8-border)",
              }}
            >
              <div>
                <h2 className="text-sm font-bold">Upload Syllabus PDF</h2>
                <p className="text-xs" style={{ color: "var(--s8-muted)" }}>
                  Stored safely in Supabase Storage
                </p>
              </div>

              <div>
                <label
                  htmlFor="m-upload-subject"
                  className="block text-xs font-semibold"
                  style={{ color: "var(--s8-muted)" }}
                >
                  Subject name
                </label>
                <input
                  id="m-upload-subject"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="General Astrology"
                  className="mt-1.5 h-11 w-full rounded-xl px-3.5 text-sm focus:outline-none"
                  style={{
                    backgroundColor: "var(--s8-elevated)",
                    border: "1px solid var(--s8-border)",
                    color: "var(--s8-text)",
                  }}
                />
              </div>

              <label
                className="flex cursor-pointer flex-col items-center justify-center rounded-2xl p-5 text-center"
                style={{
                  backgroundColor: "var(--s8-elevated)",
                  border: "1.5px dashed var(--s8-sage)",
                }}
              >
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-xl"
                  style={{
                    backgroundColor: "var(--s8-sage-soft)",
                    color: "var(--s8-sage)",
                    border: "1px solid var(--s8-sage-border)",
                  }}
                >
                  <UploadCloud className="h-5 w-5" strokeWidth={1.75} />
                </span>
                <p className="mt-2 text-xs font-bold">
                  {file ? file.name : "Tap to Choose PDF or TXT"}
                </p>
                <span
                  className="mt-1.5 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--s8-sage-soft)",
                    color: "var(--s8-sage)",
                    border: "1px solid var(--s8-sage-border)",
                  }}
                >
                  {file
                    ? formatDocSize(file.size)
                    : "Supports digital, scanned & handwritten PDFs · Max 10 MB, 150 pages"}
                </span>
                {!file && (
                  <p className="mt-1 text-[10px]" style={{ color: "var(--ob-muted)" }}>
                    OCR auto-scans up to 30 pages · PDF or TXT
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
                className="tap-btn flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl text-xs font-bold disabled:opacity-50"
                style={{
                  backgroundColor: "var(--s8-primary)",
                  color: "var(--s8-primary-fg)",
                }}
              >
                {uploading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Extracting topics...
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-4 w-4" strokeWidth={1.75} />
                    Upload &amp; Extract Topics →
                  </>
                )}
              </button>
            </form>

            {result && (
              <section
                className="space-y-3 rounded-[22px] p-4"
                style={{
                  backgroundColor: "var(--s8-surface)",
                  border: "1px solid var(--s8-border)",
                }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4" style={{ color: "var(--s8-sage)" }} strokeWidth={1.6} />
                    <h2 className="text-sm font-bold">
                      {result.subject} · Topic tree
                    </h2>
                  </div>
                  <span
                    className="rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
                    style={{
                      backgroundColor: "var(--s8-sage-soft)",
                      color: "var(--s8-sage)",
                    }}
                  >
                    {result.extracted_topics.length} topics
                  </span>
                </div>

                <ul className="space-y-2.5">
                  {result.extracted_topics.map((t) => (
                    <li
                      key={t.topic_id}
                      className="rounded-xl p-3"
                      style={{
                        backgroundColor: "var(--s8-elevated)",
                        border: "1px solid var(--s8-border)",
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-xs font-bold">
                          <CheckCircle2
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: "var(--s8-ok)" }}
                            strokeWidth={1.6}
                          />
                          {t.topic_name}
                        </p>
                        <Link
                          href={`/quiz/new?subject=${encodeURIComponent(result.subject)}&topic=${encodeURIComponent(t.topic_name)}`}
                          className="shrink-0 rounded-lg px-2.5 py-0.5 text-[11px] font-semibold"
                          style={{
                            backgroundColor: "var(--s8-surface)",
                            color: "var(--s8-text)",
                            border: "1px solid var(--s8-border)",
                          }}
                        >
                          Quiz
                        </Link>
                      </div>
                      {t.summary && (
                        <p className="mt-1.5 text-[11px] leading-relaxed" style={{ color: "var(--s8-muted)" }}>
                          {t.summary}
                        </p>
                      )}
                      {t.subtopics.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {t.subtopics.map((sub) => (
                            <span
                              key={sub}
                              className="rounded-lg px-2 py-0.5 text-[10px]"
                              style={{
                                backgroundColor: "var(--s8-surface)",
                                color: "var(--s8-muted)",
                                border: "1px solid var(--s8-border)",
                              }}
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

            {/* Admin PDF Manager & Uploaded Subjects */}
            <section
              className="anim-enter d-1 space-y-3 rounded-[22px] p-4"
              style={{
                backgroundColor: "var(--s8-surface)",
                border: "1px solid var(--s8-border)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="flex h-8 w-8 items-center justify-center rounded-xl"
                    style={{
                      backgroundColor: "var(--s8-sage-soft)",
                      color: "var(--s8-sage)",
                      border: "1px solid var(--s8-sage-border)",
                    }}
                  >
                    {panelTab === "documents" ? (
                      <Database className="h-4 w-4" strokeWidth={1.7} />
                    ) : panelTab === "podcasts" ? (
                      <Headphones className="h-4 w-4" strokeWidth={1.7} />
                    ) : (
                      <Library className="h-4 w-4" strokeWidth={1.7} />
                    )}
                  </span>
                  <div>
                    <h2 className="text-sm font-bold">
                      {panelTab === "documents"
                        ? "PDF Manager"
                        : panelTab === "podcasts"
                        ? "Official Podcasts"
                        : "Uploaded Subjects"}
                    </h2>
                    <p className="text-[11px]" style={{ color: "var(--s8-muted)" }}>
                      {panelTab === "documents"
                        ? "Stored files & storage usage"
                        : panelTab === "podcasts"
                        ? `${adminPodcasts.length} official curriculum podcasts`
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
                    } else if (panelTab === "podcasts") {
                      loadAdminPodcasts();
                    } else {
                      loadSubjects();
                    }
                  }}
                  disabled={
                    panelTab === "documents"
                      ? loadingDocs
                      : panelTab === "podcasts"
                      ? loadingPodcasts
                      : loadingSubjects
                  }
                  aria-label="Refresh"
                  className="tap-btn flex h-10 w-10 items-center justify-center rounded-xl disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--s8-elevated)",
                    border: "1px solid var(--s8-border)",
                    color: "var(--s8-text)",
                  }}
                >
                  <RefreshCw
                    className={`h-4 w-4 ${
                      (
                        panelTab === "documents"
                          ? loadingDocs
                          : panelTab === "podcasts"
                          ? loadingPodcasts
                          : loadingSubjects
                      )
                        ? "animate-spin"
                        : ""
                    }`}
                  />
                </button>
              </div>

              <div
                className="grid grid-cols-3 rounded-2xl p-1 text-[11px] font-semibold"
                style={{
                  backgroundColor: "var(--s8-elevated)",
                  border: "1px solid var(--s8-border)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setPanelTab("documents")}
                  className="tap-btn min-h-[38px] rounded-xl transition-colors"
                  style={
                    panelTab === "documents"
                      ? { backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }
                      : { color: "var(--s8-muted)" }
                  }
                >
                  PDFs ({storageStats?.total_documents ?? documents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPanelTab("subjects")}
                  className="tap-btn min-h-[38px] rounded-xl transition-colors"
                  style={
                    panelTab === "subjects"
                      ? { backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }
                      : { color: "var(--s8-muted)" }
                  }
                >
                  Subjects ({subjects.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPanelTab("podcasts")}
                  className="tap-btn min-h-[38px] rounded-xl transition-colors"
                  style={
                    panelTab === "podcasts"
                      ? { backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }
                      : { color: "var(--s8-muted)" }
                  }
                >
                  Podcasts ({adminPodcasts.length})
                </button>
              </div>

              {panelTab === "documents" ? (
                <>

              {storageStats && (
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div
                    className="rounded-xl p-2.5"
                    style={{
                      backgroundColor: "var(--s8-elevated)",
                      border: "1px solid var(--s8-border)",
                    }}
                  >
                    <p className="text-sm font-extrabold tabular-nums">
                      {storageStats.total_documents}
                    </p>
                    <p className="text-[10px]" style={{ color: "var(--s8-muted)" }}>
                      Docs
                    </p>
                  </div>
                  <div
                    className="rounded-xl p-2.5"
                    style={{
                      backgroundColor: "var(--s8-elevated)",
                      border: "1px solid var(--s8-border)",
                    }}
                  >
                    <p className="text-sm font-extrabold tabular-nums">
                      {storageStats.total_chunks}
                    </p>
                    <p className="text-[10px]" style={{ color: "var(--s8-muted)" }}>
                      Chunks
                    </p>
                  </div>
                  <div
                    className="rounded-xl p-2.5"
                    style={{
                      backgroundColor: "var(--s8-sage-soft)",
                      color: "var(--s8-sage)",
                      border: "1px solid var(--s8-sage-border)",
                    }}
                  >
                    <p className="text-sm font-extrabold tabular-nums">
                      {Math.round(storageStats.total_text_kb)} KB
                    </p>
                    <p className="text-[10px] font-semibold">Text</p>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div
                  className="grid grid-cols-3 rounded-2xl p-1 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--s8-elevated)",
                    border: "1px solid var(--s8-border)",
                  }}
                >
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
                      className="min-h-[34px] rounded-xl transition-colors"
                      style={
                        docVisibilityFilter === f.id
                          ? { backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }
                          : { color: "var(--s8-muted)" }
                      }
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Filter documents by subject"
                  value={docSubjectFilter}
                  onChange={(e) => setDocSubjectFilter(e.target.value)}
                  className="h-10 w-full rounded-xl px-3 text-xs font-medium outline-none"
                  style={{
                    backgroundColor: "var(--s8-elevated)",
                    border: "1px solid var(--s8-border)",
                    color: "var(--s8-text)",
                  }}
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

              {podcastNotice && (
                <p
                  className="rounded-xl px-3 py-2 text-xs font-semibold"
                  style={{
                    backgroundColor: "var(--s8-sage-soft)",
                    color: "var(--s8-sage)",
                    border: "1px solid var(--s8-sage-border)",
                  }}
                >
                  🎧 {podcastNotice}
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
                <div
                  className="rounded-xl p-4 text-center"
                  style={{
                    backgroundColor: "var(--s8-elevated)",
                    border: "1px dashed var(--s8-border)",
                  }}
                >
                  <HardDrive className="mx-auto h-5 w-5" style={{ color: "var(--s8-muted)" }} />
                  <p className="mt-1.5 text-xs font-medium" style={{ color: "var(--s8-muted)" }}>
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
                        className="space-y-2.5 rounded-2xl p-3"
                        style={{
                          backgroundColor: "var(--s8-elevated)",
                          border: "1px solid var(--s8-border)",
                        }}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold">
                            {doc.filename}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]" style={{ color: "var(--s8-muted)" }}>
                            <span
                              className="rounded px-1.5 py-0.5 font-semibold"
                              style={{
                                backgroundColor: "var(--s8-surface)",
                                color: "var(--s8-text)",
                              }}
                            >
                              {doc.subject}
                            </span>
                            <span
                              className="rounded px-1.5 py-0.5 font-semibold"
                              style={
                                doc.is_private
                                  ? { backgroundColor: "var(--s8-warn-soft)", color: "var(--s8-warn)" }
                                  : { backgroundColor: "var(--s8-sage-soft)", color: "var(--s8-sage)" }
                              }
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

                        <div
                          className={`grid gap-2 text-xs ${
                            doc.is_private ? "grid-cols-2" : "grid-cols-3"
                          }`}
                        >
                          {!doc.is_private && (
                            <button
                              type="button"
                              onClick={() => handleGenerateAdminPodcast(doc)}
                              disabled={podcastingId === doc.id || isDeleting}
                              className="tap-btn flex min-h-[38px] items-center justify-center gap-1 rounded-xl font-semibold disabled:opacity-50"
                              style={{
                                backgroundColor: "var(--s8-primary)",
                                color: "var(--s8-primary-fg)",
                              }}
                            >
                              {podcastingId === doc.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <>
                                  <Headphones className="h-3.5 w-3.5" />
                                  Podcast
                                </>
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDownloadDocument(doc)}
                            disabled={isDownloading || isDeleting}
                            className="tap-btn flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl font-semibold disabled:opacity-50"
                            style={{
                              backgroundColor: "var(--s8-sage-soft)",
                              color: "var(--s8-sage)",
                              border: "1px solid var(--s8-sage-border)",
                            }}
                          >
                            {isDownloading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <>
                                <Download className="h-3.5 w-3.5" />
                                Signed Link
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(doc)}
                            disabled={isDownloading || isDeleting}
                            className="tap-btn flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl font-semibold disabled:opacity-50"
                            style={{
                              backgroundColor: "var(--s8-danger-soft)",
                              color: "var(--s8-danger)",
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
                </>
              ) : panelTab === "subjects" ? (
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
                    <div
                      className="rounded-xl p-4 text-center"
                      style={{
                        backgroundColor: "var(--s8-elevated)",
                        border: "1px dashed var(--s8-border)",
                      }}
                    >
                      <Library className="mx-auto h-5 w-5" style={{ color: "var(--s8-muted)" }} />
                      <p className="mt-1.5 text-xs font-medium" style={{ color: "var(--s8-muted)" }}>
                        No uploaded subjects yet
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {orderedSubjects.map((s) => (
                        <article
                          key={s.name}
                          className="space-y-2.5 rounded-2xl p-3.5"
                          style={{
                            backgroundColor: "var(--s8-elevated)",
                            border: "1px solid var(--s8-border)",
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="text-xs font-bold">
                                {s.displayName}
                              </h3>
                              <p className="mt-0.5 text-[11px]" style={{ color: "var(--s8-muted)" }}>
                                {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => startQuiz(s.name)}
                              className="tap-btn inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl px-3 text-[11px] font-bold"
                              style={{
                                backgroundColor: "var(--s8-primary)",
                                color: "var(--s8-primary-fg)",
                              }}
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
                                  className="tap-btn flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium"
                                  style={{
                                    backgroundColor: "var(--s8-surface)",
                                    border: "1px solid var(--s8-border)",
                                    color: "var(--s8-text)",
                                  }}
                                >
                                  <span className="truncate">{d.displayName}</span>
                                  <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--s8-muted)" }} />
                                </button>
                              ))}

                              {s.details.length > 2 && (
                                <button
                                  type="button"
                                  onClick={() => setTopicsFor(s)}
                                  className="inline-flex min-h-[36px] items-center text-xs font-bold hover:underline"
                                  style={{ color: "var(--s8-sage)" }}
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
              ) : (
                <div className="space-y-3">
                  {activeAdminEpisode && (
                    <AudioPodcastPlayer
                      documentId={activeAdminEpisode.document_id ?? undefined}
                      subjectKey={activeAdminEpisode.subject}
                      title={activeAdminEpisode.title}
                      subject={activeAdminEpisode.subject}
                      fallbackScript={activeAdminEpisode.summary}
                      initialEpisode={activeAdminEpisode}
                      onEpisodeLoaded={() => void loadAdminPodcasts()}
                    />
                  )}

                  {podcastNotice && (
                    <p
                      className="rounded-xl px-3 py-2 text-xs font-semibold"
                      style={{
                        backgroundColor: "var(--s8-sage-soft)",
                        color: "var(--s8-sage)",
                        border: "1px solid var(--s8-sage-border)",
                      }}
                    >
                      🎧 {podcastNotice}
                    </p>
                  )}

                  {loadingPodcasts && adminPodcasts.length === 0 ? (
                    <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
                  ) : adminPodcasts.length === 0 ? (
                    <div
                      className="rounded-xl p-4 text-center"
                      style={{
                        backgroundColor: "var(--s8-elevated)",
                        border: "1px solid var(--s8-border)",
                      }}
                    >
                      <Headphones className="mx-auto h-5 w-5" style={{ color: "var(--s8-sage)" }} />
                      <p className="mt-1.5 text-xs font-bold">No Official Podcasts published yet</p>
                      <p className="mt-0.5 text-[11px]" style={{ color: "var(--s8-muted)" }}>
                        Tap any public PDF below to generate &amp; publish one for students.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {adminPodcasts.map((ep) => (
                        <div
                          key={ep.id}
                          className="flex items-center justify-between gap-2 rounded-xl p-2.5"
                          style={{
                            backgroundColor: "var(--s8-elevated)",
                            border: "1px solid var(--s8-border)",
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              apiClient
                                .getPodcastEpisode(ep.id)
                                .then((full) => setActiveAdminEpisode(full))
                                .catch(() => {});
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className="truncate text-xs font-bold">{ep.title}</p>
                            <p className="truncate text-[10px]" style={{ color: "var(--s8-muted)" }}>
                              {ep.subject} · {ep.language}
                              {ep.audio_available ? " · Studio MP3" : ""}
                            </p>
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete episode ${ep.title}`}
                            onClick={() => {
                              apiClient
                                .deletePodcastEpisode(ep.id)
                                .then(() => {
                                  if (activeAdminEpisode?.id === ep.id) setActiveAdminEpisode(null);
                                  void loadAdminPodcasts();
                                })
                                .catch(() => {});
                            }}
                            className="tap-btn rounded-lg p-1.5 text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {documents.some((d) => !d.is_private) && (
                    <div className="space-y-1.5 pt-1">
                      <p className="text-[11px] font-bold" style={{ color: "var(--s8-muted)" }}>
                        Publish from Public Syllabus PDFs
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {documents
                          .filter((d) => !d.is_private)
                          .map((doc) => (
                            <button
                              key={doc.id}
                              type="button"
                              disabled={podcastingId === doc.id}
                              onClick={() => handleGenerateAdminPodcast(doc)}
                              className="tap-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-50"
                              style={{
                                backgroundColor: "var(--s8-sage-soft)",
                                color: "var(--s8-sage)",
                                border: "1px solid var(--s8-sage-border)",
                              }}
                            >
                              {podcastingId === doc.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Headphones className="h-3 w-3" />
                              )}
                              {doc.subject}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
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
    </div>
  );
}
