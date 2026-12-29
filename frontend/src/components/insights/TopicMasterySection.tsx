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
  isMobile = false,
}: {
  item: TopicMasteryItem;
  kind: "weak" | "strong";
  practicingKey: string | null;
  onPractice?: (item: TopicMasteryItem) => void;
  isMobile?: boolean;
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
      ? "text-emerald-600 dark:text-emerald-400"
      : pct < 50
      ? "text-rose-600 dark:text-rose-400"
      : "text-amber-600 dark:text-amber-400";

  return (
    <div
      className={
        isMobile
          ? "space-y-1.5 rounded-2xl p-3"
          : "space-y-1.5 rounded-2xl border border-[#E1E5DF] bg-[#EDF1EE] p-3.5 dark:border-white/10 dark:bg-[#1C1917]"
      }
      style={
        isMobile
          ? {
              backgroundColor: "var(--ob-soft)",
              border: "1px solid var(--ob-border)",
            }
          : undefined
      }
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <p
            className={
              isMobile
                ? "truncate text-xs font-bold"
                : "truncate text-xs font-semibold text-[#1A2320] dark:text-white sm:text-sm"
            }
            style={isMobile ? { color: "var(--ob-text)" } : undefined}
          >
            {item.topic}
          </p>
          <p
            className="mt-0.5 truncate text-[11px]"
            style={isMobile ? { color: "var(--ob-muted)" } : undefined}
          >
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
              className={
                isMobile
                  ? "tap-btn inline-flex min-h-[34px] items-center gap-1 rounded-full px-3 text-xs font-bold disabled:opacity-60"
                  : "inline-flex min-h-[36px] items-center gap-1 rounded-full bg-[#2F3E46] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 disabled:opacity-60"
              }
              style={
                isMobile
                  ? {
                      backgroundColor: "var(--ob-pill)",
                      color: "var(--ob-pill-fg)",
                    }
                  : undefined
              }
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

      <div
        className={isMobile ? "h-1.5 w-full overflow-hidden rounded-full" : "h-2 w-full overflow-hidden rounded-full bg-white dark:bg-white/10"}
        style={isMobile ? { backgroundColor: "var(--ob-card)" } : undefined}
      >
        <div
          style={{ width: `${Math.max(4, pct)}%` }}
          className={`h-full rounded-full transition-all duration-500 ${barClass}`}
        />
      </div>
    </div>
  );
}

