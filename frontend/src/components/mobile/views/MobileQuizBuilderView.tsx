"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Clock,
  Languages,
  Layers,
  Loader2,
  LockKeyhole,
} from "lucide-react";
import { apiClient, ApiError } from "@/lib/api";
import { getSession, saveSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import type { TutorLanguage } from "@/types";
import {
  EmbeddedTopBanner,
  MobileBottomNav,
  MobileTopBar,
} from "@/components/mobile/MobileShell";
import { MobileDropdown } from "@/components/mobile/MobileDropdown";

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
  const [langInitialized, setLangInitialized] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLoginPrompt, setShowLoginPrompt] = useState(false);

  const initialParams = useRef({
    subject: searchParams.get("subject"),
    topic: searchParams.get("topic"),
  });
  const subjectRef = useRef("");
  const topicRef = useRef("");
  const userChangedLang = useRef(false);

  useEffect(() => {
    subjectRef.current = subject;
    topicRef.current = topic;
  }, [subject, topic]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.name === subject),
    [entries, subject]
  );
  const topicDetails = useMemo(
    () => selectedEntry?.details ?? [],
    [selectedEntry]
  );

  useEffect(() => {
    let cancelled = false;

    const applyPreferred = (pref: string, list: TutorLanguage[]) => {
      const clean = pref.trim();
      if (!clean || clean === "Auto") {
        setUseCustomLanguage(false);
        setLanguage("Auto");
        return;
      }
      const listed = list.find(
        (l) => l.code.toLowerCase() === clean.toLowerCase()
      );
      if (listed) {
        setUseCustomLanguage(false);
        setLanguage(listed.code);
      } else {
        setUseCustomLanguage(true);
        setCustomLanguage(clean);
      }
    };

    (async () => {
      let langList = FALLBACK_LANGUAGES;
      try {
        const res = await apiClient.getQuizLanguages();
        if (cancelled) return;
        if (res.languages?.length) {
          langList = res.languages;
          setLanguages(res.languages);
        }
        setAllowCustomLanguage(!!res.supports_custom_language);
      } catch {
        /* keep fallback */
      }

      const session = getSession();
      let pref = session?.user?.preferred_language?.trim() || "Auto";

      if (session?.access_token) {
        try {
          const me = await apiClient.getMe();
          if (cancelled) return;
          const latest = getSession();
          if (latest) saveSession({ ...latest, user: me });
          pref = me.preferred_language?.trim() || "Auto";
        } catch {
          /* keep cached session pref */
        }
      }

      if (!cancelled && !userChangedLang.current) {
        applyPreferred(pref, langList);
      }
      if (!cancelled) setLangInitialized(true);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const activeLanguage = useCustomLanguage
    ? customLanguage.trim() || "Auto"
    : language;

  useEffect(() => {
    if (!langInitialized) return;
    let cancelled = false;

    const timer = setTimeout(() => {
      setLoadingSubjects(true);
      apiClient
        .getSubjects(activeLanguage)
        .then((raw) => {
          if (cancelled) return;
          const list = normalizeSubjects(raw);
          setEntries(list);

          const curSubject = subjectRef.current || initialParams.current.subject;
          const curTopic = topicRef.current || initialParams.current.topic;
          const match = list.find((e) => e.name === curSubject) ?? list[0];
          if (match) {
            setSubject(match.name);
            setTopic(
              curTopic && match.topics.includes(curTopic)
                ? curTopic
                : (match.topics[0] ?? "")
            );
          }
        })
        .catch((err: any) => {
          if (!cancelled) setError(err?.message || "Failed to load subjects");
        })
        .finally(() => {
          if (!cancelled) setLoadingSubjects(false);
        });
    }, useCustomLanguage ? 350 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [langInitialized, activeLanguage, useCustomLanguage]);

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
            <Loader2 className="h-7 w-7 animate-spin text-slate-700" strokeWidth={1.75} />
          </div>

          <h2 className="mt-5 text-lg font-semibold text-slate-900">
            Building your quiz
          </h2>
          <p className="mt-1 max-w-xs text-xs tabular-nums text-slate-600">
            {selectedEntry?.displayName || subject} ·{" "}
            {topicDetails.find((d) => d.name === topic)?.displayName || topic} ·{" "}
            {count} {difficulty} questions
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
        heightClass="h-36"
      />

      <div className="relative z-10 -mt-5 flex flex-1 flex-col gap-3 px-4 pb-3">
        {/* Compact Frosted Glass 5-step indicator */}
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/80 bg-white/85 px-4 py-2.5 shadow-[0_6px_20px_rgba(15,23,42,0.05)] backdrop-blur-xl">
          {[1, 2, 3, 4, 5].map((num, idx) => (
            <div key={num} className="flex flex-1 items-center gap-2">
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold tabular-nums ${
                  stepDone[idx]
                    ? "bg-slate-700 text-white"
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
          className="flex flex-1 flex-col justify-between rounded-2xl border border-slate-900/[0.08] bg-white p-4 shadow-sm"
        >
          <div className="space-y-3.5">
            <div>
              <label htmlFor="m-subject" className="block text-xs font-semibold text-slate-700">
                Subject
              </label>
              <div className="mt-1.5">
                <MobileDropdown
                  id="m-subject"
                  icon={<BookOpen className="h-4 w-4" strokeWidth={1.6} />}
                  value={subject}
                  options={entries.map((e) => ({
                    value: e.name,
                    label: e.displayName,
                  }))}
                  onChange={handleSubjectChange}
                  disabled={loadingSubjects || entries.length === 0}
                  placeholder={
                    loadingSubjects
                      ? "Loading subjects..."
                      : entries.length === 0
                        ? "No subjects available"
                        : "Select subject"
                  }
                  triggerClassName="h-11"
                />
              </div>
            </div>

            <div>
              <label htmlFor="m-topic" className="block text-xs font-semibold text-slate-700">
                Topic
              </label>
              <div className="mt-1.5">
                <MobileDropdown
                  id="m-topic"
                  icon={<Layers className="h-4 w-4" strokeWidth={1.6} />}
                  value={topic}
                  options={topicDetails.map((d) => ({
                    value: d.name,
                    label: d.displayName,
                  }))}
                  onChange={setTopic}
                  disabled={loadingSubjects || topicDetails.length === 0}
                  placeholder="No topics available"
                  triggerClassName="h-11"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <span className="block text-xs font-semibold text-slate-700">
                  Questions
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-slate-500">
                  <Clock className="h-3 w-3" strokeWidth={1.6} />
                  {estMinutes} min limit (30s each)
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-2.5">
                {COUNTS.map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setCount(num)}
                    aria-pressed={count === num}
                    className={`h-10 rounded-xl border text-xs font-semibold tabular-nums transition-colors ${
                      count === num
                        ? "border-slate-700 bg-slate-700 text-white"
                        : "border-slate-900/10 bg-[#f7f8fa] text-slate-700"
                    }`}
                  >
                    {num}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700">
                Difficulty
              </span>
              <div className="mt-1.5 grid grid-cols-3 gap-2.5">
                {LEVELS.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setDifficulty(lvl)}
                    aria-pressed={difficulty === lvl}
                    className={`h-10 rounded-xl border text-xs font-medium transition-colors ${
                      difficulty === lvl
                        ? "border-slate-700 bg-slate-700 font-semibold text-white"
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
                <span className="block text-xs font-semibold text-slate-700">
                  Question source
                </span>
                <span className="text-[11px] text-slate-400">
                  {MODES.find((m) => m.id === mode)?.label === "Notes"
                    ? "From syllabus PDF"
                    : MODES.find((m) => m.id === mode)?.label === "Hybrid"
                      ? "Notes + AI"
                      : "AI generated"}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-2.5">
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setMode(m.id);
                      if (m.id !== "ai") setForceFresh(false);
                    }}
                    aria-pressed={mode === m.id}
                    className={`h-10 rounded-xl border text-xs font-medium transition-colors ${
                      mode === m.id
                        ? "border-slate-700 bg-slate-700 font-semibold text-white"
                        : "border-slate-900/10 bg-[#f7f8fa] text-slate-700"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="m-lang" className="block text-xs font-semibold text-slate-700">
                Language
              </label>
              <div className="mt-1.5">
                <MobileDropdown
                  id="m-lang"
                  icon={<Languages className="h-4 w-4" strokeWidth={1.6} />}
                  value={useCustomLanguage ? CUSTOM_LANGUAGE : language}
                  options={[
                    ...languages.map((l) => ({
                      value: l.code,
                      label:
                        l.code === "Auto"
                          ? "Original"
                          : l.native_name && l.native_name !== l.label
                            ? `${l.label} · ${l.native_name}`
                            : l.label,
                    })),
                    ...(allowCustomLanguage
                      ? [{ value: CUSTOM_LANGUAGE, label: "Other language…" }]
                      : []),
                  ]}
                  onChange={(val) => {
                    userChangedLang.current = true;
                    if (val === CUSTOM_LANGUAGE) {
                      setUseCustomLanguage(true);
                    } else {
                      setUseCustomLanguage(false);
                      setLanguage(val);
                    }
                  }}
                  triggerClassName="h-11"
                />
              </div>

              {useCustomLanguage && (
                <input
                  type="text"
                  value={customLanguage}
                  onChange={(e) => {
                    userChangedLang.current = true;
                    setCustomLanguage(e.target.value);
                  }}
                  maxLength={40}
                  placeholder="Dutch, Turkish"
                  className="mt-2 h-11 w-full rounded-xl border border-slate-900/10 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none"
                />
              )}
            </div>

            {mode === "ai" && (
              <label
                htmlFor="m-fresh"
                className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-900/[0.08] bg-[#f7f8fa] px-3.5 py-2.5"
              >
                <input
                  id="m-fresh"
                  type="checkbox"
                  checked={forceFresh}
                  onChange={(e) => setForceFresh(e.target.checked)}
                  className="h-3.5 w-3.5 accent-slate-700"
                />
                <span className="text-xs font-medium text-slate-800">
                  Force fresh AI questions
                </span>
              </label>
            )}
          </div>

          <div className="space-y-2.5 pt-4">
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
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white transition-colors hover:bg-slate-800 active:scale-[0.99] disabled:opacity-50"
            >
              Generate &amp; start quiz
              <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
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
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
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
              className="mt-5 flex h-11 w-full items-center justify-center rounded-xl bg-slate-700 text-sm font-semibold text-white"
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
