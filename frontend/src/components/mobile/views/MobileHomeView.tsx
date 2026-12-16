"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  ChevronRight,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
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

const subjectSymbol = (name: string) => {
  const n = name.toLowerCase();
  if (/astro|panchang|planet|horosc|vedic/.test(n)) return "🪐";
  if (/predict|kp|cusp|naksh/.test(n)) return "🧭";
  if (/phys|electro|optic|chem|scien/.test(n)) return "⚛️";
  if (/math|calc|alg|stat/.test(n)) return "📐";
  if (/comput|code|data|soft/.test(n)) return "💻";
  return "📘";
};

function StudyHeroArt() {
  return (
    <svg className="float-art shrink-0" width="88" height="78" viewBox="0 0 110 96" fill="none">
      <circle cx="55" cy="48" r="40" fill="var(--s8-sage-soft)" />
      <circle
        className="orbit-spin"
        cx="55"
        cy="48"
        r="34"
        stroke="var(--s8-sage)"
        strokeWidth="1.2"
        strokeDasharray="4 5"
        strokeOpacity="0.55"
      />
      <path
        d="M27 56c0-4 3-7 7-7h18v24H34c-4 0-7 2-7 5V56z"
        fill="var(--s8-surface)"
        stroke="var(--s8-sage)"
        strokeWidth="2"
      />
      <path
        d="M83 56c0-4-3-7-7-7H58v24h18c4 0 7 2 7 5V56z"
        fill="var(--s8-surface)"
        stroke="var(--s8-sage)"
        strokeWidth="2"
      />
      <path
        d="M55 15l3.5 9.5L68 28l-9.5 3.5L55 41l-3.5-9.5L42 28l9.5-3.5z"
        fill="var(--s8-primary)"
      />
      <circle cx="84" cy="24" r="3" fill="var(--s8-ok)" />
      <circle cx="24" cy="30" r="2.5" fill="var(--s8-sage)" />
    </svg>
  );
}

