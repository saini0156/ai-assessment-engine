"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  CheckCircle2,
  Loader2,
  Sparkles,
  Wrench,
} from "lucide-react";
import { startFixMistakesQuiz } from "@/lib/fixMistakes";
import { computeLearnerBadges } from "@/lib/badges";
import type { QuizInsightsResponse, TopicMasteryItem } from "@/types";

function TopicRow({
  item,
  kind,
  practicingKey,
  onPractice,
}: {
  item: TopicMasteryItem;
  kind: "weak" | "strong";
  practicingKey: string | null;
  onPractice?: (item: TopicMasteryItem) => void;
}) {
  const pct = Math.min(100, Math.max(0, Math.round(item.accuracy_pct * 10) / 10));
  const key = `${item.subject}::${item.topic}`;
  const isLoading = practicingKey === key;

  const barClass =
    kind === "strong"
      ? "bg-emerald-500"
      : pct < 50
      ? "bg-rose-500"
      : "bg-amber-500";
  const pctColor =
    kind === "strong"
      ? "text-emerald-700"
      : pct < 50
      ? "text-rose-700"
      : "text-amber-700";

  return (
    <div className="space-y-1.5 rounded-xl border border-slate-900/[0.06] bg-[#f7f8fa] p-3">
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-slate-900 sm:text-sm">
            {item.topic}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {item.subject} · {item.correct_count}/{item.attempts} correct
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className={`text-xs font-bold tabular-nums sm:text-sm ${pctColor}`}>
            {pct}%
          </span>

          {kind === "weak" && onPractice && (
            <button
              type="button"
              onClick={() => onPractice(item)}
              disabled={practicingKey !== null}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
            >
              {isLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <>
                  Practice
                  <ArrowRight className="h-3 w-3" />
                </>
              )}
            </button>
          )}
        </div>
      </div>

      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/80">
        <div
          style={{ width: `${Math.max(4, pct)}%` }}
          className={`h-full rounded-full transition-all duration-500 ${barClass}`}
        />
      </div>
    </div>
  );
}

