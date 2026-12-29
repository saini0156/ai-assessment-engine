"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckCircle2, Loader2, Sparkles, Wrench } from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession } from "@/lib/session";
import { fetchInsightsWithFallback } from "@/lib/insightsFallback";
import { startFixMistakesQuiz } from "@/lib/fixMistakes";
import { StudentPrivateNotesCard } from "@/components/notes/StudentPrivateNotesCard";
import type { QuizInsightsResponse } from "@/types";

export function DesktopStudentInsights() {
  const router = useRouter();
  const [loggedIn, setLoggedIn] = useState(false);
  const [insights, setInsights] = useState<QuizInsightsResponse | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [startingFix, setStartingFix] = useState(false);
  const [fixMessage, setFixMessage] = useState<string | null>(null);

  useEffect(() => {
    apiClient.warmCoreCache();
    if (!getSession()?.access_token) return;
    setLoggedIn(true);
    setInsightsLoading(true);
    let cancelled = false;
    fetchInsightsWithFallback()
      .then((res) => {
        if (!cancelled) setInsights(res);
      })
      .catch(() => {
        /* non-blocking */
      })
      .finally(() => {
        if (!cancelled) setInsightsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!loggedIn) return null;

  const accuracy = insights ? Math.round(insights.overall_accuracy_pct * 10) / 10 : 0;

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

  return (
    <section
      aria-label="Your learning progress"
      className="mx-auto w-full max-w-full space-y-4 pt-2"
    >
      {/* Top Stats Strip / Skeleton */}
      {insightsLoading && !insights ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-5 py-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-9 w-28 animate-pulse rounded-xl bg-stone-200/70 dark:bg-slate-800" />
            ))}
          </div>
          <div className="h-5 w-40 animate-pulse rounded-full bg-stone-200/70 dark:bg-slate-800" />
        </div>
      ) : (
        insights && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[#E1E5DF] bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900"
          style={{ boxShadow: "var(--card-shadow)" }}
        >
          <div className="flex flex-wrap items-center gap-3 sm:gap-5">
            <div className="flex items-center gap-2 rounded-xl bg-amber-50 px-3.5 py-2 text-sm font-bold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
              <span aria-hidden="true">🔥</span>
              <span className="tabular-nums">{insights.current_streak_days} Day Streak</span>
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-[#EDF1EE] px-3.5 py-2 text-sm font-bold text-[#2F3E46] dark:bg-indigo-500/15 dark:text-indigo-200">
              <span aria-hidden="true">⭐</span>
              <span className="tabular-nums">{insights.total_xp} XP</span>
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-[#52796F]/15 px-3.5 py-2 text-sm font-bold text-[#2F3E46] dark:bg-emerald-500/15 dark:text-emerald-200">
              <span aria-hidden="true">🏅</span>
              <span>{insights.tier}</span>
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-[#EDF1EE] px-3.5 py-2 text-sm font-bold text-[#1A2320] dark:bg-slate-800 dark:text-white">
              <span className="tabular-nums">{accuracy}% Accuracy</span>
            </div>
          </div>

          <Link
            href="/history"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#52796F] transition hover:text-[#1A2320] dark:text-slate-200 dark:hover:text-white"
          >
            <span>Topic Mastery &amp; History</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      ))}

      <div
        className={
          insights && insights.mistake_bank_count > 0
            ? "grid items-start gap-4 lg:grid-cols-2"
            : undefined
        }
      >
        {/* 1-Click Fix My Mistakes Highlight Card */}
        {insights && insights.mistake_bank_count > 0 && (
          <div
            className="flex flex-col justify-between gap-4 rounded-3xl border border-[#E1E5DF] bg-gradient-to-r from-amber-50 via-orange-50/60 to-white p-5 dark:border-amber-500/30 dark:from-amber-950/60 dark:via-slate-900 dark:to-slate-900 sm:flex-row sm:items-center sm:px-6"
            style={{ boxShadow: "var(--card-shadow)" }}
          >
            <div className="flex items-start gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white shadow-sm">
                <Wrench className="h-5 w-5" />
              </span>
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  Instant 0-AI revision
                </div>
                <p className="mt-1 text-base font-extrabold text-[#1A2320] dark:text-white">
                  You have {insights.mistake_bank_count}{" "}
                  {insights.mistake_bank_count === 1 ? "mistake" : "mistakes"} to fix — Revise now (3 mins)!
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleFixMistakes}
              disabled={startingFix}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-full bg-[#2F3E46] px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 disabled:opacity-60"
            >
              {startingFix ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Starting...
                </>
              ) : (
                <>
                  Fix My Mistakes
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        )}

        <div id="private-notes">
          <StudentPrivateNotesCard variant="desktop" />
        </div>
      </div>

      {fixMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{fixMessage}</span>
        </div>
      )}
    </section>
  );
}
