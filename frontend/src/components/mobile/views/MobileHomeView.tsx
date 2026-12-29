"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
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
  MySubscriptionResponse,
  QuizGenerateResponse,
  QuizInsightsResponse,
  UploadQuotaResponse,
} from "@/types";
import { MobileBottomNav } from "@/components/mobile/MobileShell";
import { MobileFrame, useIsMobile } from "@/components/mobile/ResponsiveView";
import { StudentPrivateNotesCard } from "@/components/notes/StudentPrivateNotesCard";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

const GUIDE_SEEN_KEY = "kp_s8_guide_seen";

const GUIDE_STEPS = [
  {
    href: "/",
    badge: "Step 1 of 4 · Home",
    icon: "🎯",
    title: "Start a Quick Practice",
    desc: "Check your stacked credits, launch a quiz from the Study Hub, or resume your latest topic.",
    pointerLeft: "10%",
  },
  {
    href: "/quiz/new",
    badge: "Step 2 of 4 · Smart Quiz",
    icon: "✨",
    title: "Timed MCQs + AI Tutor",
    desc: "Tap the raised Quiz button anytime for timed MCQs in English, Hindi, or Hinglish.",
    pointerLeft: "50%",
  },
  {
    href: "/notes",
    badge: "Step 3 of 4 · Study Notes",
    icon: "🎧",
    title: "PDF Notes → AI Audio Podcast",
    desc: "Upload digital, scanned, or handwritten PDFs (up to 10 MB) and listen step-by-step.",
    pointerLeft: "30%",
  },
  {
    href: "/leaderboard",
    badge: "Step 4 of 4 · Stats",
    icon: "📊",
    title: "Track Mastery & Fix Mistakes",
    desc: "Review your topic bar breakdown, unlock 11 learner badges, and climb rankings.",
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

function DuotoneTileIcon({
  svgPath,
  colorClass,
}: {
  svgPath: string;
  colorClass: string;
}) {
  return (
    <div
      className={`flex h-12 w-12 items-center justify-center rounded-2xl ring-1 ring-black/5 dark:ring-white/10 ${colorClass}`}
    >
      <svg
        width="21"
        height="21"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="8.5" fill="currentColor" fillOpacity="0.14" stroke="none" />
        <path d={svgPath} />
      </svg>
    </div>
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
  const [mySub, setMySub] = useState<MySubscriptionResponse | null>(null);
  const [uploadQuota, setUploadQuota] = useState<UploadQuotaResponse | null>(null);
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
      setMySub(null);
      setUploadQuota(null);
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

    const subTask = apiClient
      .getMySubscription()
      .then((s) => setMySub(s))
      .catch(() => null);

    const quotaTask = apiClient
      .getUploadQuota()
      .then((q) => setUploadQuota(q))
      .catch(() => null);

    const [, , insRes] = await Promise.all([
      subjectsTask,
      historyTask,
      insightsTask,
      subTask,
      quotaTask,
    ]);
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
        <div
          className="h-44 rounded-b-[28px] p-5"
          style={{ background: "var(--hdr-grad)" }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="h-10 w-10 animate-pulse rounded-full bg-white/20" />
              <div className="space-y-1.5">
                <div className="h-3 w-24 animate-pulse rounded-full bg-white/25" />
                <div className="h-3 w-16 animate-pulse rounded-full bg-white/20" />
              </div>
            </div>
            <div className="h-9 w-9 animate-pulse rounded-full bg-white/20" />
          </div>
        </div>
        <div className="-mt-8 px-4">
          <div
            className="h-28 animate-pulse rounded-2xl"
            style={{ backgroundColor: "var(--surface)", boxShadow: "var(--card-shadow)" }}
          />
        </div>
        <div className="space-y-4 p-4">
          <div
            className="h-40 animate-pulse rounded-3xl"
            style={{ backgroundColor: "var(--surface)" }}
          />
          <div
            className="h-28 animate-pulse rounded-3xl"
            style={{ backgroundColor: "var(--surface)" }}
          />
        </div>
        <MobileBottomNav />
      </div>
    );
  }

  const displayName = user?.name?.trim() || "Guest Learner";
  const streakDays = insights?.current_streak_days ?? 0;
  const readinessPct = insights
    ? Math.min(100, Math.max(0, Math.round(insights.overall_accuracy_pct * 10) / 10))
    : stats
      ? stats.avg
      : 0;
  const pdfsRemaining =
    mySub?.pdfs_remaining ??
    uploadQuota?.pdfs_remaining ??
    (uploadQuota?.can_upload_free ? 1 : 0);
  const podcastsRemaining = mySub?.podcasts_remaining ?? (user ? 1 : 1);
  const mistakeCount = insights?.mistake_bank_count ?? 0;
  const featuredSubject = publicSubjects[0];
  const currentGuide = guideOpen ? GUIDE_STEPS[guideStep] : null;

  return (
    <div className="relative flex flex-1 flex-col">
      {/* Theme 08 Curved Hero Header */}
      <div
        className="rounded-b-[28px] px-5 pb-12 pt-3 text-white"
        style={{ background: "var(--hdr-grad)" }}
      >
        <div className="flex items-center justify-between gap-2 pb-3">
          <BrandLogo size="sm" tone="light" />

          <div className="flex shrink-0 items-center gap-1.5">
            {user?.role === "admin" && (
              <Link
                href="/admin"
                className="tap-btn inline-flex min-h-[36px] items-center gap-1 rounded-full bg-white/15 px-3 text-[11px] font-bold text-white backdrop-blur-sm"
              >
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2.1} />
                Admin
              </Link>
            )}
            <button
              type="button"
              onClick={() => {
                setGuideStep(0);
                setGuideOpen(true);
              }}
              aria-label="Open app guide"
              title="App Guide"
              className="tap-btn flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-xs font-extrabold text-white backdrop-blur-sm"
            >
              ?
            </button>
            <ThemeToggle variant="hero" />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <Link
            href={user ? "/profile" : "/login"}
            className="tap-btn flex min-w-0 items-center gap-2.5"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={user?.avatar_url || "/images/kp-avatar-student.jpg"}
              alt={displayName}
              className="h-10 w-10 shrink-0 rounded-full border-2 border-white/35 object-cover shadow-sm"
            />
            <div className="min-w-0">
              <div className="truncate text-xs font-medium opacity-85">{displayName}</div>
              <div className="truncate text-xs font-bold tabular-nums">
                {user ? `${streakDays}-Day Streak · ${insights?.total_xp ?? 0} XP` : "Sign in to sync"}
              </div>
            </div>
          </Link>

          <div className="shrink-0 text-right">
            <div className="text-[10px] font-medium opacity-80">Mastery &amp; Quota</div>
            <div className="text-base font-extrabold tracking-tight tabular-nums">
              {user ? `${readinessPct}%` : "Ready"} · {pdfsRemaining} {pdfsRemaining === 1 ? "PDF" : "PDFs"}
            </div>
          </div>
        </div>
      </div>

      {/* Overlapping Floating -mt-8 Stacked Credits + Quick Actions Card */}
      <div className="-mt-8 px-4">
        <div
          className="anim-enter space-y-3 rounded-2xl p-3.5"
          style={{
            backgroundColor: "var(--surface)",
            border: "1px solid var(--border)",
            boxShadow: "var(--card-shadow)",
          }}
        >
          {/* Stacked Credits Summary Strip + Buy Pack + */}
          <div
            className="flex items-center justify-between gap-2 pb-2.5"
            style={{ borderBottom: "1px solid var(--border)" }}
          >
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--muted)" }}>
                {mySub?.is_pro ? mySub.plan_name || "Active Study Pack" : "Stacked Credits"}
              </div>
              <div className="truncate text-xs font-bold tabular-nums">
                {pdfsRemaining} {pdfsRemaining === 1 ? "PDF upload" : "PDFs"} · {podcastsRemaining}{" "}
                {podcastsRemaining === 1 ? "Podcast" : "Podcasts"} left
              </div>
            </div>
            <Link
              href="/plans"
              className="tap-btn inline-flex min-h-[36px] shrink-0 items-center rounded-full px-3 text-xs font-extrabold"
              style={{
                backgroundColor: "var(--accent-soft)",
                color: "var(--accent)",
              }}
            >
              Buy Pack +
            </Link>
          </div>

          {/* 4 Quick Actions */}
          <div className="grid grid-cols-4 gap-2 text-center">
            <Link href="/quiz/new" className="tap-btn flex flex-col items-center gap-1 py-0.5">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-full"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </div>
              <span className="text-xs font-semibold">New Quiz</span>
            </Link>

            {user && mistakeCount > 0 ? (
              <button
                type="button"
                onClick={handleFixMistakes}
                disabled={startingFix}
                className="tap-btn flex flex-col items-center gap-1 py-0.5 disabled:opacity-60"
              >
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-full"
                  style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
                >
                  {startingFix ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  )}
                </div>
                <span className="text-xs font-semibold">Fix {mistakeCount}</span>
              </button>
            ) : (
              <Link href="/leaderboard" className="tap-btn flex flex-col items-center gap-1 py-0.5">
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-full"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </div>
                <span className="text-xs font-semibold">Insights</span>
              </Link>
            )}

            {user ? (
              <button
                type="button"
                onClick={() => setShowPrivateDrawer((v) => !v)}
                className="tap-btn flex flex-col items-center gap-1 py-0.5"
              >
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-full"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
                  </svg>
                </div>
                <span className="text-xs font-semibold">Upload</span>
              </button>
            ) : (
              <Link href="/notes" className="tap-btn flex flex-col items-center gap-1 py-0.5">
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-full"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
                  </svg>
                </div>
                <span className="text-xs font-semibold">Upload</span>
              </Link>
            )}

            <Link href="/notes" className="tap-btn flex flex-col items-center gap-1 py-0.5">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-full"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
                </svg>
              </div>
              <span className="text-xs font-semibold">Podcast</span>
            </Link>
          </div>
        </div>
      </div>

      <div className="flex-1 space-y-5 px-4 pb-6 pt-5">
        {fixMessage && (
          <div
            className="rounded-2xl p-3 text-xs font-semibold"
            style={{
              backgroundColor: "var(--ok-soft)",
              color: "var(--ok)",
            }}
          >
            {fixMessage}
          </div>
        )}

        {/* Resume Draft Quiz */}
        {draftQuiz && (
          <Link
            href={`/quiz/${draftQuiz.quizId}`}
            className="tap-btn anim-enter flex items-center justify-between gap-3 rounded-2xl p-3.5"
            style={{
              backgroundColor: "var(--surface)",
              border: "1px solid var(--ob-border-hi)",
              boxShadow: "var(--card-shadow)",
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: "var(--primary)",
                  color: "var(--primary-fg)",
                }}
              >
                <Play className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold">Resume unfinished quiz</p>
                <p className="truncate text-[11px] tabular-nums" style={{ color: "var(--muted)" }}>
                  {draftQuiz.topic} · {draftQuiz.answered}/{draftQuiz.total} answered
                </p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--muted)" }} />
          </Link>
        )}

        {/* Expandable Private Notes Upload & Manager */}
        {user && showPrivateDrawer && (
          <div className="anim-enter">
            <StudentPrivateNotesCard
              variant="mobile"
              onUploaded={() => void loadData(true)}
            />
          </div>
        )}

        {/* Study Hub 4x2 Icon Grid */}
        <section className="anim-enter d-1 space-y-2.5">
          <div className="px-1 text-sm font-bold">Study Hub</div>
          <div
            className="grid grid-cols-4 gap-x-2 gap-y-4 rounded-3xl p-4"
            style={{
              backgroundColor: "var(--surface)",
              border: "1px solid var(--border)",
              boxShadow: "var(--card-shadow)",
            }}
          >
            <Link href="/quiz/new" className="tap-btn flex flex-col items-center gap-1.5">
              <DuotoneTileIcon
                colorClass="bg-[#EDF1EE] text-[#2F3E46] dark:bg-[#1C1917] dark:text-[#4ADE80]"
                svgPath="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"
              />
              <span className="text-center text-[11px] font-medium leading-tight" style={{ color: "var(--muted)" }}>
                Subjects
              </span>
            </Link>

            <Link href="/quiz/new" className="tap-btn flex flex-col items-center gap-1.5">
              <DuotoneTileIcon
                colorClass="bg-[#E6F0EE] text-[#2F5D50] dark:bg-[#1C1917] dark:text-[#FFFFFF]"
                svgPath="M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"
              />
              <span className="text-center text-[11px] font-medium leading-tight" style={{ color: "var(--muted)" }}>
                New Quiz
              </span>
            </Link>

            <Link href="/notes" className="tap-btn flex flex-col items-center gap-1.5">
              <DuotoneTileIcon
                colorClass="bg-[#52796F]/15 text-[#52796F] dark:bg-[#4ADE80]/15 dark:text-[#4ADE80]"
                svgPath="M3 18v-6a9 9 0 0 1 18 0v6"
              />
              <span className="text-center text-[11px] font-medium leading-tight" style={{ color: "var(--muted)" }}>
                AI Podcast
              </span>
            </Link>

            {user && mistakeCount > 0 ? (
              <button
                type="button"
                onClick={handleFixMistakes}
                disabled={startingFix}
                className="tap-btn flex flex-col items-center gap-1.5"
              >
                <DuotoneTileIcon
                  colorClass="bg-[#D97706]/12 text-[#D97706] dark:bg-[#FBBF24]/15 dark:text-[#FBBF24]"
                  svgPath="M12 9v4M12 17h.01"
                />
                <span className="text-center text-[11px] font-medium leading-tight" style={{ color: "var(--muted)" }}>
                  Fix Mistakes
                </span>
              </button>
            ) : (
              <Link href="/history" className="tap-btn flex flex-col items-center gap-1.5">
                <DuotoneTileIcon
                  colorClass="bg-[#D97706]/12 text-[#D97706] dark:bg-[#FBBF24]/15 dark:text-[#FBBF24]"
                  svgPath="M12 9v4M12 17h.01"
                />
                <span className="text-center text-[11px] font-medium leading-tight" style={{ color: "var(--muted)" }}>
                  Fix Mistakes
                </span>
              </Link>
            )}

            <Link href="/notes" className="tap-btn flex flex-col items-center gap-1.5">
              <DuotoneTileIcon
                colorClass="bg-[#EBF2EE] text-[#3F6258] dark:bg-[#1C1917] dark:text-[#93C5FD]"
                svgPath="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
              />
              <span className="text-center text-[11px] font-medium leading-tight" style={{ color: "var(--muted)" }}>
                My Notes
              </span>
            </Link>

            <Link href="/leaderboard" className="tap-btn flex flex-col items-center gap-1.5">
              <DuotoneTileIcon
                colorClass="bg-[#16A34A]/12 text-[#16A34A] dark:bg-[#4ADE80]/15 dark:text-[#4ADE80]"
                svgPath="M18 20V10M12 20V4M6 20v-6"
              />
              <span className="text-center text-[11px] font-medium leading-tight" style={{ color: "var(--muted)" }}>
                Leaderboard
              </span>
            </Link>

            <Link href="/quiz/new?scope=full" className="tap-btn flex flex-col items-center gap-1.5">
              <DuotoneTileIcon
                colorClass="bg-[#EFEFEA] text-[#5C6B64] dark:bg-[#1C1917] dark:text-[#D6D3D1]"
                svgPath="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"
              />
              <span className="text-center text-[11px] font-medium leading-tight" style={{ color: "var(--muted)" }}>
                Full Syllabus
              </span>
            </Link>

            <Link href="/plans" className="tap-btn flex flex-col items-center gap-1.5">
              <DuotoneTileIcon
                colorClass="bg-[#EDF1EE] text-[#2F3E46] dark:bg-[#1C1917] dark:text-[#FBBF24]"
                svgPath="M20 12V8H6a2 2 0 0 1-2-2c0-1.1.9-2 2-2h12v4"
              />
              <span className="text-center text-[11px] font-medium leading-tight" style={{ color: "var(--muted)" }}>
                Study Packs
              </span>
            </Link>
          </div>
        </section>

        {/* Compact Refer & Earn Strip */}
        <Link
          href="/referrals"
          className="tap-btn anim-enter d-1 flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
          style={{
            backgroundColor: "var(--ok-soft)",
            border: "1px solid var(--border)",
          }}
        >
          <div className="min-w-0">
            <div className="text-xs font-extrabold" style={{ color: "var(--ok)" }}>
              Refer Friends &amp; Earn ₹50 Cash or 20% Off
            </div>
            <div className="truncate text-[11px]" style={{ color: "var(--muted)" }}>
              Share invite link · Instant UPI / Bank wallet payouts
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--ok)" }} />
        </Link>

        {/* Featured AI Audio Podcast Banner */}
        <section className="anim-enter d-2 space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-sm font-bold">Featured &amp; Resume</span>
            <Link href="/notes" className="text-xs font-semibold" style={{ color: "var(--accent)" }}>
              See more
            </Link>
          </div>

          <Link
            href="/notes"
            className="tap-btn relative block overflow-hidden rounded-3xl p-4 text-white"
            style={{
              background: "var(--hdr-grad)",
              boxShadow: "var(--card-shadow)",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/kp-podcast-cover.jpg"
              alt="AI Audio Podcast"
              className="absolute inset-0 h-full w-full object-cover opacity-55"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(90deg, rgba(24,35,32,0.94) 48%, rgba(24,35,32,0.35) 100%)",
              }}
            />
            <div className="relative z-10">
              <div className="text-xs font-semibold opacity-85">AI AUDIO PODCAST • STUDIO MP3</div>
              <div className="mt-0.5 max-w-[82%] text-base font-extrabold leading-snug">
                {featuredSubject
                  ? `${featuredSubject.displayName} — Concept Walkthrough`
                  : "PDF Notes → 2-Host Audio Explanations"}
              </div>
              <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-bold backdrop-blur-sm">
                Listen with Riya &amp; Aarav →
              </div>
            </div>
          </Link>
        </section>

        {/* Private Subjects Carousel (when user has uploaded private notes) */}
        {user && privateSubjects.length > 0 && (
          <section className="anim-enter d-2 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2
                className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider"
                style={{ color: "var(--muted)" }}
              >
                <Lock className="h-3.5 w-3.5" style={{ color: "var(--ok)" }} />
                My Private Notes
              </h2>
              <Link href="/notes" className="text-xs font-bold" style={{ color: "var(--accent)" }}>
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
                    className="tap-btn w-[172px] shrink-0 snap-start overflow-hidden rounded-2xl"
                    style={{
                      backgroundColor: "var(--surface)",
                      border: "1px solid var(--border)",
                      boxShadow: "var(--card-shadow)",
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
                    <div className="space-y-1 p-2.5">
                      <div className="line-clamp-2 min-h-[30px] text-xs font-bold leading-snug">
                        {s.displayName}
                      </div>
                      <div className="text-[11px]" style={{ color: "var(--muted)" }}>
                        {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Featured Subjects 2-Column Grid */}
        <section className="anim-enter d-2 space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2
              className="text-xs font-bold uppercase tracking-wider"
              style={{ color: "var(--muted)" }}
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
              <Link href="/quiz/new" className="text-xs font-bold" style={{ color: "var(--accent)" }}>
                Browse all →
              </Link>
            )}
          </div>

          {subjectsLoading ? (
            <div className="grid grid-cols-2 gap-3">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-36 animate-pulse rounded-3xl"
                  style={{ backgroundColor: "var(--elevated)" }}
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
                    className="tap-btn overflow-hidden rounded-3xl"
                    style={{
                      backgroundColor: "var(--surface)",
                      border: "1px solid var(--border)",
                      boxShadow: "var(--card-shadow)",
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
                    <div className="space-y-2 p-3">
                      <div className="line-clamp-2 min-h-[34px] text-[13px] font-bold leading-snug">
                        {s.displayName}
                      </div>
                      <div className="space-y-1">
                        <div className="text-[11px]" style={{ color: "var(--muted)" }}>
                          {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                        </div>
                        <div
                          className="h-1 w-full overflow-hidden rounded-full"
                          style={{ backgroundColor: "var(--elevated)" }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${pct !== null ? Math.max(10, pct) : 25}%`,
                              backgroundColor: pct !== null ? "var(--ok)" : "var(--muted)",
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
          className="anim-enter d-3 space-y-2.5 rounded-3xl p-4"
          style={{
            backgroundColor: "var(--surface)",
            border: "1px solid var(--border)",
            boxShadow: "var(--card-shadow)",
          }}
        >
          <div className="flex items-center justify-between">
            <h2
              className="text-xs font-bold uppercase tracking-wider"
              style={{ color: "var(--muted)" }}
            >
              Recent Practice
            </h2>
            <Link
              href="/leaderboard?tab=badges"
              className="text-xs font-bold"
              style={{ color: "var(--ok)" }}
            >
              {unlockedBadgeCount}/11 Badges →
            </Link>
          </div>

          {!user ? (
            <div className="flex items-center justify-between gap-3 pt-1">
              <p className="text-xs" style={{ color: "var(--muted)" }}>
                Sign in to save your streak, XP, and score history.
              </p>
              <Link
                href="/login"
                className="tap-btn inline-flex min-h-[40px] shrink-0 items-center rounded-full px-4 text-xs font-extrabold"
                style={{
                  backgroundColor: "var(--primary)",
                  color: "var(--primary-fg)",
                }}
              >
                Log in
              </Link>
            </div>
          ) : historyLoading ? (
            <div
              className="h-16 animate-pulse rounded-xl"
              style={{ backgroundColor: "var(--elevated)" }}
            />
          ) : recent.length === 0 ? (
            <p className="py-1 text-xs" style={{ color: "var(--muted)" }}>
              No attempts yet. Start a Practice Quiz above to track scores here.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: "var(--border)" }}>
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
                      <div style={{ color: "var(--muted)" }}>
                        {item.correct_count}/{item.total_questions} Qs · {item.difficulty}
                      </div>
                    </div>
                    <span
                      className="shrink-0 rounded-full px-2.5 py-1 font-bold tabular-nums"
                      style={
                        good
                          ? { backgroundColor: "var(--ok-soft)", color: "var(--ok)" }
                          : { backgroundColor: "var(--elevated)", color: "var(--ink)" }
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
          className="fixed inset-x-0 bottom-[68px] top-0 z-30 mx-auto flex max-w-md flex-col justify-end"
          style={{ background: "rgba(14, 18, 17, 0.42)" }}
        >
          <div
            className="coach-in mx-3 mb-2 space-y-3 rounded-3xl p-4 shadow-2xl"
            style={{
              backgroundColor: "var(--surface)",
              border: "1.5px solid var(--accent)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="rounded-full px-2.5 py-0.5 text-xs font-bold"
                style={{
                  backgroundColor: "var(--accent-soft)",
                  color: "var(--accent)",
                }}
              >
                {currentGuide.badge}
              </span>
              <button
                type="button"
                onClick={dismissGuide}
                className="min-h-[32px] px-2 text-xs font-semibold"
                style={{ color: "var(--muted)" }}
              >
                Skip
              </button>
            </div>

            <div className="flex items-start gap-3">
              <div
                className="pop-in flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-xl"
                style={{ backgroundColor: "var(--accent-soft)" }}
              >
                {currentGuide.icon}
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-extrabold leading-snug">{currentGuide.title}</h3>
                <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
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
                      backgroundColor: idx === guideStep ? "var(--accent)" : "var(--border)",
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
                      backgroundColor: "var(--elevated)",
                      border: "1px solid var(--border)",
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
                    backgroundColor: "var(--primary)",
                    color: "var(--primary-fg)",
                  }}
                >
                  {guideStep === GUIDE_STEPS.length - 1 ? "Start Learning! 🚀" : "Next →"}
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
