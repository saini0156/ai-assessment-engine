"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  Clock,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  User,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import type {
  AdminUserHistoryItem,
  AuthUser,
  QuizGenerateResponse,
} from "@/types";
import {
  MindMarkLogo,
  MobileBottomNav,
} from "@/components/mobile/MobileShell";
import { MobileFrame, useIsMobile } from "@/components/mobile/ResponsiveView";

const ONBOARDED_KEY = "mm_mobile_onboarded";

const SHOWCASE_CARDS = [
  {
    title: "AI tutor explanations",
    desc: "Simple breakdowns, memory tips, and real-world analogies when you miss a question.",
    img: "/images/highlight-tutor.webp",
    tag: "Mistake review",
    icon: Sparkles,
  },
  {
    title: "Syllabus-grounded distractors",
    desc: "Plausible wrong choices written from your course material rather than filler.",
    img: "/images/highlight-distractors.webp",
    tag: "Adaptive",
    icon: Target,
  },
  {
    title: "Role-verified uploads",
    desc: "Admin-protected PDF uploads keep shared subjects and history separated.",
    img: "/images/highlight-security.webp",
    tag: "Account safe",
    icon: ShieldCheck,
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
      if (!quizId || sessionStorage.getItem(`results_${quizId}`)) continue;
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

function ScoreRing({ pct }: { pct: number }) {
  const r = 20;
  const c = 2 * Math.PI * r;
  const stroke =
    pct >= 70
      ? "stroke-emerald-600"
      : pct >= 40
        ? "stroke-amber-500"
        : "stroke-rose-500";

  return (
    <div className="relative mx-auto h-12 w-12">
      <svg viewBox="0 0 48 48" className="h-full w-full -rotate-90">
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          strokeWidth="4"
          className="stroke-slate-200"
        />
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.min(100, Math.max(0, pct)) / 100)}
          className={stroke}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold tabular-nums text-slate-900">
        {Math.round(pct)}%
      </span>
    </div>
  );
}