const MASTERY_PAGE_SIZE = 4;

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
  const [weakLimit, setWeakLimit] = useState(MASTERY_PAGE_SIZE);
  const [strongLimit, setStrongLimit] = useState(MASTERY_PAGE_SIZE);
  const [showAllBadges, setShowAllBadges] = useState(false);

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
  const visibleWeak = insights.weak_topics.slice(0, weakLimit);
  const visibleStrong = insights.strong_topics.slice(0, strongLimit);
  const visibleBadges = isMobile && !showAllBadges ? badges.slice(0, 4) : badges;

  return (
    <section
      aria-label="Streak and topic mastery"
      className={isMobile ? "space-y-3" : "space-y-4"}
    >
      {/* Streak, XP, Tier & Fix My Mistakes banner */}
      <div
        className={
          isMobile
            ? "rounded-[22px] p-4 space-y-3"
            : "rounded-3xl border border-[#E1E5DF] bg-white p-5 space-y-4 dark:border-white/15 dark:bg-[#24211F]"
        }
        style={
          isMobile
            ? {
                backgroundColor: "var(--ob-card)",
                border: "1px solid var(--ob-border)",
              }
            : { boxShadow: "var(--card-shadow)" }
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200 sm:text-sm">
              <span aria-hidden="true">🔥</span>
              <span className="tabular-nums">{insights.current_streak_days} Day Streak</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#EDF1EE] px-3 py-1.5 text-xs font-semibold text-[#2F3E46] dark:bg-indigo-500/15 dark:text-indigo-200 sm:text-sm">
              <span aria-hidden="true">⭐</span>
              <span className="tabular-nums">{insights.total_xp} XP</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#52796F]/15 px-3 py-1.5 text-xs font-semibold text-[#2F3E46] dark:bg-emerald-500/15 dark:text-emerald-200 sm:text-sm">
              <span aria-hidden="true">🏅</span>
              <span>{insights.tier}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#EDF1EE] px-3 py-1.5 text-xs font-semibold text-[#1A2320] dark:bg-white/10 dark:text-white sm:text-sm">
              <span className="tabular-nums">{accuracy}% Accuracy</span>
            </span>
          </div>

          {insights.mistake_bank_count > 0 && (
            <button
              type="button"
              onClick={startAllMistakes}
              disabled={practicingKey !== null}
              className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full bg-[#2F3E46] px-4 text-xs font-bold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 disabled:opacity-60 ${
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
            className={
              isMobile
                ? "rounded-[22px] p-4"
                : "rounded-3xl border border-[#E1E5DF] bg-white p-5 dark:border-white/15 dark:bg-[#24211F]"
            }
            style={
              isMobile
                ? {
                    backgroundColor: "var(--ob-card)",
                    border: "1px solid var(--ob-border)",
                  }
                : { boxShadow: "var(--card-shadow)" }
            }
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <div>
                  <h3
                    className="text-xs font-bold sm:text-sm"
                    style={isMobile ? { color: "var(--ob-text)" } : undefined}
                  >
                    Weak Topics
                  </h3>
                  <p
                    className="text-[11px]"
                    style={isMobile ? { color: "var(--ob-muted)" } : undefined}
                  >
                    Focus here to boost accuracy fast
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                {insights.weak_topics.length}
              </span>
            </div>

            {hasWeak ? (
              <div className="space-y-2.5">
                {visibleWeak.map((item) => (
                  <TopicRow
                    key={`${item.subject}-${item.topic}`}
                    item={item}
                    kind="weak"
                    practicingKey={practicingKey}
                    onPractice={startPractice}
                    isMobile={isMobile}
                  />
                ))}
                {insights.weak_topics.length > weakLimit && (
                  <button
                    type="button"
                    onClick={() => setWeakLimit((n) => n + MASTERY_PAGE_SIZE)}
                    className={
                      isMobile
                        ? "tap-btn w-full rounded-full py-2 text-xs font-bold"
                        : "w-full rounded-full border border-[#E1E5DF] bg-[#EDF1EE] py-2 text-xs font-semibold text-[#1A2320] transition hover:bg-[#E1E5DF] dark:border-white/15 dark:bg-white/10 dark:text-white"
                    }
                    style={
                      isMobile
                        ? {
                            backgroundColor: "var(--ob-soft)",
                            border: "1px solid var(--ob-border)",
                            color: "var(--ob-text)",
                          }
                        : undefined
                    }
                  >
                    Load more weak topics ({insights.weak_topics.length - weakLimit} left)
                  </button>
                )}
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
            className={
              isMobile
                ? "rounded-[22px] p-4"
                : "rounded-3xl border border-[#E1E5DF] bg-white p-5 dark:border-white/15 dark:bg-[#24211F]"
            }
            style={
              isMobile
                ? {
                    backgroundColor: "var(--ob-card)",
                    border: "1px solid var(--ob-border)",
                  }
                : { boxShadow: "var(--card-shadow)" }
            }
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                  <Award className="h-4 w-4" />
                </span>
                <div>
                  <h3
                    className="text-xs font-bold sm:text-sm"
                    style={isMobile ? { color: "var(--ob-text)" } : undefined}
                  >
                    Strong Topics
                  </h3>
                  <p
                    className="text-[11px]"
                    style={isMobile ? { color: "var(--ob-muted)" } : undefined}
                  >
                    Topics where your accuracy shines
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                {insights.strong_topics.length}
              </span>
            </div>

            {hasStrong ? (
              <div className="space-y-2.5">
                {visibleStrong.map((item) => (
                  <TopicRow
                    key={`${item.subject}-${item.topic}`}
                    item={item}
                    kind="strong"
                    practicingKey={practicingKey}
                    isMobile={isMobile}
                  />
                ))}
                {insights.strong_topics.length > strongLimit && (
                  <button
                    type="button"
                    onClick={() => setStrongLimit((n) => n + MASTERY_PAGE_SIZE)}
                    className={
                      isMobile
                        ? "tap-btn w-full rounded-full py-2 text-xs font-bold"
                        : "w-full rounded-full border border-[#E1E5DF] bg-[#EDF1EE] py-2 text-xs font-semibold text-[#1A2320] transition hover:bg-[#E1E5DF] dark:border-white/15 dark:bg-white/10 dark:text-white"
                    }
                    style={
                      isMobile
                        ? {
                            backgroundColor: "var(--ob-soft)",
                            border: "1px solid var(--ob-border)",
                            color: "var(--ob-text)",
                          }
                        : undefined
                    }
                  >
                    Load more strong topics ({insights.strong_topics.length - strongLimit} left)
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-[#EDF1EE] p-3 text-xs text-[#5C6B64] dark:bg-white/10 dark:text-stone-300">
                Complete a few more quizzes to unlock your strong topic mastery badges.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Learner Badges (11 milestones from /quiz/insights) */}
      <div
        className={
          isMobile
            ? "rounded-[22px] p-4"
            : "rounded-3xl border border-[#E1E5DF] bg-white p-5 dark:border-white/15 dark:bg-[#24211F]"
        }
        style={
          isMobile
            ? {
                backgroundColor: "var(--ob-card)",
                border: "1px solid var(--ob-border)",
              }
            : { boxShadow: "var(--card-shadow)" }
        }
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h3
              className="text-xs font-bold sm:text-sm"
              style={isMobile ? { color: "var(--ob-text)" } : undefined}
            >
              Learner Badges
            </h3>
            <p
              className="text-[11px]"
              style={isMobile ? { color: "var(--ob-muted)" } : undefined}
            >
              Milestones across streaks, accuracy &amp; XP
            </p>
          </div>
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            {unlockedCount}/{totalBadgesCount} Unlocked
          </span>
        </div>

        <div className={isMobile ? "grid grid-cols-2 gap-2" : "grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6"}>
          {visibleBadges.map((b) => (
            <div
              key={b.id}
              title={b.description || b.name}
              className={
                isMobile
                  ? `rounded-2xl p-2.5 text-center transition ${b.unlocked ? "" : "opacity-65"}`
                  : `rounded-2xl border p-2.5 text-center transition ${
                      b.unlocked
                        ? "border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-500/15"
                        : "border-[#E1E5DF] bg-[#EDF1EE] opacity-65 dark:border-white/10 dark:bg-white/5"
                    }`
              }
              style={
                isMobile
                  ? {
                      backgroundColor: b.unlocked ? "var(--ob-ok-soft)" : "var(--ob-soft)",
                      border: `1px solid ${b.unlocked ? "var(--ob-ok)" : "var(--ob-border)"}`,
                    }
                  : undefined
              }
            >
              <div className="text-xl leading-none">{b.icon}</div>
              <p
                className="mt-1.5 truncate text-[11px] font-bold"
                style={isMobile ? { color: "var(--ob-text)" } : undefined}
              >
                {b.name}
              </p>
              <span
                className={`mt-1 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  b.unlocked
                    ? "bg-emerald-600 text-white"
                    : isMobile
                      ? ""
                      : "bg-white text-[#5C6B64] dark:bg-white/10 dark:text-stone-300"
                }`}
                style={
                  !b.unlocked && isMobile
                    ? { backgroundColor: "var(--ob-card)", color: "var(--ob-muted)" }
                    : undefined
                }
              >
                {b.unlocked ? "Unlocked" : b.progress}
              </span>
            </div>
          ))}
        </div>

        {isMobile && badges.length > 4 && (
          <button
            type="button"
            onClick={() => setShowAllBadges((v) => !v)}
            className="tap-btn mt-2.5 w-full rounded-full py-2 text-xs font-bold"
            style={{
              backgroundColor: "var(--ob-soft)",
              border: "1px solid var(--ob-border)",
              color: "var(--ob-text)",
            }}
          >
            {showAllBadges ? "Show fewer badges" : `Load more badges (${badges.length - 4} more)`}
          </button>
        )}
      </div>
    </section>
  );
}
