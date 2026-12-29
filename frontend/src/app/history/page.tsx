
"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  History,
  Info,
  Leaf,
  Loader2,
  MessageCircle,
  Star,
  X,
  TrendingDown,
  TrendingUp,
  Trophy,
  XCircle,
} from "lucide-react";

import { apiClient, ApiError } from "@/lib/api";
import { fetchInsightsWithFallback } from "@/lib/insightsFallback";
import { getSession } from "@/lib/session";
import { getResultLocally } from "@/lib/resultsCache";
import { MathText } from "@/components/ui/MathText";
import { TopicMasterySection } from "@/components/insights/TopicMasterySection";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { GenericPageSkeleton, HistoryDetailSkeleton } from "@/components/ui/Skeletons";
import {
  AdminUserHistoryItem,
  QuestionReview,
  QuizInsightsResponse,
  QuizSubmitResponse,
} from "@/types";

const MobileProfileView = dynamic(
  () => import("@/components/mobile/views/MobileProfileView").then((m) => m.MobileProfileView),
  { loading: () => <GenericPageSkeleton /> }
);

const MobileBottomNav = dynamic(
  () => import("@/components/mobile/MobileShell").then((m) => m.MobileBottomNav),
  { loading: () => null }
);

/* ------------------------------ Helpers ------------------------------ */

const formatDateTime = (iso: string) => {
  if (!iso) return "";
  const d = new Date(iso);

  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      });
};

const tone = (pct: number) => {
  if (pct >= 85) {
    return {
      label: "Excellent",
      Icon: Trophy,
      ring: "text-[#2f7d55]",
      track: "stroke-[#dcebe1]",
      bar: "bg-[#2f7d55]",
      pill: "border-[#bfdcc9] bg-[#e5f2ea] text-[#1f5c3d]",
    };
  }

  if (pct >= 70) {
    return {
      label: "Good",
      Icon: Check,
      ring: "text-[#6f9d3d]",
      track: "stroke-[#e5eed6]",
      bar: "bg-[#6f9d3d]",
      pill: "border-[#d3e3b6] bg-[#eef5df] text-[#4f7a22]",
    };
  }

  if (pct >= 50) {
    return {
      label: "Average",
      Icon: BarChart3,
      ring: "text-[#d99a1c]",
      track: "stroke-[#f6e8c4]",
      bar: "bg-[#d99a1c]",
      pill: "border-[#f0dba5] bg-[#fbf1d6] text-[#8a5d05]",
    };
  }

  return {
    label: "Needs work",
    Icon: AlertCircle,
    ring: "text-[#b8402f]",
    track: "stroke-[#f0d5cf]",
    bar: "bg-[#b8402f]",
    pill: "border-[#ebc7bf] bg-[#f9e6e2] text-[#8f2d1f]",
  };
};

const levelStyle = (level: string) => {
  switch (level?.toLowerCase()) {
    case "easy":
      return "bg-[#e5f2ea] text-[#1f5c3d]";
    case "hard":
      return "bg-[#f9e6e2] text-[#8f2d1f]";
    default:
      return "bg-[#fbf1d6] text-[#8a5d05]";
  }
};

type SortKey = "newest" | "highest" | "lowest";

const SORTS: { id: SortKey; label: string }[] = [
  { id: "newest", label: "Most recent" },
  { id: "highest", label: "Highest score" },
  { id: "lowest", label: "Lowest score" },
];

type Detail =
  | { status: "loading" }
  | { status: "unavailable"; message?: string }
  | { status: "error"; message: string }
  | { status: "ok"; data: QuizSubmitResponse };

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1f4d3a] focus-visible:ring-offset-2";

/* ------------------------------ Decorative pieces ------------------------------ */