export function MobileHomeView() {
  const [ready, setReady] = useState(false);
  const [onboarded, setOnboarded] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [subjects, setSubjects] = useState<SubjectEntry[]>([]);
  const [subjectsLoading, setSubjectsLoading] = useState(true);
  const [subjectsError, setSubjectsError] = useState<string | null>(null);
  const [history, setHistory] = useState<AdminUserHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [draftQuiz, setDraftQuiz] = useState<InProgressDraft | null>(null);

  const loadData = useCallback(async (loggedIn: boolean) => {
    setSubjectsLoading(true);
    setSubjectsError(null);
    try {
      const raw = await apiClient.getSubjects();
      setSubjects(normalizeSubjects(raw));
    } catch (err: any) {
      setSubjectsError(err?.message || "Could not load subjects");
    } finally {
      setSubjectsLoading(false);
    }

    if (loggedIn) {
      setHistoryLoading(true);
      try {
        const items = await apiClient.getMyQuizHistory();
        setHistory(Array.isArray(items) ? items : []);
      } catch {
        setHistory([]);
      } finally {
        setHistoryLoading(false);
      }
    } else {
      setHistory([]);
    }
  }, []);

  useEffect(() => {
    const session = getSession();
    const seenSplash =
      session !== null || sessionStorage.getItem(ONBOARDED_KEY) === "1";

    setUser(session?.user ?? null);
    setOnboarded(seenSplash);
    setDraftQuiz(findDraftQuiz());
    setReady(true);

    if (seenSplash) {
      loadData(!!session?.access_token);
    }
  }, [loadData]);

  const startFromSplash = () => {
    sessionStorage.setItem(ONBOARDED_KEY, "1");
    setOnboarded(true);
    loadData(!!getSession()?.access_token);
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

  if (!ready) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-700 border-t-transparent" />
      </div>
    );
  }

  /* ---------------- Splash / Onboarding ---------------- */
  if (!onboarded) {
    const onboardingSteps = [
      {
        icon: BookOpen,
        title: "1. Pick syllabus & level",
        desc: "Choose any subject, topic, difficulty, and Notes, Hybrid, or AI questions.",
      },
      {
        icon: Clock,
        title: "2. Practice with a timer",
        desc: "Stay exam-ready with 30s-per-question pacing, palette jump, and review flags.",
      },
      {
        icon: Sparkles,
        title: "3. Learn from QuizBot",
        desc: "Review every mistake with step-by-step explanations, memory tips, and analogies.",
      },
    ];

    return (
      <div className="flex flex-1 flex-col justify-between pb-6">
        {/* Embedded full-bleed top illustration blending into #f7f8fa */}
        <div className="relative h-60 w-full overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/mobile-onboarding.jpg"
            alt="Open geometry study notebook and quiz flashcards"
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-slate-900/20 via-transparent to-[#f7f8fa]"
          />

          <header className="relative z-10 flex items-center justify-between px-4 pt-3.5">
            <span className="rounded-xl border border-white/70 bg-white/85 px-2.5 py-1 shadow-sm backdrop-blur-xl">
              <MindMarkLogo size="sm" tone="dark" />
            </span>
            <Link
              href="/login"
              className="rounded-xl border border-white/70 bg-white/85 px-3.5 py-1.5 text-xs font-semibold text-slate-800 shadow-sm backdrop-blur-xl transition-colors hover:bg-white"
            >
              Log in
            </Link>
          </header>
        </div>

        <div className="-mt-8 relative z-10 flex flex-1 flex-col justify-between gap-4 px-4">
          <div className="space-y-3.5">
            {/* Hero Intro Card */}
            <div className="rounded-2xl border border-white/80 bg-white/85 p-4 shadow-[0_8px_28px_rgba(15,23,42,0.06)] backdrop-blur-xl">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                <Target className="h-3 w-3" strokeWidth={1.75} />
                Syllabus to mastery
              </span>
              <h1 className="mt-2 text-xl font-semibold leading-snug tracking-tight text-slate-900">
                Turn your syllabus into practice quizzes
              </h1>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Generate timed MCQs from uploaded course PDFs and master tricky
                concepts with a step-by-step AI tutor.
              </p>
            </div>

            {/* Structured How-it-works Stack */}
            <div className="rounded-2xl border border-slate-900/[0.08] bg-white p-3.5 shadow-sm">
              <div className="mb-2.5 flex items-center justify-between px-0.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  How MindMark works
                </p>
                <span className="text-[11px] font-medium text-slate-500">
                  30s / question
                </span>
              </div>
              <div className="space-y-2.5">
                {onboardingSteps.map((step) => (
                  <div
                    key={step.title}
                    className="flex items-start gap-3 rounded-xl border border-slate-900/[0.05] bg-[#f7f8fa] p-3"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-700 text-white shadow-sm">
                      <step.icon className="h-4 w-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900">
                        {step.title}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
                        {step.desc}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={startFromSplash}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 active:scale-[0.99]"
            >
              Get started
              <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
            </button>

            <Link
              href="/signup"
              className="flex h-11 items-center justify-center rounded-xl border border-slate-900/10 bg-white/85 text-xs font-semibold text-slate-700 backdrop-blur-md transition-colors hover:bg-white"
            >
              Create a free account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- Mobile Home ---------------- */
  const firstName = user?.name?.trim().split(/\s+/)[0] || "Learner";

  return (
    <>
      <div className="flex-1 pb-4">
        {/* Full-bleed Embedded Top Hero Background */}
        <div className="relative h-44 w-full overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/hero-bg.webp"
            alt="MindMark study workspace"
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-slate-950/65 via-slate-900/45 to-[#f7f8fa]"
          />

          {/* Floating Frosted Glass Header Controls */}
          <header className="relative z-10 flex items-center justify-between gap-3 px-4 pt-3">
            <MindMarkLogo size="sm" tone="light" />

            <div className="flex items-center gap-2">
              {user?.role === "admin" && (
                <Link
                  href="/admin/upload-pdf"
                  className="rounded-xl border border-white/35 bg-white/20 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/30"
                >
                  Teacher
                </Link>
              )}
              <Link
                href={user ? "/history" : "/login"}
                aria-label={user ? "Profile and history" : "Log in"}
                className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-xl border border-white/35 bg-white/20 text-white backdrop-blur-md transition-colors hover:bg-white/30 active:scale-95"
              >
                {user?.avatar_url ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={user.avatar_url}
                    alt={user.name}
                    className="h-full w-full object-cover"
                  />
                ) : user ? (
                  <span className="text-xs font-semibold text-white">
                    {firstName.charAt(0).toUpperCase()}
                  </span>
                ) : (
                  <User className="h-4 w-4" strokeWidth={1.6} />
                )}
              </Link>
            </div>
          </header>

          {/* Embedded Hero Title */}
          <div className="relative z-10 px-4 pt-3.5">
            <span className="inline-block rounded-md border border-white/30 bg-white/20 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
              {user ? `Welcome, ${firstName}` : "MindMark study"}
            </span>
            <h1 className="mt-1 text-lg font-semibold leading-tight tracking-tight text-white drop-shadow-sm">
              Ready for today&apos;s practice
            </h1>
          </div>
        </div>

        {/* Overlapping Frosted Glass Hero Action Card */}
        <div className="relative z-10 -mt-7 space-y-4 px-4">
          <Link
            href="/quiz/new"
            className="block overflow-hidden rounded-2xl border border-white/80 bg-white/80 shadow-[0_10px_30px_rgba(15,23,42,0.08)] backdrop-blur-xl transition-transform active:scale-[0.99]"
          >
            <div className="relative flex items-center justify-between p-4">
              <div className="z-10 space-y-1 pr-3">
                <div className="flex items-center gap-2">
                  <span className="h-3.5 w-1 rounded-full bg-slate-700" />
                  <span className="text-[11px] font-medium text-slate-500">
                    Timed MCQ session
                  </span>
                </div>
                <h2 className="text-base font-semibold text-slate-900">
                  Take a practice quiz
                </h2>
                <p className="text-[11px] text-slate-600">
                  Pick your syllabus topic, level &amp; language
                </p>
              </div>

              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-700 text-white shadow-sm">
                <ArrowRight className="h-5 w-5" strokeWidth={1.75} />
              </span>
            </div>
          </Link>

          {/* Resume Unfinished Quiz */}
          {draftQuiz && (
            <Link
              href={`/quiz/${draftQuiz.quizId}`}
              className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/85 p-3.5 backdrop-blur-md transition-colors hover:bg-slate-50"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-700 text-white">
                  <Play className="h-4 w-4" strokeWidth={1.75} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800">
                    Resume quiz in progress
                  </p>
                  <p className="truncate text-[11px] tabular-nums text-slate-500">
                    {draftQuiz.topic} · {draftQuiz.answered}/{draftQuiz.total} answered
                  </p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" strokeWidth={1.75} />
            </Link>
          )}

          {/* Stats Row */}
          {user && stats ? (
            <div className="grid grid-cols-3 gap-2">
              <Link
                href="/history"
                className="rounded-2xl border border-white/80 bg-white/80 p-3 shadow-sm backdrop-blur-md"
              >
                <p className="text-[11px] text-slate-500">Quizzes</p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">
                  {history.length}
                </p>
              </Link>
              <Link
                href="/history"
                className="rounded-2xl border border-white/80 bg-white/80 p-3 shadow-sm backdrop-blur-md"
              >
                <p className="text-[11px] text-slate-500">Average</p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-slate-700">
                  {stats.avg}%
                </p>
              </Link>
              <Link
                href="/history"
                className="rounded-2xl border border-white/80 bg-white/80 p-3 shadow-sm backdrop-blur-md"
              >
                <p className="text-[11px] text-slate-500">Best score</p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-emerald-700">
                  {stats.best}%
                </p>
              </Link>
            </div>
          ) : !user ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-900/[0.08] bg-white p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Save your progress
                </p>
                <p className="text-[11px] text-slate-500">
                  Log in to keep scores and mistake reviews
                </p>
              </div>
              <Link
                href="/login"
                className="shrink-0 rounded-xl bg-slate-700 px-3.5 py-2 text-xs font-semibold text-white"
              >
                Log in
              </Link>
            </div>
          ) : null}

          {/* Subjects */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Subjects</h2>
              {subjectsError ? (
                <button
                  type="button"
                  onClick={() => loadData(!!user)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
                  Retry
                </button>
              ) : subjects.length > 0 ? (
                <Link
                  href="/quiz/new"
                  className="text-xs font-medium text-slate-700"
                >
                  All topics
                </Link>
              ) : null}
            </div>

            {subjectsLoading ? (
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-20 w-36 shrink-0 animate-pulse rounded-2xl bg-slate-200/70"
                  />
                ))}
              </div>
            ) : subjects.length > 0 ? (
              <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {subjects.map((s) => {
                  const subStat = subjectAvgMap[s.name];
                  const subAvg = subStat
                    ? Math.round(subStat.sum / subStat.count)
                    : null;
                  return (
                    <Link
                      key={s.name}
                      href={`/quiz/new?subject=${encodeURIComponent(s.name)}`}
                      className="relative flex w-40 shrink-0 flex-col justify-between overflow-hidden rounded-2xl border border-slate-900/[0.08] bg-white p-3.5 pl-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:border-slate-700/40 active:scale-[0.99]"
                    >
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-3 left-0 w-1 rounded-r-full bg-slate-700"
                      />
                      <div className="flex items-center justify-between">
                        <BookOpen
                          className="h-4 w-4 text-slate-500"
                          strokeWidth={1.6}
                        />
                        {subAvg !== null && (
                          <span className="text-[11px] font-semibold tabular-nums text-slate-700">
                            {subAvg}% avg
                          </span>
                        )}
                      </div>
                      <div className="mt-2.5">
                        <p className="truncate text-xs font-semibold text-slate-900">
                          {s.displayName}
                        </p>
                        <p className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                          {s.topics.length}{" "}
                          {s.topics.length === 1 ? "topic" : "topics"}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                {subjectsError || "No subjects available yet."}
              </p>
            )}
          </section>

          {/* Recent Quizzes */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Recent quizzes</h2>
              {user && history.length > 0 && (
                <Link
                  href="/history"
                  className="inline-flex items-center gap-0.5 text-xs font-medium text-slate-700"
                >
                  View history
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </Link>
              )}
            </div>

            {!user ? (
              <div className="flex items-center justify-between rounded-2xl border border-slate-900/[0.08] bg-white p-4">
                <div className="flex items-center gap-3">
                  <Clock className="h-4 w-4 shrink-0 text-slate-400" strokeWidth={1.6} />
                  <p className="text-xs text-slate-600">
                    Your recent quiz attempts appear here once signed in
                  </p>
                </div>
              </div>
            ) : historyLoading ? (
              <div className="grid grid-cols-3 gap-2.5">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-28 animate-pulse rounded-2xl bg-slate-200/70"
                  />
                ))}
              </div>
            ) : recent.length === 0 ? (
              <div className="rounded-2xl border border-slate-900/[0.08] bg-white p-4 text-center">
                <p className="text-xs text-slate-500">
                  No attempts yet. Start your first quiz to track scores here.
                </p>
              </div>
            ) : (
              <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {recent.map((item) => (
                  <Link
                    key={item.quiz_session_id}
                    href={`/quiz/${item.quiz_session_id}/results`}
                    className="flex w-28 shrink-0 flex-col items-center rounded-2xl border border-slate-900/[0.08] bg-white p-3 text-center transition-colors hover:border-slate-700/40 active:scale-[0.99]"
                  >
                    <ScoreRing pct={item.score_percentage} />
                    <p className="mt-2 w-full truncate text-xs font-semibold text-slate-900">
                      {item.topic}
                    </p>
                    <p className="mt-0.5 text-[10px] tabular-nums text-slate-500">
                      {item.correct_count}/{item.total_questions} · {item.difficulty}
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* Visual Study Highlights */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Built for exam prep</h2>
            <div className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {SHOWCASE_CARDS.map((card) => (
                <div
                  key={card.title}
                  className="w-56 shrink-0 overflow-hidden rounded-2xl border border-slate-900/[0.08] bg-white"
                >
                  <div className="h-24 w-full bg-slate-100">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={card.img}
                      alt={card.title}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="p-3">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                      <card.icon className="h-3.5 w-3.5" strokeWidth={1.6} />
                      <span>{card.tag}</span>
                    </div>
                    <p className="mt-1 text-xs font-semibold text-slate-900">
                      {card.title}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500">
                      {card.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      <MobileBottomNav />
    </>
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
