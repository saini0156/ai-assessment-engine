"use client";

import { useCallback, useEffect, useRef, useState, use } from "react";
import { useRouter } from "next/navigation";
import { QuizGenerateResponse, PublicQuestion } from "@/types";
import { apiClient, ApiError } from "@/lib/api";
import { saveResultLocally } from "@/lib/resultsCache";
import { MathText } from "@/components/ui/MathText";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { MobileQuizPlayerView } from "@/components/mobile/views/MobileQuizPlayerView";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  Flag,
  LayoutGrid,
  Loader2,
  MessageSquare,
  Timer,
  X,
} from "lucide-react";

// 30 seconds per question
const SECONDS_PER_QUESTION = 30;

const getTotalTime = (totalQuestions: number) =>
  totalQuestions * SECONDS_PER_QUESTION;

// Timer precision helper - prevents drift by using Date.now()
const getTimeLeft = (expiresAt: number): number => {
  const remaining = Math.ceil((expiresAt - Date.now()) / 1000);
  return Math.max(0, remaining);
};

// TODO: change to your real history route
const HISTORY_ROUTE = "/history";

type SavedQuizState = {
  answers: Record<string, string>;
  flagged: Record<string, boolean>;
  currentIndex: number;
  expiresAt: number; // epoch ms
};

const secondsLeftUntil = (expiresAt: number) =>
  Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));

const LEGEND = [
  { label: "Current", dot: "bg-black" },
  { label: "Answered", dot: "bg-emerald-400" },
  { label: "Marked for review", dot: "bg-amber-400" },
  { label: "Not answered", dot: "border border-stone-400 bg-white" },
];

type FeedbackStatus = "success" | "error";

