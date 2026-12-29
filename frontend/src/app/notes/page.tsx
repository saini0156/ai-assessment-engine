"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { BookOpen, Headphones, Loader2, Lock, LogIn, Sparkles, Trash2 } from "lucide-react";
import { apiClient } from "@/lib/api";
import { fetchInsightsWithFallback } from "@/lib/insightsFallback";
import { getSession, saveSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import { StudentPrivateNotesCard } from "@/components/notes/StudentPrivateNotesCard";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { PodcastStudioPlayerSkeleton } from "@/components/ui/Skeletons";
import type {
  AuthUser,
  PodcastEpisodeListItem,
  PodcastEpisodeResponse,
  PodcastLibraryResponse,
  QuizInsightsResponse,
  SyllabusDocument,
} from "@/types";

const AudioPodcastPlayer = dynamic(
  () => import("@/components/notes/AudioPodcastPlayer").then((m) => m.AudioPodcastPlayer),
  { loading: () => <PodcastStudioPlayerSkeleton /> }
);

const MobileBottomNav = dynamic(
  () => import("@/components/mobile/MobileShell").then((m) => m.MobileBottomNav),
  { loading: () => <div className="h-16 w-full animate-pulse bg-[#E1E5DF]/70 dark:bg-white/10" /> }
);

const MobileStudentHeader = dynamic(
  () => import("@/components/mobile/MobileShell").then((m) => m.MobileStudentHeader),
  { loading: () => <div className="h-24 w-full animate-pulse rounded-b-[28px] bg-[#E1E5DF]/70 dark:bg-white/10" /> }
);

function NotesContent({ isMobile }: { isMobile: boolean }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [insights, setInsights] = useState<QuizInsightsResponse | null>(null);
  const [allSubjects, setAllSubjects] = useState<SubjectEntry[]>([]);
  const [privateSubjects, setPrivateSubjects] = useState<SubjectEntry[]>([]);
  const publicSubjects = useMemo(
    () => allSubjects.filter((s) => !s.isPrivate),
    [allSubjects]
  );
  const [activeDoc, setActiveDoc] = useState<SyllabusDocument | null>(null);
  const [activeSubjectKey, setActiveSubjectKey] = useState<string | undefined>(undefined);
  const [docTopics, setDocTopics] = useState<string[]>([]);
  const [loadingDocTopics, setLoadingDocTopics] = useState(false);
  const [selectedDocTopic, setSelectedDocTopic] = useState<string | undefined>(undefined);
  const [library, setLibrary] = useState<PodcastLibraryResponse | null>(null);
  const [libraryTab, setLibraryTab] = useState<"official" | "private">("official");
  const [selectedEpisode, setSelectedEpisode] = useState<PodcastEpisodeResponse | null>(null);
  const [loadingEpisode, setLoadingEpisode] = useState(false);
  const [deletingEpisodeId, setDeletingEpisodeId] = useState<string | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  const openEpisode = useCallback((episodeId: string) => {
    setLibraryError(null);
    setLoadingEpisode(true);
    apiClient
      .getPodcastEpisode(episodeId)
      .then((full) => {
        setActiveDoc(null);
        setSelectedEpisode(full);
      })
      .catch((err: any) => {
        setLibraryError(err?.message || "Could not load episode.");
      })
      .finally(() => {
        setLoadingEpisode(false);
      });
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const lib = await apiClient.getPodcastLibrary();
      setLibrary(lib);
      if (lib.my_private_podcast && lib.admin_podcasts.length === 0) {
        setLibraryTab("private");
      }
      return;
    } catch {
      /* Fallback to /podcast/episodes if /library is not yet deployed */
    }
    try {
      const list = await apiClient.listPodcastEpisodes();
      const safe = Array.isArray(list) ? list : [];
      const adminList = safe.filter(
        (e) => (e.source_type ?? (e.is_private ? "student_private" : "admin")) === "admin"
      );
      const mineList = safe.filter(
        (e) => (e.source_type ?? (e.is_private ? "student_private" : "admin")) === "student_private"
      );
      setLibrary({
        admin_podcasts: adminList,
        my_private_podcast: mineList[0] ?? null,
        my_private_podcasts: mineList,
        private_podcast_limit: Math.max(1, mineList.length),
        private_podcasts_used: mineList.length,
        can_create_private_podcast: mineList.length === 0,
      });
    } catch {
      /* optional/unauthenticated */
    }
  }, []);

  const loadNotesData = useCallback(async () => {
    const session = getSession();
    setUser(session?.user ?? null);
    setChecked(true);

    const subjTask = apiClient
      .getSubjects()
      .then((raw) => {
        const normalized = normalizeSubjects(raw);
        setAllSubjects(normalized);
        setPrivateSubjects(normalized.filter((s) => s.isPrivate));
      })
      .catch(() => {});

    if (!session?.access_token) {
      setInsights(null);
      setLibrary(null);
      await subjTask;
      return;
    }

    const meTask = apiClient
      .getMe()
      .then((me) => {
        setUser(me);
        saveSession({ ...session, user: me });
      })
      .catch(() => {});

    const insTask = fetchInsightsWithFallback()
      .then((res) => {
        if (res) setInsights(res);
      })
      .catch(() => {});

    await Promise.all([subjTask, meTask, insTask, refreshLibrary()]);
  }, [refreshLibrary]);

  useEffect(() => {
    void loadNotesData();
  }, [loadNotesData]);

  useEffect(() => {
    setSelectedDocTopic(undefined);
    if (!activeDoc || activeDoc.id.startsWith("subj-")) {
      setDocTopics([]);
      setLoadingDocTopics(false);
      return;
    }
    if (Array.isArray(activeDoc.topics) && activeDoc.topics.length > 0) {
      setDocTopics(activeDoc.topics);
      setLoadingDocTopics(false);
      return;
    }
    let cancelled = false;
    setLoadingDocTopics(true);
    apiClient
      .getPodcastDocumentTopics(activeDoc.id)
      .then((list) => {
        if (!cancelled) setDocTopics(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setDocTopics([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingDocTopics(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDoc]);

  const podcastTrack = useMemo(() => {
    if (activeDoc) {
      const matched = allSubjects.find(
        (s) => s.name.toLowerCase() === activeDoc.subject.toLowerCase()
      );
      const summaries = matched?.details
        .slice(0, 4)
        .map((d) => `${d.displayName}. ${d.displaySummary}`)
        .filter(Boolean)
        .join(" ");
      return {
        documentId: activeDoc.id,
        subjectKey: activeSubjectKey ?? activeDoc.subject,
        title: activeDoc.filename,
        subject: activeDoc.subject,
        fallbackScript:
          summaries ||
          `Welcome to KP Nexora audio revision for ${activeDoc.subject}. Open any topic inside Quiz Builder to test what you remember.`,
      };
    }

    const sampleSubject = privateSubjects[0] ?? allSubjects[0];
    if (sampleSubject) {
      const summaries = sampleSubject.details
        .slice(0, 4)
        .map((d) => `${d.displayName}. ${d.displaySummary}`)
        .filter(Boolean)
        .join(" ");
      return {
        documentId: undefined,
        subjectKey: sampleSubject.name,
        title: sampleSubject.displayName,
        subject: sampleSubject.displayName,
        fallbackScript:
          summaries ||
          `Welcome to KP Nexora audio revision for ${sampleSubject.displayName}. Covering ${sampleSubject.topics.length} syllabus topics.`,
      };
    }

    return {
      documentId: undefined,
      subjectKey: undefined,
      title: "KP Nexora Quick Audio Revision",
      subject: "Syllabus Overview",
      fallbackScript:
        "Welcome to KP Nexora. Upload your study notes PDF to generate timed practice quizzes and listen to instant audio revision summaries.",
    };
  }, [activeDoc, activeSubjectKey, allSubjects, privateSubjects]);

  const headerBlock = (
    <div className="anim-enter flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className={isMobile ? "text-xl font-bold tracking-tight" : "text-2xl font-extrabold tracking-tight text-[#1A2320] dark:text-white"}>
          {isMobile ? "PDFs & Audio Walkthrough" : "Notes & AI Audio Podcast Studio"}
        </h1>
        <p
          className="mt-0.5 text-xs"
          style={{ color: isMobile ? "var(--ob-muted)" : "var(--s8-muted)" }}
        >
          Supports digital, scanned &amp; handwritten PDFs · Max 10 MB, 150 pages (OCR auto-scans up to 30 pages)
        </p>
      </div>
      <Link
        href="/plans"
        className="tap-btn shrink-0 rounded-full px-4 py-2 text-xs font-extrabold"
        style={{
          backgroundColor: "var(--ob-pill)",
          color: "var(--ob-pill-fg)",
        }}
      >
        Upgrade Pro →
      </Link>
    </div>
  );

  const authOrNotesAndLibrary = (
    <div className="space-y-4">
      {!checked ? (
        <div className="space-y-3">
          <div
            className="h-32 animate-pulse rounded-[22px]"
            style={{ backgroundColor: "var(--ob-soft)" }}
          />
          <div
            className="h-44 animate-pulse rounded-[22px]"
            style={{ backgroundColor: "var(--ob-soft)" }}
          />
        </div>
      ) : !user ? (
        <div
          className="anim-enter d-1 rounded-3xl p-6 text-center space-y-3"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
            boxShadow: "var(--card-shadow)",
          }}
        >
          <span
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl"
            style={{
              backgroundColor: "var(--s8-sage-soft)",
              color: "var(--s8-sage)",
            }}
          >
            <Sparkles className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-sm font-bold">Sign in to upload private notes</h2>
            <p className="mt-1 text-xs" style={{ color: "var(--s8-muted)" }}>
              Your personal PDFs, extracted topics, and audio summaries stay private to your account.
            </p>
          </div>
          <Link
            href="/login?redirect=/notes"
            className="tap-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-6 text-xs font-bold"
            style={{
              backgroundColor: "var(--s8-primary)",
              color: "var(--s8-primary-fg)",
            }}
          >
            <LogIn className="h-3.5 w-3.5" />
            Log in
          </Link>
        </div>
      ) : (
        <>
          <div className="anim-enter d-1">
            <StudentPrivateNotesCard
              variant={isMobile ? "mobile" : "desktop"}
              onUploaded={() => void loadNotesData()}
              onPlayPodcast={(doc) => {
                setSelectedEpisode(null);
                setActiveSubjectKey(doc.subject);
                setActiveDoc(doc);
              }}
            />
          </div>

          {privateSubjects.length > 0 && (
            <div className="anim-enter d-2 space-y-2.5">
              <div
                className="px-0.5 text-xs font-bold uppercase tracking-wider"
                style={{ color: "var(--s8-muted)" }}
              >
                Your Private Subjects ({privateSubjects.length})
              </div>
              <div className={isMobile ? "grid gap-2.5 sm:grid-cols-2" : "space-y-2.5"}>
                {privateSubjects.map((s) => (
                  <div
                    key={s.name}
                    className="space-y-2.5 rounded-3xl p-4"
                    style={{
                      backgroundColor: "var(--s8-surface)",
                      border: "1px solid var(--s8-border)",
                      boxShadow: "var(--card-shadow)",
                    }}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                        style={{
                          backgroundColor: "var(--s8-sage-soft)",
                          color: "var(--s8-sage)",
                        }}
                      >
                        <BookOpen className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold">
                          {s.displayName}
                        </p>
                        <p
                          className="text-[11px]"
                          style={{ color: "var(--s8-muted)" }}
                        >
                          {s.topics.length}{" "}
                          {s.topics.length === 1 ? "topic" : "topics"}
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Link
                        href={`/quiz/new?subject=${encodeURIComponent(s.name)}`}
                        className="tap-btn flex min-h-[40px] items-center justify-center rounded-xl text-xs font-semibold"
                        style={{
                          backgroundColor: "var(--s8-elevated)",
                          border: "1px solid var(--s8-border)",
                        }}
                      >
                        📝 Generate Quiz
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEpisode(null);
                          setActiveSubjectKey(s.name);
                          setActiveDoc({
                            id: `subj-${s.name}`,
                            subject: s.displayName,
                            filename: `${s.displayName} Audio Summary`,
                          });
                        }}
                        className="tap-btn flex min-h-[40px] items-center justify-center rounded-xl text-xs font-bold"
                        style={{
                          backgroundColor: "var(--s8-sage-soft)",
                          color: "var(--s8-sage)",
                          border: "1px solid var(--s8-sage-border)",
                        }}
                      >
                        🎧 Play Podcast
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );

  const playerAndTopics = (
    <div className="space-y-4">
      {/* Topic Deep-Dive Pills for selected PDF */}
      {activeDoc && !activeDoc.id.startsWith("subj-") && (loadingDocTopics || docTopics.length > 0) && (
        <div
          className="anim-enter rounded-3xl p-4 space-y-2"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
            boxShadow: "var(--card-shadow)",
          }}
        >
          <p className="truncate text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
            Deep-Dive Topic Filter ({activeDoc.filename})
          </p>
          {loadingDocTopics && docTopics.length === 0 ? (
            <div className="flex flex-wrap gap-1.5" aria-busy="true">
              {[0, 1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-8 w-24 animate-pulse rounded-full"
                  style={{ backgroundColor: "var(--ob-soft)" }}
                />
              ))}
            </div>
          ) : (
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setSelectedEpisode(null);
                  setSelectedDocTopic(undefined);
                }}
                className="tap-btn inline-flex min-h-[34px] shrink-0 items-center whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-bold"
                style={
                  !selectedDocTopic
                    ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                    : { backgroundColor: "var(--ob-soft)", color: "var(--ob-text)" }
                }
              >
                Full PDF Overview
              </button>
              {docTopics.slice(0, 10).map((tp) => {
                const on = selectedDocTopic === tp;
                return (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => {
                      setSelectedEpisode(null);
                      setSelectedDocTopic(tp);
                    }}
                    className="tap-btn inline-flex min-h-[34px] shrink-0 items-center whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-semibold"
                    style={
                      on
                        ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                        : { backgroundColor: "var(--ob-soft)", color: "var(--ob-text)" }
                    }
                  >
                    {tp}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* AI Audio Summary Podcast Player */}
      {loadingEpisode ? (
        <PodcastStudioPlayerSkeleton />
      ) : (
        <AudioPodcastPlayer
          documentId={
            podcastTrack.documentId && !podcastTrack.documentId.startsWith("subj-")
              ? podcastTrack.documentId
              : undefined
          }
          subjectKey={podcastTrack.subjectKey}
          topic={selectedDocTopic}
          title={selectedDocTopic ? `${podcastTrack.title} — ${selectedDocTopic}` : podcastTrack.title}
          subject={podcastTrack.subject}
          fallbackScript={podcastTrack.fallbackScript}
          initialEpisode={selectedEpisode}
          onEpisodeLoaded={() => void refreshLibrary()}
        />
      )}
    </div>
  );

  const podcastLibraryBlock = (
    <>
      {checked && user && !library ? (
        <div
          className="space-y-3 rounded-[22px] p-4"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <div className="h-4 w-36 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
          <div className="h-10 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
          <div className="h-16 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
        </div>
      ) : library && (() => {
        const privatePodcasts =
          library.my_private_podcasts && library.my_private_podcasts.length > 0
            ? library.my_private_podcasts
            : library.my_private_podcast
              ? [library.my_private_podcast]
              : [];

        return (
        <div
          className="anim-enter d-3 rounded-[22px] p-4 space-y-3"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
              <Headphones className="h-3.5 w-3.5" style={{ color: "var(--s8-sage)" }} />
              Podcast Library
            </span>
            <span
              className="rounded-full px-2.5 py-0.5 text-[10px] font-bold"
              style={{
                backgroundColor: library.can_create_private_podcast
                  ? "var(--s8-sage-soft)"
                  : "rgba(245, 158, 11, 0.14)",
                color: library.can_create_private_podcast ? "var(--s8-sage)" : "#D97706",
              }}
            >
              {library.is_pro && library.plan_name ? `${library.plan_name} · ` : ""}
              Private Podcasts: {library.private_podcasts_used}/
              {library.private_podcast_limit} used
            </span>
          </div>

          <div
            className="grid grid-cols-2 rounded-full p-1 text-[11px] font-bold"
            style={{ backgroundColor: "var(--ob-soft)" }}
          >
            <button
              type="button"
              onClick={() => setLibraryTab("official")}
              className="tap-btn min-h-[36px] rounded-full px-2 transition-colors"
              style={
                libraryTab === "official"
                  ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                  : { color: "var(--ob-muted)" }
              }
            >
              Admin Podcasts ({library.admin_podcasts.length})
            </button>
            <button
              type="button"
              onClick={() => setLibraryTab("private")}
              className="tap-btn min-h-[36px] rounded-full px-2 transition-colors"
              style={
                libraryTab === "private"
                  ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                  : { color: "var(--ob-muted)" }
              }
            >
              My Private PDFs ({privatePodcasts.length}/{library.private_podcast_limit})
            </button>
          </div>

          {libraryError && (
            <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-[11px] font-semibold text-rose-500">
              {libraryError}
            </p>
          )}

          {libraryTab === "official" ? (
            <div className="space-y-3">
              {library.admin_podcasts.length === 0 ? (
                <p className="py-1.5 text-center text-xs" style={{ color: "var(--s8-muted)" }}>
                  No official podcasts generated yet — tap any syllabus subject below and press Play to generate &amp; listen.
                </p>
              ) : (
                <div className="space-y-2">
                  {library.admin_podcasts.map((ep: PodcastEpisodeListItem) => (
                    <div
                      key={ep.id}
                      className="flex items-center justify-between gap-2 rounded-xl p-2.5"
                      style={{
                        backgroundColor: "var(--s8-elevated)",
                        border:
                          selectedEpisode?.id === ep.id
                            ? "1.5px solid var(--s8-sage)"
                            : "1px solid var(--s8-border)",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => openEpisode(ep.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-xs font-bold">{ep.title}</p>
                          <span
                            className="shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-bold"
                            style={{
                              backgroundColor: "var(--s8-sage-soft)",
                              color: "var(--s8-sage)",
                            }}
                          >
                            Official
                          </span>
                        </div>
                        <p className="truncate text-[10px]" style={{ color: "var(--s8-muted)" }}>
                          {ep.subject} · {ep.language}
                          {ep.audio_available ? " · Studio MP3" : ""}
                        </p>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete episode ${ep.title}`}
                        disabled={deletingEpisodeId === ep.id}
                        onClick={() => {
                          setLibraryError(null);
                          setDeletingEpisodeId(ep.id);
                          apiClient
                            .deletePodcastEpisode(ep.id)
                            .then(() => {
                              if (selectedEpisode?.id === ep.id) setSelectedEpisode(null);
                              void refreshLibrary();
                            })
                            .catch((err: any) => {
                              setLibraryError(
                                err?.message ||
                                  "Only Admins or the episode creator can delete this podcast."
                              );
                            })
                            .finally(() => {
                              setDeletingEpisodeId(null);
                            });
                        }}
                        className="tap-btn rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
                      >
                        {deletingEpisodeId === ep.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {publicSubjects.length > 0 && (
                <div className="space-y-1.5 pt-1" style={{ borderTop: "1px solid var(--s8-border)" }}>
                  <p className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--s8-muted)" }}>
                    Official Syllabus Subjects
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {publicSubjects.map((s) => {
                      const active = activeSubjectKey === s.name && !selectedEpisode;
                      return (
                        <button
                          key={s.name}
                          type="button"
                          onClick={() => {
                            setSelectedEpisode(null);
                            setActiveSubjectKey(s.name);
                            setActiveDoc({
                              id: `subj-${s.name}`,
                              subject: s.displayName,
                              filename: `${s.displayName} Audio Summary`,
                            });
                          }}
                          className="tap-btn rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition"
                          style={
                            active
                              ? {
                                  backgroundColor: "var(--s8-primary)",
                                  color: "var(--s8-primary-fg)",
                                }
                              : {
                                  backgroundColor: "var(--s8-elevated)",
                                  color: "var(--s8-text)",
                                  border: "1px solid var(--s8-border)",
                                }
                          }
                        >
                          🎧 {s.displayName}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : privatePodcasts.length === 0 ? (
            <div
              className="rounded-xl p-3 text-center text-xs"
              style={{ backgroundColor: "var(--s8-elevated)", color: "var(--s8-muted)" }}
            >
              You haven&apos;t created a personal PDF podcast yet. Upload a private PDF above and tap{" "}
              <strong style={{ color: "var(--s8-text)" }}>Audio</strong>!
            </div>
          ) : (
            <div className="space-y-2">
              {privatePodcasts.map((ep) => (
                <div
                  key={ep.id}
                  className="flex items-center justify-between gap-2 rounded-xl p-3"
                  style={{
                    backgroundColor: "var(--s8-elevated)",
                    border:
                      selectedEpisode?.id === ep.id
                        ? "1.5px solid var(--s8-sage)"
                        : "1px solid var(--s8-border)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      apiClient
                        .getPodcastEpisode(ep.id)
                        .then((full) => {
                          setActiveDoc(null);
                          setSelectedEpisode(full);
                        })
                        .catch(() => {});
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-xs font-bold">{ep.title}</p>
                      <span
                        className="shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-bold"
                        style={{
                          backgroundColor: "rgba(245, 158, 11, 0.14)",
                          color: "#D97706",
                        }}
                      >
                        Private
                      </span>
                    </div>
                    <p className="truncate text-[10px]" style={{ color: "var(--s8-muted)" }}>
                      {ep.subject} · {ep.language}
                      {ep.audio_available ? " · Studio MP3" : ""}
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete private podcast ${ep.title}`}
                    title="Delete to free a personal podcast slot"
                    onClick={() => {
                      apiClient
                        .deletePodcastEpisode(ep.id)
                        .then(() => {
                          if (selectedEpisode?.id === ep.id) setSelectedEpisode(null);
                          void refreshLibrary();
                        })
                        .catch(() => {});
                    }}
                    className="tap-btn rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {!library.can_create_private_podcast && (
                <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px]" style={{ backgroundColor: "var(--ob-soft)" }}>
                  <span style={{ color: "var(--ob-muted)" }}>
                    Need more personal podcast slots?
                  </span>
                  <Link href="/plans" className="font-extrabold underline">
                    Upgrade Plan →
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>
        );
      })()}
    </>
  );

  if (isMobile) {
    return (
      <div className="flex flex-1 flex-col">
        <MobileStudentHeader
          streakDays={insights?.current_streak_days}
          totalXp={insights?.total_xp}
          isAdmin={user?.role === "admin"}
        />
        <div className="flex-1 space-y-4 p-4 pb-6">
          {headerBlock}
          {authOrNotesAndLibrary}
          {playerAndTopics}
          {podcastLibraryBlock}
        </div>
        <MobileBottomNav />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-full space-y-6 px-2 py-4 sm:px-4">
      {headerBlock}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="min-w-0 space-y-4 lg:sticky lg:top-20">
          {authOrNotesAndLibrary}
          {podcastLibraryBlock}
        </div>
        <div className="min-w-0 lg:sticky lg:top-20">{playerAndTopics}</div>
      </div>
    </div>
  );
}

export default function NotesPage() {
  return (
    <ResponsiveView
      desktop={<NotesContent isMobile={false} />}
      mobile={<NotesContent isMobile={true} />}
    />
  );
}
