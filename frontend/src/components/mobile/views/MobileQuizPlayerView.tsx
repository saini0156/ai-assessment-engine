"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle,
  Flag,
  LayoutGrid,
  Loader2,
  MessageSquare,
  Timer,
  X,
} from "lucide-react";
import { apiClient, ApiError } from "@/lib/api";
import { saveResultLocally } from "@/lib/resultsCache";
import { MathText } from "@/components/ui/MathText";
import type { PublicQuestion, QuizGenerateResponse } from "@/types";

const SECONDS_PER_QUESTION = 30;
const getTotalTime = (n: number) => n * SECONDS_PER_QUESTION;

// Timer precision helper - prevents drift by using Date.now()
const getTimeLeft = (expiresAt: number): number => {
  const remaining = Math.ceil((expiresAt - Date.now()) / 1000);
  return Math.max(0, remaining);
};

type SavedQuizState = {
  answers: Record<string, string>;
  flagged: Record<string, boolean>;
  currentIndex: number;
  expiresAt: number;
};

const secondsLeftUntil = (expiresAt: number) =>
  Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));

export function MobileQuizPlayerView({ quizId }: { quizId: string }) {
  const router = useRouter();
  const stateKey = `quiz_state_${quizId}`;

  const [quizData, setQuizData] = useState<QuizGenerateResponse | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flagged, setFlagged] = useState<Record<string, boolean>>({});
  const [timeLeft, setTimeLeft] = useState(0);
  const [hydrated, setHydrated] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<string, string>>({});
  const [feedbackSending, setFeedbackSending] = useState<Record<string, boolean>>({});
  const [feedbackStatus, setFeedbackStatus] = useState<
    Record<string, "success" | "error" | undefined>
  >({});

  const answersRef = useRef<Record<string, string>>({});
  const submittingRef = useRef(false);
  const expiresAtRef = useRef(0);

  useEffect(() => {
    if (sessionStorage.getItem(`results_${quizId}`)) {
      router.replace(`/quiz/${quizId}/results`);
      return;
    }

    const raw = sessionStorage.getItem(`quiz_${quizId}`);
    if (!raw) {
      setError("Quiz session not found or expired. Please start a new quiz.");
      return;
    }

    try {
      const parsed: QuizGenerateResponse = JSON.parse(raw);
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
          : Date.now() + getTotalTime(parsed.total_questions) * 1000;
      expiresAtRef.current = expiresAt;

      if (saved) {
        const validIds = new Set(parsed.questions.map((q) => q.id));
        const restoredAnswers = Object.fromEntries(
          Object.entries(saved.answers ?? {}).filter(([k]) => validIds.has(k))
        );
        const restoredFlags = Object.fromEntries(
          Object.entries(saved.flagged ?? {}).filter(([k]) => validIds.has(k))
        );
        answersRef.current = restoredAnswers;
        setAnswers(restoredAnswers);
        setFlagged(restoredFlags);
        setCurrentIndex(
          Math.min(
            Math.max(0, Number(saved.currentIndex) || 0),
            parsed.total_questions - 1
          )
        );
      }

      setQuizData(parsed);
      setTimeLeft(secondsLeftUntil(expiresAt));
      setHydrated(true);
    } catch {
      setError("Failed to load quiz session.");
    }
  }, [quizId, router, stateKey]);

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
      /* ignore */
    }
  }, [hydrated, submitting, error, answers, flagged, currentIndex, stateKey]);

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

      const startedAt = Number(sessionStorage.getItem(`quiz_started_${quizId}`));
      if (startedAt && !Number.isNaN(startedAt)) {
        const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        sessionStorage.setItem(`quiz_elapsed_${quizId}`, String(elapsedSec));
      }

      sessionStorage.setItem(`results_${quizId}`, JSON.stringify(response));
      sessionStorage.removeItem(stateKey);
      saveResultLocally(quizId, response);

      router.push(`/quiz/${quizId}/results`);
    } catch (err: unknown) {
      const status = err instanceof ApiError ? err.status : undefined;
      if (status === 409) {
        sessionStorage.removeItem(stateKey);
        router.replace(`/quiz/${quizId}/results`);
        return;
      }
      if (status === 403) {
        sessionStorage.removeItem(stateKey);
        sessionStorage.removeItem(`quiz_${quizId}`);
        setError("This quiz session isn't valid for your account.");
        setSubmitting(false);
        submittingRef.current = false;
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to submit quiz.");
      setSubmitting(false);
      submittingRef.current = false;
    }
  }, [quizData, quizId, router, stateKey]);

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

  const setAnswer = (questionId: string, optionKey: string | null) => {
    const next = { ...answersRef.current };
    if (optionKey === null) delete next[questionId];
    else next[questionId] = optionKey;
    answersRef.current = next;
    setAnswers(next);
  };

  const toggleFlag = (questionId: string) => {
    setFlagged((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
  };

  const handleSubmitFeedback = async (questionId: string) => {
    const text = (feedbackDrafts[questionId] ?? "").trim();
    if (!text) return;
    setFeedbackSending((p) => ({ ...p, [questionId]: true }));
    setFeedbackStatus((p) => ({ ...p, [questionId]: undefined }));
    try {
      await apiClient.submitQuestionFeedback(quizId, questionId, text);
      setFeedbackDrafts((p) => ({ ...p, [questionId]: "" }));
      setFeedbackStatus((p) => ({ ...p, [questionId]: "success" }));
    } catch {
      setFeedbackStatus((p) => ({ ...p, [questionId]: "error" }));
    } finally {
      setFeedbackSending((p) => ({ ...p, [questionId]: false }));
    }
  };

  const formatTime = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <AlertCircle className="h-9 w-9 text-rose-600" strokeWidth={1.6} />
        <h2 className="mt-3 text-base font-semibold text-slate-900">Session notice</h2>
        <p className="mt-1.5 text-xs text-slate-600">{error}</p>
        <button
          onClick={() => router.push("/quiz/new")}
          className="mt-5 rounded-xl bg-slate-700 px-6 py-2.5 text-sm font-semibold text-white"
        >
          Back to quiz builder
        </button>
      </div>
    );
  }

  if (!quizData) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-slate-700" />
        <p className="text-xs">Preparing quiz...</p>
      </div>
    );
  }

  const currentQ: PublicQuestion = quizData.questions[currentIndex];
  const total = quizData.total_questions;
  const answeredCount = Object.keys(answers).length;
  const flaggedCount = Object.values(flagged).filter(Boolean).length;
  const isFlagged = !!flagged[currentQ.id];
  const unansweredIndices = quizData.questions
    .map((q, i) => (answers[q.id] ? -1 : i))
    .filter((i) => i !== -1);
  const unansweredNumbers = unansweredIndices.map((i) => i + 1);
  const nextUnanswered =
    unansweredIndices.find((i) => i > currentIndex) ?? unansweredIndices[0];

  return (
    <div className="flex flex-1 flex-col">
      <header
        className="sticky top-0 z-20 backdrop-blur-md"
        style={{
          backgroundColor: "var(--s8-surface)",
          borderBottom: "1px solid var(--s8-border)",
        }}
      >
        <div className="flex h-14 items-center justify-between gap-2 px-4">
          <button
            type="button"
            onClick={() => setShowPalette(true)}
            className="tap-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold tabular-nums"
            style={{
              backgroundColor: "var(--s8-elevated)",
              color: "var(--s8-text)",
              border: "1px solid var(--s8-border)",
            }}
          >
            <LayoutGrid className="h-3.5 w-3.5" style={{ color: "var(--s8-sage)" }} strokeWidth={1.8} />
            {currentIndex + 1}/{total}
          </button>

          <div
            role="timer"
            aria-label="Time remaining"
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1 font-mono text-xs font-bold tabular-nums"
            style={
              timeLeft < 60
                ? {
                    backgroundColor: "var(--s8-danger-soft)",
                    color: "var(--s8-danger)",
                  }
                : {
                    backgroundColor: "var(--s8-elevated)",
                    color: "var(--s8-text)",
                    border: "1px solid var(--s8-border)",
                  }
            }
          >
            <Timer className="h-3.5 w-3.5" strokeWidth={1.7} />
            {formatTime(timeLeft)}
          </div>
        </div>

        {/* Segmented Progress Bar (Theme 08) */}
        <div className="flex gap-1 px-4 pb-2.5">
          {Array.from({ length: Math.min(12, total) }).map((_, i) => {
            const stepIndex = Math.floor(((currentIndex + 1) / total) * Math.min(12, total));
            const filled = i < Math.max(1, stepIndex);
            return (
              <div
                key={i}
                className="h-1.5 flex-1 rounded-full transition-all"
                style={{
                  backgroundColor: filled ? "var(--s8-sage)" : "var(--s8-border)",
                }}
              />
            );
          })}
        </div>
      </header>

      <div className="flex flex-1 flex-col justify-between gap-4 px-4 pb-5 pt-4">
        <div className="space-y-4">
          <div
            className="anim-enter rounded-[22px] p-4"
            style={{
              backgroundColor: "var(--s8-surface)",
              border: "1px solid var(--s8-border)",
            }}
          >
            <p className="mb-1.5 text-xs font-semibold" style={{ color: "var(--s8-sage)" }}>
              {quizData.topic}
            </p>
            <h2 className="text-[15px] font-bold leading-relaxed">
              <MathText text={currentQ.question} />
            </h2>
          </div>

          <div className="space-y-2.5">
            {Object.entries(currentQ.options).map(([key, label]) => {
              const selected = answers[currentQ.id] === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setAnswer(currentQ.id, key)}
                  aria-pressed={selected}
                  className="tap-btn flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left transition-colors"
                  style={
                    selected
                      ? {
                          backgroundColor: "var(--s8-sage-soft)",
                          border: "1.5px solid var(--s8-sage)",
                        }
                      : {
                          backgroundColor: "var(--s8-surface)",
                          border: "1px solid var(--s8-border)",
                        }
                  }
                >
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-xs font-bold"
                    style={
                      selected
                        ? {
                            backgroundColor: "var(--s8-primary)",
                            color: "var(--s8-primary-fg)",
                          }
                        : {
                            backgroundColor: "var(--s8-elevated)",
                            color: "var(--s8-text)",
                            border: "1px solid var(--s8-border)",
                          }
                    }
                  >
                    {selected ? "✓" : key}
                  </span>
                  <span className="flex-1 text-sm font-medium">
                    <MathText text={label} />
                  </span>
                  {selected && (
                    <Check className="h-4 w-4 shrink-0" style={{ color: "var(--s8-sage)" }} strokeWidth={2.2} />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => toggleFlag(currentQ.id)}
              aria-pressed={isFlagged}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                isFlagged
                  ? "border-amber-300 bg-amber-50 text-amber-800"
                  : "border-slate-900/10 bg-white text-slate-600"
              }`}
            >
              <Flag className="h-3.5 w-3.5" strokeWidth={1.6} />
              Flag for review
            </button>

            <div className="flex items-center gap-3">
              {answers[currentQ.id] && (
                <button
                  type="button"
                  onClick={() => setAnswer(currentQ.id, null)}
                  className="text-xs font-medium text-slate-500 underline underline-offset-4"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setFeedbackOpen((o) => !o)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.6} />
                Feedback
              </button>
            </div>
          </div>

          {feedbackOpen && (
            <div className="rounded-2xl border border-slate-900/[0.08] bg-white p-3.5">
              <textarea
                value={feedbackDrafts[currentQ.id] || ""}
                onChange={(e) => {
                  const val = e.target.value;
                  setFeedbackDrafts((p) => ({ ...p, [currentQ.id]: val }));
                  setFeedbackStatus((p) => ({ ...p, [currentQ.id]: undefined }));
                }}
                rows={2}
                maxLength={1000}
                placeholder="Report an issue with this question"
                className="w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
              />
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[11px] tabular-nums text-slate-500">
                  {feedbackStatus[currentQ.id] === "success"
                    ? "Feedback sent"
                    : feedbackStatus[currentQ.id] === "error"
                      ? "Failed to send"
                      : `${(feedbackDrafts[currentQ.id] || "").length}/1000`}
                </span>
                <button
                  type="button"
                  disabled={
                    !feedbackDrafts[currentQ.id]?.trim() ||
                    !!feedbackSending[currentQ.id]
                  }
                  onClick={() => handleSubmitFeedback(currentQ.id)}
                  className="rounded-xl bg-slate-700 px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-40"
                >
                  {feedbackSending[currentQ.id] ? "Sending..." : "Send"}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-2.5 pt-3" style={{ borderTop: "1px solid var(--s8-border)" }}>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
              disabled={currentIndex === 0}
              className="tap-btn flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl text-xs font-semibold disabled:opacity-40"
              style={{
                backgroundColor: "var(--s8-surface)",
                color: "var(--s8-text)",
                border: "1px solid var(--s8-border)",
              }}
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.8} />
              Previous
            </button>

            <button
              type="button"
              onClick={() => {
                if (currentIndex < total - 1) setCurrentIndex((i) => i + 1);
                else setShowConfirmModal(true);
              }}
              className="tap-btn flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl text-xs font-bold"
              style={{
                backgroundColor: "var(--s8-primary)",
                color: "var(--s8-primary-fg)",
              }}
            >
              {currentIndex < total - 1 ? (
                <>
                  Next
                  <ArrowRight className="h-4 w-4" strokeWidth={1.85} />
                </>
              ) : (
                <>
                  <CheckCircle className="h-4 w-4" strokeWidth={1.8} />
                  Finish Quiz
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowConfirmModal(true)}
            disabled={submitting}
            className="tap-btn flex h-11 w-full items-center justify-center rounded-2xl text-xs font-bold tabular-nums"
            style={{
              backgroundColor: "var(--s8-sage-soft)",
              color: "var(--s8-sage)",
              border: "1px solid var(--s8-sage-border)",
            }}
          >
            Submit quiz ({answeredCount}/{total})
          </button>
        </div>
      </div>

      {showPalette && (
        <div
          onClick={() => setShowPalette(false)}
          className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/40 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-2xl border-t border-slate-900/[0.08] bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">All questions</h3>
              <button
                type="button"
                onClick={() => setShowPalette(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" strokeWidth={1.6} />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-3 text-[11px] tabular-nums text-slate-600">
              <span>Answered: {answeredCount}</span>
              <span>Flagged: {flaggedCount}</span>
              <span>Left: {total - answeredCount}</span>
            </div>

            <div className="mt-3 grid grid-cols-5 gap-2">
              {quizData.questions.map((q, idx) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    setCurrentIndex(idx);
                    setShowPalette(false);
                  }}
                  className={`flex aspect-square items-center justify-center rounded-xl border text-sm font-semibold tabular-nums ${
                    idx === currentIndex
                      ? "border-slate-700 bg-slate-700 text-white"
                      : flagged[q.id]
                        ? "border-amber-300 bg-amber-50 text-amber-800"
                        : answers[q.id]
                          ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                          : "border-slate-900/10 bg-[#f7f8fa] text-slate-600"
                  }`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>

            {nextUnanswered !== undefined && (
              <button
                type="button"
                onClick={() => {
                  setCurrentIndex(nextUnanswered);
                  setShowPalette(false);
                }}
                className="mt-4 flex h-10 w-full items-center justify-center rounded-xl border border-slate-900/10 bg-[#f7f8fa] text-xs font-semibold text-slate-800"
              >
                Jump to unanswered (Q{nextUnanswered + 1})
              </button>
            )}
          </div>
        </div>
      )}

      {showConfirmModal && (
        <div
          onClick={() => setShowConfirmModal(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-2xl border-t border-slate-900/[0.08] bg-white p-5 shadow-xl"
          >
            <h3 className="text-base font-semibold text-slate-900">Submit quiz</h3>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-emerald-50 p-3">
                <p className="text-lg font-semibold tabular-nums text-emerald-700">
                  {answeredCount}
                </p>
                <p className="text-[11px] text-emerald-700">Answered</p>
              </div>
              <div className="rounded-xl bg-[#f7f8fa] p-3">
                <p className="text-lg font-semibold tabular-nums text-slate-800">
                  {total - answeredCount}
                </p>
                <p className="text-[11px] text-slate-500">Unanswered</p>
              </div>
              <div className="rounded-xl bg-amber-50 p-3">
                <p className="text-lg font-semibold tabular-nums text-amber-700">
                  {flaggedCount}
                </p>
                <p className="text-[11px] text-amber-700">Flagged</p>
              </div>
            </div>

            {unansweredNumbers.length > 0 && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs font-medium text-amber-800">
                Unanswered: {unansweredNumbers.join(", ")}
              </p>
            )}

            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="h-11 rounded-xl border border-slate-900/10 text-sm font-medium text-slate-700"
              >
                Continue
              </button>
              <button
                type="button"
                onClick={handleSubmitQuiz}
                disabled={submitting}
                className="flex h-11 items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Grading...
                  </>
                ) : (
                  "Submit now"
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {submitting && !showConfirmModal && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-white/85 backdrop-blur-[2px]">
          <Loader2 className="h-7 w-7 animate-spin text-slate-700" />
          <p className="mt-3 text-sm font-medium text-slate-700">
            Submitting and grading...
          </p>
        </div>
      )}
    </div>
  );
}
