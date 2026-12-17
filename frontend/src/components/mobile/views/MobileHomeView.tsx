"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Headphones,
  Loader2,
  Lock,
  Play,
  RefreshCw,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { computeLearnerBadges } from "@/lib/badges";
import { startFixMistakesQuiz } from "@/lib/fixMistakes";
import { fetchInsightsWithFallback } from "@/lib/insightsFallback";
import { getSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import type {
  AdminUserHistoryItem,
  AuthUser,
  QuizGenerateResponse,
  QuizInsightsResponse,
} from "@/types";
import {
  MobileBottomNav,
  MobileStudentHeader,
} from "@/components/mobile/MobileShell";
import { MobileFrame, useIsMobile } from "@/components/mobile/ResponsiveView";
import { StudentPrivateNotesCard } from "@/components/notes/StudentPrivateNotesCard";

const GUIDE_SEEN_KEY = "kp_s8_guide_seen";

const GUIDE_STEPS = [
  {
    href: "/",
    badge: "Step 1 of 4 · Home",
    icon: "🎯",
    title: "Start a Quick Practice",
    desc: "Check your accuracy progress, tap Practice Quiz, or jump right into any Subject card.",
    pointerLeft: "10%",
  },
  {
    href: "/quiz/new",
    badge: "Step 2 of 4 · Smart Quiz",
    icon: "✨",
    title: "Timed MCQs + AI Tutor",
    desc: "Practice in English, Hindi, or Hinglish. Stuck on any question? Ask AI Tutor for step-by-step memory tips.",
    pointerLeft: "30%",
  },
  {
    href: "/notes",
    badge: "Step 3 of 4 · Study Notes",
    icon: "🎧",
    title: "Private PDF Notes → Quizzes",
    desc: "Upload your private PDFs (Max 10 MB) and turn chapters into private practice quizzes.",
    pointerLeft: "50%",
  },
  {
    href: "/leaderboard",
    badge: "Step 4 of 4 · Ranks",
    icon: "🏆",
    title: "Master Weak Topics & Climb",
    desc: "Track topic mastery, fix missed questions, and climb the Weekly Leaderboard!",
    pointerLeft: "70%",
  },
];

type InProgressDraft = {
  quizId: string;
  subject: string;
  topic: string;
  answered: number;
  total: number;
};

function findDraftQuiz(): InProgressDraft | null {
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (!k || !k.startsWith("quiz_state_")) continue;
      const quizId = k.slice("quiz_state_".length);
      const rawQuiz = sessionStorage.getItem(`quiz_${quizId}`);
      const rawState = sessionStorage.getItem(k);
      if (!rawQuiz || !rawState) continue;
      const parsedQuiz: QuizGenerateResponse = JSON.parse(rawQuiz);
      const parsedState = JSON.parse(rawState);
      if (
        typeof parsedState?.expiresAt === "number" &&
        parsedState.expiresAt <= Date.now()
      ) {
        continue;
      }
      const answered = Object.keys(parsedState?.answers ?? {}).length;
      return {
        quizId,
        subject: parsedQuiz.subject,
        topic: parsedQuiz.topic,
        answered,
        total: parsedQuiz.total_questions,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

const SUBJECT_ARTWORK_POOL = [
  "/images/app-subj-astro.jpg",
  "/images/app-subj-prediction.jpg",
  "/images/app-subj-maths.jpg",
  "/images/app-subj-notes.jpg",
];

function getSubjectImage(name: string, index: number): string {
  const n = name.toLowerCase();
  if (/math|calc|alg|stat|phys|optic|scien/.test(n)) {
    return "/images/app-subj-maths.jpg";
  }
  if (/predict|kp|cusp|naksh/.test(n)) {
    return "/images/app-subj-prediction.jpg";
  }
  if (/astro|panchang|planet|horosc|vedic/.test(n)) {
    return "/images/app-subj-astro.jpg";
  }
  return SUBJECT_ARTWORK_POOL[index % SUBJECT_ARTWORK_POOL.length];
}

export function MobileHomeView() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [subjects, setSubjects] = useState<SubjectEntry[]>([]);
  const [subjectsLoading, setSubjectsLoading] = useState(true);
  const [subjectsError, setSubjectsError] = useState<string | null>(null);
  const [history, setHistory] = useState<AdminUserHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [insights, setInsights] = useState<QuizInsightsResponse | null>(null);
  const [startingFix, setStartingFix] = useState(false);
  const [fixMessage, setFixMessage] = useState<string | null>(null);
  const [draftQuiz, setDraftQuiz] = useState<InProgressDraft | null>(null);
  const [showPrivateDrawer, setShowPrivateDrawer] = useState(false);

  const [guideOpen, setGuideOpen] = useState(false);
  const [guideStep, setGuideStep] = useState(0);

  const loadData = useCallback(async (loggedIn: boolean) => {
    setSubjectsLoading(true);
    setSubjectsError(null);

    const subjectsTask = apiClient
      .getSubjects()
      .then((raw) => {
        setSubjects(normalizeSubjects(raw));
      })
      .catch((err: any) => {
        setSubjectsError(err?.message || "Could not load subjects");
      })
      .finally(() => {
        setSubjectsLoading(false);
      });

    if (!loggedIn) {
      setHistory([]);
      setInsights(null);
      setHistoryLoading(false);
      await subjectsTask;
      apiClient.warmCoreCache();
      return;
    }

    setHistoryLoading(true);
    let historyList: AdminUserHistoryItem[] = [];

    const historyTask = apiClient
      .getMyQuizHistory()
      .then((itemsRaw) => {
        historyList = Array.isArray(itemsRaw) ? itemsRaw : [];
        setHistory(historyList);
      })
      .catch(() => {
        setHistory([]);
      })
      .finally(() => {
        setHistoryLoading(false);
      });

    const insightsTask = fetchInsightsWithFallback()
      .then((ins) => {
        if (ins) setInsights(ins);
        return ins;
      })
      .catch(() => null);

    const [, , insRes] = await Promise.all([subjectsTask, historyTask, insightsTask]);
    if (!insRes && historyList.length > 0) {
      const derived = await fetchInsightsWithFallback(historyList).catch(() => null);
      if (derived) setInsights(derived);
    }
    apiClient.warmCoreCache();
  }, []);

  useEffect(() => {
    const session = getSession();
    setUser(session?.user ?? null);
    setDraftQuiz(findDraftQuiz());
    setReady(true);

    try {
      if (!localStorage.getItem(GUIDE_SEEN_KEY) && !session?.access_token) {
        setGuideOpen(true);
      }
    } catch {
      /* ignore */
    }

    void loadData(!!session?.access_token);
  }, [loadData]);

  const dismissGuide = () => {
    setGuideOpen(false);
    try {
      localStorage.setItem(GUIDE_SEEN_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  const handleFixMistakes = async () => {
    setStartingFix(true);
    setFixMessage(null);
    const res = await startFixMistakesQuiz({ count: 10 });
    if (res.ok) {
      router.push(`/quiz/${res.quizSessionId}`);
      return;
    }
    setFixMessage(res.message);
    setStartingFix(false);
  };

  const stats = useMemo(() => {
    if (!history.length) return null;
    const sum = history.reduce((acc, h) => acc + h.score_percentage, 0);
    const best = history.reduce((m, h) => Math.max(m, h.score_percentage), 0);
    return {
      avg: Math.round(sum / history.length),
      best: Math.round(best),
    };
  }, [history]);

  const subjectAvgMap = useMemo(() => {
    const map: Record<string, { count: number; sum: number }> = {};
    for (const item of history) {
      if (!map[item.subject]) map[item.subject] = { count: 0, sum: 0 };
      map[item.subject].count += 1;
      map[item.subject].sum += item.score_percentage;
    }
    return map;
  }, [history]);

  const recent = useMemo(() => history.slice(0, 6), [history]);
  const privateSubjects = useMemo(
    () => subjects.filter((s) => s.isPrivate),
    [subjects]
  );
  const publicSubjects = useMemo(
    () => subjects.filter((s) => !s.isPrivate),
    [subjects]
  );

  const unlockedBadgeCount = useMemo(
    () =>
      computeLearnerBadges(
        insights,
        history,
        privateSubjects.length
      ).filter((b) => b.unlocked).length,
    [insights, history, privateSubjects.length]
  );

  if (!ready) {
    return (
      <div className="relative flex flex-1 flex-col">
        <MobileStudentHeader />
        <div className="flex-1 space-y-5 p-4 pb-6">
          <div className="flex items-end justify-between gap-3">
            <div className="space-y-1.5">
              <div className="h-3 w-20 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
              <div className="h-6 w-44 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
            </div>
            <div className="h-7 w-24 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
          </div>
          <div className="h-44 animate-pulse rounded-[26px]" style={{ backgroundColor: "var(--ob-soft)" }} />
          <div className="grid grid-cols-2 gap-3">
            <div className="h-36 animate-pulse rounded-[22px]" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="h-36 animate-pulse rounded-[22px]" style={{ backgroundColor: "var(--ob-soft)" }} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-36 animate-pulse rounded-[22px]" style={{ backgroundColor: "var(--ob-soft)" }} />
            ))}
          </div>
          <div className="h-28 animate-pulse rounded-[22px]" style={{ backgroundColor: "var(--ob-soft)" }} />
        </div>
        <MobileBottomNav />
      </div>
    );
  }

  const firstName = user?.name?.trim().split(/\s+/)[0] || "Learner";
  const readinessPct = insights
    ? Math.min(100, Math.max(12, Math.round(insights.overall_accuracy_pct)))
    : stats
      ? Math.min(100, Math.max(12, stats.avg))
      : 68;
  const currentGuide = guideOpen ? GUIDE_STEPS[guideStep] : null;

  return (
    <div className="relative flex flex-1 flex-col">
      <MobileStudentHeader
        isAdmin={user?.role === "admin"}
        onOpenGuide={() => {
          setGuideStep(0);
          setGuideOpen(true);
        }}
      />

      <div className="flex-1 space-y-5 p-4 pb-6">
        {/* Clean Greeting + Streak/XP Strip */}
        <div className="anim-enter flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-medium" style={{ color: "var(--ob-muted)" }}>
              Welcome back
            </div>
            <h1 className="truncate text-[22px] font-extrabold leading-tight tracking-tight">
              {user ? `Ready to learn, ${firstName}` : "Master any syllabus"}
            </h1>
          </div>
          {user && insights && (
            <div
              className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold tabular-nums"
              style={{
                backgroundColor: "var(--ob-card)",
                border: "1px solid var(--ob-border)",
              }}
            >
              <span>🔥 {insights.current_streak_days}d</span>
              <span style={{ color: "var(--ob-muted)" }}>·</span>
              <span>{insights.total_xp.toLocaleString()} XP</span>
            </div>
          )}
        </div>

        {/* Visual Atmospheric Hero Practice Banner */}
        <section
          className="anim-enter relative overflow-hidden rounded-[26px] border p-4 shadow-sm"
          style={{ borderColor: "var(--ob-border)" }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/app-hero-study.jpg"
            alt=""
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover object-right"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(102deg, rgba(8,16,34,0.95) 38%, rgba(8,16,34,0.68) 74%, rgba(8,16,34,0.22) 100%)",
            }}
          />

          <div className="relative z-10 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-white backdrop-blur-md">
                {insights ? insights.tier : "Smart Exam Prep"}
              </span>
              <span className="inline-flex items-center rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-amber-200 backdrop-blur-md">
                {readinessPct}% Mastery
              </span>
            </div>

            <div className="max-w-[76%] space-y-1">
              <h2 className="text-lg font-extrabold leading-snug text-white">
                Timed Practice &amp; Revision
              </h2>
              <p className="text-xs text-white/75">
                {insights
                  ? `${insights.total_quizzes} quizzes completed · Keep your streak alive`
                  : "Pick topic, difficulty & language"}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-0.5">
              <Link
                href="/quiz/new"
                className="tap-btn flex min-h-[44px] items-center justify-center rounded-full px-3 text-xs font-extrabold shadow-sm"
                style={{ backgroundColor: "#FFFFFF", color: "#121110" }}
              >
                Quick Practice →
              </Link>

              {user && insights && insights.mistake_bank_count > 0 ? (
                <button
                  type="button"
                  onClick={handleFixMistakes}
                  disabled={startingFix}
                  className="tap-btn flex min-h-[44px] items-center justify-center rounded-full border border-white/25 bg-white/10 px-3 text-xs font-bold text-white backdrop-blur-md disabled:opacity-60"
                >
                  {startingFix ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    `Fix ${insights.mistake_bank_count} Weak`
                  )}
                </button>
              ) : (
                <Link
                  href={user?.role === "admin" ? "/admin" : user ? "/leaderboard" : "/login"}
                  className="tap-btn flex min-h-[44px] items-center justify-center rounded-full border border-white/25 bg-white/10 px-3 text-xs font-bold text-white backdrop-blur-md"
                >
                  {user?.role === "admin"
                    ? "Admin Portal"
                    : user
                    ? "Leaderboard"
                    : "Sign In"}
                </Link>
              )}
            </div>
          </div>
        </section>

        {fixMessage && (
          <div
            className="rounded-2xl p-3 text-xs font-semibold"
            style={{
              backgroundColor: "var(--ob-ok-soft)",
              color: "var(--ob-ok)",
            }}
          >
            {fixMessage}
          </div>
        )}

        {/* Resume Draft Quiz */}
        {draftQuiz && (
          <Link
            href={`/quiz/${draftQuiz.quizId}`}
            className="tap-btn anim-enter flex items-center justify-between gap-3 rounded-[20px] p-3.5"
            style={{
              backgroundColor: "var(--ob-card)",
              border: "1px solid var(--ob-border-hi)",
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: "var(--ob-pill)",
                  color: "var(--ob-pill-fg)",
                }}
              >
                <Play className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold">Resume unfinished quiz</p>
                <p
                  className="truncate text-[11px] tabular-nums"
                  style={{ color: "var(--ob-muted)" }}
                >
                  {draftQuiz.topic} · {draftQuiz.answered}/{draftQuiz.total} answered
                </p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--ob-muted)" }} />
          </Link>
        )}

        {/* 2-Column Visual App Feature Tiles: Audio Podcast + My Private Notes */}
        <section className="anim-enter d-1 grid grid-cols-2 gap-3">
          <Link
            href="/notes"
            className="tap-btn overflow-hidden rounded-[22px] text-left"
            style={{
              backgroundColor: "var(--ob-card)",
              border: "1px solid var(--ob-border)",
            }}
          >
            <div className="relative h-24 w-full overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/app-audio-podcast.jpg"
                alt="AI Audio Podcast"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
              <span className="absolute left-2.5 top-2 inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/45 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-md">
                <Headphones className="h-3 w-3" />
                Audio
              </span>
              <span className="absolute bottom-2 right-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#121110] shadow-sm">
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
              </span>
            </div>
            <div className="p-3">
              <div className="truncate text-[13px] font-bold">PDF Podcast</div>
              <div className="mt-0.5 truncate text-[11px]" style={{ color: "var(--ob-muted)" }}>
                Listen to syllabus
              </div>
            </div>
          </Link>

          {user ? (
            <button
              type="button"
              onClick={() => setShowPrivateDrawer((v) => !v)}
              className="tap-btn overflow-hidden rounded-[22px] text-left"
              style={{
                backgroundColor: "var(--ob-card)",
                border: showPrivateDrawer
                  ? "1.5px solid var(--ob-border-hi)"
                  : "1px solid var(--ob-border)",
              }}
            >
              <div className="relative h-24 w-full overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/app-subj-notes.jpg"
                  alt="My Private Notes"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
                <span className="absolute left-2.5 top-2 inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/45 px-2 py-0.5 text-[10px] font-bold text-emerald-300 backdrop-blur-md">
                  <Lock className="h-2.5 w-2.5" />
                  {privateSubjects.length > 0
                    ? `${privateSubjects.length} Saved`
                    : "1 Free PDF"}
                </span>
                <span className="absolute bottom-2 right-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#121110] shadow-sm">
                  {showPrivateDrawer ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </span>
              </div>
              <div className="p-3">
                <div className="truncate text-[13px] font-bold">Private Notes</div>
                <div className="mt-0.5 truncate text-[11px]" style={{ color: "var(--ob-muted)" }}>
                  {showPrivateDrawer ? "Tap to hide uploader" : "Upload & quiz PDF"}
                </div>
              </div>
            </button>
          ) : (
            <Link
              href="/login"
              className="tap-btn overflow-hidden rounded-[22px] text-left"
              style={{
                backgroundColor: "var(--ob-card)",
                border: "1px solid var(--ob-border)",
              }}
            >
              <div className="relative h-24 w-full overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/app-subj-notes.jpg"
                  alt="My Private Notes"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
                <span className="absolute left-2.5 top-2 inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/45 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-md">
                  <Lock className="h-2.5 w-2.5" />
                  1 Free PDF
                </span>
              </div>
              <div className="p-3">
                <div className="truncate text-[13px] font-bold">Private Notes</div>
                <div className="mt-0.5 truncate text-[11px]" style={{ color: "var(--ob-muted)" }}>
                  Sign in to upload PDF
                </div>
              </div>
            </Link>
          )}
        </section>

        {/* Expandable Private Notes Upload & Manager */}
        {user && showPrivateDrawer && (
          <div className="anim-enter">
            <StudentPrivateNotesCard
              variant="mobile"
              onUploaded={() => void loadData(true)}
            />
          </div>
        )}

        {/* Private Subjects Row (when user has uploaded private notes) */}
        {user && privateSubjects.length > 0 && (
          <section className="anim-enter d-1 space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <h2
                className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider"
                style={{ color: "var(--ob-muted)" }}
              >
                <Lock className="h-3.5 w-3.5" style={{ color: "var(--ob-ok)" }} />
                My Private Notes
              </h2>
              <Link
                href="/notes"
                className="text-xs font-bold"
                style={{ color: "var(--ob-text)" }}
              >
                Manage →
              </Link>
            </div>
            <div className="no-scrollbar flex snap-x gap-3 overflow-x-auto pb-1">
              {privateSubjects.map((s) => {
                const subStat = subjectAvgMap[s.name];
                const pct = subStat ? Math.round(subStat.sum / subStat.count) : 0;
                return (
                  <Link
                    key={`priv-${s.name}`}
                    href={`/quiz/new?subject=${encodeURIComponent(s.name)}`}
                    className="tap-btn w-[172px] shrink-0 snap-start overflow-hidden rounded-[20px]"
                    style={{
                      backgroundColor: "var(--ob-card)",
                      border: "1px solid var(--ob-border)",
                    }}
                  >
                    <div className="relative h-16 w-full overflow-hidden">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/images/app-subj-notes.jpg"
                        alt={s.displayName}
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                      <span className="absolute bottom-1.5 right-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-bold text-emerald-300 backdrop-blur-sm">
                        {subStat ? `${pct}%` : "Private"}
                      </span>
                    </div>
                    <div className="p-2.5 space-y-1">
                      <div className="line-clamp-2 min-h-[30px] text-xs font-bold leading-snug">
                        {s.displayName}
                      </div>
                      <div className="text-[11px]" style={{ color: "var(--ob-muted)" }}>
                        {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Featured Subjects 2-Column Visual Grid */}
        <section className="anim-enter d-2 space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h2
              className="text-xs font-bold uppercase tracking-wider"
              style={{ color: "var(--ob-muted)" }}
            >
              Featured Subjects
            </h2>
            {subjectsError ? (
              <button
                type="button"
                onClick={() => void loadData(!!user)}
                className="inline-flex min-h-[36px] items-center gap-1 text-xs font-bold"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            ) : (
              <Link href="/quiz/new" className="text-xs font-bold">
                Browse all →
              </Link>
            )}
          </div>

          {subjectsLoading ? (
            <div className="grid grid-cols-2 gap-3">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-36 animate-pulse rounded-[22px]"
                  style={{ backgroundColor: "var(--ob-soft)" }}
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {publicSubjects.slice(0, 4).map((s, idx) => {
                const subStat = subjectAvgMap[s.name];
                const pct = subStat ? Math.round(subStat.sum / subStat.count) : null;
                const coverSrc = getSubjectImage(s.name, idx);
                return (
                  <Link
                    key={s.name}
                    href={`/quiz/new?subject=${encodeURIComponent(s.name)}`}
                    className="tap-btn overflow-hidden rounded-[22px]"
                    style={{
                      backgroundColor: "var(--ob-card)",
                      border: "1px solid var(--ob-border)",
                    }}
                  >
                    <div className="relative h-24 w-full overflow-hidden">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={coverSrc}
                        alt={s.displayName}
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                      <span className="absolute right-2 top-2 rounded-full border border-white/20 bg-black/50 px-2 py-0.5 text-[10px] font-bold tabular-nums text-white backdrop-blur-md">
                        {pct !== null ? `${pct}%` : "Syllabus"}
                      </span>
                    </div>
                    <div className="p-3 space-y-2">
                      <div className="line-clamp-2 min-h-[34px] text-[13px] font-bold leading-snug">
                        {s.displayName}
                      </div>
                      <div className="space-y-1">
                        <div className="text-[11px]" style={{ color: "var(--ob-muted)" }}>
                          {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                        </div>
                        <div
                          className="h-1 w-full overflow-hidden rounded-full"
                          style={{ backgroundColor: "var(--ob-soft)" }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${pct !== null ? Math.max(10, pct) : 25}%`,
                              backgroundColor:
                                pct !== null ? "var(--ob-ok)" : "var(--ob-muted)",
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent Practice Card */}
        <section
          className="anim-enter d-3 rounded-[22px] p-4 space-y-2.5"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <div className="flex items-center justify-between">
            <h2
              className="text-xs font-bold uppercase tracking-wider"
              style={{ color: "var(--ob-muted)" }}
            >
              Recent Practice
            </h2>
            <Link
              href="/leaderboard"
              className="text-xs font-bold"
              style={{ color: "var(--ob-ok)" }}
            >
              {unlockedBadgeCount}/11 Badges →
            </Link>
          </div>

          {!user ? (
            <div className="flex items-center justify-between gap-3 pt-1">
              <p className="text-xs" style={{ color: "var(--ob-muted)" }}>
                Sign in to save your streak, XP, and score history.
              </p>
              <Link
                href="/login"
                className="tap-btn inline-flex min-h-[40px] shrink-0 items-center rounded-full px-4 text-xs font-extrabold"
                style={{
                  backgroundColor: "var(--ob-pill)",
                  color: "var(--ob-pill-fg)",
                }}
              >
                Log in
              </Link>
            </div>
          ) : historyLoading ? (
            <div
              className="h-16 animate-pulse rounded-xl"
              style={{ backgroundColor: "var(--ob-soft)" }}
            />
          ) : recent.length === 0 ? (
            <p className="py-1 text-xs" style={{ color: "var(--ob-muted)" }}>
              No attempts yet. Start a Practice Quiz above to track scores here.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: "var(--ob-border)" }}>
              {recent.slice(0, 3).map((item) => {
                const pct = Math.round(item.score_percentage);
                const good = pct >= 70;
                return (
                  <Link
                    key={item.quiz_session_id}
                    href={`/quiz/${item.quiz_session_id}/results`}
                    className="flex items-center justify-between gap-2 py-2.5 text-xs first:pt-1 last:pb-0"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="truncate font-semibold">{item.topic}</div>
                      <div style={{ color: "var(--ob-muted)" }}>
                        {item.correct_count}/{item.total_questions} Qs · {item.difficulty}
                      </div>
                    </div>
                    <span
                      className="shrink-0 rounded-full px-2.5 py-1 font-bold tabular-nums"
                      style={
                        good
                          ? {
                              backgroundColor: "var(--ob-ok-soft)",
                              color: "var(--ob-ok)",
                            }
                          : {
                              backgroundColor: "var(--ob-soft)",
                              color: "var(--ob-text)",
                            }
                      }
                    >
                      {pct}%
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Interactive 4-Step New-User Guide Overlay */}
      {currentGuide && (
        <div
          className="fixed inset-x-0 bottom-[66px] top-0 z-20 mx-auto flex max-w-md flex-col justify-end"
          style={{ background: "rgba(14, 18, 17, 0.42)" }}
        >
          <div
            className="coach-in mx-3 mb-2 space-y-3 rounded-[26px] p-4 shadow-2xl"
            style={{
              backgroundColor: "var(--s8-surface)",
              border: "1.5px solid var(--s8-sage)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="rounded-full px-2.5 py-0.5 text-xs font-bold"
                style={{
                  backgroundColor: "var(--s8-sage-soft)",
                  color: "var(--s8-sage)",
                  border: "1px solid var(--s8-sage-border)",
                }}
              >
                {currentGuide.badge}
              </span>
              <button
                type="button"
                onClick={dismissGuide}
                className="min-h-[32px] px-2 text-xs font-semibold"
                style={{ color: "var(--s8-muted)" }}
              >
                Skip
              </button>
            </div>

            <div className="flex items-start gap-3">
              <div
                className="pop-in flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-xl"
                style={{
                  backgroundColor: "var(--s8-sage-soft)",
                  border: "1px solid var(--s8-sage-border)",
                }}
              >
                {currentGuide.icon}
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-extrabold leading-snug">
                  {currentGuide.title}
                </h3>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: "var(--s8-muted)" }}
                >
                  {currentGuide.desc}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5">
                {GUIDE_STEPS.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    aria-label={`Guide step ${idx + 1}`}
                    onClick={() => setGuideStep(idx)}
                    className="h-2 rounded-full transition-all"
                    style={{
                      width: idx === guideStep ? "18px" : "8px",
                      backgroundColor:
                        idx === guideStep
                          ? "var(--s8-sage)"
                          : "var(--s8-border)",
                    }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                {guideStep > 0 && (
                  <button
                    type="button"
                    onClick={() => setGuideStep((s) => s - 1)}
                    className="min-h-[36px] rounded-xl px-3 text-xs font-semibold"
                    style={{
                      backgroundColor: "var(--s8-elevated)",
                      border: "1px solid var(--s8-border)",
                    }}
                  >
                    Back
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (guideStep < GUIDE_STEPS.length - 1) {
                      setGuideStep((s) => s + 1);
                    } else {
                      dismissGuide();
                    }
                  }}
                  className="tap-btn min-h-[36px] rounded-xl px-4 text-xs font-bold"
                  style={{
                    backgroundColor: "var(--s8-primary)",
                    color: "var(--s8-primary-fg)",
                  }}
                >
                  {guideStep === GUIDE_STEPS.length - 1
                    ? "Start Learning! 🚀"
                    : "Next →"}
                </button>
              </div>
            </div>
          </div>

          <div className="pointer-events-none relative mx-3 h-7">
            <div
              className="hand-bounce absolute top-0 text-xl transition-all duration-300"
              style={{
                left: currentGuide.pointerLeft,
                transform: "translateX(-50%)",
              }}
            >
              👇
            </div>
          </div>
        </div>
      )}

      <MobileBottomNav spotlightHref={currentGuide?.href} />
    </div>
  );
}

export function MobileHomeGate() {
  const isMobile = useIsMobile();
  if (!isMobile) return null;
  return (
    <MobileFrame>
      <MobileHomeView />
    </MobileFrame>
  );
}
