"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Award,
  BarChart3,
  Crown,
  RefreshCw,
  Trophy,
  Users,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import { computeLearnerBadges } from "@/lib/badges";
import { fetchInsightsWithFallback } from "@/lib/insightsFallback";
import { startFixMistakesQuiz } from "@/lib/fixMistakes";
import {
  MobileBottomNav,
  MobileStudentHeader,
} from "@/components/mobile/MobileShell";
import { MobileDropdown } from "@/components/mobile/MobileDropdown";
import type {
  AdminUserHistoryItem,
  LeaderboardPeriod,
  LeaderboardResponse,
  QuizInsightsResponse,
  TopicLeaderboardResponse,
} from "@/types";

type Row = {
  id: string;
  rank: number;
  name: string;
  meta: string;
  value: string;
};

type BoardData = { rows: Row[]; me: Row | null; total: number };

const PERIODS: { id: LeaderboardPeriod; label: string }[] = [
  { id: "week", label: "Weekly" },
  { id: "month", label: "Monthly" },
  { id: "all", label: "All time" },
];

const toPointsBoard = (res: LeaderboardResponse): BoardData => {
  const toRow = (e: LeaderboardResponse["entries"][number]): Row => ({
    id: e.user_id,
    rank: e.rank,
    name: e.display_name,
    meta: `${e.quizzes_taken} ${e.quizzes_taken === 1 ? "quiz" : "quizzes"}${
      e.avg_score === null ? "" : ` · ${Math.round(e.avg_score)}% avg`
    }`,
    value: `${e.points} pts`,
  });
  return {
    rows: res.entries.map(toRow),
    me: res.me ? toRow(res.me) : null,
    total: res.total_participants,
  };
};

const toTopicBoard = (res: TopicLeaderboardResponse): BoardData => {
  const toRow = (e: TopicLeaderboardResponse["entries"][number]): Row => ({
    id: e.user_id,
    rank: e.rank,
    name: e.display_name,
    meta: `${e.difficulty} · ${e.correct_count}/${e.total_questions}`,
    value: `${e.points} pts`,
  });
  return {
    rows: res.entries.map(toRow),
    me: res.me ? toRow(res.me) : null,
    total: res.total_participants,
  };
};

const initials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
};

