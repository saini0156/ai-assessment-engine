"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crown,
  ExternalLink,
  History,
  Info,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User,
  XCircle,
} from "lucide-react";
import { apiClient, ApiError } from "@/lib/api";
import { fetchInsightsWithFallback } from "@/lib/insightsFallback";
import { clearSession, getSession, saveSession } from "@/lib/session";
import { getResultLocally } from "@/lib/resultsCache";
import { MathText } from "@/components/ui/MathText";
import {
  MobileBottomNav,
  MobileStudentHeader,
} from "@/components/mobile/MobileShell";
import { MobileTutorSheet } from "@/components/mobile/MobileTutorSheet";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { MobileDropdown } from "@/components/mobile/MobileDropdown";
import type {
  AdminUserHistoryItem,
  AuthUser,
  MySubscriptionResponse,
  QuestionReview,
  QuizInsightsResponse,
  QuizSubmitResponse,
} from "@/types";

type SortKey = "newest" | "highest" | "lowest";
type ReviewFilter = "all" | "missed" | "correct";

const ATTEMPTS_PAGE_SIZE = 4;

type DetailState =
  | { status: "loading" }
  | { status: "ok"; data: QuizSubmitResponse }
  | { status: "unavailable"; message?: string }
  | { status: "error"; message: string };

const formatDateTime = (iso: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      });
};

const scoreTone = (pct: number) => {
  if (pct >= 85) {
    return {
      pill: "bg-emerald-50 text-emerald-700 border-emerald-200",
      bar: "bg-emerald-500",
    };
  }
  if (pct >= 60) {
    return {
      pill: "bg-amber-50 text-amber-700 border-amber-200",
      bar: "bg-amber-500",
    };
  }
  return {
    pill: "bg-rose-50 text-rose-700 border-rose-200",
    bar: "bg-rose-500",
  };
};

