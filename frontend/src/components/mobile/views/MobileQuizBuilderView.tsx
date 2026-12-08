"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  Clock,
  Languages,
  Layers,
  Loader2,
  LockKeyhole,
} from "lucide-react";
import { apiClient, ApiError } from "@/lib/api";
import { getSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import type { TutorLanguage } from "@/types";
import {
  EmbeddedTopBanner,
  MobileBottomNav,
  MobileTopBar,
} from "@/components/mobile/MobileShell";

const COUNTS = [10, 15, 20];
const LEVELS = ["Easy", "Medium", "Hard"];
const MODES: { id: "notes" | "hybrid" | "ai"; label: string; hint: string }[] = [
  { id: "notes", label: "Notes", hint: "Questions drawn from uploaded syllabus notes." },
  { id: "hybrid", label: "Hybrid", hint: "Combine syllabus notes with AI questions." },
  { id: "ai", label: "AI", hint: "Generate questions using AI." },
];

const FALLBACK_LANGUAGES: TutorLanguage[] = [
  { code: "Auto", label: "Auto (Match Question)", native_name: "Auto", script_group: "auto" },
  { code: "English", label: "English", native_name: "English", script_group: "latin" },
  { code: "Hindi", label: "Hindi", native_name: "हिंदी", script_group: "indic" },
  { code: "Hinglish", label: "Hinglish", native_name: "Hinglish", script_group: "latin" },
];

const CUSTOM_LANGUAGE = "__custom__";

function MobileQuizBuilderInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [entries, setEntries] = useState<SubjectEntry[]>([]);
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [count, setCount] = useState(15);
  const [difficulty, setDifficulty] = useState("Medium");
  const [mode, setMode] = useState<"notes" | "hybrid" | "ai">("hybrid");
  const [forceFresh, setForceFresh] = useState(false);

  const [languages, setLanguages] = useState<TutorLanguage[]>(FALLBACK_LANGUAGES);
  const [allowCustomLanguage, setAllowCustomLanguage] = useState(true);
  const [language, setLanguage] = useState("Auto");
  const [useCustomLanguage, setUseCustomLanguage] = useState(false);
  const [customLanguage, setCustomLanguage] = useState("");

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLoginPrompt, setShowLoginPrompt] = useState(false);

  const initialParams = useRef({
    subject: searchParams.get("subject"),
    topic: searchParams.get("topic"),
  });

  const topics = useMemo(
    () => entries.find((e) => e.name === subject)?.topics ?? [],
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
        const { subject: s, topic: t } = initialParams.current;
        const match = list.find((e) => e.name === s) ?? list[0];
        if (match) {
          setSubject(match.name);
          setTopic(t && match.topics.includes(t) ? t : (match.topics[0] ?? ""));
        }
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || "Failed to load subjects");
      })
      .finally(() => {
        if (!cancelled) setLoadingSubjects(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getQuizLanguages()
      .then((res) => {
        if (cancelled) return;
        if (res.languages?.length) setLanguages(res.languages);
        setAllowCustomLanguage(!!res.supports_custom_language);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubjectChange = (name: string) => {
    setSubject(name);
    setTopic(entries.find((e) => e.name === name)?.topics[0] ?? "");
  };

  const handleStartQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    const session = getSession();
    if (!session?.access_token) {
      setShowLoginPrompt(true);
      return;
    }

    setGenerating(true);
    setError(null);

    try {
      const selectedLanguage = useCustomLanguage
        ? customLanguage.trim()
        : language;

      const data = await apiClient.generateQuiz({
        subject,
        topic,
        count: Number(count),
        difficulty,
        mode,
        language: selectedLanguage || "Auto",
        ...(mode === "ai" && forceFresh ? { fresh: true } : {}),
      });

      sessionStorage.setItem(
        `quiz_${data.quiz_session_id}`,
        JSON.stringify(data)
      );
      sessionStorage.setItem(
        `quiz_started_${data.quiz_session_id}`,
        String(Date.now())
      );

      router.push(`/quiz/${data.quiz_session_id}`);
    } catch (err: any) {
      if (err instanceof ApiError && [422, 429, 502].includes(err.status)) {
        setError(err.message);
      } else {
        setError(err?.message || "Failed to generate quiz");
      }
      setGenerating(false);
    }
  };

  if (generating) {
    return (
      <div className="flex flex-1 flex-col">
        <MobileTopBar title="Quiz builder" backHref="/" />
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-slate-900/[0.08] bg-white shadow-sm">
            <Loader2 className="h-7 w-7 animate-spin text-orange-500" strokeWidth={1.75} />
          </div>

          <h2 className="mt-5 text-lg font-semibold text-slate-900">
            Building your quiz
          </h2>
          <p className="mt-1 max-w-xs text-xs tabular-nums text-slate-600">
            {subject} · {topic} · {count} {difficulty} questions
          </p>

          <div className="mt-7 w-full max-w-xs space-y-2.5 rounded-2xl border border-slate-900/[0.08] bg-white p-4">
            <div className="h-3 w-3/4 rounded bg-slate-200" />
            <div className="h-2.5 w-full rounded bg-slate-100" />
            <div className="h-2.5 w-5/6 rounded bg-slate-100" />
            <div className="h-2.5 w-2/3 rounded bg-slate-100" />
          </div>
        </div>
        <MobileBottomNav />
      </div>
    );
  }

  const stepDone = [!!subject, !!topic, !!count, !!difficulty, !!mode];
  const estMinutes = Math.round(((count * 30) / 60) * 10) / 10;

  return (
    <div className="flex flex-1 flex-col">
      <EmbeddedTopBanner
        imageSrc="/images/quiz-bg.webp"
        imageAlt="Quiz configuration backdrop"
        backHref="/"
        title="Create your quiz"
        subtitle="Set topic, level & language"
        heightClass="h-32"
      />

      <div className="relative z-10 -mt-4 flex-1 space-y-2.5 px-4 pb-2">
        {/* Compact Frosted Glass 5-step indicator */}
        <div className="flex items-center justify-between gap-1.5 rounded-xl border border-white/80 bg-white/85 px-3 py-1.5 shadow-[0_6px_20px_rgba(15,23,42,0.05)] backdrop-blur-xl">
          {[1, 2, 3, 4, 5].map((num, idx) => (
            <div key={num} className="flex flex-1 items-center gap-1.5">
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold tabular-nums ${
                  stepDone[idx]
                    ? "bg-orange-500 text-white"
                    : "border border-slate-900/10 bg-white text-slate-400"
                }`}
              >
                {num}
              </span>
              {idx < 4 && <span className="h-px flex-1 bg-slate-200" />}
            </div>
          ))}
        </div>

        <form
          onSubmit={handleStartQuiz}
          className="space-y-2.5 rounded-2xl border border-slate-900/[0.08] bg-white p-3.5 shadow-sm"
        >
          <div>
            <label htmlFor="m-subject" className="block text-[11px] font-semibold text-slate-700">
              Subject
            </label>
            <div className="relative mt-1">
              <BookOpen
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
              <select
                id="m-subject"
                value={subject}
                onChange={(e) => handleSubjectChange(e.target.value)}
                disabled={loadingSubjects || entries.length === 0}
                className="h-10 w-full appearance-none rounded-xl border border-slate-900/10 bg-[#f7f8fa] pl-9 pr-9 text-xs font-medium text-slate-900 focus:border-orange-500 focus:bg-white focus:outline-none disabled:opacity-50"
              >
                {loadingSubjects && <option value="">Loading subjects...</option>}
                {!loadingSubjects && entries.length === 0 && (
                  <option value="">No subjects available</option>
                )}
                {entries.map((e) => (
                  <option key={e.name} value={e.name}>
                    {e.name}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
            </div>
          </div>

          <div>
            <label htmlFor="m-topic" className="block text-[11px] font-semibold text-slate-700">
              Topic
            </label>
            <div className="relative mt-1">
              <Layers
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
              <select
                id="m-topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                disabled={loadingSubjects || topics.length === 0}
                className="h-10 w-full appearance-none rounded-xl border border-slate-900/10 bg-[#f7f8fa] pl-9 pr-9 text-xs font-medium text-slate-900 focus:border-orange-500 focus:bg-white focus:outline-none disabled:opacity-50"
              >
                {topics.length === 0 && <option value="">No topics available</option>}
                {topics.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className="block text-[11px] font-semibold text-slate-700">
                Questions
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] tabular-nums text-slate-500">
                <Clock className="h-3 w-3" strokeWidth={1.6} />
                {estMinutes} min limit (30s each)
              </span>
            </div>
            <div className="mt-1 grid grid-cols-3 gap-2">
              {COUNTS.map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => setCount(num)}
                  aria-pressed={count === num}
                  className={`h-9 rounded-xl border text-xs font-semibold tabular-nums transition-colors ${
                    count === num
                      ? "border-orange-500 bg-orange-500 text-white"
                      : "border-slate-900/10 bg-[#f7f8fa] text-slate-700"
                  }`}
                >
                  {num}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-[11px] font-semibold text-slate-700">
              Difficulty
            </span>
            <div className="mt-1 grid grid-cols-3 gap-2">
              {LEVELS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDifficulty(lvl)}
                  aria-pressed={difficulty === lvl}
                  className={`h-9 rounded-xl border text-xs font-medium transition-colors ${
                    difficulty === lvl
                      ? "border-orange-500 bg-orange-500 font-semibold text-white"
                      : "border-slate-900/10 bg-[#f7f8fa] text-slate-700"
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className="block text-[11px] font-semibold text-slate-700">
                Question source
              </span>
              <span className="text-[10px] text-slate-400">
                {MODES.find((m) => m.id === mode)?.label === "Notes"
                  ? "From syllabus PDF"
                  : MODES.find((m) => m.id === mode)?.label === "Hybrid"
                    ? "Notes + AI"
                    : "AI generated"}
              </span>
            </div>
            <div className="mt-1 grid grid-cols-3 gap-2">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMode(m.id);
                    if (m.id !== "ai") setForceFresh(false);
                  }}
                  aria-pressed={mode === m.id}
                  className={`h-9 rounded-xl border text-xs font-medium transition-colors ${
                    mode === m.id
                      ? "border-orange-500 bg-orange-500 font-semibold text-white"
                      : "border-slate-900/10 bg-[#f7f8fa] text-slate-700"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="m-lang" className="block text-[11px] font-semibold text-slate-700">
              Language
            </label>
            <div className="relative mt-1">
              <Languages
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
              <select
                id="m-lang"
                value={useCustomLanguage ? CUSTOM_LANGUAGE : language}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === CUSTOM_LANGUAGE) {
                    setUseCustomLanguage(true);
                  } else {
                    setUseCustomLanguage(false);
                    setLanguage(val);
                  }
                }}
                className="h-10 w-full appearance-none rounded-xl border border-slate-900/10 bg-[#f7f8fa] pl-9 pr-9 text-xs font-medium text-slate-900 focus:border-orange-500 focus:bg-white focus:outline-none"
              >
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.code === "Auto"
                      ? "Original"
                      : l.native_name && l.native_name !== l.label
                        ? `${l.label} · ${l.native_name}`
                        : l.label}
                  </option>
                ))}
                {allowCustomLanguage && (
                  <option value={CUSTOM_LANGUAGE}>Other language…</option>
                )}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
            </div>

            {useCustomLanguage && (
              <input
                type="text"
                value={customLanguage}
                onChange={(e) => setCustomLanguage(e.target.value)}
                maxLength={40}
                placeholder="Dutch, Turkish"
                className="mt-2 h-10 w-full rounded-xl border border-slate-900/10 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none"
              />
            )}
          </div>

          {mode === "ai" && (
            <label
              htmlFor="m-fresh"
              className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-900/[0.08] bg-[#f7f8fa] px-3 py-2"
            >
              <input
                id="m-fresh"
                type="checkbox"
                checked={forceFresh}
                onChange={(e) => setForceFresh(e.target.checked)}
                className="h-3.5 w-3.5 accent-orange-500"
              />
              <span className="text-[11px] font-medium text-slate-800">
                Force fresh AI questions
              </span>
            </label>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={
              !subject ||
              !topic ||
              (useCustomLanguage && !customLanguage.trim())
            }
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-orange-500 text-sm font-semibold text-white transition-colors hover:bg-orange-600 active:scale-[0.99] disabled:opacity-50"
          >
            Generate &amp; start quiz
            <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </form>
      </div>

      {showLoginPrompt && (
        <div
          onClick={() => setShowLoginPrompt(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-2xl border-t border-slate-900/[0.08] bg-white p-6 text-center shadow-xl"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-orange-50 text-orange-500">
              <LockKeyhole className="h-5 w-5" strokeWidth={1.6} />
            </div>
            <h3 className="mt-3 text-base font-semibold text-slate-900">
              Sign in to start your quiz
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Your score and AI tutor feedback will be saved to your history.
            </p>
            <Link
              href="/login?redirect=/quiz/new"
              className="mt-5 flex h-11 w-full items-center justify-center rounded-xl bg-orange-500 text-sm font-semibold text-white"
            >
              Log in to continue
            </Link>
            <button
              type="button"
              onClick={() => setShowLoginPrompt(false)}
              className="mt-2 py-2 text-xs font-medium text-slate-500"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <MobileBottomNav />
    </div>
  );
}

export function MobileQuizBuilderView() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
          Loading quiz builder...
        </div>
      }
    >
      <MobileQuizBuilderInner />
    </Suspense>
  );
}
