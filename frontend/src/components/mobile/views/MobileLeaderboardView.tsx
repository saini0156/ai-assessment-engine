"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Crown,
  RefreshCw,
  Trophy,
  Users,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import {
  EmbeddedTopBanner,
  MobileBottomNav,
} from "@/components/mobile/MobileShell";
import { MobileDropdown } from "@/components/mobile/MobileDropdown";
import type {
  LeaderboardPeriod,
  LeaderboardResponse,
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
  const [tab, setTab] = useState<"points" | "topic">("points");
  const [period, setPeriod] = useState<LeaderboardPeriod>("week");
  const [entries, setEntries] = useState<SubjectEntry[]>([]);
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [board, setBoard] = useState<BoardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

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

  const podiumOrder = [
    {
      idx: 1,
      place: 2,
      height: "h-20",
      tone: "bg-slate-100 border-slate-300 text-slate-700",
    },
    {
      idx: 0,
      place: 1,
      height: "h-28",
      tone: "bg-amber-100 border-amber-300 text-amber-900",
    },
    {
      idx: 2,
      place: 3,
      height: "h-16",
      tone: "bg-slate-200 border-slate-400 text-slate-800",
    },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <EmbeddedTopBanner
        imageSrc="/images/leaderboard-hero.png"
        imageAlt="Leaderboard standings"
        backHref="/"
        badge="Standings"
        title="Class rankings"
        subtitle="Best attempt per topic and difficulty counts"
        heightClass="h-36"
      />

      <div className="relative z-10 -mt-4 flex-1 space-y-3.5 px-4 pb-6">
        <div className="grid grid-cols-2 rounded-2xl border border-white/80 bg-white/80 p-1.5 text-xs font-medium shadow-[0_8px_24px_rgba(15,23,42,0.06)] backdrop-blur-xl">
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
              className={`min-h-[44px] rounded-xl transition-colors ${
                tab === t.id
                  ? "bg-slate-700 font-semibold text-white"
                  : "text-slate-600"
              }`}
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

        <div className="grid grid-cols-3 gap-2">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className={`min-h-[44px] rounded-xl border text-xs font-medium transition-colors ${
                period === p.id
                  ? "border-slate-700 bg-slate-100 font-semibold text-slate-700"
                  : "border-slate-900/10 bg-white text-slate-600"
              }`}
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
          <div className="space-y-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-2xl bg-slate-200/70" />
            ))}
          </div>
        )}

        {!loading && !error && board && board.rows.length === 0 && (
          <div className="rounded-2xl border border-slate-900/[0.08] bg-white p-8 text-center">
            <Trophy className="mx-auto h-8 w-8 text-amber-500" strokeWidth={1.6} />
            <p className="mt-2 text-sm font-semibold text-slate-900">No rankings yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Complete a quiz to claim the top spot
            </p>
          </div>
        )}

        {!loading && !error && board && board.rows.length > 0 && (
          <div className="space-y-5">
            <div className="flex items-end justify-center gap-2.5 pt-2">
              {podiumOrder.map(({ idx, place, height, tone }) => {
                const r = top3[idx];
                if (!r) return <div key={place} className="w-1/3" />;
                const isMe = r.id === myId;
                return (
                  <div key={place} className="flex w-1/3 flex-col items-center text-center">
                    {place === 1 && (
                      <Crown className="mb-1 h-5 w-5 fill-amber-400 text-amber-500" />
                    )}
                    <span
                      className={`flex h-11 w-11 items-center justify-center rounded-xl border text-xs font-semibold ${
                        isMe
                          ? "border-slate-700 bg-slate-700 text-white"
                          : "border-slate-900/10 bg-white text-slate-800"
                      }`}
                    >
                      {initials(r.name)}
                    </span>
                    <p className="mt-1.5 w-full truncate text-xs font-semibold text-slate-900">
                      {r.name}
                    </p>
                    <p className="text-[11px] font-semibold tabular-nums text-slate-700">
                      {r.value}
                    </p>
                    <div
                      className={`mt-2 flex w-full items-center justify-center rounded-t-xl border font-semibold tabular-nums ${height} ${tone}`}
                    >
                      {place}
                    </div>
                  </div>
                );
              })}
            </div>

            {rest.length > 0 || (board.me && !meInRows) ? (
              <div className="space-y-2 rounded-2xl border border-slate-900/[0.08] bg-white p-3.5">
                <div className="flex items-center justify-between pb-1 text-xs text-slate-500">
                  <span className="font-semibold text-slate-900">Ranked</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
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
                          className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${
                            isMe
                              ? "border-slate-300 bg-slate-100/80"
                              : "border-slate-900/[0.06] bg-[#f7f8fa]"
                          }`}
                        >
                          <span className="w-5 text-center text-xs font-semibold tabular-nums text-slate-500">
                            {r.rank}
                          </span>
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[11px] font-semibold text-slate-700">
                            {initials(r.name)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {r.name}
                              {isMe && (
                                <span className="ml-1.5 rounded-lg bg-slate-700 px-1.5 py-0.5 text-[10px] font-medium text-white">
                                  You
                                </span>
                              )}
                            </p>
                            <p className="truncate text-[11px] text-slate-500">{r.meta}</p>
                          </div>
                          <span className="text-xs font-semibold tabular-nums text-slate-700">
                            {r.value}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {board.me && !meInRows && (
                  <div className="border-t border-slate-100 pt-2">
                    <div className="flex items-center gap-3 rounded-xl border border-slate-300 bg-slate-100 px-3 py-2.5">
                      <span className="w-5 text-center text-xs font-semibold tabular-nums text-slate-700">
                        {board.me.rank}
                      </span>
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-700 text-[11px] font-semibold text-white">
                        {initials(board.me.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-slate-900">
                          {board.me.name}{" "}
                          <span className="ml-1 rounded-lg bg-slate-700 px-1.5 py-0.5 text-[10px] font-medium text-white">
                            You
                          </span>
                        </p>
                        <p className="truncate text-[11px] text-slate-600">
                          {board.me.meta}
                        </p>
                      </div>
                      <span className="text-xs font-semibold tabular-nums text-slate-700">
                        {board.me.value}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-center gap-1.5 rounded-2xl border border-slate-900/[0.06] bg-white px-4 py-3 text-xs text-slate-500">
                <Users className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span className="tabular-nums">
                  All {board.total} {board.total === 1 ? "participant" : "participants"} shown on the podium
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <MobileBottomNav />
    </div>
  );
}