export function MobileProfileView() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [history, setHistory] = useState<AdminUserHistoryItem[]>([]);
  const [insights, setInsights] = useState<QuizInsightsResponse | null>(null);
  const [mySub, setMySub] = useState<MySubscriptionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [subjectFilter, setSubjectFilter] = useState("All");
  const [sort, setSort] = useState<SortKey>("newest");
  const [visibleCount, setVisibleCount] = useState(ATTEMPTS_PAGE_SIZE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, DetailState>>({});
  const [reviewFilter, setReviewFilter] = useState<Record<string, ReviewFilter>>({});
  const [tutorTarget, setTutorTarget] = useState<QuestionReview | null>(null);

  const fetchHistory = () => {
    const session = getSession();
    setUser(session?.user ?? null);

    if (!session?.access_token) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setHistoryError(null);

    const meTask = apiClient
      .getMe()
      .then((me) => {
        const current = getSession();
        if (current) {
          saveSession({ ...current, user: me });
        }
        setUser(me);
      })
      .catch(() => {});

    let loadedHistory: AdminUserHistoryItem[] = [];
    const histTask = apiClient
      .getMyQuizHistory()
      .then((items) => {
        loadedHistory = Array.isArray(items) ? items : [];
        setHistory(loadedHistory);
      })
      .catch((err: unknown) =>
        setHistoryError(
          err instanceof Error ? err.message : "Failed to load quiz history"
        )
      )
      .finally(() => setLoading(false));

    const insTask = fetchInsightsWithFallback()
      .then((ins) => {
        if (ins) setInsights(ins);
        return ins;
      })
      .catch(() => null);

    const subTask = apiClient
      .getMySubscription()
      .then((sub) => {
        setMySub(sub);
      })
      .catch(() => {});

    void Promise.all([meTask, histTask, insTask, subTask]).then(async ([, , insRes]) => {
      if (!insRes && loadedHistory.length > 0) {
        const derived = await fetchInsightsWithFallback(loadedHistory).catch(() => null);
        if (derived) setInsights(derived);
      }
    });
  };

  useEffect(() => {
    fetchHistory();
  }, []);

  const byDate = useMemo(
    () =>
      [...history].sort(
        (a, b) =>
          new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime()
      ),
    [history]
  );

  const subjects = useMemo(
    () => ["All", ...Array.from(new Set(byDate.map((i) => i.subject)))],
    [byDate]
  );

  const visible = useMemo(() => {
    const list = byDate.filter(
      (i) => subjectFilter === "All" || i.subject === subjectFilter
    );
    if (sort === "highest") {
      return [...list].sort((a, b) => b.score_percentage - a.score_percentage);
    }
    if (sort === "lowest") {
      return [...list].sort((a, b) => a.score_percentage - b.score_percentage);
    }
    return list;
  }, [byDate, subjectFilter, sort]);

  const stats = useMemo(() => {
    if (!byDate.length) return null;
    const scores = byDate.map((i) => i.score_percentage);
    const totalQuestions = byDate.reduce((sum, i) => sum + i.total_questions, 0);
    return {
      attempts: byDate.length,
      avg: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
      best: Math.round(scores.reduce((m, s) => Math.max(m, s), 0)),
      questions: totalQuestions,
    };
  }, [byDate]);

  const loadDetail = async (id: string) => {
    setDetails((d) => ({ ...d, [id]: { status: "loading" } }));

    try {
      const cached = sessionStorage.getItem(`results_${id}`);
      if (cached) {
        const parsed: QuizSubmitResponse = JSON.parse(cached);
        if (Array.isArray(parsed?.reviews)) {
          setDetails((d) => ({ ...d, [id]: { status: "ok", data: parsed } }));
          return;
        }
      }
    } catch {
      /* fallback */
    }

    const local = getResultLocally(id);
    if (local && Array.isArray(local.reviews)) {
      setDetails((d) => ({ ...d, [id]: { status: "ok", data: local } }));
      return;
    }

    try {
      const data = await apiClient.getQuizResult(id);
      setDetails((d) => ({ ...d, [id]: { status: "ok", data } }));
    } catch (err: unknown) {
      const status = err instanceof ApiError ? err.status : undefined;
      if (status === 404) {
        setDetails((d) => ({ ...d, [id]: { status: "unavailable" } }));
      } else if (status === 409) {
        setDetails((d) => ({
          ...d,
          [id]: {
            status: "unavailable",
            message: "This quiz hasn't been submitted yet.",
          },
        }));
      } else if (status === 403) {
        setDetails((d) => ({
          ...d,
          [id]: {
            status: "unavailable",
            message: "This attempt belongs to a different account.",
          },
        }));
      } else {
        setDetails((d) => ({
          ...d,
          [id]: {
            status: "error",
            message:
              err instanceof Error ? err.message : "Failed to load quiz review",
          },
        }));
      }
    }
  };

  const toggleAttempt = (id: string) => {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    const cur = details[id];
    if (!cur || cur.status === "error") {
      loadDetail(id);
    }
  };

  const handleLogout = async () => {
    try {
      await apiClient.logout();
    } catch {
      /* ignore */
    }
    clearSession();
    setUser(null);
    setHistory([]);
    router.replace("/login");
  };

  const displayedAttempts = useMemo(
    () => visible.slice(0, visibleCount),
    [visible, visibleCount]
  );

  return (
    <div className="flex flex-1 flex-col">
      <MobileStudentHeader isAdmin={user?.role === "admin"} />

      <div className="flex-1 space-y-4 p-4 pb-6">
        {/* Account Header Card */}
        {user ? (
          <div
            className="anim-enter space-y-3 rounded-[24px] p-4"
            style={{
              backgroundColor: "var(--ob-card)",
              border: "1px solid var(--ob-border)",
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {user.avatar_url ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={user.avatar_url}
                    alt={user.name}
                    className="h-14 w-14 shrink-0 rounded-2xl object-cover shadow-sm"
                  />
                ) : (
                  <span
                    className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-lg font-extrabold"
                    style={{
                      backgroundColor: "var(--ob-pill)",
                      color: "var(--ob-pill-fg)",
                    }}
                  >
                    {user.name.charAt(0).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate text-base font-extrabold">{user.name}</p>
                  <p className="truncate text-xs" style={{ color: "var(--ob-muted)" }}>
                    {user.email}
                  </p>
                  {(insights || user.preferred_language) && (
                    <p
                      className="mt-0.5 truncate text-[11px] font-semibold"
                      style={{ color: "var(--ob-ok)" }}
                    >
                      {insights ? `${insights.tier} · ${insights.total_xp.toLocaleString()} XP` : ""}
                      {insights && user.preferred_language ? " · " : ""}
                      {user.preferred_language ? user.preferred_language : ""}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Link
                  href="/profile"
                  aria-label="Edit profile"
                  className="tap-btn inline-flex min-h-[38px] items-center gap-1 rounded-full px-3 text-xs font-bold"
                  style={{
                    backgroundColor: "var(--ob-soft)",
                    color: "var(--ob-text)",
                    border: "1px solid var(--ob-border)",
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} />
                  Edit
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Log out"
                  className="tap-btn inline-flex min-h-[38px] items-center justify-center rounded-full px-2.5 text-xs font-semibold"
                  style={{
                    backgroundColor: "var(--ob-danger-soft)",
                    color: "var(--ob-danger)",
                  }}
                >
                  <LogOut className="h-3.5 w-3.5" strokeWidth={1.7} />
                </button>
              </div>
            </div>

            {user.bio && (
              <p
                className="line-clamp-2 pt-2 text-xs leading-relaxed"
                style={{
                  borderTop: "1px solid var(--ob-border)",
                  color: "var(--ob-muted)",
                }}
              >
                {user.bio}
              </p>
            )}
          </div>
        ) : (
          <div
            className="anim-enter rounded-[24px] p-6 text-center"
            style={{
              backgroundColor: "var(--ob-card)",
              border: "1px solid var(--ob-border)",
            }}
          >
            <span
              className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: "var(--ob-soft)",
                color: "var(--ob-ok)",
              }}
            >
              <User className="h-6 w-6" strokeWidth={1.6} />
            </span>
            <h2 className="mt-3 text-base font-bold">Not signed in</h2>
            <p className="mt-1 text-xs" style={{ color: "var(--ob-muted)" }}>
              Sign in to view your quiz history, score trends, and AI tutor notes.
            </p>
            <Link
              href="/login"
              className="tap-btn mt-4 inline-flex h-11 min-h-[44px] items-center justify-center gap-2 rounded-full px-6 text-xs font-extrabold"
              style={{
                backgroundColor: "var(--ob-pill)",
                color: "var(--ob-pill-fg)",
              }}
            >
              <LogIn className="h-3.5 w-3.5" strokeWidth={1.6} />
              Log in
            </Link>
          </div>
        )}

        {/* Single-Row Study Plan Link Card (full catalog lives on /plans) */}
        <Link
          href="/plans"
          className="tap-btn anim-enter flex min-h-[54px] items-center justify-between gap-3 rounded-[22px] px-4 py-3"
          style={{
            backgroundColor: mySub?.is_pro ? "var(--ob-ok-soft)" : "var(--ob-card)",
            border: mySub?.is_pro ? "1px solid var(--ob-ok)" : "1px solid var(--ob-border)",
          }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
              style={{
                backgroundColor: mySub?.is_pro ? "var(--ob-card)" : "var(--ob-warn-soft)",
                color: mySub?.is_pro ? "var(--ob-ok)" : "var(--ob-warn)",
              }}
            >
              <Crown className="h-4 w-4" strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-extrabold">
                {mySub?.is_pro ? mySub.plan_name || "KP Nexora Pro Active" : "Upgrade to KP Nexora Pro"}
              </p>
              <p className="truncate text-[11px]" style={{ color: "var(--ob-muted)" }}>
                {mySub?.is_pro
                  ? `${mySub.pdfs_remaining} PDFs · ${mySub.podcasts_remaining} Podcasts left`
                  : "Unlock multi-PDF uploads & AI Podcasts"}
              </p>
            </div>
          </div>
          <span
            className="shrink-0 rounded-full px-3 py-1 text-[11px] font-extrabold"
            style={{
              backgroundColor: "var(--ob-pill)",
              color: "var(--ob-pill-fg)",
            }}
          >
            {mySub?.is_pro ? "Manage" : "Plans →"}
          </span>
        </Link>

        {user?.role === "admin" && (
          <Link
            href="/admin"
            className="tap-btn anim-enter flex min-h-[50px] items-center justify-between rounded-[22px] px-4 py-3"
            style={{
              backgroundColor: "var(--ob-ok-soft)",
              color: "var(--ob-ok)",
              border: "1px solid var(--ob-ok)",
            }}
          >
            <span className="flex items-center gap-2.5 text-xs font-extrabold">
              <ShieldCheck className="h-4 w-4" strokeWidth={2} />
              Open Admin Portal
            </span>
            <span className="text-xs font-bold">Open →</span>
          </Link>
        )}

        {/* Compact 3-Metric Summary Strip + Link to Mastery & Badges (/leaderboard?tab=badges) */}
        {user && loading && !stats ? (
          <div
            className="h-20 animate-pulse rounded-[22px]"
            style={{ backgroundColor: "var(--ob-soft)" }}
          />
        ) : (
          user &&
          stats && (
            <div
              className="anim-enter space-y-3 rounded-[22px] p-4"
              style={{
                backgroundColor: "var(--ob-card)",
                border: "1px solid var(--ob-border)",
              }}
            >
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-2xl py-2" style={{ backgroundColor: "var(--ob-soft)" }}>
                  <p className="text-base font-extrabold tabular-nums">{stats.attempts}</p>
                  <p className="text-[10px]" style={{ color: "var(--ob-muted)" }}>
                    Quizzes
                  </p>
                </div>
                <div className="rounded-2xl py-2" style={{ backgroundColor: "var(--ob-soft)" }}>
                  <p className="text-base font-extrabold tabular-nums">{stats.avg}%</p>
                  <p className="text-[10px]" style={{ color: "var(--ob-muted)" }}>
                    Average
                  </p>
                </div>
                <div className="rounded-2xl py-2" style={{ backgroundColor: "var(--ob-soft)" }}>
                  <p className="text-base font-extrabold tabular-nums" style={{ color: "var(--ob-ok)" }}>
                    {stats.best}%
                  </p>
                  <p className="text-[10px]" style={{ color: "var(--ob-muted)" }}>
                    Best Score
                  </p>
                </div>
              </div>

              <Link
                href="/leaderboard?tab=badges"
                className="flex items-center justify-between rounded-xl px-3 py-2 text-xs font-bold"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  color: "var(--ob-text)",
                }}
              >
                <span className="inline-flex items-center gap-2">
                  <Award className="h-3.5 w-3.5" style={{ color: "var(--ob-ok)" }} />
                  Topic Mastery &amp; 11 Badges
                </span>
                <ChevronRight className="h-4 w-4" style={{ color: "var(--ob-muted)" }} />
              </Link>
            </div>
          )
        )}

        {/* History List with Filter, Sort & Inline Expandable Reviews */}
        {user && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <History className="h-3.5 w-3.5" style={{ color: "var(--ob-muted)" }} strokeWidth={1.6} />
                Attempts ({visible.length})
              </div>

              {history.length > 0 && (
                <MobileDropdown
                  ariaLabel="Sort attempts"
                  value={sort}
                  options={[
                    { value: "newest", label: "Newest first" },
                    { value: "highest", label: "Highest score" },
                    { value: "lowest", label: "Lowest score" },
                  ]}
                  onChange={(v) => {
                    setSort(v as SortKey);
                    setVisibleCount(ATTEMPTS_PAGE_SIZE);
                  }}
                  triggerClassName="h-8 px-3 text-xs"
                  minMenuWidth={150}
                />
              )}
            </div>

            {subjects.length > 1 && (
              <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">
                {subjects.map((sub) => {
                  const active = subjectFilter === sub;
                  const count =
                    sub === "All"
                      ? byDate.length
                      : byDate.filter((i) => i.subject === sub).length;
                  return (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => {
                        setSubjectFilter(sub);
                        setVisibleCount(ATTEMPTS_PAGE_SIZE);
                      }}
                      className="tap-btn inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                      style={
                        active
                          ? {
                              backgroundColor: "var(--ob-pill)",
                              color: "var(--ob-pill-fg)",
                            }
                          : {
                              backgroundColor: "var(--ob-card)",
                              color: "var(--ob-muted)",
                              border: "1px solid var(--ob-border)",
                            }
                      }
                    >
                      <span>{sub}</span>
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[10px] tabular-nums"
                        style={
                          active
                            ? { backgroundColor: "rgba(128,128,128,0.2)" }
                            : { backgroundColor: "var(--ob-soft)" }
                        }
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {historyError ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-center text-xs text-rose-700">
                <AlertCircle className="mx-auto mb-1.5 h-6 w-6 text-rose-600" strokeWidth={1.6} />
                <p>{historyError}</p>
                <button
                  type="button"
                  onClick={fetchHistory}
                  className="mt-2.5 inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white px-3 py-1.5 font-semibold text-rose-700"
                >
                  <RefreshCw className="h-3 w-3" strokeWidth={1.6} />
                  Retry
                </button>
              </div>
            ) : loading ? (
              <div className="space-y-2.5">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-20 animate-pulse rounded-2xl"
                    style={{ backgroundColor: "var(--ob-soft)" }}
                  />
                ))}
              </div>
            ) : history.length === 0 ? (
              <div className="rounded-2xl border border-slate-900/[0.08] bg-white p-6 text-center">
                <BookOpen className="mx-auto h-7 w-7 text-slate-700" strokeWidth={1.6} />
                <p className="mt-2 text-sm font-semibold text-slate-900">
                  No quizzes submitted yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Complete your first quiz to start tracking scores here.
                </p>
                <Link
                  href="/quiz/new"
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-slate-700 px-5 py-2 text-xs font-semibold text-white"
                >
                  Take a quiz
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </Link>
              </div>
            ) : visible.length === 0 ? (
              <div className="rounded-2xl border border-slate-900/[0.08] bg-white p-6 text-center">
                <p className="text-xs font-medium text-slate-700">
                  No attempts in {subjectFilter}.
                </p>
                <button
                  type="button"
                  onClick={() => setSubjectFilter("All")}
                  className="mt-2 text-xs font-semibold text-slate-700 underline"
                >
                  Show all subjects
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {displayedAttempts.map((item) => {
                  const id = item.quiz_session_id;
                  const isOpen = openId === id;
                  const t = scoreTone(item.score_percentage);
                  const detail = details[id];
                  const activeFilter = reviewFilter[id] ?? "all";

                  return (
                    <article
                      key={id}
                      className="overflow-hidden rounded-[20px]"
                      style={{
                        backgroundColor: "var(--ob-card)",
                        border: isOpen
                          ? "1px solid var(--ob-border-hi)"
                          : "1px solid var(--ob-border)",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => toggleAttempt(id)}
                        aria-expanded={isOpen}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-sm font-bold">
                              {item.topic}
                            </p>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums ${t.pill}`}
                            >
                              {Math.round(item.score_percentage)}%
                            </span>
                          </div>
                          <p
                            className="mt-0.5 truncate text-[11px] tabular-nums"
                            style={{ color: "var(--ob-muted)" }}
                          >
                            {item.subject} · {item.difficulty} · {item.correct_count}/
                            {item.total_questions} · {formatDateTime(item.submitted_at)}
                          </p>
                        </div>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 transition-transform ${
                            isOpen ? "rotate-180" : ""
                          }`}
                          style={{ color: "var(--ob-muted)" }}
                          strokeWidth={1.6}
                        />
                      </button>

                      {isOpen && (
                        <div
                          className="space-y-3 p-3.5"
                          style={{
                            borderTop: "1px solid var(--ob-border)",
                            backgroundColor: "var(--ob-soft)",
                          }}
                        >
                          {(!detail || detail.status === "loading") && (
                            <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
                              <Loader2 className="h-4 w-4 animate-spin text-slate-700" />
                              Loading question breakdown...
                            </div>
                          )}

                          {detail?.status === "unavailable" && (
                            <div className="flex items-start gap-2 rounded-xl border border-slate-900/[0.08] bg-white p-3 text-xs text-slate-600">
                              <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" strokeWidth={1.6} />
                              <p>
                                {detail.message ||
                                  "Detailed review isn't available for this attempt."}
                              </p>
                            </div>
                          )}

                          {detail?.status === "error" && (
                            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                              <p>{detail.message}</p>
                              <button
                                type="button"
                                onClick={() => loadDetail(id)}
                                className="mt-2 font-semibold underline"
                              >
                                Try again
                              </button>
                            </div>
                          )}

                          {detail?.status === "ok" && (() => {
                            const reviews = detail.data.reviews;
                            const correctCount = reviews.filter((r) => r.is_correct).length;
                            const missedCount = reviews.length - correctCount;
                            const filtered = reviews
                              .map((rev, idx) => ({ rev, idx }))
                              .filter(({ rev }) => {
                                if (activeFilter === "missed") return !rev.is_correct;
                                if (activeFilter === "correct") return rev.is_correct;
                                return true;
                              });

                            return (
                              <>
                                {detail.data.ai_feedback && (
                                  <div className="rounded-xl border border-slate-900/[0.08] bg-white p-3 text-xs leading-relaxed text-slate-700">
                                    <p className="mb-1 flex items-center gap-1 font-semibold text-slate-700">
                                      <Sparkles className="h-3.5 w-3.5" strokeWidth={1.6} />
                                      Evaluation summary
                                    </p>
                                    <MathText text={detail.data.ai_feedback} />
                                  </div>
                                )}

                                <div className="flex items-center justify-between gap-2">
                                  <div className="inline-flex rounded-xl border border-slate-900/[0.08] bg-white p-0.5 text-[11px] font-medium">
                                    {(["all", "missed", "correct"] as const).map((f) => (
                                      <button
                                        key={f}
                                        type="button"
                                        onClick={() =>
                                          setReviewFilter((rf) => ({ ...rf, [id]: f }))
                                        }
                                        className={`rounded-lg px-2.5 py-1 tabular-nums transition-colors ${
                                          activeFilter === f
                                            ? "bg-slate-700 font-semibold text-white"
                                            : "text-slate-600"
                                        }`}
                                      >
                                        {f === "all"
                                          ? `All (${reviews.length})`
                                          : f === "missed"
                                            ? `Missed (${missedCount})`
                                            : `Correct (${correctCount})`}
                                      </button>
                                    ))}
                                  </div>

                                  <Link
                                    href={`/quiz/${id}/results`}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700"
                                  >
                                    Full view
                                    <ExternalLink className="h-3 w-3" strokeWidth={1.6} />
                                  </Link>
                                </div>

                                <div className="space-y-2">
                                  {filtered.map(({ rev, idx }) => (
                                    <div
                                      key={rev.question_id}
                                      className="space-y-1.5 rounded-xl border border-slate-900/[0.08] bg-white p-3"
                                    >
                                      <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-semibold tabular-nums text-slate-400">
                                          Question {idx + 1}
                                        </span>
                                        {rev.is_correct ? (
                                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                                            <CheckCircle2 className="h-3 w-3" strokeWidth={1.6} />
                                            Correct
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700">
                                            <XCircle className="h-3 w-3" strokeWidth={1.6} />
                                            Missed
                                          </span>
                                        )}
                                      </div>

                                      <p className="text-xs font-semibold text-slate-900">
                                        <MathText text={rev.question} />
                                      </p>

                                      {!rev.is_correct && (
                                        <p className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                                          <span className="font-semibold">Yours: </span>
                                          {rev.selected_option
                                            ? `Option ${rev.selected_option}`
                                            : "Skipped"}
                                        </p>
                                      )}

                                      <p className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-700">
                                        <span className="font-semibold">Correct: </span>
                                        Option {rev.correct_option}
                                        {rev.correct_option_text ? (
                                          <span>
                                            {" "}
                                            — <MathText text={rev.correct_option_text} />
                                          </span>
                                        ) : null}
                                      </p>

                                      <p className="text-[11px] leading-relaxed text-slate-600">
                                        <MathText text={rev.explanation} />
                                      </p>

                                      {!rev.is_correct && (
                                        <button
                                          type="button"
                                          onClick={() => setTutorTarget(rev)}
                                          className="mt-1 inline-flex items-center gap-1 rounded-xl bg-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-700"
                                        >
                                          <Sparkles className="h-3 w-3" strokeWidth={1.6} />
                                          Explain my mistake
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </>
                            );
                          })()}
                        </div>
                      )}
                    </article>
                  );
                })}

                {visible.length > visibleCount ? (
                  <button
                    type="button"
                    onClick={() => setVisibleCount((n) => n + ATTEMPTS_PAGE_SIZE)}
                    className="tap-btn flex min-h-[44px] w-full items-center justify-center rounded-full text-xs font-bold"
                    style={{
                      backgroundColor: "var(--ob-card)",
                      border: "1px solid var(--ob-border)",
                      color: "var(--ob-text)",
                    }}
                  >
                    Load more ({visible.length - visibleCount} remaining)
                  </button>
                ) : (
                  visible.length > ATTEMPTS_PAGE_SIZE && (
                    <button
                      type="button"
                      onClick={() => setVisibleCount(ATTEMPTS_PAGE_SIZE)}
                      className="tap-btn flex min-h-[40px] w-full items-center justify-center rounded-full text-xs font-semibold"
                      style={{
                        backgroundColor: "var(--ob-soft)",
                        border: "1px solid var(--ob-border)",
                        color: "var(--ob-muted)",
                      }}
                    >
                      Show fewer attempts
                    </button>
                  )
                )}
              </div>
            )}
          </section>
        )}

        {/* Appearance, Privacy & Compact Legal Links */}
        <section
          className="space-y-2 rounded-[22px] p-3"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <ThemeToggle variant="row" />
          <Link
            href="/referrals"
            className="flex min-h-[44px] items-center justify-between rounded-xl px-3 text-xs font-bold"
            style={{
              backgroundColor: "var(--ob-ok-soft)",
              color: "var(--ob-ok)",
            }}
          >
            <span>Refer &amp; Earn · Wallet &amp; Cash Rewards</span>
            <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
          </Link>
          {user && (
            <Link
              href="/profile#privacy-data-heading"
              className="flex min-h-[42px] items-center justify-between rounded-xl px-3 text-xs font-semibold"
              style={{
                backgroundColor: "var(--ob-soft)",
                color: "var(--ob-text)",
              }}
            >
              <span>Download My Data &amp; Delete Account</span>
              <ChevronRight className="h-4 w-4" style={{ color: "var(--ob-muted)" }} strokeWidth={1.75} />
            </Link>
          )}
        </section>

        <nav
          aria-label="Legal and support"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pb-1 text-[11px] font-semibold"
          style={{ color: "var(--ob-muted)" }}
        >
          {[
            { href: "/faq", label: "FAQ" },
            { href: "/privacy-policy", label: "Privacy Policy" },
            { href: "/terms", label: "Terms" },
            { href: "/cookie-policy", label: "Cookie Policy" },
          ].map((item) => (
            <Link key={item.href} href={item.href} className="py-1 hover:underline">
              {item.label}
            </Link>
          ))}
        </nav>
      </div>

      {tutorTarget && (
        <MobileTutorSheet
          isOpen={!!tutorTarget}
          onClose={() => setTutorTarget(null)}
          question={tutorTarget.question}
          selectedOption={tutorTarget.selected_option}
          selectedOptionText={tutorTarget.selected_option_text}
          correctOption={tutorTarget.correct_option}
          correctOptionText={tutorTarget.correct_option_text}
          explanation={tutorTarget.explanation}
        />
      )}

      <MobileBottomNav />
    </div>
  );
}