export function MobileLeaderboardView() {
  const [viewTab, setViewTab] = useState<"badges" | "leaderboard">("leaderboard");
  const [tab, setTab] = useState<"points" | "topic">("points");
  const [period, setPeriod] = useState<LeaderboardPeriod>("week");
  const [entries, setEntries] = useState<SubjectEntry[]>([]);
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [board, setBoard] = useState<BoardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [insights, setInsights] = useState<QuizInsightsResponse | null>(null);
  const [history, setHistory] = useState<AdminUserHistoryItem[]>([]);
  const [privateDocsCount, setPrivateDocsCount] = useState(0);
  const [badgesLoading, setBadgesLoading] = useState(false);
  const [startingFix, setStartingFix] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const q = new URLSearchParams(window.location.search).get("tab");
      if (q === "badges") setViewTab("badges");
    }
    const sess = getSession();
    const user = sess?.user ?? null;
    setIsSignedIn(Boolean(sess?.access_token && user));
    setIsAdmin(user?.role === "admin");
    if (!sess?.access_token) return;

    let cancelled = false;
    setBadgesLoading(true);
    Promise.all([
      apiClient.getMyQuizHistory().catch(() => [] as AdminUserHistoryItem[]),
      apiClient.getMyDocuments().catch(() => []),
      fetchInsightsWithFallback().catch(() => null),
    ])
      .then(async ([hist, docs, ins]) => {
        if (cancelled) return;
        const safeHist = Array.isArray(hist) ? hist : [];
        setHistory(safeHist);
        setPrivateDocsCount(Array.isArray(docs) ? docs.length : 0);
        if (ins) {
          setInsights(ins);
        } else if (safeHist.length > 0) {
          const derived = await fetchInsightsWithFallback(safeHist).catch(() => null);
          if (!cancelled && derived) setInsights(derived);
        }
      })
      .finally(() => {
        if (!cancelled) setBadgesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const topicDetails = useMemo(
    () => entries.find((e) => e.name === subject)?.details ?? [],
    [entries, subject]
  );

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getSubjects()
      .then((raw) => {
        if (cancelled) return;
        const list = normalizeSubjects(raw);
        setEntries(list);
        if (list[0]) {
          setSubject(list[0].name);
          setTopic(list[0].topics[0] ?? "");
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (tab === "topic" && (!subject || !topic)) {
      setBoard(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const req =
      tab === "points"
        ? apiClient.getLeaderboard(period).then(toPointsBoard)
        : apiClient.getTopicLeaderboard(subject, topic, period).then(toTopicBoard);

    req
      .then((b) => !cancelled && setBoard(b))
      .catch((err: any) =>
        !cancelled && setError(err?.message || "Failed to load leaderboard")
      )
      .finally(() => !cancelled && setLoading(false));

    return () => {
      cancelled = true;
    };
  }, [tab, period, subject, topic, attempt]);

  const top3 = board?.rows.slice(0, 3) ?? [];
  const rest = board?.rows.slice(3) ?? [];
  const myId = board?.me?.id;
  const meInRows = !myId || (board?.rows.some((r) => r.id === myId) ?? false);

  const badges = useMemo(
    () => computeLearnerBadges(insights, history, privateDocsCount),
    [insights, history, privateDocsCount]
  );
  const unlockedCount = badges.filter((b) => b.unlocked).length;

  const topicBars = useMemo(() => {
    const combined = [
      ...(insights?.strong_topics ?? []),
      ...(insights?.weak_topics ?? []),
    ];
    if (combined.length > 0) {
      return combined.slice(0, 5).map((t) => ({
        label: t.topic || t.subject,
        pct: Math.round(t.accuracy_pct ?? 0),
      }));
    }
    const bySubj = new Map<string, { sum: number; count: number }>();
    for (const h of history) {
      const k = h.subject || "General";
      const cur = bySubj.get(k) ?? { sum: 0, count: 0 };
      cur.sum += Number(h.score_percentage) || 0;
      cur.count += 1;
      bySubj.set(k, cur);
    }
    return Array.from(bySubj.entries())
      .slice(0, 5)
      .map(([label, v]) => ({
        label,
        pct: Math.round(v.sum / Math.max(1, v.count)),
      }));
  }, [insights, history]);

  const weeklyChartBars = useMemo(() => {
    const labels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    if (!history.length) {
      return labels.map((day, idx) => ({
        day,
        bankPct: 48 + ((idx * 11) % 35),
        aiPct: 36 + ((idx * 13) % 38),
      }));
    }
    return labels.map((day, idx) => {
      const slice = history.slice(idx * 2, idx * 2 + 2);
      const bank = slice[0] ? Math.max(18, Math.round(slice[0].score_percentage)) : 45 + idx * 5;
      const ai = slice[1] ? Math.max(18, Math.round(slice[1].score_percentage)) : 35 + idx * 6;
      return { day, bankPct: Math.min(100, bank), aiPct: Math.min(100, ai) };
    });
  }, [history]);

  const handleQuickFixMistakes = async () => {
    setStartingFix(true);
    const res = await startFixMistakesQuiz({ count: 10 });
    if (res.ok && typeof window !== "undefined") {
      window.location.href = `/quiz/${res.quizSessionId}`;
      return;
    }
    setStartingFix(false);
  };

  const podiumOrder = [
    { idx: 1, place: 2, height: "h-20", isFirst: false },
    { idx: 0, place: 1, height: "h-28", isFirst: true },
    { idx: 2, place: 3, height: "h-16", isFirst: false },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <MobileStudentHeader
        isAdmin={isAdmin}
        streakDays={insights?.current_streak_days ?? 0}
        totalXp={insights?.total_xp ?? 0}
      />

      <div className="flex-1 space-y-3.5 p-4 pb-6">
        {/* Top Mode Switch: Insights & Badges | Leaderboard */}
        <div
          className="grid grid-cols-2 rounded-full p-1 text-xs font-bold"
          style={{ backgroundColor: "var(--ob-soft)" }}
        >
          {(
            [
              { id: "badges", label: "Insights & Badges" },
              { id: "leaderboard", label: "Leaderboard" },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setViewTab(m.id)}
              className="tap-btn min-h-[40px] rounded-full font-bold transition-colors"
              style={
                viewTab === m.id
                  ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                  : { color: "var(--ob-muted)" }
              }
            >
              {m.label}
            </button>
          ))}
        </div>

        {viewTab === "badges" ? (
          <div className="space-y-4">
            {!isSignedIn ? (
              <div
                className="rounded-2xl p-6 text-center"
                style={{
                  backgroundColor: "var(--s8-surface)",
                  border: "1px solid var(--s8-border)",
                }}
              >
                <Award className="mx-auto h-8 w-8" style={{ color: "var(--s8-sage)" }} />
                <p className="mt-2 text-sm font-extrabold" style={{ color: "var(--s8-text)" }}>
                  Sign in to track your badges
                </p>
                <p className="mt-1 text-xs" style={{ color: "var(--s8-muted)" }}>
                  Unlock streaks, topic mastery & all 11 learner milestones.
                </p>
                <Link
                  href="/login"
                  className="tap-btn mt-4 inline-flex min-h-[42px] items-center justify-center rounded-xl px-5 text-xs font-bold"
                  style={{
                    backgroundColor: "var(--s8-primary)",
                    color: "var(--s8-primary-fg)",
                  }}
                >
                  Log in to continue
                </Link>
              </div>
            ) : (
              <>
                {/* 3 KPI Summary */}
                <div className="grid grid-cols-3 gap-2">
                  {[
                    {
                      val: `${Math.round(insights?.overall_accuracy_pct ?? 0)}%`,
                      lbl: "Accuracy",
                      color: "var(--s8-sage)",
                    },
                    {
                      val: board?.me ? `#${board.me.rank}` : "—",
                      lbl: "My Rank",
                      color: "#D97706",
                    },
                    {
                      val: String(insights?.total_quizzes ?? history.length),
                      lbl: "Quizzes",
                      color: "var(--s8-text)",
                    },
                  ].map((k) => (
                    <div
                      key={k.lbl}
                      className="rounded-2xl px-2 py-3 text-center"
                      style={{
                        backgroundColor: "var(--s8-surface)",
                        border: "1px solid var(--s8-border)",
                      }}
                    >
                      <p
                        className="text-lg font-extrabold tabular-nums"
                        style={{ color: k.color }}
                      >
                        {badgesLoading ? "…" : k.val}
                      </p>
                      <p className="mt-0.5 text-[10px] font-semibold" style={{ color: "var(--s8-muted)" }}>
                        {k.lbl}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Weekly Activity Pill Bar Chart */}
                <div
                  className="space-y-3 rounded-3xl p-4"
                  style={{
                    backgroundColor: "var(--surface)",
                    border: "1px solid var(--border)",
                    boxShadow: "var(--card-shadow)",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold">Overview</span>
                    <span
                      className="rounded-xl px-3 py-1 text-xs font-semibold"
                      style={{ border: "1px solid var(--border)", color: "var(--muted)" }}
                    >
                      Week
                    </span>
                  </div>
                  <div className="grid h-36 grid-cols-6 items-end gap-2 px-1 pt-2">
                    {weeklyChartBars.map((bar) => (
                      <div key={bar.day} className="flex h-full flex-col items-center justify-end gap-1.5">
                        <div className="flex h-24 items-end gap-1">
                          <div
                            className="w-2.5 rounded-full transition-all duration-500"
                            style={{ height: `${bar.bankPct}%`, backgroundColor: "var(--chart-a)" }}
                          />
                          <div
                            className="w-2.5 rounded-full transition-all duration-500"
                            style={{ height: `${bar.aiPct}%`, backgroundColor: "var(--chart-b)" }}
                          />
                        </div>
                        <span className="text-[11px]" style={{ color: "var(--muted)" }}>
                          {bar.day}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-center gap-5 text-xs font-semibold">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: "var(--chart-a)" }} />
                      Bank Quizzes
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: "var(--chart-b)" }} />
                      AI Quizzes
                    </span>
                  </div>
                </div>

                {/* 2-Col Split Cards: Strong Topics | Missed Items */}
                <div className="grid grid-cols-2 gap-3">
                  <div
                    className="rounded-3xl p-4 text-white"
                    style={{
                      backgroundColor: "var(--split-left)",
                      border: "1px solid var(--border)",
                      boxShadow: "var(--card-shadow)",
                    }}
                  >
                    <div className="mb-4 flex h-7 w-7 items-center justify-center rounded-full bg-white text-xs font-bold text-gray-900">
                      ↓
                    </div>
                    <div className="text-xs opacity-80">Strong Topics</div>
                    <div className="mt-0.5 text-lg font-extrabold tabular-nums">
                      {insights?.strong_topics?.[0]
                        ? `${Math.round(insights.strong_topics[0].accuracy_pct)}%`
                        : `${Math.round(insights?.overall_accuracy_pct ?? 0)}%`}
                    </div>
                    <div className="mt-1 truncate text-xs opacity-80">
                      {insights?.strong_topics?.[0]?.topic || "Keep practicing"}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleQuickFixMistakes()}
                    disabled={startingFix}
                    className="tap-btn rounded-3xl p-4 text-left text-white disabled:opacity-60"
                    style={{
                      backgroundColor: "var(--split-right)",
                      border: "1px solid var(--border)",
                      boxShadow: "var(--card-shadow)",
                    }}
                  >
                    <div className="mb-4 flex h-7 w-7 items-center justify-center rounded-full bg-white text-xs font-bold text-gray-900">
                      ↑
                    </div>
                    <div className="text-xs opacity-85">Missed Items</div>
                    <div className="mt-0.5 text-lg font-extrabold tabular-nums">
                      {insights?.mistake_bank_count ?? 0} Qs
                    </div>
                    <div className="mt-1 text-xs opacity-85">
                      {startingFix ? "Opening quiz..." : "Tap to Fix Now"}
                    </div>
                  </button>
                </div>

                {/* Topic Mastery Bars */}
                <div
                  className="rounded-2xl p-4"
                  style={{
                    backgroundColor: "var(--s8-surface)",
                    border: "1px solid var(--s8-border)",
                  }}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold" style={{ color: "var(--s8-text)" }}>
                      <BarChart3 className="h-4 w-4" style={{ color: "var(--s8-sage)" }} />
                      Topic Mastery
                    </span>
                    <span className="text-[11px] font-medium" style={{ color: "var(--s8-muted)" }}>
                      Recent accuracy
                    </span>
                  </div>
                  {topicBars.length === 0 ? (
                    <p className="text-xs" style={{ color: "var(--s8-muted)" }}>
                      Complete a quiz to see topic mastery bars.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {topicBars.map((t) => {
                        const barColor =
                          t.pct >= 70
                            ? "var(--s8-sage)"
                            : t.pct >= 40
                            ? "#F59E0B"
                            : "#EF4444";
                        return (
                          <div key={t.label}>
                            <div className="mb-1 flex items-center justify-between text-[11px]">
                              <span className="max-w-[75%] truncate font-semibold" style={{ color: "var(--s8-text)" }}>
                                {t.label}
                              </span>
                              <span className="font-bold tabular-nums" style={{ color: barColor }}>
                                {t.pct}%
                              </span>
                            </div>
                            <div
                              className="h-1.5 w-full overflow-hidden rounded-full"
                              style={{ backgroundColor: "var(--s8-elevated)" }}
                            >
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: `${Math.min(100, Math.max(4, t.pct))}%`,
                                  backgroundColor: barColor,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 11 Learner Badges Grid */}
                <div>
                  <div className="mb-2.5 flex items-center justify-between">
                    <h2 className="text-sm font-extrabold" style={{ color: "var(--s8-text)" }}>
                      Learner Badges
                    </h2>
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[10px] font-bold"
                      style={{
                        backgroundColor: "var(--s8-sage-soft)",
                        color: "var(--s8-sage)",
                      }}
                    >
                      {unlockedCount}/{badges.length} Unlocked
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {badges.map((b) => (
                      <div
                        key={b.id}
                        className={`rounded-2xl p-2.5 text-center transition ${
                          b.unlocked ? "shimmer-wrap" : "opacity-55"
                        }`}
                        style={{
                          backgroundColor: b.unlocked
                            ? "var(--s8-sage-soft)"
                            : "var(--s8-surface)",
                          border: b.unlocked
                            ? "1.5px solid var(--s8-sage)"
                            : "1px solid var(--s8-border)",
                        }}
                      >
                        <div className="text-2xl leading-none">{b.icon}</div>
                        <p
                          className="mt-1.5 truncate text-[10px] font-extrabold"
                          style={{ color: "var(--s8-text)" }}
                        >
                          {b.name}
                        </p>
                        <span
                          className="mt-1 inline-block rounded-full px-1.5 py-0.5 text-[9px] font-bold tabular-nums"
                          style={{
                            backgroundColor: b.unlocked
                              ? "var(--s8-primary)"
                              : "var(--s8-elevated)",
                            color: b.unlocked ? "var(--s8-primary-fg)" : "var(--s8-muted)",
                          }}
                        >
                          {b.unlocked ? "Unlocked" : b.progress}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            <div
              className="grid grid-cols-2 rounded-full p-1 text-xs font-semibold"
              style={{ backgroundColor: "var(--ob-soft)" }}
            >
              {(
                [
                  { id: "points", label: "Total points" },
                  { id: "topic", label: "By topic" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className="tap-btn min-h-[36px] rounded-full font-bold transition-colors"
                  style={
                    tab === t.id
                      ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                      : { color: "var(--ob-muted)" }
                  }
                >
                  {t.label}
                </button>
              ))}
            </div>

        {tab === "topic" && (
          <div className="flex flex-col gap-2.5">
            <MobileDropdown
              ariaLabel="Select subject"
              value={subject}
              options={entries.map((e) => ({
                value: e.name,
                label: e.displayName,
              }))}
              onChange={(next) => {
                setSubject(next);
                setTopic(entries.find((x) => x.name === next)?.topics[0] ?? "");
              }}
              disabled={entries.length === 0}
              placeholder="Subject"
              triggerClassName="h-11 bg-white"
              minMenuWidth={280}
            />
            <MobileDropdown
              ariaLabel="Select topic"
              value={topic}
              options={topicDetails.map((d) => ({
                value: d.name,
                label: d.displayName,
              }))}
              onChange={setTopic}
              disabled={topicDetails.length === 0}
              placeholder="Topic"
              triggerClassName="h-11 bg-white"
              minMenuWidth={280}
            />
          </div>
        )}

        <div
          className="grid grid-cols-3 rounded-full p-1 text-xs font-semibold"
          style={{ backgroundColor: "var(--ob-soft)" }}
        >
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className="tap-btn min-h-[36px] rounded-full font-bold transition-colors"
              style={
                period === p.id
                  ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                  : { color: "var(--ob-muted)" }
              }
            >
              {p.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-center">
            <AlertCircle className="mx-auto h-7 w-7 text-rose-600" strokeWidth={1.6} />
            <p className="mt-2 text-xs font-medium text-rose-700">{error}</p>
            <button
              type="button"
              onClick={() => setAttempt((a) => a + 1)}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-4 py-1.5 text-xs font-semibold text-rose-700"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.6} />
              Retry
            </button>
          </div>
        )}

        {loading && !error && (
          <div className="space-y-4">
            <div className="flex items-end justify-center gap-2.5 pt-2">
              <div className="h-24 w-1/3 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
              <div className="h-32 w-1/3 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
              <div className="h-20 w-1/3 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
            </div>
            <div className="space-y-2">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-14 animate-pulse rounded-2xl"
                  style={{ backgroundColor: "var(--ob-soft)" }}
                />
              ))}
            </div>
          </div>
        )}

        {!loading && !error && board && board.rows.length === 0 && (
          <div
            className="rounded-2xl p-8 text-center"
            style={{
              backgroundColor: "var(--s8-surface)",
              border: "1px solid var(--s8-border)",
            }}
          >
            <Trophy className="mx-auto h-8 w-8 text-amber-500" strokeWidth={1.6} />
            <p className="mt-2 text-sm font-semibold" style={{ color: "var(--s8-text)" }}>
              No rankings yet
            </p>
            <p className="mt-1 text-xs" style={{ color: "var(--s8-muted)" }}>
              Complete a quiz to claim the top spot
            </p>
          </div>
        )}

        {!loading && !error && board && board.rows.length > 0 && (
          <div className="space-y-5">
            <div className="flex items-end justify-center gap-2.5 pt-2">
              {podiumOrder.map(({ idx, place, height, isFirst }) => {
                const r = top3[idx];
                if (!r) return <div key={place} className="w-1/3" />;
                const isMe = r.id === myId;
                return (
                  <div key={place} className="flex w-1/3 flex-col items-center text-center">
                    {place === 1 && (
                      <Crown className="mb-1 h-5 w-5 fill-amber-400 text-amber-500" />
                    )}
                    <span
                      className="flex h-11 w-11 items-center justify-center rounded-2xl text-xs font-extrabold"
                      style={
                        isMe
                          ? {
                              backgroundColor: "var(--s8-primary)",
                              color: "var(--s8-primary-fg)",
                              border: "1.5px solid var(--s8-sage)",
                            }
                          : {
                              backgroundColor: "var(--s8-surface)",
                              color: "var(--s8-text)",
                              border: "1px solid var(--s8-border)",
                            }
                      }
                    >
                      {initials(r.name)}
                    </span>
                    <p
                      className="mt-1.5 w-full truncate text-xs font-bold"
                      style={{ color: "var(--s8-text)" }}
                    >
                      {r.name}
                    </p>
                    <p
                      className="text-[11px] font-bold tabular-nums"
                      style={{ color: "var(--s8-sage)" }}
                    >
                      {r.value}
                    </p>
                    <div
                      className={`mt-2 flex w-full items-center justify-center rounded-t-2xl text-sm font-extrabold tabular-nums ${height} ${
                        isFirst ? "shimmer-wrap" : ""
                      }`}
                      style={
                        isFirst
                          ? {
                              backgroundColor: "var(--s8-sage-soft)",
                              border: "1.5px solid var(--s8-sage)",
                              color: "var(--s8-sage)",
                            }
                          : {
                              backgroundColor: "var(--s8-surface)",
                              border: "1px solid var(--s8-border)",
                              color: "var(--s8-muted)",
                            }
                      }
                    >
                      {place === 1 ? "🥇 1st" : place === 2 ? "🥈 2nd" : "🥉 3rd"}
                    </div>
                  </div>
                );
              })}
            </div>

            {rest.length > 0 || (board.me && !meInRows) ? (
              <div
                className="space-y-2 rounded-2xl p-3.5"
                style={{
                  backgroundColor: "var(--s8-surface)",
                  border: "1px solid var(--s8-border)",
                }}
              >
                <div className="flex items-center justify-between pb-1 text-xs">
                  <span className="font-bold" style={{ color: "var(--s8-text)" }}>
                    Ranked
                  </span>
                  <span className="inline-flex items-center gap-1 tabular-nums" style={{ color: "var(--s8-muted)" }}>
                    <Users className="h-3.5 w-3.5" strokeWidth={1.6} />
                    {board.total} participants
                  </span>
                </div>

                {rest.length > 0 && (
                  <ul className="space-y-2">
                    {rest.map((r) => {
                      const isMe = r.id === myId;
                      return (
                        <li
                          key={`${r.id}-${r.rank}`}
                          className="flex items-center gap-3 rounded-xl px-3 py-2.5"
                          style={{
                            backgroundColor: isMe ? "var(--s8-sage-soft)" : "var(--s8-elevated)",
                            border: isMe
                              ? "1.5px solid var(--s8-sage)"
                              : "1px solid var(--s8-border)",
                          }}
                        >
                          <span
                            className="w-5 text-center text-xs font-extrabold tabular-nums"
                            style={{ color: isMe ? "var(--s8-sage)" : "var(--s8-muted)" }}
                          >
                            {r.rank}
                          </span>
                          <span
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold"
                            style={
                              isMe
                                ? { backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }
                                : { backgroundColor: "var(--s8-surface)", color: "var(--s8-text)" }
                            }
                          >
                            {initials(r.name)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold" style={{ color: "var(--s8-text)" }}>
                              {r.name}
                              {isMe && (
                                <span
                                  className="ml-1.5 rounded-lg px-1.5 py-0.5 text-[10px] font-bold"
                                  style={{ backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }}
                                >
                                  You
                                </span>
                              )}
                            </p>
                            <p className="truncate text-[11px]" style={{ color: "var(--s8-muted)" }}>
                              {r.meta}
                            </p>
                          </div>
                          <span
                            className="text-xs font-extrabold tabular-nums"
                            style={{ color: isMe ? "var(--s8-sage)" : "var(--s8-text)" }}
                          >
                            {r.value}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {board.me && !meInRows && (
                  <div className="pt-2" style={{ borderTop: "1px solid var(--s8-border)" }}>
                    <div
                      className="flex items-center gap-3 rounded-xl px-3 py-2.5"
                      style={{
                        backgroundColor: "var(--s8-sage-soft)",
                        border: "1.5px solid var(--s8-sage)",
                      }}
                    >
                      <span className="w-5 text-center text-xs font-extrabold tabular-nums" style={{ color: "var(--s8-sage)" }}>
                        {board.me.rank}
                      </span>
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold"
                        style={{ backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }}
                      >
                        {initials(board.me.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-bold" style={{ color: "var(--s8-text)" }}>
                          {board.me.name}{" "}
                          <span
                            className="ml-1 rounded-lg px-1.5 py-0.5 text-[10px] font-bold"
                            style={{ backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }}
                          >
                            You
                          </span>
                        </p>
                        <p className="truncate text-[11px]" style={{ color: "var(--s8-muted)" }}>
                          {board.me.meta}
                        </p>
                      </div>
                      <span className="text-xs font-extrabold tabular-nums" style={{ color: "var(--s8-sage)" }}>
                        {board.me.value}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div
                className="flex items-center justify-center gap-1.5 rounded-2xl px-4 py-3 text-xs"
                style={{
                  backgroundColor: "var(--s8-surface)",
                  border: "1px solid var(--s8-border)",
                  color: "var(--s8-muted)",
                }}
              >
                <Users className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span className="tabular-nums">
                  All {board.total} {board.total === 1 ? "participant" : "participants"} shown on the podium
                </span>
              </div>
            )}
          </div>
        )}
          </>
        )}
      </div>

      <MobileBottomNav />
    </div>
  );
}