function DesktopQuizPlayerPage({ quizId }: { quizId: string }) {
  const router = useRouter();
  const stateKey = `quiz_state_${quizId}`;

  const [quizData, setQuizData] =
    useState<QuizGenerateResponse | null>(null);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flagged, setFlagged] = useState<Record<string, boolean>>({});
  const [timeLeft, setTimeLeft] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  // Per-question feedback state
  const [feedbackDrafts, setFeedbackDrafts] = useState<
    Record<string, string>
  >({});

  const [feedbackSubmitting, setFeedbackSubmitting] = useState<
    Record<string, boolean>
  >({});

  const [feedbackStatus, setFeedbackStatus] = useState<
    Record<string, FeedbackStatus | undefined>
  >({});

  const [feedbackOpen, setFeedbackOpen] = useState<Record<string, boolean>>({});
  const [showMobilePalette, setShowMobilePalette] = useState(false);

  const answersRef = useRef<Record<string, string>>({});
  const submittingRef = useRef(false);
  const expiresAtRef = useRef<number>(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // Load quiz, restore saved progress, and compute the timer from expiresAt
  useEffect(() => {
    // Already finished: go straight to results
    if (sessionStorage.getItem(`results_${quizId}`)) {
      router.replace(`/quiz/${quizId}/results`);
      return;
    }

    const raw = sessionStorage.getItem(`quiz_${quizId}`);

    if (!raw) {
      setError(
        "Quiz session not found or expired. Please generate a new quiz."
      );
      return;
    }

    try {
      const parsedQuiz: QuizGenerateResponse = JSON.parse(raw);

      let saved: SavedQuizState | null = null;
      try {
        const s = sessionStorage.getItem(stateKey);
        if (s) saved = JSON.parse(s);
      } catch {
        saved = null;
      }

      const expiresAt =
        saved && typeof saved.expiresAt === "number"
          ? saved.expiresAt
          : Date.now() + getTotalTime(parsedQuiz.total_questions) * 1000;

      expiresAtRef.current = expiresAt;

      if (saved) {
        const validIds = new Set(parsedQuiz.questions.map((q) => q.id));

        const restoredAnswers = Object.fromEntries(
          Object.entries(saved.answers ?? {}).filter(([id]) =>
            validIds.has(id)
          )
        );
        const restoredFlags = Object.fromEntries(
          Object.entries(saved.flagged ?? {}).filter(([id]) =>
            validIds.has(id)
          )
        );

        answersRef.current = restoredAnswers;
        setAnswers(restoredAnswers);
        setFlagged(restoredFlags);
        setCurrentIndex(
          Math.min(
            Math.max(0, Number(saved.currentIndex) || 0),
            parsedQuiz.total_questions - 1
          )
        );
      }

      setQuizData(parsedQuiz);
      setTimeLeft(secondsLeftUntil(expiresAt));
      setHydrated(true);
    } catch {
      setError("Failed to parse quiz session data.");
    }
  }, [quizId, router, stateKey]);

  // Persist progress (only after hydration, so we never overwrite saved data with empty state)
  useEffect(() => {
    if (!hydrated || submitting || error) return;

    try {
      const state: SavedQuizState = {
        answers,
        flagged,
        currentIndex,
        expiresAt: expiresAtRef.current,
      };
      sessionStorage.setItem(stateKey, JSON.stringify(state));
    } catch {
      /* storage full or unavailable: ignore */
    }
  }, [hydrated, submitting, error, answers, flagged, currentIndex, stateKey]);

  // Submit feedback for the current question
  const handleSubmitFeedback = async (questionId: string) => {
    const reviewText = (feedbackDrafts[questionId] ?? "").trim();

    if (!reviewText) return;

    setFeedbackSubmitting((prev) => ({
      ...prev,
      [questionId]: true,
    }));

    setFeedbackStatus((prev) => ({
      ...prev,
      [questionId]: undefined,
    }));

    try {
      await apiClient.submitQuestionFeedback(
        quizId,
        questionId,
        reviewText
      );

      setFeedbackDrafts((prev) => ({
        ...prev,
        [questionId]: "",
      }));

      setFeedbackStatus((prev) => ({
        ...prev,
        [questionId]: "success",
      }));
    } catch (error) {
      console.error("Feedback submission error:", error);

      setFeedbackStatus((prev) => ({
        ...prev,
        [questionId]: "error",
      }));
    } finally {
      setFeedbackSubmitting((prev) => ({
        ...prev,
        [questionId]: false,
      }));
    }
  };

  // Submit quiz
  const handleSubmitQuiz = useCallback(async () => {
    if (!quizData || submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    setShowConfirmModal(false);

    try {
      const response = await apiClient.submitQuiz({
        quiz_session_id: quizId,
        answers: answersRef.current,
      });

      sessionStorage.setItem(
        `results_${quizId}`,
        JSON.stringify(response)
      );
      sessionStorage.removeItem(stateKey);
      saveResultLocally(quizId, response); // lets the history page reopen this attempt later

      router.push(`/quiz/${quizId}/results`);
    } catch (err: unknown) {
      const status = err instanceof ApiError ? err.status : undefined;

      // 409: this quiz was already submitted
      if (status === 409) {
        sessionStorage.removeItem(stateKey);
        router.replace(
          sessionStorage.getItem(`results_${quizId}`)
            ? `/quiz/${quizId}/results`
            : HISTORY_ROUTE
        );
        return; // keep submittingRef true so nothing resubmits while navigating
      }

      // 403: this session belongs to someone else / is invalid
      if (status === 403) {
        sessionStorage.removeItem(stateKey);
        sessionStorage.removeItem(`quiz_${quizId}`);
        setError(
          "This quiz session isn't valid for your account. Please generate a new quiz."
        );
        setSubmitting(false);
        submittingRef.current = false;
        return;
      }

      setError(
        err instanceof Error
          ? err.message
          : "Failed to submit quiz."
      );

      setSubmitting(false);
      submittingRef.current = false;
    }
  }, [quizData, quizId, router, stateKey]);

  // Timer (computed from expiresAt so refresh / background tabs don't drift)
  useEffect(() => {
    if (!quizData || submitting) return;

    // Initial sync
    setTimeLeft(getTimeLeft(expiresAtRef.current));

    const id = setInterval(() => {
      setTimeLeft(getTimeLeft(expiresAtRef.current));
    }, 500); // More frequent updates for better accuracy

    return () => clearInterval(id);
  }, [quizData, submitting]);

  // Auto-submit when time runs out - with guard to prevent double submission
  useEffect(() => {
    if (quizData && timeLeft <= 0 && !submitting && !submittingRef.current) {
      handleSubmitQuiz();
    }
  }, [quizData, timeLeft, submitting, handleSubmitQuiz]);

  // Set answer
  const setAnswer = (
    questionId: string,
    optionKey: string | null
  ) => {
    const next = { ...answersRef.current };

    if (optionKey === null) {
      delete next[questionId];
    } else {
      next[questionId] = optionKey;
    }

    answersRef.current = next;
    setAnswers(next);
  };

  // Toggle question flag
  const toggleFlag = (questionId: string) => {
    setFlagged((prev) => ({
      ...prev,
      [questionId]: !prev[questionId],
    }));
  };

  // Keyboard shortcuts
  useEffect(() => {
    if (!quizData) return;

    const onKey = (e: KeyboardEvent) => {
      if (submitting) return;

      if (e.key === "Escape") {
        setShowConfirmModal(false);
        setShowMobilePalette(false);
        return;
      }

      if (showConfirmModal || showMobilePalette) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const target = e.target as HTMLElement;

      if (
        target.tagName === "TEXTAREA" ||
        target.tagName === "INPUT"
      ) {
        return;
      }

      if (e.key === "ArrowRight") {
        setCurrentIndex((i) =>
          Math.min(quizData.total_questions - 1, i + 1)
        );
      } else if (e.key === "ArrowLeft") {
        setCurrentIndex((i) => Math.max(0, i - 1));
      } else {
        const key = e.key.toUpperCase();
        const q = quizData.questions[currentIndex];

        if (q && key in q.options) {
          setAnswer(q.id, key);
        }
      }
    };

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, [quizData, currentIndex, showConfirmModal, showMobilePalette, submitting]);

  // Format time
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;

    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  /* ----------------------------- States ----------------------------- */

  if (error) {
    return (
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-stone-50 p-4 sm:p-6">
        <div className="w-full max-w-lg rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-red-700 sm:p-8">
          <AlertCircle className="mx-auto h-10 w-10 text-red-500" />

          <h3 className="mt-3 text-lg font-bold">
            Session Notice
          </h3>

          <p className="mt-2 text-sm">{error}</p>

          <button
            onClick={() => router.push("/quiz/new")}
            className="mt-6 w-full rounded-md bg-red-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-red-700 sm:w-auto sm:py-2.5"
          >
            Return to Quiz Generator
          </button>
        </div>
      </div>
    );
  }

  if (!quizData) {
    return (
      <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-stone-50 text-stone-500">
        <Loader2 className="h-8 w-8 animate-spin text-black" />

        <p className="mt-4 text-sm font-medium">
          Preparing test environment...
        </p>
      </div>
    );
  }

  /* ------------------------------ Derived ------------------------------ */

  const currentQ: PublicQuestion = quizData.questions[currentIndex];

  const total = quizData.total_questions;

  const totalAllocatedTime = getTotalTime(total);

  const answeredCount = Object.keys(answers).length;

  const flaggedCount = Object.values(flagged).filter(Boolean).length;

  const unansweredNumbers = quizData.questions
    .map((q, i) => (answers[q.id] ? null : i + 1))
    .filter((n): n is number => n !== null);

  const isFlagged = !!flagged[currentQ.id];

  const timerStyle =
    timeLeft < 60
      ? "border-red-300 bg-red-50 text-red-600 animate-pulse"
      : timeLeft < 120
        ? "border-amber-300 bg-amber-50 text-amber-700"
        : "border-stone-200 bg-stone-100 text-stone-900";

  const paletteClass = (idx: number, q: PublicQuestion) => {
    if (idx === currentIndex)
      return "border-black bg-black text-white dark:border-amber-400 dark:bg-amber-500 dark:text-slate-950";

    if (flagged[q.id])
      return "border-amber-400 bg-amber-100 text-amber-800 dark:border-amber-500/50 dark:bg-amber-500/20 dark:text-amber-200";

    if (answers[q.id])
      return "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-200";

    return "border-stone-300 bg-white text-stone-600 hover:border-stone-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-500";
  };

  const onCardTouchStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement;
    if (
      target.closest(".katex-display") ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "INPUT"
    ) {
      touchStartRef.current = null;
      return;
    }
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const onCardTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current || submitting || showConfirmModal || showMobilePalette) {
      return;
    }
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    touchStartRef.current = null;

    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0) {
        setCurrentIndex((prev) => Math.min(total - 1, prev + 1));
      } else {
        setCurrentIndex((prev) => Math.max(0, prev - 1));
      }
    }
  };

  return (
    <div className="fixed inset-x-0 top-0 z-[60] flex h-dvh flex-col bg-stone-50">

      {/* ------------------------- Top bar ------------------------- */}

      <header className="shrink-0 border-b border-stone-200 bg-white">
        <div className="flex h-14 items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6">

          <div className="flex min-w-0 flex-1 items-center gap-4">
            <div className="hidden items-center sm:flex">
              <BrandLogo size="sm" tone="dark" />
            </div>

            <span className="hidden h-6 w-px bg-stone-200 sm:block" />

            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-bold text-stone-900">
                {quizData.subject}
              </p>

              <p className="truncate text-xs text-stone-500">
                {quizData.topic} · {formatTime(totalAllocatedTime)} allocated
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <button
              onClick={() => setShowConfirmModal(true)}
              disabled={submitting}
              aria-label="Submit assessment"
              className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700 active:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4"
            >
              <CheckCircle className="h-4 w-4" />
              <span className="hidden sm:inline">Submit</span>
            </button>

            <div
              role="timer"
              aria-label="Time remaining"
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-sm font-bold tabular-nums transition-colors sm:gap-2 sm:px-3.5 sm:text-base ${timerStyle}`}
            >
              <Timer className="h-4 w-4" />
              <span>{formatTime(timeLeft)}</span>
            </div>
          </div>
        </div>

        <div className="h-1 w-full bg-stone-100">
          <div
            className="h-full bg-black transition-all duration-500"
            style={{
              width: `${(answeredCount / total) * 100}%`,
            }}
          />
        </div>
      </header>

      {/* ---------------------------- Body ---------------------------- */}

      <div className="flex min-h-0 flex-1">

        {/* Left sidebar */}

        <aside className="hidden w-72 shrink-0 flex-col gap-6 overflow-y-auto border-r border-stone-200 bg-white p-6 lg:flex">

          <div>
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-bold uppercase tracking-widest text-stone-900">
                Questions
              </h2>

              <span className="text-xs font-medium text-stone-500">
                {answeredCount}/{total} answered
              </span>
            </div>

            <div className="mt-4 grid grid-cols-5 gap-2">
              {quizData.questions.map((q, idx) => (
                <button
                  key={q.id}
                  onClick={() => setCurrentIndex(idx)}
                  aria-label={`Go to question ${idx + 1}`}
                  aria-current={idx === currentIndex ? "step" : undefined}
                  className={`flex aspect-square items-center justify-center rounded-md border text-sm font-bold transition ${paletteClass(idx, q)}`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>
          </div>

          <ul className="space-y-2.5 text-sm text-stone-600">
            {LEGEND.map((l) => (
              <li
                key={l.label}
                className="flex items-center gap-2.5"
              >
                <span className={`h-3 w-3 rounded-sm ${l.dot}`} />
                {l.label}
              </li>
            ))}
          </ul>

          {/* Per-question feedback in sidebar */}
          <div className="border-t border-stone-200 pt-4">
            <div className="mb-2 flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-stone-500" />
              <label
                htmlFor={`feedback-sidebar-${currentQ.id}`}
                className="text-sm font-semibold text-stone-800"
              >
                Your feedback about this question
              </label>
            </div>

            <textarea
              id={`feedback-sidebar-${currentQ.id}`}
              value={feedbackDrafts[currentQ.id] || ""}
              onChange={(e) => {
                const value = e.target.value;

                setFeedbackDrafts((prev) => ({
                  ...prev,
                  [currentQ.id]: value,
                }));

                setFeedbackStatus((prev) => ({
                  ...prev,
                  [currentQ.id]: undefined,
                }));
              }}
              placeholder="e.g. Wording is unclear, option C seems wrong..."
              rows={3}
              maxLength={1000}
              disabled={feedbackSubmitting[currentQ.id]}
              className="w-full resize-y rounded-lg border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm text-stone-800 outline-none transition placeholder:text-stone-400 focus:border-stone-500 focus:bg-white focus:ring-1 focus:ring-stone-300 disabled:opacity-60"
            />

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-stone-400">
                {(feedbackDrafts[currentQ.id] || "").length}/1000
              </span>

              <button
                type="button"
                onClick={() => handleSubmitFeedback(currentQ.id)}
                disabled={
                  !feedbackDrafts[currentQ.id]?.trim() ||
                  !!feedbackSubmitting[currentQ.id]
                }
                className="inline-flex items-center justify-center gap-2 rounded-md bg-stone-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {feedbackSubmitting[currentQ.id] ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Sending...
                  </>
                ) : (
                  "Send feedback"
                )}
              </button>
            </div>

            {feedbackStatus[currentQ.id] === "success" && (
              <p className="mt-2 text-xs text-emerald-700">Feedback sent successfully!</p>
            )}
            {feedbackStatus[currentQ.id] === "error" && (
              <p className="mt-2 text-xs text-red-700">Failed to send feedback. Please try again.</p>
            )}
          </div>

          <p className="mt-auto rounded-lg bg-stone-50 p-3 text-xs leading-relaxed text-stone-500">
            Tip: press A–D to answer and the left or right arrow keys to move
            between questions.
          </p>
        </aside>

        {/* Main question area */}

        <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:gap-3 sm:p-5 sm:pb-5">

          {/* Compact palette for mobile */}

          <div className="flex shrink-0 gap-2 overflow-x-auto px-0.5 py-0.5 lg:hidden">
            {quizData.questions.map((q, idx) => (
              <button
                key={q.id}
                onClick={() => setCurrentIndex(idx)}
                aria-label={`Go to question ${idx + 1}`}
                aria-current={idx === currentIndex ? "step" : undefined}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border text-sm font-bold transition ${paletteClass(idx, q)}`}
              >
                {idx + 1}
              </button>
            ))}
          </div>

          <div
            onTouchStart={onCardTouchStart}
            onTouchEnd={onCardTouchEnd}
            className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-6"
          >

            {/* Question header */}

            <div className="flex shrink-0 items-center justify-between gap-3">
              <p className="hidden text-xs font-bold uppercase tracking-widest text-stone-500 lg:block">
                Question {currentIndex + 1} of {total}
              </p>

              <button
                type="button"
                onClick={() => setShowMobilePalette(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-bold uppercase tracking-wider text-stone-700 transition active:scale-95 lg:hidden"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Question {currentIndex + 1} of {total}
              </button>

              <button
                onClick={() => toggleFlag(currentQ.id)}
                aria-pressed={isFlagged}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition sm:px-3 ${
                  isFlagged
                    ? "border-amber-400 bg-amber-100 text-amber-800"
                    : "border-stone-300 text-stone-600 hover:border-stone-500 hover:bg-stone-50"
                }`}
              >
                <Flag className="h-3.5 w-3.5" />

                <span className="sm:hidden">
                  {isFlagged ? "Marked" : "Review"}
                </span>

                <span className="hidden sm:inline">
                  {isFlagged ? "Marked for review" : "Mark for review"}
                </span>
              </button>
            </div>

            {/* Question + options + feedback */}

            <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 pt-2">

              <h3 className="quiz-question-text pt-1 text-lg font-bold text-stone-900 sm:text-xl lg:text-2xl">
                <MathText text={currentQ.question} />
              </h3>

              {/* Options */}

              <div className="mt-3 space-y-2 sm:mt-4 sm:space-y-2.5">
                {Object.entries(currentQ.options).map(([key, label]) => {
                  const isSelected = answers[currentQ.id] === key;

                  return (
                    <button
                      key={key}
                      onClick={() => setAnswer(currentQ.id, key)}
                      aria-pressed={isSelected}
                      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-all active:scale-[0.99] active:bg-stone-100 dark:active:bg-slate-800 sm:gap-3.5 sm:px-4 sm:py-3 ${
                        isSelected
                          ? "border-black bg-stone-50 ring-1 ring-black dark:border-amber-400 dark:bg-slate-800 dark:ring-amber-400"
                          : "border-stone-200 bg-white hover:border-stone-400 hover:bg-stone-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-500 dark:hover:bg-slate-800"
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-sm font-bold transition ${
                          isSelected
                            ? "bg-black text-white dark:bg-amber-500 dark:text-slate-950"
                            : "bg-stone-100 text-stone-700 dark:bg-slate-800 dark:text-slate-200"
                        }`}
                      >
                        {key}
                      </span>

                      <span className="quiz-option-text text-[15px] font-medium text-stone-900 sm:text-base">
                        <MathText text={label} />
                      </span>
                    </button>
                  );
                })}
              </div>

              {answers[currentQ.id] && (
                <button
                  onClick={() => setAnswer(currentQ.id, null)}
                  className="mt-3 py-1 text-sm font-medium text-stone-500 underline underline-offset-4 transition hover:text-black"
                >
                  Clear my answer
                </button>
              )}

              {/* Per-question feedback (mobile/tablet only; desktop uses left sidebar) */}
              {!feedbackOpen[currentQ.id] ? (
                <div className="mt-4 border-t border-stone-100 pt-3 lg:hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setFeedbackOpen((prev) => ({
                        ...prev,
                        [currentQ.id]: true,
                      }))
                    }
                    className="inline-flex items-center gap-2 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-xs font-semibold text-stone-600 transition active:scale-95"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    {feedbackStatus[currentQ.id] === "success"
                      ? "Feedback sent (add more)"
                      : "Report or give feedback"}
                  </button>
                </div>
              ) : (
                <div className="mt-4 border-t border-stone-100 pt-3 lg:hidden">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MessageSquare className="h-4 w-4 text-stone-500" />
                      <label
                        htmlFor={`feedback-mobile-${currentQ.id}`}
                        className="text-sm font-semibold text-stone-800"
                      >
                        Your feedback about this question
                      </label>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setFeedbackOpen((prev) => ({
                          ...prev,
                          [currentQ.id]: false,
                        }))
                      }
                      className="text-xs font-medium text-stone-500 underline underline-offset-2"
                    >
                      Hide
                    </button>
                  </div>

                  <textarea
                    id={`feedback-mobile-${currentQ.id}`}
                    value={feedbackDrafts[currentQ.id] || ""}
                    onChange={(e) => {
                      const value = e.target.value;

                      setFeedbackDrafts((prev) => ({
                        ...prev,
                        [currentQ.id]: value,
                      }));

                      setFeedbackStatus((prev) => ({
                        ...prev,
                        [currentQ.id]: undefined,
                      }));
                    }}
                    placeholder="e.g. Wording is unclear, option C seems wrong..."
                    rows={2}
                    maxLength={1000}
                    disabled={feedbackSubmitting[currentQ.id]}
                    className="w-full resize-y rounded-lg border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm text-stone-800 outline-none transition placeholder:text-stone-400 focus:border-stone-500 focus:bg-white focus:ring-1 focus:ring-stone-300 disabled:opacity-60"
                  />

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-stone-400">
                      {(feedbackDrafts[currentQ.id] || "").length}/1000
                    </span>

                    <button
                      type="button"
                      onClick={() => handleSubmitFeedback(currentQ.id)}
                      disabled={
                        !feedbackDrafts[currentQ.id]?.trim() ||
                        !!feedbackSubmitting[currentQ.id]
                      }
                      className="inline-flex items-center justify-center gap-2 rounded-md bg-stone-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {feedbackSubmitting[currentQ.id] ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Sending...
                        </>
                      ) : (
                        "Send feedback"
                      )}
                    </button>
                  </div>

                  {feedbackStatus[currentQ.id] === "success" && (
                    <p
                      role="status"
                      className="mt-2 text-xs font-medium text-emerald-700"
                    >
                      <CheckCircle className="mr-1 inline h-3.5 w-3.5" />
                      Thanks for your feedback!
                    </p>
                  )}

                  {feedbackStatus[currentQ.id] === "error" && (
                    <p
                      role="alert"
                      className="mt-2 text-xs font-medium text-red-600"
                    >
                      Failed to submit feedback. Please try again.
                    </p>
                  )}
                </div>
              )}

            </div>

            {/* Navigation */}

            <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-stone-100 pt-3 sm:mt-4 sm:pt-4">
              <button
                onClick={() =>
                  setCurrentIndex((prev) => Math.max(0, prev - 1))
                }
                disabled={currentIndex === 0}
                className="inline-flex items-center gap-2 rounded-md border border-stone-300 px-4 py-2.5 text-sm font-semibold text-stone-800 transition hover:bg-stone-50 active:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40 sm:px-5"
              >
                <ArrowLeft className="h-4 w-4" />

                <span className="sm:hidden">Prev</span>
                <span className="hidden sm:inline">Previous</span>
              </button>

              {currentIndex < total - 1 ? (
                <button
                  onClick={() =>
                    setCurrentIndex((prev) => prev + 1)
                  }
                  className="inline-flex items-center gap-2 rounded-md bg-black px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-stone-800 active:bg-stone-700 sm:px-6"
                >
                  Next
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  onClick={() => setShowConfirmModal(true)}
                  className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 active:bg-emerald-800 sm:px-6"
                >
                  <CheckCircle className="h-4 w-4" />

                  <span className="sm:hidden">Submit</span>

                  <span className="hidden sm:inline">
                    Submit Assessment
                  </span>
                </button>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* --------------------- Mobile Question Grid --------------------- */}

      {showMobilePalette && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Question navigator"
          onClick={() => setShowMobilePalette(false)}
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 backdrop-blur-sm lg:hidden"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[80dvh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-stone-900">
                  All Questions
                </h3>
                <p className="text-xs text-stone-500">
                  {answeredCount} of {total} answered
                </p>
              </div>

              <button
                type="button"
                onClick={() => setShowMobilePalette(false)}
                aria-label="Close question navigator"
                className="rounded-md p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-5 gap-2.5">
              {quizData.questions.map((q, idx) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    setCurrentIndex(idx);
                    setShowMobilePalette(false);
                  }}
                  aria-label={`Go to question ${idx + 1}`}
                  aria-current={idx === currentIndex ? "step" : undefined}
                  className={`flex aspect-square items-center justify-center rounded-lg border text-sm font-bold transition active:scale-95 ${paletteClass(idx, q)}`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>

            <ul className="mt-5 grid grid-cols-2 gap-2 border-t border-stone-100 pt-4 text-xs text-stone-600">
              {LEGEND.map((l) => (
                <li key={l.label} className="flex items-center gap-2">
                  <span className={`h-3 w-3 shrink-0 rounded-sm ${l.dot}`} />
                  {l.label}
                </li>
              ))}
            </ul>
          </div>
        </div>
        )}

      {/* --------------------- Submit confirmation --------------------- */}

      {showConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-title"
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
        >
          <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl sm:p-6">

            <div className="flex items-start justify-between gap-4">
              <h3
                id="submit-title"
                className="text-xl font-extrabold text-stone-900"
              >
                Submit assessment?
              </h3>

              <button
                onClick={() => setShowConfirmModal(false)}
                aria-label="Close"
                className="rounded-md p-1 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-3 gap-2 text-center sm:gap-3">
              <div className="rounded-xl bg-emerald-50 px-2 py-3 sm:px-3">
                <p className="text-2xl font-extrabold text-emerald-700">
                  {answeredCount}
                </p>
                <p className="text-xs text-stone-600">
                  Answered
                </p>
              </div>

              <div className="rounded-xl bg-stone-100 px-2 py-3 sm:px-3">
                <p className="text-2xl font-extrabold text-stone-800">
                  {total - answeredCount}
                </p>
                <p className="text-xs text-stone-600">
                  Not answered
                </p>
              </div>

              <div className="rounded-xl bg-amber-50 px-2 py-3 sm:px-3">
                <p className="text-2xl font-extrabold text-amber-700">
                  {flaggedCount}
                </p>
                <p className="text-xs text-stone-600">
                  For review
                </p>
              </div>
            </div>

            {unansweredNumbers.length > 0 && (
              <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                You haven&apos;t answered question
                {unansweredNumbers.length > 1 ? "s" : ""}{" "}
                <span className="font-bold">
                  {unansweredNumbers.join(", ")}
                </span>
                .
              </p>
            )}

            <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button
                onClick={() => setShowConfirmModal(false)}
                className="w-full rounded-md border border-stone-300 px-5 py-3 text-sm font-semibold text-stone-700 transition hover:bg-stone-50 sm:w-auto sm:py-2.5"
              >
                Continue Quiz
              </button>

              <button
                onClick={handleSubmitQuiz}
                disabled={submitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-black px-5 py-3 text-sm font-semibold text-white transition hover:bg-stone-800 disabled:opacity-50 sm:w-auto sm:py-2.5"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Grading with AI...</span>
                  </>
                ) : (
                  <span>Yes, Submit Now</span>
                )}
              </button>
            </div>
          </div>
        </div>
        )}

      {/* Grading overlay */}

      {submitting && !showConfirmModal && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-white/80 backdrop-blur-sm">
          <Loader2 className="h-8 w-8 animate-spin text-black" />

          <p className="mt-4 text-sm font-medium text-stone-700">
            Submitting and grading...
          </p>
        </div>
      )}
    </div>
  );
}

export default function QuizPlayerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: quizId } = use(params);
  return (
    <ResponsiveView
      desktop={<DesktopQuizPlayerPage quizId={quizId} />}
      mobile={<MobileQuizPlayerView quizId={quizId} />}
    />
  );
}