function NotesHighlightArt() {
  return (
    <svg className="shrink-0" width="52" height="52" viewBox="0 0 64 64" fill="none">
      <circle cx="32" cy="32" r="28" fill="var(--s8-surface)" stroke="var(--s8-sage)" strokeWidth="1.6" />
      <g className="orbit-spin">
        <circle
          cx="32"
          cy="32"
          r="20"
          stroke="var(--s8-sage)"
          strokeOpacity="0.35"
          strokeWidth="1.4"
          strokeDasharray="6 4"
        />
        <circle cx="48" cy="19" r="2.5" fill="var(--s8-sage)" />
      </g>
      <circle cx="32" cy="32" r="8" fill="var(--s8-primary)" />
      <path d="M30 28.5l6 3.5-6 3.5v-7z" fill="var(--s8-primary-fg)" />
    </svg>
  );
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
      return;
    }

    setHistoryLoading(true);
    const historyTask = apiClient
      .getMyQuizHistory()
      .then(async (itemsRaw) => {
        const list = Array.isArray(itemsRaw) ? itemsRaw : [];
        setHistory(list);
        const ins = await fetchInsightsWithFallback(list).catch(() => null);
        if (ins) setInsights(ins);
      })
      .catch(() => {
        setHistory([]);
      })
      .finally(() => {
        setHistoryLoading(false);
      });

    await Promise.all([subjectsTask, historyTask]);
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
      <div className="flex flex-1 items-center justify-center">
        <Loader2
          className="h-7 w-7 animate-spin"
          style={{ color: "var(--s8-sage)" }}
        />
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
        streakDays={user && insights ? insights.current_streak_days : undefined}
        totalXp={user && insights ? insights.total_xp : undefined}
        isAdmin={user?.role === "admin"}
        onOpenGuide={() => {
          setGuideStep(0);
          setGuideOpen(true);
        }}
      />

      <div className="flex-1 space-y-4 p-4 pb-6">
        {/* Theme 08 Illustrated Hero Card */}
        <div
          className="anim-enter rounded-[24px] p-4 space-y-3.5"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <span
                className="pulse-ring inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--s8-sage-soft)",
                  color: "var(--s8-sage)",
                  border: "1px solid var(--s8-sage-border)",
                }}
              >
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: "var(--s8-ok)" }}
                />
                {insights ? `${readinessPct}% Accuracy` : "Daily Goal Ready"}
              </span>
              <h1 className="text-base font-extrabold leading-snug tracking-tight">
                {user ? `Ready to level up, ${firstName}?` : "Master any syllabus fast"}
              </h1>
              <p className="text-xs leading-relaxed" style={{ color: "var(--s8-muted)" }}>
                {insights
                  ? `${insights.tier} · ${insights.total_quizzes} quizzes completed`
                  : "Timed quizzes, private PDF notes & AI tutor help."}
              </p>
            </div>
            <StudyHeroArt />
          </div>

          {/* Progress Bar */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs font-semibold">
              <span style={{ color: "var(--s8-muted)" }}>Exam Readiness</span>
              <span style={{ color: "var(--s8-sage)" }}>
                {insights ? `${readinessPct}% overall` : "30s / question"}
              </span>
            </div>
            <div
              className="h-2 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: "var(--s8-elevated)" }}
            >
              <div
                className="h-full rounded-full transition-all duration-700"
                style={{
                  width: `${readinessPct}%`,
                  backgroundColor: "var(--s8-sage)",
                }}
              />
            </div>
          </div>

          {/* Hero Dual Action Buttons */}
          <div className="grid grid-cols-2 gap-2.5">
            <Link
              href="/quiz/new"
              className="tap-btn flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl px-3 text-xs font-bold"
              style={{
                backgroundColor: "var(--s8-primary)",
                color: "var(--s8-primary-fg)",
              }}
            >
              Practice Quiz →
            </Link>

            {user && insights && insights.mistake_bank_count > 0 ? (
              <button
                type="button"
                onClick={handleFixMistakes}
                disabled={startingFix}
                className="tap-btn flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl px-3 text-xs font-semibold disabled:opacity-60"
                style={{
                  backgroundColor: "var(--s8-sage-soft)",
                  color: "var(--s8-sage)",
                  border: "1px solid var(--s8-sage-border)",
                }}
              >
                {startingFix ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  `Fix ${insights.mistake_bank_count} Weak`
                )}
              </button>
            ) : user?.role === "admin" ? (
              <Link
                href="/admin"
                className="tap-btn flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl px-3 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--s8-sage-soft)",
                  color: "var(--s8-sage)",
                  border: "1px solid var(--s8-sage-border)",
                }}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Admin Portal
              </Link>
            ) : (
              <Link
                href={user ? "/leaderboard" : "/login"}
                className="tap-btn flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl px-3 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--s8-sage-soft)",
                  color: "var(--s8-sage)",
                  border: "1px solid var(--s8-sage-border)",
                }}
              >
                {user ? "Leaderboard" : "Sign In"}
              </Link>
            )}
          </div>
        </div>

        {fixMessage && (
          <div
            className="rounded-2xl p-3 text-xs font-semibold"
            style={{
              backgroundColor: "var(--s8-ok-soft)",
              color: "var(--s8-ok)",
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
              backgroundColor: "var(--s8-surface)",
              border: "1px solid var(--s8-sage-border)",
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: "var(--s8-primary)",
                  color: "var(--s8-primary-fg)",
                }}
              >
                <Play className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold">Resume unfinished quiz</p>
                <p
                  className="truncate text-[11px] tabular-nums"
                  style={{ color: "var(--s8-muted)" }}
                >
                  {draftQuiz.topic} · {draftQuiz.answered}/{draftQuiz.total} answered
                </p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--s8-sage)" }} />
          </Link>
        )}

        {/* Student Private Notes Upload Card */}
        {user && (
          <StudentPrivateNotesCard
            variant="mobile"
            onUploaded={() => void loadData(true)}
          />
        )}

        {/* Private Subjects Row (if user has uploaded private notes) */}
        {user && privateSubjects.length > 0 && (
          <div className="anim-enter d-1 space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <h2
                className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider"
                style={{ color: "var(--s8-muted)" }}
              >
                <Lock className="h-3.5 w-3.5" style={{ color: "var(--s8-sage)" }} />
                My Private Notes
              </h2>
              <Link
                href="/notes"
                className="text-xs font-semibold"
                style={{ color: "var(--s8-sage)" }}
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
                    className="tap-btn w-[192px] shrink-0 snap-start space-y-2.5 rounded-[22px] p-3.5"
                    style={{
                      backgroundColor: "var(--s8-surface)",
                      border: "1px solid var(--s8-sage-border)",
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-sm"
                        style={{
                          backgroundColor: "var(--s8-sage-soft)",
                          color: "var(--s8-sage)",
                        }}
                      >
                        🔒
                      </span>
                      <span
                        className="rounded-lg px-2 py-0.5 text-xs font-bold"
                        style={{
                          backgroundColor: "var(--s8-sage-soft)",
                          color: "var(--s8-sage)",
                        }}
                      >
                        {subStat ? `${pct}%` : "Private"}
                      </span>
                    </div>
                    <div className="line-clamp-2 min-h-[34px] text-xs font-bold leading-snug">
                      {s.displayName}
                    </div>
                    <div className="space-y-1">
                      <div className="text-xs" style={{ color: "var(--s8-muted)" }}>
                        {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                      </div>
                      <div
                        className="h-1.5 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: "var(--s8-elevated)" }}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${subStat ? Math.max(8, pct) : 45}%`,
                            backgroundColor: "var(--s8-sage)",
                          }}
                        />
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        {/* Your Subjects Horizontal Snap Carousel */}
        <section className="anim-enter d-1 space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h2
              className="text-xs font-bold uppercase tracking-wider"
              style={{ color: "var(--s8-muted)" }}
            >
              Your Subjects
            </h2>
            {subjectsError ? (
              <button
                type="button"
                onClick={() => void loadData(!!user)}
                className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold"
                style={{ color: "var(--s8-sage)" }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            ) : subjects.length > 0 ? (
              <Link
                href="/quiz/new"
                className="text-xs font-semibold"
                style={{ color: "var(--s8-sage)" }}
              >
                All topics →
              </Link>
            ) : null}
          </div>

          {subjectsLoading ? (
            <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-32 w-[192px] shrink-0 animate-pulse rounded-[22px]"
                  style={{ backgroundColor: "var(--s8-elevated)" }}
                />
              ))}
            </div>
          ) : publicSubjects.length > 0 ? (
            <div className="no-scrollbar flex snap-x gap-3 overflow-x-auto pb-1">
              {publicSubjects.map((s) => {
                const subStat = subjectAvgMap[s.name];
                const pct = subStat ? Math.round(subStat.sum / subStat.count) : null;
                return (
                  <Link
                    key={s.name}
                    href={`/quiz/new?subject=${encodeURIComponent(s.name)}`}
                    className="tap-btn w-[192px] shrink-0 snap-start space-y-2.5 rounded-[22px] p-3.5"
                    style={{
                      backgroundColor: "var(--s8-surface)",
                      border: "1px solid var(--s8-border)",
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-sm"
                        style={{
                          backgroundColor: "var(--s8-elevated)",
                          border: "1px solid var(--s8-border)",
                        }}
                      >
                        {subjectSymbol(s.name)}
                      </span>
                      <span
                        className="rounded-lg px-2 py-0.5 text-xs font-bold tabular-nums"
                        style={{
                          backgroundColor: "var(--s8-sage-soft)",
                          color: "var(--s8-sage)",
                          border: "1px solid var(--s8-sage-border)",
                        }}
                      >
                        {pct !== null ? `${pct}%` : `${s.topics.length}T`}
                      </span>
                    </div>

                    <div className="line-clamp-2 min-h-[34px] text-xs font-bold leading-snug">
                      {s.displayName}
                    </div>

                    <div className="space-y-1">
                      <div className="text-xs" style={{ color: "var(--s8-muted)" }}>
                        {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                      </div>
                      <div
                        className="h-1.5 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: "var(--s8-elevated)" }}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${pct !== null ? Math.max(8, pct) : 35}%`,
                            backgroundColor: "var(--s8-sage)",
                          }}
                        />
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <div
              className="rounded-[20px] p-4 text-xs"
              style={{
                backgroundColor: "var(--s8-surface)",
                border: "1px solid var(--s8-border)",
                color: "var(--s8-muted)",
              }}
            >
              {subjectsError ||
                (subjects.length > 0
                  ? "All your subjects appear under My Private Notes above."
                  : "No subjects available yet.")}
            </div>
          )}
        </section>

        {/* Highlighted Audio Podcast Card (matching Theme 08 Vinyl Strip) */}
        <Link
          href="/notes"
          className="anim-enter d-2 tap-btn flex w-full items-center gap-3 rounded-[24px] p-3.5"
          style={{
            backgroundColor: "var(--s8-sage-soft)",
            color: "var(--s8-sage)",
            border: "1px solid var(--s8-sage-border)",
          }}
        >
          <NotesHighlightArt />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-xs font-bold">🎧 PDF Notes → Audio Podcast</div>
            <p className="truncate text-xs opacity-85" style={{ color: "var(--s8-text)" }}>
              Listen to AI summaries or generate quick quizzes
            </p>
          </div>
          <span className="shrink-0 text-sm font-bold">→</span>
        </Link>

        {/* Recent Practice Card */}
        <section
          className="anim-enter d-3 rounded-[22px] p-4 space-y-2.5"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
          }}
        >
          <div className="flex items-center justify-between">
            <h2
              className="text-xs font-bold uppercase tracking-wider"
              style={{ color: "var(--s8-muted)" }}
            >
              Recent Practice
            </h2>
            <Link
              href="/leaderboard"
              className="text-xs font-semibold"
              style={{ color: "var(--s8-sage)" }}
            >
              {unlockedBadgeCount}/11 Badges →
            </Link>
          </div>

          {!user ? (
            <div className="flex items-center justify-between gap-3 pt-1">
              <p className="text-xs" style={{ color: "var(--s8-muted)" }}>
                Sign in to save your streak, XP, and score history.
              </p>
              <Link
                href="/login"
                className="tap-btn inline-flex min-h-[40px] shrink-0 items-center rounded-xl px-4 text-xs font-bold"
                style={{
                  backgroundColor: "var(--s8-primary)",
                  color: "var(--s8-primary-fg)",
                }}
              >
                Log in
              </Link>
            </div>
          ) : historyLoading ? (
            <div
              className="h-16 animate-pulse rounded-xl"
              style={{ backgroundColor: "var(--s8-elevated)" }}
            />
          ) : recent.length === 0 ? (
            <p className="py-1 text-xs" style={{ color: "var(--s8-muted)" }}>
              No attempts yet. Start a Practice Quiz above to track scores here.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: "var(--s8-border)" }}>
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
                      <div style={{ color: "var(--s8-muted)" }}>
                        {item.correct_count}/{item.total_questions} Qs · {item.difficulty}
                      </div>
                    </div>
                    <span
                      className="shrink-0 rounded-xl px-2.5 py-1 font-bold tabular-nums"
                      style={
                        good
                          ? {
                              backgroundColor: "var(--s8-ok-soft)",
                              color: "var(--s8-ok)",
                            }
                          : {
                              backgroundColor: "var(--s8-sage-soft)",
                              color: "var(--s8-sage)",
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
