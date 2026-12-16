"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Loader2,
  Sparkles,
  XCircle,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { getResultLocally } from "@/lib/resultsCache";
import { MathText } from "@/components/ui/MathText";
import { CelebrationConfetti } from "@/components/ui/CelebrationConfetti";
import { ShareScoreButton } from "@/components/quiz/ShareScoreButton";
import {
  MobileBottomNav,
  MobileTopBar,
} from "@/components/mobile/MobileShell";
import { MobileTutorSheet } from "@/components/mobile/MobileTutorSheet";
import type { QuestionReview, QuizSubmitResponse, TopicBreakdownItem } from "@/types";

const RING_RADIUS = 50;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const formatElapsed = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};

export function MobileQuizResultsView({ quizId }: { quizId: string }) {
  const router = useRouter();

  const [results, setResults] = useState<QuizSubmitResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [quizLanguage, setQuizLanguage] = useState<string | undefined>(undefined);
  const [quizSubject, setQuizSubject] = useState<string | undefined>(undefined);
  const [quizTopic, setQuizTopic] = useState<string | undefined>(undefined);
  const [filter, setFilter] = useState<"all" | "missed">("all");
  const [showReviews, setShowReviews] = useState(false);
  const [tutorTarget, setTutorTarget] = useState<QuestionReview | null>(null);

  useEffect(() => {
    let cancelled = false;

    const rawElapsed = sessionStorage.getItem(`quiz_elapsed_${quizId}`);
    if (rawElapsed && !Number.isNaN(Number(rawElapsed))) {
      setElapsed(Number(rawElapsed));
    }

    const rawQuiz = sessionStorage.getItem(`quiz_${quizId}`);
    if (rawQuiz) {
      try {
        const parsed = JSON.parse(rawQuiz);
        if (typeof parsed?.language === "string" && parsed.language.trim()) {
          setQuizLanguage(parsed.language.trim());
        }
        if (typeof parsed?.subject === "string" && parsed.subject.trim()) {
          setQuizSubject(parsed.subject.trim());
        }
        if (typeof parsed?.topic === "string" && parsed.topic.trim()) {
          setQuizTopic(parsed.topic.trim());
        }
      } catch {
        /* ignore */
      }
    }

    const cachedSession = sessionStorage.getItem(`results_${quizId}`);
    if (cachedSession) {
      try {
        setResults(JSON.parse(cachedSession));
        setLoading(false);
        return;
      } catch {
        /* fallback below */
      }
    }

    const cachedLocal = getResultLocally(quizId);
    if (cachedLocal) {
      setResults(cachedLocal);
      setLoading(false);
      return;
    }

    apiClient
      .getQuizResult(quizId)
      .then((res) => {
        if (!cancelled) {
          setResults(res);
          sessionStorage.setItem(`results_${quizId}`, JSON.stringify(res));
        }
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || "Results not found");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [quizId]);

  const jumpToQuestion = (questionId: string) => {
    setFilter("all");
    setShowReviews(true);
    setTimeout(() => {
      document
        .getElementById(`result-q-${questionId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  };

  if (loading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-slate-700" />
        <p className="text-xs">Loading results...</p>
      </div>
    );
  }

  if (!results || error) {
    return (
      <div className="flex flex-1 flex-col">
        <MobileTopBar title="Results" backHref="/" />
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <p className="text-base font-semibold text-slate-900">No results found</p>
          <p className="mt-1 text-xs text-slate-500">
            {error || "Could not locate this quiz attempt."}
          </p>
          <Link
            href="/quiz/new"
            className="mt-5 rounded-xl bg-slate-700 px-6 py-2.5 text-sm font-semibold text-white"
          >
            Take a quiz
          </Link>
        </div>
        <MobileBottomNav />
      </div>
    );
  }

  const pct = results.score_percentage;
  const missed = results.total_questions - results.correct_count;
  const earnedXp = Math.max(10, results.correct_count * 10);
  const visibleReviews = results.reviews
    .map((rev, idx) => ({ rev, idx }))
    .filter(({ rev }) => (filter === "missed" ? !rev.is_correct : true));

  return (
    <div className="flex flex-1 flex-col">
      <CelebrationConfetti active={pct >= 80} />
      <MobileTopBar title="Results" backHref="/" />

      <div className="flex-1 space-y-4 p-4 pb-6">
        {/* Theme 08 Celebration Hero Card */}
        <div
          className="anim-enter rounded-[24px] p-4 space-y-4"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <span
                className="inline-block rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums"
                style={{
                  backgroundColor: "var(--s8-ok-soft)",
                  color: "var(--s8-ok)",
                }}
              >
                +{earnedXp} XP Earned
              </span>
              <h1 className="text-base font-extrabold">
                {pct >= 80
                  ? `Awesome Job, ${Math.round(pct)}%!`
                  : pct >= 50
                    ? `Solid Effort, ${Math.round(pct)}%`
                    : `Keep Going, ${Math.round(pct)}%`}
              </h1>
              <p className="text-xs" style={{ color: "var(--s8-muted)" }}>
                {results.correct_count} of {results.total_questions} answered correctly
              </p>
            </div>

            <svg className="pop-in shrink-0" width="84" height="76" viewBox="0 0 96 86" fill="none">
              <circle cx="48" cy="43" r="36" fill="var(--s8-ok-soft)" />
              <circle cx="20" cy="22" r="3" fill="var(--s8-warn)" />
              <circle cx="78" cy="20" r="3" fill="var(--s8-sage)" />
              <path d="M74 56l4 2-2 4" stroke="var(--s8-ok)" strokeWidth="2" strokeLinecap="round" />
              <path d="M18 54l3-4 4 2" stroke="var(--s8-sage)" strokeWidth="2" strokeLinecap="round" />
              <path d="M34 24h28v15c0 8-6 14-14 14s-14-6-14-14V24z" fill="var(--s8-primary)" />
              <path d="M34 28h-6c-2 0-3 2-3 4 0 5 4 9 9 9M62 28h6c2 0 3 2 3 4 0 5-4 9-9 9" stroke="var(--s8-sage)" strokeWidth="2.5" strokeLinecap="round" />
              <path d="M48 53v10M39 63h18" stroke="var(--s8-primary)" strokeWidth="3" strokeLinecap="round" />
              <path d="M48 31l2 4 4.5.7-3.2 3.1.8 4.4L48 41l-4.1 2.2.8-4.4-3.2-3.1 4.5-.7z" fill="var(--s8-primary-fg)" />
            </svg>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div
              className="rounded-2xl p-2.5"
              style={{ backgroundColor: "var(--s8-ok-soft)", color: "var(--s8-ok)" }}
            >
              <div className="text-sm font-extrabold tabular-nums">
                {results.correct_count}
              </div>
              Correct
            </div>
            <div
              className="rounded-2xl p-2.5"
              style={{
                backgroundColor: "var(--s8-elevated)",
                border: "1px solid var(--s8-border)",
              }}
            >
              <div className="text-sm font-extrabold tabular-nums">{missed}</div>
              Wrong
            </div>
            <div
              className="rounded-2xl p-2.5"
              style={{
                backgroundColor: "var(--s8-elevated)",
                border: "1px solid var(--s8-border)",
              }}
            >
              <div className="text-sm font-extrabold tabular-nums">
                {elapsed !== null ? formatElapsed(elapsed) : `${results.total_questions}Q`}
              </div>
              {elapsed !== null ? "Time" : "Total"}
            </div>
          </div>

          {pct >= 80 && (
            <div
              className="shimmer-wrap flex items-center justify-between gap-2 rounded-2xl p-3.5 text-xs"
              style={{
                backgroundColor: "var(--s8-sage-soft)",
                color: "var(--s8-sage)",
                border: "1px solid var(--s8-sage-border)",
              }}
            >
              <div>
                <b>🎉 Badge Unlocked: Perfectionist</b>
                <div className="opacity-85">High accuracy in timed practice</div>
              </div>
              <span className="text-lg">💯</span>
            </div>
          )}

          {/* Interactive Question Bars */}
          <div>
            <div className="flex h-10 items-end justify-center gap-1.5 px-1">
              {results.reviews.map((r, i) => (
                <button
                  key={r.question_id}
                  type="button"
                  onClick={() => jumpToQuestion(r.question_id)}
                  aria-label={`Jump to question ${i + 1}`}
                  className="flex flex-1 flex-col items-center gap-1"
                >
                  <span
                    style={{
                      height: r.is_correct ? "100%" : "45%",
                      backgroundColor: r.is_correct ? "var(--s8-ok)" : "var(--s8-danger)",
                    }}
                    className="w-full max-w-[14px] rounded-t"
                  />
                  <span className="text-[9px] tabular-nums" style={{ color: "var(--s8-muted)" }}>
                    {i + 1}
                  </span>
                </button>
              ))}
            </div>
            <p className="mt-1 text-center text-[10px]" style={{ color: "var(--s8-muted)" }}>
              Tap any bar to jump to that question review
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setShowReviews((s) => !s)}
              className="tap-btn min-h-[44px] rounded-2xl text-xs font-bold"
              style={{
                backgroundColor: "var(--s8-sage-soft)",
                color: "var(--s8-sage)",
                border: "1px solid var(--s8-sage-border)",
              }}
            >
              {showReviews ? "Hide Review" : "AI Tutor Review"}
            </button>
            <button
              type="button"
              onClick={() => router.push("/quiz/new")}
              className="tap-btn min-h-[44px] rounded-2xl text-xs font-bold"
              style={{
                backgroundColor: "var(--s8-primary)",
                color: "var(--s8-primary-fg)",
              }}
            >
              Practice Again
            </button>
          </div>
        </div>

      {/* Per-Topic Score Breakdown (Full Syllabus exams) */}
      {results.topic_breakdown && results.topic_breakdown.length > 0 && (
        <div className="rounded-2xl border border-slate-900/[0.08] bg-white p-4">
          <p className="mb-2 flex items-center gap-1.5 font-semibold text-slate-700">
            <BookOpen className="h-3.5 w-3.5" strokeWidth={1.6} />
            Topic Breakdown
          </p>
          <div className="space-y-2">
            {results.topic_breakdown.map((item: TopicBreakdownItem, idx: number) => {
              const itemScore = item.score_percentage;
              const itemTone =
                itemScore >= 70
                  ? { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200", bar: "bg-emerald-500" }
                  : itemScore >= 40
                  ? { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200", bar: "bg-amber-500" }
                  : { bg: "bg-rose-50", text: "text-rose-700", border: "border-rose-200", bar: "bg-rose-500" };
              return (
                <div
                  key={`${item.topic}-${idx}`}
                  className={`rounded-xl border p-3 ${itemTone.bg} ${itemTone.border}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900 truncate pr-2">
                      {item.topic}
                    </span>
                    <span className={`text-sm font-bold ${itemTone.text}`}>
                      {itemScore}%
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                    <span>
                      {item.correct_count}/{item.total_questions} correct
                    </span>
                    <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${itemTone.bar}`}
                        style={{ width: `${itemScore}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

        <div className="relative overflow-hidden rounded-2xl border border-slate-900/[0.08] bg-white p-4 pl-5 text-xs leading-relaxed text-slate-700">
          <span
            aria-hidden="true"
            className="absolute inset-y-3 left-0 w-1 rounded-r-full bg-slate-700"
          />
          <p className="mb-1 flex items-center gap-1.5 font-semibold text-slate-700">
            <Sparkles className="h-3.5 w-3.5" strokeWidth={1.6} />
            Evaluation summary
          </p>
          <MathText text={results.ai_feedback} />
        </div>

        <ShareScoreButton
          subject={quizSubject}
          topic={quizTopic}
          correctCount={results.correct_count}
          totalQuestions={results.total_questions}
          scorePercentage={pct}
          variant="mobile"
        />

        {showReviews && (
          <div className="space-y-3 pt-2">
            <div className="inline-flex rounded-xl border border-slate-900/[0.08] bg-white p-1 text-xs font-medium">
              {(["all", "missed"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`rounded-lg px-4 py-1.5 tabular-nums transition-colors ${
                    filter === f
                      ? "bg-slate-700 font-semibold text-white"
                      : "text-slate-600"
                  }`}
                >
                  {f === "all"
                    ? `All (${results.total_questions})`
                    : `Missed (${missed})`}
                </button>
              ))}
            </div>

            {visibleReviews.map(({ rev, idx }) => (
              <article
                id={`result-q-${rev.question_id}`}
                key={rev.question_id}
                className="space-y-2.5 rounded-2xl border border-slate-900/[0.08] bg-white p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium tabular-nums text-slate-500">
                    Question {idx + 1}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {rev.is_correct ? (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" strokeWidth={1.6} /> Correct
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">
                        <XCircle className="h-3 w-3" strokeWidth={1.6} /> Missed
                      </span>
                    )}
                    {rev.topic && (
                      <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 border border-slate-200">
                        {rev.topic}
                      </span>
                    )}
                  </div>
                </div>

                <h3 className="text-sm font-semibold text-slate-900">
                  <MathText text={rev.question} />
                </h3>

                {!rev.is_correct && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    <span className="font-semibold">Your choice: </span>
                    {rev.selected_option ? `Option ${rev.selected_option}` : "Skipped"}
                    {rev.selected_option_text && (
                      <span> — <MathText text={rev.selected_option_text} /></span>
                    )}
                  </div>
                )}

                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  <span className="font-semibold">Correct: Option {rev.correct_option}</span>
                  {rev.correct_option_text && (
                    <span> — <MathText text={rev.correct_option_text} /></span>
                  )}
                </div>

                <div className="rounded-xl bg-[#f7f8fa] px-3 py-2.5 text-xs leading-relaxed text-slate-700">
                  <span className="font-semibold text-slate-900">Explanation: </span>
                  <MathText text={rev.explanation} />
                </div>

                {!rev.is_correct && (
                  <button
                    type="button"
                    onClick={() => setTutorTarget(rev)}
                    className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-700 text-xs font-semibold text-white"
                  >
                    <Sparkles className="h-3.5 w-3.5" strokeWidth={1.6} />
                    Explain my mistake
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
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
          initialLanguage={quizLanguage}
        />
      )}

      <MobileBottomNav />
    </div>
  );
}
