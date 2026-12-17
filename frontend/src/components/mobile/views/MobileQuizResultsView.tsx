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
import { startFixMistakesQuiz } from "@/lib/fixMistakes";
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
  const [startingFix, setStartingFix] = useState(false);
  const [showReviews, setShowReviews] = useState(true);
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
      <div className="flex flex-1 flex-col">
        <MobileTopBar title="Results" backHref="/" />
        <div className="flex-1 space-y-4 p-4">
          <div
            className="flex flex-col items-center gap-3 rounded-[26px] p-6"
            style={{ backgroundColor: "var(--ob-card)", border: "1px solid var(--ob-border)" }}
          >
            <div className="h-24 w-24 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="h-5 w-40 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="grid w-full grid-cols-3 gap-2 pt-2">
              <div className="h-14 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
              <div className="h-14 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
              <div className="h-14 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
            </div>
          </div>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-20 animate-pulse rounded-[20px]"
              style={{ backgroundColor: "var(--ob-soft)" }}
            />
          ))}
        </div>
        <MobileBottomNav />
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
  const ringCircumference = 251.3;
  const ringOffset =
    ringCircumference - (Math.min(100, Math.max(0, pct)) / 100) * ringCircumference;
  const visibleReviews = results.reviews
    .map((rev, idx) => ({ rev, idx }))
    .filter(({ rev }) => (filter === "missed" ? !rev.is_correct : true));

  const handleFixMistakes = async () => {
    setStartingFix(true);
    const res = await startFixMistakesQuiz({
      subject: quizSubject,
      topic: quizTopic,
      count: 10,
      language: quizLanguage,
    });
    if (res.ok) {
      router.push(`/quiz/${res.quizSessionId}`);
      return;
    }
    setStartingFix(false);
    setFilter("missed");
    setShowReviews(true);
  };

  return (
    <div className="flex flex-1 flex-col">
      <CelebrationConfetti active={pct >= 80} />

      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <Link
          href="/"
          aria-label="Back to Home"
          className="tap-btn flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold"
          style={{
            backgroundColor: "var(--ob-soft)",
            color: "var(--ob-text)",
          }}
        >
          ←
        </Link>
        <span
          className="rounded-full px-3 py-1 text-xs font-bold tabular-nums"
          style={{
            backgroundColor: "var(--ob-ok-soft)",
            color: "var(--ob-ok)",
          }}
        >
          +{earnedXp} XP Earned
        </span>
      </div>

      <div className="flex-1 space-y-4 p-4 pb-6">
        {/* Obsidian Celebration Ring Card */}
        <div
          className="anim-enter space-y-3 rounded-[26px] p-5 text-center"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <div className="relative mx-auto flex h-24 w-24 items-center justify-center">
            <svg className="h-24 w-24 -rotate-90" viewBox="0 0 96 96">
              <circle
                cx="48"
                cy="48"
                r="40"
                fill="none"
                stroke="var(--ob-border)"
                strokeWidth="7"
              />
              <circle
                cx="48"
                cy="48"
                r="40"
                fill="none"
                stroke="var(--ob-ok)"
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
              />
            </svg>
            <span className="absolute text-2xl font-black tabular-nums">
              {Math.round(pct)}%
            </span>
          </div>

          <h1 className="text-xl font-bold">
            {pct >= 80
              ? "Outstanding Practice!"
              : pct >= 50
                ? "Solid Effort!"
                : "Keep Building Momentum!"}
          </h1>

          <div className="grid grid-cols-3 gap-2 text-xs">
            <div
              className="rounded-2xl p-2.5"
              style={{ backgroundColor: "var(--ob-ok-soft)", color: "var(--ob-ok)" }}
            >
              <div className="text-sm font-extrabold tabular-nums">
                {results.correct_count}
              </div>
              Correct
            </div>
            <div
              className="rounded-2xl p-2.5"
              style={{
                backgroundColor: "var(--ob-soft)",
                border: "1px solid var(--ob-border)",
              }}
            >
              <div className="text-sm font-extrabold tabular-nums">{missed}</div>
              Wrong
            </div>
            <div
              className="rounded-2xl p-2.5"
              style={{
                backgroundColor: "var(--ob-soft)",
                border: "1px solid var(--ob-border)",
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
              className="shimmer-wrap rounded-2xl p-3 text-xs font-bold"
              style={{
                backgroundColor: "var(--ob-soft)",
                border: "1px solid var(--ob-border)",
              }}
            >
              💯 Badge Unlocked: Perfectionist
            </div>
          )}

          {/* Interactive Question Bars (wraps cleanly for 10, 30, 45, 60 Qs) */}
          <div className="pt-1">
            <div className="grid grid-cols-10 gap-x-1 gap-y-2">
              {results.reviews.map((r, i) => (
                <button
                  key={r.question_id}
                  type="button"
                  onClick={() => jumpToQuestion(r.question_id)}
                  aria-label={`Jump to question ${i + 1}`}
                  className="tap-btn flex min-w-0 flex-col items-center gap-1"
                >
                  <span className="flex h-5 w-full items-end justify-center">
                    <span
                      style={{
                        height: r.is_correct ? "100%" : "45%",
                        backgroundColor: r.is_correct ? "var(--ob-ok)" : "var(--ob-danger)",
                      }}
                      className="w-2.5 rounded-t"
                    />
                  </span>
                  <span
                    className="text-[9px] font-semibold leading-none tabular-nums"
                    style={{ color: "var(--ob-muted)" }}
                  >
                    {i + 1}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {missed > 0 ? (
              <button
                type="button"
                onClick={() => void handleFixMistakes()}
                disabled={startingFix}
                className="tap-btn min-h-[46px] rounded-full text-xs font-bold disabled:opacity-50"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  color: "var(--ob-text)",
                  border: "1px solid var(--ob-border)",
                }}
              >
                {startingFix ? "Preparing..." : `🧠 Fix ${missed} Mistakes`}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowReviews((s) => !s)}
                className="tap-btn min-h-[46px] rounded-full text-xs font-bold"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  color: "var(--ob-text)",
                  border: "1px solid var(--ob-border)",
                }}
              >
                {showReviews ? "Hide Review" : "✨ AI Tutor Review"}
              </button>
            )}
            <button
              type="button"
              onClick={() => router.push("/quiz/new")}
              className="tap-btn min-h-[46px] rounded-full text-xs font-extrabold"
              style={{
                backgroundColor: "var(--ob-pill)",
                color: "var(--ob-pill-fg)",
              }}
            >
              Practice Again →
            </button>
          </div>

          {missed > 0 && (
            <button
              type="button"
              onClick={() => {
                setFilter("missed");
                setShowReviews(true);
                setTimeout(() => {
                  document
                    .getElementById("mobile-review-section")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" });
                }, 50);
              }}
              className="tap-btn flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full text-xs font-bold"
              style={{
                backgroundColor: "var(--accent-soft)",
                color: "var(--accent)",
              }}
            >
              <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />
              Explain My Mistakes with AI Tutor ({missed}) ↓
            </button>
          )}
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
          <div id="mobile-review-section" className="space-y-3 pt-2">
            <div
              className="inline-flex rounded-full p-1 text-xs font-semibold"
              style={{ backgroundColor: "var(--ob-soft)" }}
            >
              {(["all", "missed"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className="tap-btn rounded-full px-4 py-1.5 tabular-nums transition-colors"
                  style={
                    filter === f
                      ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                      : { color: "var(--ob-muted)" }
                  }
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
                className="space-y-2.5 rounded-3xl p-4"
                style={{
                  backgroundColor: "var(--surface)",
                  border: "1px solid var(--border)",
                  boxShadow: "var(--card-shadow)",
                }}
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
                    className="tap-btn flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl text-xs font-bold"
                    style={{
                      backgroundColor: "var(--primary)",
                      color: "var(--primary-fg)",
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" strokeWidth={1.8} />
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