function ContourLines({ className = "" }: { className?: string }) {
  const base =
    "M-220 -20C-210 -110 -90 -150 10 -135C120 -120 210 -70 225 10C240 100 130 150 20 145C-90 140 -230 80 -220 -20Z";

  const rings = [0.18, 0.32, 0.46, 0.6, 0.76, 0.94, 1.14, 1.36, 1.6];

  return (
    <svg
      viewBox="0 0 1200 400"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
      fill="none"
    >
      <g transform="translate(930 250) rotate(-8)">
        {rings.map((s) => (
          <path
            key={s}
            d={base}
            transform={`scale(${s})`}
            stroke="rgba(255,255,255,0.10)"
            strokeWidth="1.2"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>

      <g transform="translate(90 430) rotate(14)">
        {rings.slice(0, 7).map((s) => (
          <path
            key={s}
            d={base}
            transform={`scale(${s * 0.85})`}
            stroke="rgba(255,255,255,0.07)"
            strokeWidth="1.2"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
    </svg>
  );
}

function Squiggle({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 12"
      aria-hidden="true"
      className={className}
      fill="none"
    >
      <path
        d="M2 8C20 2 40 12 60 6S100 4 118 7"
        stroke="#e8b43c"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function GrowthBars({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none flex items-end gap-2 ${className}`}
    >
      {[22, 36, 52, 74].map((h, i) => (
        <span
          key={i}
          style={{ height: h }}
          className="w-[18px] rounded-t-md bg-[#8fbf9f]/70"
        />
      ))}
    </div>
  );
}

function RobotMascot({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 300 300"
      preserveAspectRatio="xMaxYMax meet"
      aria-hidden="true"
      className={className}
      fill="none"
    >
      <path d="M262 74l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" fill="#f5e6b3" />
      <path d="M22 76l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#bcd8c0" />

      <g transform="translate(40 0)">
        <path
          d="M200 252Q230 274 224 304"
          stroke="#fbfaf4"
          strokeWidth="28"
          strokeLinecap="round"
        />

        <path
          d="M48 304C48 244 90 222 135 222S222 244 222 304Z"
          fill="#fbfaf4"
        />
        <rect x="118" y="204" width="34" height="26" rx="10" fill="#244f3e" />
        <circle cx="135" cy="272" r="22" fill="#17382d" />
        <path d="M135 260l16 7-16 7-16-7z" fill="#e8b43c" />
        <path d="M126 273v7c5 4 13 4 18 0v-7l-9 4z" fill="#d99a1c" />

        <circle cx="62" cy="150" r="14" fill="#dfe6d8" />
        <circle cx="62" cy="150" r="7" fill="#17382d" />
        <circle cx="208" cy="150" r="14" fill="#dfe6d8" />
        <circle cx="208" cy="150" r="7" fill="#17382d" />

        <rect x="68" y="92" width="134" height="118" rx="50" fill="#fbfaf4" />
        <rect x="82" y="112" width="106" height="78" rx="34" fill="#102a21" />
        <path d="M103 152Q115 134 127 152" stroke="#f2c14e" strokeWidth="8" strokeLinecap="round" />
        <path d="M143 152Q155 134 167 152" stroke="#f2c14e" strokeWidth="8" strokeLinecap="round" />
        <path d="M121 172Q135 181 149 172" stroke="#f2c14e" strokeWidth="4" strokeLinecap="round" />

        <path d="M96 88v16q39 20 78 0V88Z" fill="#244f3e" />
        <path d="M135 44l78 29-78 29-78-29z" fill="#efe6cf" stroke="#cdbf98" strokeWidth="2" strokeLinejoin="round" />
        <path d="M205 76v30" stroke="#e8b43c" strokeWidth="3" strokeLinecap="round" />
        <circle cx="205" cy="110" r="5" fill="#e8b43c" />

        <path
          d="M-34 130L50 106L62 204L-24 224Z"
          fill="#9ccfa8"
          stroke="#d7ecd9"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <path d="M-10 170l16 15 30-38" stroke="#17382d" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />

        <path d="M64 254Q34 250 38 220" stroke="#fbfaf4" strokeWidth="28" strokeLinecap="round" />
        <circle cx="38" cy="208" r="19" fill="#fbfaf4" />
      </g>

      <path d="M26 304V270" stroke="#9bc4a3" strokeWidth="3" strokeLinecap="round" />
      <path d="M26 282C14 280 8 272 8 262c12 0 20 6 18 20Z" fill="#9bc4a3" />
      <path d="M26 272C36 270 44 264 44 254c-12 0-20 6-18 18Z" fill="#e8b43c" />
    </svg>
  );
}

/* ------------------------------ Small pieces ------------------------------ */

function ScoreRing({ pct }: { pct: number }) {
  const r = 23;
  const c = 2 * Math.PI * r;
  const value = Math.max(0, Math.min(100, pct));
  const t = tone(value);

  return (
    <div className={`relative h-16 w-16 shrink-0 sm:h-[72px] sm:w-[72px] ${t.ring}`}>
      <svg viewBox="0 0 52 52" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="26" cy="26" r={r} fill="none" strokeWidth="4.5" className={t.track} />
        <circle
          cx="26"
          cy="26"
          r={r}
          fill="none"
          strokeWidth="4.5"
          strokeLinecap="round"
          stroke="currentColor"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - value / 100)}
        />
      </svg>

      <span className="absolute inset-0 flex items-center justify-center font-sans text-[15px] font-bold tabular-nums text-[#1A2320] dark:text-white sm:text-base">
        {Math.round(value)}%
      </span>
    </div>
  );
}

function StatChip({
  value,
  label,
  icon: Icon,
  tile,
}: {
  value: string;
  label: string;
  icon: React.ElementType;
  tile: string;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.07] p-2.5 sm:gap-3 sm:p-3">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 sm:h-11 sm:w-11 ${tile}`}>
        <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
      </span>

      <div className="min-w-0">
        <p className="font-sans text-xl font-bold leading-none tracking-tight text-[#fbfaf4] sm:text-2xl">
          {value}
        </p>
        <p className="mt-1 text-[11px] leading-tight text-[#b9d0c0] sm:text-xs">
          {label}
        </p>
      </div>
    </div>
  );
}

/* ------------------------------ Performance overview ------------------------------ */

type Range = "5" | "10" | "all";

const RANGES: { id: Range; label: string }[] = [
  { id: "5", label: "Last 5" },
  { id: "10", label: "Last 10" },
  { id: "all", label: "All time" },
];

function PerformanceOverview({
  attempts,
  avg,
}: {
  attempts: AdminUserHistoryItem[];
  avg: number;
}) {
  const [range, setRange] = useState<Range>("10");
  const [hover, setHover] = useState<number | null>(null);

  const data = useMemo(() => {
    const n = range === "all" ? attempts.length : Number(range);
    return attempts.slice(0, n).reverse();
  }, [attempts, range]);

  const count = data.length;
  const scores = data.map((a) => Math.max(0, Math.min(100, a.score_percentage)));

  const pad = 5;

  const xs = scores.map((_, i) =>
    count === 1 ? 50 : pad + (i / (count - 1)) * (100 - pad * 2),
  );

  const ys = scores.map((s) => 100 - s);

  let line = "";

  xs.forEach((x, i) => {
    if (i === 0) {
      line = `M ${x} ${ys[i]}`;
    } else {
      const mx = (xs[i - 1] + x) / 2;
      line += ` C ${mx} ${ys[i - 1]}, ${mx} ${ys[i]}, ${x} ${ys[i]}`;
    }
  });

  const area =
    count > 0
      ? `${line} L ${xs[count - 1]} 100 L ${xs[0]} 100 Z`
      : "";

  const active = hover ?? count - 1;
  const last = scores[count - 1];
  const delta = count > 1 ? Math.round(last - scores[count - 2]) : null;

  const insight =
    avg >= 70
      ? {
          title: "You're doing great!",
          hint: "Keep the streak going.",
          box: "border-[#cfe0c9] bg-[#e6efe2]",
          icon: "bg-[#cfe3c9] text-[#1f5c3d]",
          text: "text-[#1f4d3a]",
        }
      : avg >= 40
        ? {
            title: "You're making progress",
            hint: "A few more quizzes will lift your average.",
            box: "border-[#f0dba5] bg-[#fbf1d6]",
            icon: "bg-[#f5e3ae] text-[#8a5d05]",
            text: "text-[#7a5204]",
          }
        : {
            title: "Let's build momentum",
            hint: "Try an Easy quiz to get started.",
            box: "border-[#ebc7bf] bg-[#f9e6e2]",
            icon: "bg-[#f2d0c8] text-[#8f2d1f]",
            text: "text-[#8f2d1f]",
          };

  const showX = (i: number) =>
    count <= 12 || i % Math.ceil(count / 10) === 0 || i === count - 1;

  return (
    <section
      aria-labelledby="perf-title"
      className="rounded-3xl border border-[#E1E5DF] bg-white p-4 dark:border-white/15 dark:bg-[#24211F] sm:p-6"
      style={{ boxShadow: "var(--card-shadow)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="perf-title"
          className="flex items-center gap-2.5 font-sans text-xl font-bold tracking-tight text-[#1A2320] dark:text-white"
        >
          <BarChart3 className="h-5 w-5 text-[#52796F] dark:text-emerald-400" />
          Performance overview
        </h2>

        <div role="group" aria-label="Chart range" className="inline-flex rounded-full bg-[#EDF1EE] p-1 dark:bg-[#1C1917]">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setRange(r.id);
                setHover(null);
              }}
              aria-pressed={range === r.id}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition sm:text-[13px] ${focusRing} ${
                range === r.id
                  ? "bg-[#2F3E46] text-white dark:bg-amber-500 dark:text-slate-950"
                  : "text-[#5C6B64] hover:text-[#1A2320] dark:text-stone-300 dark:hover:text-white"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="flex gap-2">
          <div className="relative h-48 w-9 shrink-0 text-right text-[11px] font-medium text-stone-400 sm:h-56">
            {[100, 75, 50, 25, 0].map((v) => (
              <span
                key={v}
                style={{ top: `${100 - v}%` }}
                className="absolute right-0 -translate-y-1/2 tabular-nums"
              >
                {v}%
              </span>
            ))}
          </div>

          <div className="min-w-0 flex-1">
            <div className="relative h-48 sm:h-56">
              {[0, 25, 50, 75, 100].map((v) => (
                <span
                  key={v}
                  style={{ top: `${100 - v}%` }}
                  className="absolute inset-x-0 border-t border-dashed border-stone-200"
                />
              ))}

              {count > 0 && (
                <>
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 h-full w-full overflow-visible"
                    aria-hidden="true"
                  >
                    <path d={area} fill="#52796F" fillOpacity="0.12" />
                    <path
                      d={line}
                      fill="none"
                      stroke="#2F3E46"
                      className="dark:stroke-emerald-400"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>

                  {scores.map((s, i) => {
                    const isActive = i === active;

                    return (
                      <button
                        key={i}
                        type="button"
                        style={{ left: `${xs[i]}%`, top: `${ys[i]}%` }}
                        onClick={() => setHover((prev) => (prev === i ? null : i))}
                        onMouseEnter={() => setHover(i)}
                        onMouseLeave={() => setHover(null)}
                        onFocus={() => setHover(i)}
                        onBlur={() => setHover(null)}
                        aria-label={`Attempt ${i + 1}: ${Math.round(s)}%`}
                        className={`absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full ${focusRing}`}
                      >
                        <span
                          className={`block rounded-full border-2 border-[#2F3E46] transition-all dark:border-emerald-400 ${
                            isActive
                              ? "h-3.5 w-3.5 bg-[#52796F] ring-4 ring-[#52796F]/30"
                              : "h-2.5 w-2.5 bg-white dark:bg-[#24211F]"
                          }`}
                        />

                        {isActive && (
                          <span className="pointer-events-none absolute bottom-full mb-1.5 whitespace-nowrap rounded-lg bg-[#2F3E46] px-2.5 py-1 text-xs font-bold text-white dark:bg-amber-500 dark:text-slate-950">
                            {Math.round(s)}%
                          </span>
                        )}
                      </button>
                    );
                  })}
                </>
              )}
            </div>

            <div className="relative mt-2 h-5">
              {scores.map(
                (_, i) =>
                  showX(i) && (
                    <span
                      key={i}
                      style={{ left: `${xs[i]}%` }}
                      className="absolute -translate-x-1/2 text-[11px] font-medium tabular-nums text-stone-400"
                    >
                      {i + 1}
                    </span>
                  ),
              )}
            </div>

            <p className="mt-0.5 text-center text-[11px] text-stone-400">
              Attempt, oldest to newest
            </p>
          </div>
        </div>

        <div className={`flex flex-col items-center justify-center rounded-2xl border p-5 text-center ${insight.box}`}>
          <span className={`flex h-12 w-12 items-center justify-center rounded-full ${insight.icon}`}>
            <Leaf className="h-6 w-6" />
          </span>

          <p className={`mt-3 font-sans text-xl font-bold leading-tight ${insight.text}`}>
            {insight.title}
          </p>

          <p className="mt-2 text-xs text-stone-600">
            Your average score is
          </p>

          <p className={`mt-1 flex items-center gap-1.5 font-sans text-4xl font-bold tracking-tight ${insight.text}`}>
            {avg}%
            {delta !== null && delta < 0 ? (
              <TrendingDown className="h-5 w-5" />
            ) : (
              <TrendingUp className="h-5 w-5" />
            )}
          </p>

          {delta !== null && (
            <p className="mt-1 text-xs font-medium text-stone-600">
              {delta === 0
                ? "Same as"
                : `${delta > 0 ? "+" : ""}${delta}% vs`} your previous attempt
            </p>
          )}

          <p className="mt-2 text-xs text-stone-500">{insight.hint}</p>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------ Question card ------------------------------ */

function QuestionCard({ r, index }: { r: QuestionReview; index: number }) {
  const unanswered = !r.selected_option;

  return (
    <li
      className={`rounded-2xl border bg-white p-4 dark:bg-[#24211F] ${
        r.is_correct ? "border-[#52796F]/35 dark:border-emerald-500/30" : "border-[#ecd0c9] dark:border-rose-500/30"
      }`}
      style={{ boxShadow: "var(--card-shadow)" }}
    >
      <div className="flex items-start gap-3">
        {r.is_correct ? (
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 fill-[#2f7d55] text-white" />
        ) : (
          <XCircle className="mt-0.5 h-6 w-6 shrink-0 fill-[#b8402f] text-white" />
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 text-sm leading-relaxed text-[#1A2320] dark:text-stone-200">
              <span className="font-sans font-bold text-[#1A2320] dark:text-white">
                Q{index + 1}.{" "}
              </span>
              <MathText text={r.question} />
            </p>

            {r.is_correct ? (
              <span className="shrink-0 rounded-full bg-[#e5f2ea] px-2.5 py-1 text-[11px] font-semibold text-[#1f5c3d]">
                Correct
              </span>
            ) : unanswered ? (
              <span className="shrink-0 rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-semibold text-stone-500">
                Not answered
              </span>
            ) : (
              <span className="shrink-0 rounded-full bg-[#f9e6e2] px-2.5 py-1 text-[11px] font-semibold text-[#8f2d1f]">
                Your answer
              </span>
            )}
          </div>

          {r.options ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {Object.entries(r.options).map(([key, label]) => {
                const isCorrect = key === r.correct_option;
                const isSelected = key === r.selected_option;

                const style = isCorrect
                  ? "border-[#9ccdb0] bg-[#e5f2ea] text-[#1f5c3d]"
                  : isSelected
                    ? "border-[#e3b3a8] bg-[#f9e6e2] text-[#8f2d1f]"
                    : "border-stone-200 bg-stone-50 text-stone-600";

                return (
                  <span
                    key={key}
                    className={`inline-flex max-w-full items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[13px] ${style}`}
                  >
                    <span className="font-bold">{key}.</span>

                    <span className="min-w-0 break-words">
                      <MathText text={label} />
                    </span>

                    {isCorrect && (
                      <CheckCircle2
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2f7d55]"
                        aria-label="Correct answer"
                      />
                    )}

                    {isSelected && !isCorrect && (
                      <XCircle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#b8402f]"
                        aria-label="Your answer"
                      />
                    )}
                  </span>
                );
              })}
            </div>
          ) : (
            <div className="mt-2.5 space-y-1.5 rounded-lg bg-stone-50 p-3 text-[13px]">
              <p className="text-stone-600">
                <span className="font-semibold text-stone-900">
                  Your answer:{" "}
                </span>
                {r.selected_option
                  ? `${r.selected_option}${r.selected_option_text ? `. ${r.selected_option_text}` : ""}`
                  : "Not answered"}
              </p>

              <p className="text-[#1f5c3d]">
                <span className="font-semibold">Correct answer: </span>
                {r.correct_option}
                {r.correct_option_text ? `. ${r.correct_option_text}` : ""}
              </p>
            </div>
          )}

          {r.explanation && (
            <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-[#EDF1EE] px-3 py-2.5 text-[13px] leading-relaxed text-[#2F3E46] dark:bg-white/10 dark:text-stone-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />

              <p className="min-w-0">
                <span className="font-bold">Why? </span>
                <MathText text={r.explanation} />
              </p>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

/* ------------------------------ Review panel ------------------------------ */

function DetailPanel({
  detail,
  onRetry,
}: {
  detail: Detail;
  onRetry: () => void;
}) {
  const [wrongOnly, setWrongOnly] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(true);

  if (detail.status === "loading") {
    return <HistoryDetailSkeleton />;
  }

  if (detail.status === "unavailable") {
    return (
      <div className="m-4 flex items-start gap-3 rounded-xl border border-stone-200 bg-white p-5 text-sm text-stone-600">
        <Info className="mt-0.5 h-5 w-5 shrink-0 text-stone-400" />
        <span>
          {detail.message ?? "The review for this attempt couldn't be found."}
        </span>
      </div>
    );
  }

  if (detail.status === "error") {
    return (
      <div className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ebc7bf] bg-[#f9e6e2] p-4 text-sm text-[#8f2d1f]">
        <span className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          {detail.message}
        </span>

        <button
          type="button"
          onClick={onRetry}
          className={`rounded-lg bg-[#b8402f] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#a03324] ${focusRing}`}
        >
          Try again
        </button>
      </div>
    );
  }

  const { data } = detail;
  const reviews = data.reviews ?? [];

  const wrongCount = reviews.filter((r) => !r.is_correct).length;
  const correctCount = reviews.length - wrongCount;

  const shown = reviews
    .map((review, index) => ({ review, index }))
    .filter(({ review }) => !wrongOnly || !review.is_correct);

  const tabs = [
    { id: false, label: `All questions (${reviews.length})` },
    { id: true, label: `Wrong only (${wrongCount})` },
  ];

  return (
    <div
      className={`grid items-start gap-4 px-3 pb-4 sm:px-6 sm:pb-6 ${
        data.ai_feedback && feedbackVisible
          ? "lg:grid-cols-[300px_minmax(0,1fr)]"
          : "grid-cols-1"
      }`}
    >
      {/* Sticky AI feedback sidebar */}
      {data.ai_feedback && feedbackVisible && (
        <aside
          className="
            relative z-20 self-start
            lg:sticky lg:top-12
            lg:h-[calc(100vh-4rem)]
            lg:max-h-[760px]
            lg:min-h-[320px]
          "
        >
          <div
            className="
              relative flex min-h-[320px] flex-col
              overflow-hidden rounded-3xl
              text-[#fbfaf4]
              shadow-[0_12px_32px_rgba(26,35,32,0.16)]
              lg:h-full
            "
            style={{ background: "var(--hdr-grad)" }}
          >
            <ContourLines className="opacity-80" />

            {/* Feedback heading */}
            <div className="relative flex shrink-0 items-center gap-2.5 p-5 pb-0">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8b43c]/15 ring-1 ring-[#e8b43c]/30">
                <Star className="h-5 w-5 fill-[#e8b43c] text-[#e8b43c]" />
              </span>

              <p className="font-sans text-xl font-bold">
                AI feedback
              </p>
            </div>

            {/* Scrollable feedback text */}
            <div
              className="
                relative min-h-0 flex-1
                overflow-y-auto overscroll-contain
                px-5 pt-3
                [scrollbar-width:thin]
                [scrollbar-color:rgba(207,224,212,0.4)_transparent]
              "
            >
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#cfe0d4]">
                {data.ai_feedback}
              </p>

              <Link
                href="/quiz/new"
                className={`relative z-10 mt-5 inline-flex w-fit items-center gap-2 rounded-full bg-[#e8b43c] px-4 py-2 text-sm font-bold text-[#17382d] transition hover:bg-[#f0c25a] ${focusRing}`}
              >
                Try next quiz
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>

            {/* Decorative growth bars */}
            <GrowthBars className="pointer-events-none absolute bottom-[76px] right-4 opacity-70" />

            {/* Sticky bottom action */}
            <div className="relative z-10 mt-auto shrink-0 border-t border-white/15 bg-black/20 p-4 backdrop-blur-sm">
              <button
                type="button"
                onClick={() => setFeedbackVisible(false)}
                aria-label="Hide AI feedback"
                className="
                  flex w-full items-center justify-center gap-2
                  rounded-xl border border-white/20
                  bg-white/10 px-3 py-3
                  text-sm font-semibold text-white
                  transition hover:bg-white/20
                  focus:outline-none focus-visible:ring-2
                  focus-visible:ring-[#e8b43c]
                "
              >
                <X className="h-4 w-4" />
                Hide feedback
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Reopen feedback button */}
      {data.ai_feedback && !feedbackVisible && (
        <button
          type="button"
          onClick={() => setFeedbackVisible(true)}
          className="
            fixed bottom-24 left-4 z-50 sm:bottom-5 sm:left-5
            inline-flex items-center gap-2
            rounded-full bg-[#17382d] px-4 py-3
            text-sm font-semibold text-white
            shadow-xl transition hover:bg-[#245440] active:scale-95
            focus:outline-none focus-visible:ring-2
            focus-visible:ring-[#e8b43c]
            focus-visible:ring-offset-2
          "
          aria-label="Show AI feedback"
        >
          <MessageCircle className="h-4 w-4" />
          Show AI feedback
        </button>
      )}

      {/* Questions */}
      <div className="min-w-0 rounded-3xl border border-[#E1E5DF] bg-[#F7F8F6] p-3 dark:border-white/10 dark:bg-[#1C1917] sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Filter questions"
            className="flex flex-wrap gap-2"
          >
            {tabs.map((tab) => (
              <button
                key={String(tab.id)}
                type="button"
                onClick={() => setWrongOnly(tab.id)}
                aria-pressed={wrongOnly === tab.id}
                className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition sm:text-[13px] ${focusRing} ${
                  wrongOnly === tab.id
                    ? "border-[#2F3E46] bg-[#2F3E46] text-white dark:border-amber-500 dark:bg-amber-500 dark:text-slate-950"
                    : "border-[#E1E5DF] bg-white text-[#5C6B64] hover:border-[#2F3E46] hover:text-[#1A2320] dark:border-white/15 dark:bg-[#24211F] dark:text-stone-300"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <p className="text-xs font-semibold text-stone-500">
            <span className="text-[#2f7d55]">{correctCount} correct</span>
            <span className="mx-1.5 text-stone-300">&bull;</span>
            <span className="text-[#b8402f]">{wrongCount} wrong</span>
          </p>
        </div>

        {shown.length === 0 ? (
          <div className="mt-3 rounded-xl border border-[#cfe3d6] bg-[#e5f2ea] p-6 text-center">
            <CheckCircle2 className="mx-auto h-7 w-7 text-[#2f7d55]" />
            <p className="mt-2 text-sm font-semibold text-[#1f5c3d]">
              Perfect! No incorrect answers.
            </p>
          </div>
        ) : (
          <ul className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {shown.map(({ review, index }) => (
              <QuestionCard
                key={review.question_id}
                r={review}
                index={index}
              />
            ))}
          </ul>
        )}
      </div>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 hidden sm:block md:hidden">
        <MobileBottomNav />
      </div>
    </div>
  );
}

/* ------------------------------ Main Page ------------------------------ */

const DESKTOP_PAGE_SIZE = 4;

function DesktopHistoryPage() {
  const router = useRouter();

  const [items, setItems] = useState<AdminUserHistoryItem[] | null>(null);
  const [insights, setInsights] = useState<QuizInsightsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [subjectFilter, setSubjectFilter] = useState("All");
  const [sort, setSort] = useState<SortKey>("newest");
  const [visibleCount, setVisibleCount] = useState(DESKTOP_PAGE_SIZE);
  const [openId, setOpenId] = useState<string | null>(null);

  const [details, setDetails] = useState<Record<string, Detail>>({});

  /* ------------------------------ Fetch history ------------------------------ */

  useEffect(() => {
    if (!getSession()?.access_token) {
      router.replace("/login?redirect=/history");
      return;
    }

    let cancelled = false;
    let loadedList: AdminUserHistoryItem[] = [];

    const histTask = apiClient
      .getMyQuizHistory()
      .then((data) => {
        if (!cancelled) {
          loadedList = Array.isArray(data) ? data : [];
          setItems(loadedList);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load quiz history",
          );
        }
      });

    const insTask = fetchInsightsWithFallback()
      .then((ins) => {
        if (!cancelled && ins) setInsights(ins);
        return ins;
      })
      .catch(() => null);

    void Promise.all([histTask, insTask]).then(async ([, insRes]) => {
      if (!cancelled && !insRes && loadedList.length > 0) {
        const derived = await fetchInsightsWithFallback(loadedList).catch(() => null);
        if (!cancelled && derived) setInsights(derived);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [router]);

  /* ------------------------------ Calculations ------------------------------ */

  const byDate = useMemo(
    () =>
      [...(items ?? [])].sort(
        (a, b) =>
          new Date(b.submitted_at).getTime() -
          new Date(a.submitted_at).getTime(),
      ),
    [items],
  );

  const subjects = useMemo(
    () => ["All", ...Array.from(new Set(byDate.map((i) => i.subject)))],
    [byDate],
  );

  const visible = useMemo(() => {
    const list = byDate.filter(
      (i) => subjectFilter === "All" || i.subject === subjectFilter,
    );

    if (sort === "highest") {
      return [...list].sort(
        (a, b) => b.score_percentage - a.score_percentage,
      );
    }

    if (sort === "lowest") {
      return [...list].sort(
        (a, b) => a.score_percentage - b.score_percentage,
      );
    }

    return list;
  }, [byDate, subjectFilter, sort]);

  const stats = useMemo(() => {
    if (byDate.length === 0) return null;

    const scores = byDate.map((i) => i.score_percentage);

    const totalQuestions = byDate.reduce(
      (total, item) => total + item.total_questions,
      0,
    );

    return {
      attempts: byDate.length,
      avg: Math.round(
        scores.reduce((a, b) => a + b, 0) / scores.length,
      ),
      best: Math.round(
        scores.reduce((best, score) => Math.max(best, score), 0),
      ),
      questions: totalQuestions,
    };
  }, [byDate]);

  /* ------------------------------ Load quiz detail ------------------------------ */

  const loadDetail = async (id: string) => {
    setDetails((d) => ({
      ...d,
      [id]: { status: "loading" },
    }));

    // 1. Current tab session cache
    // 2. Local device cache
    // 3. Backend

    try {
      const cached = sessionStorage.getItem(`results_${id}`);

      if (cached) {
        const data: QuizSubmitResponse = JSON.parse(cached);

        if (Array.isArray(data?.reviews)) {
          setDetails((d) => ({
            ...d,
            [id]: { status: "ok", data },
          }));
          return;
        }
      }
    } catch {
      // Continue to local cache.
    }

    const local = getResultLocally(id);

    if (local && Array.isArray(local.reviews)) {
      setDetails((d) => ({
        ...d,
        [id]: { status: "ok", data: local },
      }));
      return;
    }

    try {
      const data = await apiClient.getQuizResult(id);

      setDetails((d) => ({
        ...d,
        [id]: { status: "ok", data },
      }));
    } catch (err: unknown) {
      const status = err instanceof ApiError ? err.status : undefined;

      let next: Detail;

      if (status === 404) {
        next = { status: "unavailable" };
      } else if (status === 409) {
        next = {
          status: "unavailable",
          message:
            "This quiz hasn't been submitted yet, so there's no review.",
        };
      } else if (status === 403) {
        next = {
          status: "unavailable",
          message: "This attempt belongs to a different account.",
        };
      } else {
        next = {
          status: "error",
          message:
            err instanceof Error
              ? err.message
              : "Failed to load quiz review",
        };
      }

      setDetails((d) => ({
        ...d,
        [id]: next,
      }));
    }
  };

  const toggle = (id: string) => {
    if (openId === id) {
      setOpenId(null);
      return;
    }

    setOpenId(id);

    const current = details[id];

    if (!current || current.status === "error") {
      loadDetail(id);
    }
  };

  /* ------------------------------ UI ------------------------------ */

  return (
    <div className="relative left-1/2 -mt-8 min-h-screen w-screen -translate-x-1/2 overflow-x-clip bg-[#F7F8F6] dark:bg-[#11100F]">
      <div className="relative mx-auto w-full max-w-[1440px] px-3 pb-24 pt-7 sm:px-8 sm:pt-9 lg:px-12">

        {/* Hero */}
        <header
          className="relative overflow-hidden rounded-3xl p-5 text-[#fbfaf4] sm:p-6 lg:px-8 lg:py-7"
          style={{ background: "var(--hdr-grad)", boxShadow: "var(--card-shadow)" }}
        >
          <ContourLines />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-32 right-[26%] hidden h-48 w-[34%] rounded-[50%] bg-white/[0.06] md:block"
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-28 -right-[4%] hidden h-56 w-[50%] rounded-[50%] bg-white/[0.08] md:block"
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 hidden items-end md:flex"
          >
            <div className="h-full w-[260px] lg:w-[340px] xl:w-[420px]">
              <RobotMascot className="h-[108%] w-full translate-y-[6%]" />
            </div>
          </div>

          <div className="relative md:max-w-[60%] lg:max-w-[62%] xl:max-w-[64%]">
            <Link
              href="/"
              className="mb-3 hidden items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold text-white transition hover:bg-white/20 sm:inline-flex md:hidden"
            >
              &larr; Back to home
            </Link>

            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-xs font-medium text-[#d9e8de]">
              <History className="h-3.5 w-3.5 text-[#e8b43c]" />
              Your progress
            </span>

            <h1 className="mt-3 font-sans text-3xl font-extrabold tracking-tight sm:text-4xl lg:text-[3.25rem]">
              My quiz history
            </h1>

            <p className="mt-2 max-w-md text-sm leading-snug text-[#cfe0d4] sm:text-base">
              Track your progress, review past attempts and keep improving.
            </p>

            <Squiggle className="mt-2 h-3 w-28" />

            {stats && (
              <div className="mt-5 grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
                <StatChip
                  value={String(stats.attempts)}
                  label="Attempts"
                  icon={Trophy}
                  tile="bg-[#e8b43c]/20 text-[#f0c35a] ring-[#e8b43c]/25"
                />

                <StatChip
                  value={`${stats.avg}%`}
                  label="Average score"
                  icon={BarChart3}
                  tile="bg-[#9bc4a3]/20 text-[#b5dbbd] ring-[#9bc4a3]/25"
                />

                <StatChip
                  value={`${stats.best}%`}
                  label="Best score"
                  icon={Star}
                  tile="bg-[#d9876a]/20 text-[#efa88c] ring-[#d9876a]/25"
                />

                <StatChip
                  value={String(stats.questions)}
                  label="Questions answered"
                  icon={CircleHelp}
                  tile="bg-[#8fb4c9]/20 text-[#b3d2e3] ring-[#8fb4c9]/25"
                />
              </div>
            )}
          </div>
        </header>

        {/* Body */}
        {error ? (
          <div
            role="alert"
            className="mt-6 flex items-start gap-3 rounded-xl border border-[#ebc7bf] bg-[#f9e6e2] p-4 text-sm text-[#8f2d1f]"
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            {error}
          </div>
        ) : items === null ? (
          <div
            className="mt-6 space-y-4"
            aria-label="Loading quiz history"
            role="status"
          >
            <div className="h-32 animate-pulse rounded-3xl bg-[#E1E5DF]/75 dark:bg-white/10" />
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="h-44 animate-pulse rounded-3xl bg-[#E1E5DF]/75 dark:bg-white/10" />
              <div className="h-44 animate-pulse rounded-3xl bg-[#E1E5DF]/75 dark:bg-white/10" />
            </div>
            <div className="h-24 animate-pulse rounded-3xl bg-[#E1E5DF]/75 dark:bg-white/10" />
            <div className="h-24 animate-pulse rounded-3xl bg-[#E1E5DF]/75 dark:bg-white/10" />
            <span className="sr-only">Loading your history...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="mt-6 space-y-6">
            <TopicMasterySection insights={insights} variant="desktop" />
            <div className="rounded-3xl border border-[#E1E5DF] bg-white px-6 py-16 text-center dark:border-white/15 dark:bg-[#24211F] sm:py-24" style={{ boxShadow: "var(--card-shadow)" }}>
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#EDF1EE] dark:bg-emerald-500/15">
                <BookOpen className="h-7 w-7 text-[#2F3E46] dark:text-emerald-400" />
              </div>

              <h2 className="mt-5 font-sans text-2xl font-bold text-[#1A2320] dark:text-white">
                Your learning journey starts here
              </h2>

              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[#5C6B64] dark:text-stone-400">
                You haven&apos;t taken any quizzes yet. Complete your first quiz
                to start tracking your performance.
              </p>

              <Link
                href="/quiz/new"
                className={`mt-6 inline-flex items-center gap-2 rounded-full bg-[#2F3E46] px-6 py-3 text-sm font-bold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 ${focusRing}`}
              >
                Take your first quiz
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Streak, XP & Weak/Strong Topic Mastery */}
            {insights && (
              <div className="mt-5 sm:mt-6">
                <TopicMasterySection insights={insights} variant="desktop" />
              </div>
            )}

            {/* Performance overview */}
            {stats && byDate.length >= 2 && (
              <div className="mt-5 sm:mt-6">
                <PerformanceOverview attempts={byDate} avg={stats.avg} />
              </div>
            )}

            {/* Heading and sort */}
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 sm:mt-9">
              <div className="flex items-center gap-3">
                <h2 className="font-sans text-2xl font-bold tracking-tight text-[#1A2320] dark:text-white sm:text-3xl">
                  Recent attempts
                </h2>

                <span className="rounded-full bg-[#2F3E46] px-2.5 py-0.5 text-xs font-bold text-white dark:bg-amber-500 dark:text-slate-950">
                  {visible.length}
                </span>
              </div>

              <label className="flex shrink-0 items-center gap-3 text-sm font-semibold text-[#5C6B64] dark:text-stone-300">
                Sort by:

                <span className="relative">
                  <select
                    value={sort}
                    onChange={(e) => {
                      setSort(e.target.value as SortKey);
                      setVisibleCount(DESKTOP_PAGE_SIZE);
                    }}
                    className={`min-w-[150px] appearance-none rounded-full border border-[#E1E5DF] bg-white py-2 pl-4 pr-9 text-sm font-semibold text-[#1A2320] dark:border-white/15 dark:bg-[#24211F] dark:text-white ${focusRing}`}
                  >
                    {SORTS.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>

                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-600" />
                </span>
              </label>
            </div>

            {/* Subject filters */}
            <div
              role="group"
              aria-label="Filter by subject"
              className="-mx-3 mt-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden"
            >
              {subjects.map((subject) => {
                const active = subjectFilter === subject;

                const count =
                  subject === "All"
                    ? byDate.length
                    : byDate.filter((i) => i.subject === subject).length;

                return (
                  <button
                    key={subject}
                    type="button"
                    onClick={() => {
                      setSubjectFilter(subject);
                      setVisibleCount(DESKTOP_PAGE_SIZE);
                    }}
                    aria-pressed={active}
                    className={`inline-flex max-w-[80vw] shrink-0 items-center gap-2 rounded-full border py-1.5 pl-4 pr-2 text-sm font-semibold transition ${focusRing} ${
                      active
                        ? "border-[#2F3E46] bg-[#2F3E46] text-white dark:border-amber-500 dark:bg-amber-500 dark:text-slate-950"
                        : "border-[#E1E5DF] bg-white text-[#5C6B64] hover:border-[#2F3E46] hover:text-[#1A2320] dark:border-white/15 dark:bg-[#24211F] dark:text-stone-300"
                    }`}
                  >
                    <span className="truncate">{subject}</span>

                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        active
                          ? "bg-white/20 text-white dark:bg-black/15 dark:text-slate-950"
                          : "bg-[#EDF1EE] text-[#5C6B64] dark:bg-white/10 dark:text-stone-300"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Attempts */}
            {visible.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-12 text-center">
                <BookOpen className="mx-auto h-8 w-8 text-stone-300" />

                <p className="mt-3 font-semibold text-stone-800">
                  No attempts found
                </p>

                <p className="mt-1 text-sm text-stone-500">
                  Try selecting a different subject.
                </p>

                <button
                  type="button"
                  onClick={() => setSubjectFilter("All")}
                  className={`mt-4 text-sm font-semibold text-[#1f4d3a] underline underline-offset-4 ${focusRing}`}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-3 sm:space-y-4">
                {visible.slice(0, visibleCount).map((item) => {
                  const id = item.quiz_session_id;
                  const open = openId === id;
                  const t = tone(item.score_percentage);
                  const StatusIcon = t.Icon;

                  const statusPill = (extra: string) => (
                    <span
                      className={`items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-bold sm:text-[13px] ${t.pill} ${extra}`}
                    >
                      <StatusIcon className="h-3.5 w-3.5" />
                      {t.label}
                    </span>
                  );

                  return (
                    <article
                      key={id}
                      className={`relative overflow-clip rounded-3xl border bg-white transition-all duration-200 hover:shadow-md dark:bg-[#24211F] ${
                        open
                          ? "border-[#52796F] dark:border-emerald-500/50"
                          : "border-[#E1E5DF] hover:border-[#52796F]/50 dark:border-white/15"
                      }`}
                      style={{ boxShadow: "var(--card-shadow)" }}
                    >
                      <span
                        aria-hidden="true"
                        className={`absolute inset-y-0 left-0 w-1.5 ${t.bar}`}
                      />

                      <button
                        type="button"
                        onClick={() => toggle(id)}
                        aria-expanded={open}
                        aria-controls={`review-${id}`}
                        aria-label={`${open ? "Hide" : "Review"} ${item.subject} attempt`}
                        className={`flex w-full items-center gap-3 p-3.5 pl-5 text-left sm:gap-6 sm:px-8 sm:py-5 ${focusRing} focus-visible:ring-inset focus-visible:ring-offset-0 hover:bg-stone-50/60 dark:hover:bg-slate-800/60`}
                      >
                        <ScoreRing pct={item.score_percentage} />

                        <div className="min-w-0 flex-1 lg:flex lg:items-center lg:gap-8">
                          <div className="min-w-0 lg:w-64 lg:shrink-0 xl:w-80">
                            <h3 className="line-clamp-2 font-sans text-base font-bold leading-snug text-[#1A2320] dark:text-white sm:text-lg">
                              {item.subject}
                            </h3>

                            <p className="mt-0.5 line-clamp-1 text-sm text-[#5C6B64] dark:text-stone-400">
                              {item.topic}
                            </p>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-[#5C6B64] dark:text-stone-300 lg:mt-0">
                            <span
                              className={`rounded-full px-3 py-1 text-xs font-bold sm:text-[13px] ${levelStyle(item.difficulty)}`}
                            >
                              {item.difficulty
                                ? item.difficulty.charAt(0).toUpperCase() +
                                  item.difficulty.slice(1)
                                : "Medium"}
                            </span>

                            <span
                              aria-hidden="true"
                              className="hidden h-5 w-px bg-stone-200 sm:block"
                            />

                            <span className="whitespace-nowrap font-semibold">
                              {item.correct_count}/{item.total_questions} correct
                            </span>

                            <span
                              aria-hidden="true"
                              className="hidden h-1.5 w-1.5 rounded-full bg-stone-300 sm:inline-block"
                            />

                            <span className="whitespace-nowrap text-stone-600">
                              {formatDateTime(item.submitted_at)}
                            </span>

                            {statusPill("inline-flex sm:hidden")}
                          </div>
                        </div>

                        {statusPill("hidden sm:inline-flex")}

                        <span
                          aria-hidden="true"
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E1E5DF] text-[#2F3E46] transition hover:bg-[#EDF1EE] dark:border-white/15 dark:text-white dark:hover:bg-white/10 sm:h-10 sm:w-10 ${
                            open ? "bg-[#EDF1EE] dark:bg-white/10" : "bg-[#F7F8F6] dark:bg-white/5"
                          }`}
                        >
                          <ChevronDown
                            className={`h-5 w-5 transition-transform duration-200 ${
                              open ? "rotate-180" : ""
                            }`}
                          />
                        </span>
                      </button>

                      {open && (
                        <div id={`review-${id}`} className="pt-1">
                          <DetailPanel
                            detail={details[id] ?? { status: "loading" }}
                            onRetry={() => loadDetail(id)}
                          />
                        </div>
                      )}
                    </article>
                  );
                })}

                {visible.length > visibleCount ? (
                  <button
                    type="button"
                    onClick={() => setVisibleCount((n) => n + DESKTOP_PAGE_SIZE)}
                    className={`flex min-h-[46px] w-full items-center justify-center rounded-2xl border border-stone-200 bg-white text-sm font-semibold text-stone-800 shadow-sm transition hover:bg-stone-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 ${focusRing}`}
                  >
                    Load more ({visible.length - visibleCount} remaining)
                  </button>
                ) : (
                  visible.length > DESKTOP_PAGE_SIZE && (
                    <button
                      type="button"
                      onClick={() => setVisibleCount(DESKTOP_PAGE_SIZE)}
                      className={`flex min-h-[42px] w-full items-center justify-center rounded-2xl border border-stone-200 bg-stone-50 text-xs font-semibold text-stone-600 transition hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 ${focusRing}`}
                    >
                      Show fewer attempts
                    </button>
                  )
                )}
              </div>
            )}

            {/* Bottom CTA */}
            <div
              className="relative mt-8 overflow-hidden rounded-3xl p-5 text-[#fbfaf4] sm:p-7"
              style={{ background: "var(--hdr-grad)", boxShadow: "var(--card-shadow)" }}
            >
              <ContourLines />

              <GrowthBars className="absolute bottom-0 right-6 hidden md:flex lg:right-72" />

              <div className="relative flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-4">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#e8b43c]/15 ring-1 ring-[#e8b43c]/30 sm:h-14 sm:w-14">
                    <Leaf className="h-6 w-6 text-[#e8b43c] sm:h-7 sm:w-7" />
                  </span>

                  <div>
                    <h3 className="font-sans text-2xl font-bold tracking-tight">
                      Keep going!
                    </h3>

                    <p className="mt-0.5 text-sm text-[#cfe0d4]">
                      Take another quiz and improve your score.
                    </p>
                  </div>
                </div>

                <Link
                  href="/quiz/new"
                  className={`inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#e8b43c] px-6 py-3 text-sm font-bold text-[#17382d] transition hover:bg-[#f0c25a] sm:w-auto ${focusRing}`}
                >
                  Take a quiz
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 hidden sm:block md:hidden">
        <MobileBottomNav />
      </div>
    </div>
  );
}

export default function HistoryPage() {
  return (
    <ResponsiveView
      desktop={<DesktopHistoryPage />}
      mobile={<MobileProfileView />}
    />
  );
}