export function TopicMasterySection({
  insights,
  variant = "desktop",
}: {
  insights: QuizInsightsResponse | null;
  variant?: "desktop" | "mobile";
}) {
  const router = useRouter();
  const [practicingKey, setPracticingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!insights) return null;

  const hasWeak = insights.weak_topics.length > 0;
  const hasStrong = insights.strong_topics.length > 0;
  const accuracy = Math.round(insights.overall_accuracy_pct * 10) / 10;
  const badges = computeLearnerBadges(insights);
  const unlockedCount =
    insights.unlocked_badges_count ?? badges.filter((b) => b.unlocked).length;
  const totalBadgesCount = insights.total_badges_count ?? badges.length;

  const startPractice = async (item: TopicMasteryItem) => {
    const key = `${item.subject}::${item.topic}`;
    setPracticingKey(key);
    setNotice(null);
    const res = await startFixMistakesQuiz({
      subject: item.subject,
      topic: item.topic,
      count: 10,
    });
    if (res.ok) {
      router.push(`/quiz/${res.quizSessionId}`);
      return;
    }
    if (res.empty) {
      const params = new URLSearchParams({ subject: item.subject, topic: item.topic });
      router.push(`/quiz/new?${params.toString()}`);
      return;
    }
    setNotice(res.message);
    setPracticingKey(null);
  };

  const startAllMistakes = async () => {
    setPracticingKey("__all__");
    setNotice(null);
    const res = await startFixMistakesQuiz({ count: 10 });
    if (res.ok) {
      router.push(`/quiz/${res.quizSessionId}`);
      return;
    }
    setNotice(res.message);
    setPracticingKey(null);
  };

  const isMobile = variant === "mobile";

  return (
    <section
      aria-label="Streak and topic mastery"
      className={isMobile ? "space-y-3" : "space-y-4"}
    >
      {/* Streak, XP, Tier & Fix My Mistakes banner */}
      <div
        className={`rounded-2xl border bg-white shadow-sm ${
          isMobile
            ? "border-slate-900/[0.08] p-3.5 space-y-3"
            : "border-stone-200 p-5 space-y-4"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 sm:text-sm">
              <span aria-hidden="true">🔥</span>
              <span className="tabular-nums">{insights.current_streak_days} Day Streak</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900 sm:text-sm">
              <span aria-hidden="true">⭐</span>
              <span className="tabular-nums">{insights.total_xp} XP</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 sm:text-sm">
              <span aria-hidden="true">🏅</span>
              <span>{insights.tier}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-800 sm:text-sm">
              <span className="tabular-nums">{accuracy}% Accuracy</span>
            </span>
          </div>

          {insights.mistake_bank_count > 0 && (
            <button
              type="button"
              onClick={startAllMistakes}
              disabled={practicingKey !== null}
              className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-bold text-white transition hover:bg-amber-600 disabled:opacity-60 ${
                isMobile ? "w-full" : ""
              }`}
            >
              {practicingKey === "__all__" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Building revision quiz...
                </>
              ) : (
                <>
                  <Wrench className="h-3.5 w-3.5" />
                  Fix My Mistakes ({insights.mistake_bank_count})
                </>
              )}
            </button>
          )}
        </div>

        {notice && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Weak & Strong Topics Grid */}
      {(hasWeak || hasStrong) && (
        <div
          className={
            isMobile
              ? "space-y-3"
              : "grid gap-4 lg:grid-cols-2"
          }
        >
          {/* Weak Topics */}
          <div
            className={`rounded-2xl border bg-white ${
              isMobile ? "border-slate-900/[0.08] p-4" : "border-stone-200 p-5 shadow-sm"
            }`}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-xs font-bold text-slate-900 sm:text-sm">
                    Weak Topics
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Focus here to boost accuracy fast
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                {insights.weak_topics.length}
              </span>
            </div>

            {hasWeak ? (
              <div className="space-y-2.5">
                {insights.weak_topics.map((item) => (
                  <TopicRow
                    key={`${item.subject}-${item.topic}`}
                    item={item}
                    kind="weak"
                    practicingKey={practicingKey}
                    onPractice={startPractice}
                  />
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs font-medium text-emerald-800">
                <Sparkles className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>No weak topics right now — keep up the momentum!</span>
              </div>
            )}
          </div>

          {/* Strong Topics */}
          <div
            className={`rounded-2xl border bg-white ${
              isMobile ? "border-slate-900/[0.08] p-4" : "border-stone-200 p-5 shadow-sm"
            }`}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                  <Award className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-xs font-bold text-slate-900 sm:text-sm">
                    Strong Topics
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Topics where your accuracy shines
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                {insights.strong_topics.length}
              </span>
            </div>

            {hasStrong ? (
              <div className="space-y-2.5">
                {insights.strong_topics.map((item) => (
                  <TopicRow
                    key={`${item.subject}-${item.topic}`}
                    item={item}
                    kind="strong"
                    practicingKey={practicingKey}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-xl bg-[#f7f8fa] p-3 text-xs text-slate-500">
                Complete a few more quizzes to unlock your strong topic mastery badges.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Learner Badges (11 milestones from /quiz/insights) */}
      <div
        className={`rounded-2xl border bg-white ${
          isMobile ? "border-slate-900/[0.08] p-4" : "border-stone-200 p-5 shadow-sm"
        }`}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-900 sm:text-sm">
              Learner Badges
            </h3>
            <p className="text-[11px] text-slate-500">
              Milestones across streaks, accuracy &amp; XP
            </p>
          </div>
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
            {unlockedCount}/{totalBadgesCount} Unlocked
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
          {badges.map((b) => (
            <div
              key={b.id}
              title={b.description || b.name}
              className={`rounded-xl border p-2.5 text-center transition ${
                b.unlocked
                  ? "border-emerald-200 bg-emerald-50/70"
                  : "border-slate-900/[0.06] bg-[#f7f8fa] opacity-60"
              }`}
            >
              <div className="text-xl leading-none">{b.icon}</div>
              <p className="mt-1.5 truncate text-[11px] font-bold text-slate-900">
                {b.name}
              </p>
              <span
                className={`mt-1 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  b.unlocked
                    ? "bg-emerald-600 text-white"
                    : "bg-slate-200/80 text-slate-600"
                }`}
              >
                {b.unlocked ? "Unlocked" : b.progress}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
