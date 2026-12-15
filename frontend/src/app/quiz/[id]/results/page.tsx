"use client";

import { useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import { QuizSubmitResponse, QuestionReview, TopicBreakdownItem } from "@/types";
import { TutorModal } from "@/components/tutor/TutorModal";
import { MathText } from "@/components/ui/MathText";
import { CelebrationConfetti } from "@/components/ui/CelebrationConfetti";
import { ShareScoreButton } from "@/components/quiz/ShareScoreButton";
import { CheckCircle2, XCircle, Sparkles, RotateCcw, Home, BookOpen } from "lucide-react";
import Link from "next/link";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { MobileQuizResultsView } from "@/components/mobile/views/MobileQuizResultsView";

const RING_RADIUS = 54;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function DesktopQuizResultsPage({ quizId }: { quizId: string }) {
  const router = useRouter();

  const [results, setResults] = useState<QuizSubmitResponse | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [ringOn, setRingOn] = useState(false);
  const [filter, setFilter] = useState<"all" | "missed">("all");
  const [activeTutorReview, setActiveTutorReview] = useState<QuestionReview | null>(null);
  const [quizLanguage, setQuizLanguage] = useState<string | undefined>(undefined);
  const [quizSubject, setQuizSubject] = useState<string | undefined>(undefined);
  const [quizTopic, setQuizTopic] = useState<string | undefined>(undefined);

  useEffect(() => {
    const raw = sessionStorage.getItem(`results_${quizId}`);
    if (raw) {
      try {
        setResults(JSON.parse(raw));
      } catch (e) {
        console.error("Failed to parse results:", e);
      }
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

    setLoaded(true);
  }, [quizId]);

  // Start the ring animation just after the page appears
  useEffect(() => {
    if (!results) return;
    const t = setTimeout(() => setRingOn(true), 150);
    return () => clearTimeout(t);
  }, [results]);

  if (!loaded) {
    return <div className="py-24 text-center text-sm text-stone-500">Loading your results...</div>;
  }

  if (!results) {
    return (
      <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-stone-200 bg-white p-8 text-center shadow-sm">
        <h3 className="text-xl font-extrabold text-stone-900">No Assessment Results Found</h3>
        <p className="mt-2 text-sm text-stone-500">
          We could not locate the submitted score for this session.
        </p>
        <button
          onClick={() => router.push("/quiz/new")}
          className="mt-6 w-full rounded-md bg-black px-5 py-3 text-sm font-semibold text-white transition hover:bg-stone-800 sm:w-auto"
        >
          Take a New Quiz
        </button>
      </div>
    );
  }

  const score = results.score_percentage;
  const missed = results.total_questions - results.correct_count;
  const isPassing = score >= 70;

  const tone =
    score >= 70
      ? { ring: "stroke-emerald-500", text: "text-emerald-600", label: "Great work" }
      : score >= 40
        ? { ring: "stroke-amber-500", text: "text-amber-600", label: "Getting there" }
        : { ring: "stroke-red-500", text: "text-red-600", label: "Keep practising" };

  const visibleReviews = results.reviews
    .map((rev, idx) => ({ rev, idx }))
    .filter(({ rev }) => (filter === "missed" ? !rev.is_correct : true));

  return (
    <div className="mx-auto w-full pb-10">
      <CelebrationConfetti active={score >= 80} />
      <div className="grid gap-6 lg:grid-cols-[360px_1fr] lg:items-start lg:gap-8">
        {/* ====================== Scorecard (left) ====================== */}
        <aside className="space-y-4 lg:sticky lg:top-24">
          <div className="rounded-2xl border border-stone-200 bg-white p-5 text-center shadow-sm sm:p-8">
            <p className="text-xs font-bold uppercase tracking-widest text-stone-500">
              Assessment complete
            </p>

            {/* Mastery ring */}
            <div className="relative mx-auto mt-4 h-32 w-32 sm:mt-5 sm:h-44 sm:w-44">
              <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
                <circle
                  cx="60"
                  cy="60"
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth="10"
                  className="stroke-stone-100 dark:stroke-slate-800"
                />
                <circle
                  cx="60"
                  cy="60"
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={RING_LENGTH}
                  strokeDashoffset={ringOn ? RING_LENGTH * (1 - score / 100) : RING_LENGTH}
                  className={`${tone.ring} transition-[stroke-dashoffset] duration-1000 ease-out motion-reduce:transition-none`}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-3xl font-black tracking-tight text-stone-900 sm:text-5xl">
                  {score}%
                </span>
                <span className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-stone-400 sm:text-[11px]">
                  Mastery score
                </span>
              </div>
            </div>

            <p className={`mt-4 text-lg font-extrabold ${tone.text}`}>
              {isPassing ? "Passed. " : ""}
              {tone.label}
            </p>

            {/* Summary stats */}
            <div className="mt-5 grid grid-cols-3 gap-2 border-t border-stone-100 pt-5 sm:gap-3">
              <div className="rounded-xl bg-stone-100 px-2 py-3">
                <span className="block text-xl font-extrabold text-stone-900">
                  {results.total_questions}
                </span>
                <span className="text-xs text-stone-500">Total</span>
              </div>
              <div className="rounded-xl bg-emerald-50 px-2 py-3">
                <span className="block text-xl font-extrabold text-emerald-700">
                  {results.correct_count}
                </span>
                <span className="text-xs text-emerald-700/80">Correct</span>
              </div>
              <div className="rounded-xl bg-red-50 px-2 py-3">
                <span className="block text-xl font-extrabold text-red-700">{missed}</span>
                <span className="text-xs text-red-700/80">Missed</span>
              </div>
            </div>
          </div>

          {/* Per-Topic Score Breakdown (Full Syllabus exams) */}
          {results.topic_breakdown && results.topic_breakdown.length > 0 && (
            <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
              <p className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-stone-500">
                <BookOpen className="h-3.5 w-3.5" />
                Topic Breakdown
              </p>
              <div className="space-y-2">
                {results.topic_breakdown.map((item: TopicBreakdownItem, idx: number) => {
                  const itemScore = item.score_percentage;
                  const itemTone =
                    itemScore >= 70
                      ? { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200" }
                      : itemScore >= 40
                      ? { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200" }
                      : { bg: "bg-red-50", text: "text-red-700", border: "border-red-200" };
                  return (
                    <div
                      key={`${item.topic}-${idx}`}
                      className={`rounded-xl border p-3 ${itemTone.bg} ${itemTone.border}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-stone-900 truncate pr-2">
                          {item.topic}
                        </span>
                        <span className={`text-sm font-bold ${itemTone.text}`}>
                          {itemScore}%
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs text-stone-500">
                        <span>
                          {item.correct_count}/{item.total_questions} correct
                        </span>
                        <div className="flex-1 h-1.5 bg-stone-200 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${itemTone.text.replace("text-", "bg-")}`}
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

          {/* AI feedback */}
          <div className="min-w-0 rounded-2xl border border-stone-200 bg-stone-100/70 p-5 text-sm leading-relaxed text-stone-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
            <p className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-stone-500 dark:text-slate-400">
              <Sparkles className="h-3.5 w-3.5" />
              AI evaluation
            </p>
            <MathText text={results.ai_feedback} />
          </div>

          {/* Mobile/tablet Share button when < lg */}
          <div className="lg:hidden">
            <ShareScoreButton
              subject={quizSubject}
              topic={quizTopic}
              correctCount={results.correct_count}
              totalQuestions={results.total_questions}
              scorePercentage={score}
              variant="desktop"
            />
          </div>

          {/* Actions (desktop) */}
          <div className="hidden flex-col gap-3 lg:flex">
            <ShareScoreButton
              subject={quizSubject}
              topic={quizTopic}
              correctCount={results.correct_count}
              totalQuestions={results.total_questions}
              scorePercentage={score}
              variant="desktop"
            />
            <button
              onClick={() => router.push("/quiz/new")}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-black px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-stone-800"
            >
              <RotateCcw className="h-4 w-4" />
              Take Another Quiz
            </button>
            <Link
              href="/"
              className="inline-flex items-center justify-center gap-2 text-sm text-stone-500 transition hover:text-black"
            >
              <Home className="h-3.5 w-3.5" />
              Back to home
            </Link>
          </div>
        </aside>

        {/* ====================== Question review (right) ====================== */}
        <section className="min-w-0 space-y-4">
          <div className="sticky top-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-b border-stone-200/70 bg-[#fdfaf6]/95 px-4 py-2.5 backdrop-blur-sm sm:static sm:mx-0 sm:border-b-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
            <div>
              <h2 className="text-xl font-extrabold tracking-tight text-stone-900 sm:text-2xl">
                Question Review
              </h2>
              <p className="mt-0.5 hidden text-sm text-stone-500 sm:block">
                Tap &apos;Explain My Mistake&apos; on any missed question.
              </p>
            </div>

            <div className="inline-flex rounded-md border border-stone-300 bg-white p-0.5 text-sm font-semibold">
              {(["all", "missed"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  aria-pressed={filter === f}
                  className={`rounded px-4 py-1.5 transition ${filter === f ? "bg-black text-white" : "text-stone-600 hover:text-black"
                    }`}
                >
                  {f === "all" ? `All (${results.total_questions})` : `Missed (${missed})`}
                </button>
              ))}
            </div>
          </div>

          {visibleReviews.length === 0 && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center text-sm font-medium text-emerald-800">
              You didn&apos;t miss any questions. Well done!
            </div>
          )}

          {visibleReviews.map(({ rev, idx }) => (
            <article
              key={rev.question_id}
              className={`rounded-2xl border bg-white p-4 shadow-sm sm:p-6 ${rev.is_correct ? "border-stone-200" : "border-red-200"
                }`}
            >
              <div className="flex items-start gap-3">
                {rev.is_correct ? (
                  <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-500" />
                ) : (
                  <XCircle className="mt-0.5 h-6 w-6 shrink-0 text-red-500" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-widest text-stone-400">
                      Question {idx + 1}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${rev.is_correct
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-red-100 text-red-700"
                        }`}
                    >
                      {rev.is_correct ? "Correct" : "Missed"}
                    </span>
                    {rev.topic && (
                      <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-stone-100 text-stone-700 border border-stone-200">
                        {rev.topic}
                      </span>
                    )}
                  </div>
                  <h3 className="quiz-question-text mt-1.5 text-base font-bold text-stone-900 sm:text-lg">
                    <MathText text={rev.question} />
                  </h3>
                </div>
              </div>

              {/* Answer comparison */}
                            {/* Answer comparison */}
              <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
                {/* Your choice */}
                <div
                  className={`rounded-xl border p-3.5 ${
                    rev.is_correct
                      ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                      : "border-red-200 bg-red-50 text-red-950"
                  }`}
                >
                  <div
                    className={`text-xs font-bold uppercase ${
                      rev.is_correct ? "text-emerald-800" : "text-red-800"
                    }`}
                  >
                    Your choice:{" "}
                    {rev.selected_option ? `Option ${rev.selected_option}` : "Not answered"}
                  </div>
                  {rev.selected_option_text && (
                    <div className="mt-1.5 font-medium leading-snug text-stone-900">
                      <MathText text={rev.selected_option_text} />
                    </div>
                  )}
                </div>

                {/* Correct answer */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-950">
                  <div className="text-xs font-bold uppercase text-emerald-800">
                    Correct: Option {rev.correct_option}
                  </div>
                  {rev.correct_option_text && (
                    <div className="mt-1.5 font-medium leading-snug text-stone-900">
                      <MathText text={rev.correct_option_text} />
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-3 min-w-0 rounded-xl bg-stone-50 px-3.5 py-3 text-sm leading-relaxed text-stone-600">
                <span className="font-semibold text-stone-900">
                  Explanation:{" "}
                </span>
                <MathText text={rev.explanation} />
              </div>

              {/* AI tutor on wrong answers */}
              {!rev.is_correct && (
                <div className="mt-4 flex sm:justify-end">
                  <button
                    onClick={() => setActiveTutorReview(rev)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-black px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-stone-800 active:scale-[0.99] sm:w-auto"
                  >
                    <Sparkles className="h-4 w-4" />
                    Learn with AI Tutor
                  </button>
                </div>
              )}
            </article>
          ))}

          {/* Actions (mobile and tablet) */}
          <div className="flex flex-col gap-3 pt-2 lg:hidden">
            <button
              onClick={() => router.push("/quiz/new")}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-black px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-stone-800"
            >
              <RotateCcw className="h-4 w-4" />
              Take Another Quiz
            </button>
            <Link
              href="/"
              className="inline-flex items-center justify-center gap-2 py-1 text-sm text-stone-500 transition hover:text-black"
            >
              <Home className="h-3.5 w-3.5" />
              Back to home
            </Link>
          </div>
        </section>
      </div>

      {/* AI Tutor Modal */}
      {activeTutorReview && (
        <TutorModal
          isOpen={!!activeTutorReview}
          onClose={() => setActiveTutorReview(null)}
          question={activeTutorReview.question}
          selectedOption={activeTutorReview.selected_option}
          correctOption={activeTutorReview.correct_option}
          explanation={activeTutorReview.explanation}
          initialLanguage={quizLanguage}
        />
      )}
    </div>
  );
}

export default function QuizResultsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: quizId } = use(params);
  return (
    <ResponsiveView
      desktop={<DesktopQuizResultsPage quizId={quizId} />}
      mobile={<MobileQuizResultsView quizId={quizId} />}
    />
  );
}