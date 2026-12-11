"use client";

import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, Suspense } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { apiClient, ApiError } from "@/lib/api";
import { getSession, saveSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import type { TutorLanguage } from "@/types";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { MobileQuizBuilderView } from "@/components/mobile/views/MobileQuizBuilderView";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  Languages,
  Layers,
  Loader2,
  Sparkles,
  LockKeyhole,
  X,
} from "lucide-react";

const COUNTS = [10, 15, 20];
const LEVELS = ["Easy", "Medium", "Hard"];
const CUSTOM_LANGUAGE = "__custom__";

// Used only if GET /quiz/languages fails
const FALLBACK_LANGUAGES: TutorLanguage[] = [
  { code: "Auto", label: "Auto (Match Question)", native_name: "Auto", script_group: "auto" },
  { code: "English", label: "English", native_name: "English", script_group: "latin" },
  { code: "Hindi", label: "Hindi", native_name: "हिंदी", script_group: "indic" },
  { code: "Hinglish", label: "Hinglish", native_name: "Hinglish", script_group: "latin" },
];

type QuizMode = "notes" | "hybrid" | "ai";

const MODES: {
  id: QuizMode;
  label: string;
  hint: string;
}[] = [
    {
      id: "notes",
      label: "Notes",
      hint: "Generate questions using your uploaded syllabus notes.",
    },
    {
      id: "hybrid",
      label: "Hybrid",
      hint: "Combine your syllabus notes with AI-generated questions.",
    },
    {
      id: "ai",
      label: "AI",
      hint: "Generate questions using AI.",
    },
  ];

const inputClass =
  "w-full rounded-md border border-stone-300 bg-white py-3 pl-11 pr-4 text-base text-stone-900 placeholder:text-stone-400 transition focus:border-black focus:outline-none focus:ring-1 focus:ring-black";

const optionClass = (selected: boolean) =>
  `rounded-md border py-2.5 lg:py-2 text-sm font-semibold transition ${selected
    ? "border-black bg-black text-white"
    : "border-stone-300 bg-white text-stone-700 hover:border-stone-500"
  }`;

type DropdownOption = string | { value: string; label: string };

const toDropdownOption = (opt: DropdownOption): { value: string; label: string } =>
  typeof opt === "string" ? { value: opt, label: opt } : opt;

type DropdownProps = {
  id: string;
  icon: React.ReactNode;
  value: string;
  options: DropdownOption[];
  onChange: (v: string) => void;
  placeholder: string;
  disabled?: boolean;
};

type MenuCoords = {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
};

function Dropdown({
  id,
  icon,
  value,
  options,
  onChange,
  placeholder,
  disabled,
}: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const normalizedOptions = useMemo(
    () => options.map(toDropdownOption),
    [options]
  );
  const selectedOption = normalizedOptions.find((o) => o.value === value);

  const updatePosition = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const pad = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const width = Math.min(rect.width, vw - pad * 2);
    const left = Math.min(Math.max(pad, rect.left), vw - pad - width);

    const spaceBelow = vh - rect.bottom - pad;
    const spaceAbove = rect.top - pad;
    const openDown = spaceBelow >= 180 || spaceBelow >= spaceAbove;
    const avail = openDown ? spaceBelow : spaceAbove;
    const maxHeight = Math.max(96, Math.min(240, avail - 8));

    setCoords(
      openDown
        ? { left, width, top: Math.max(pad, rect.bottom + 8), maxHeight }
        : {
            left,
            width,
            bottom: Math.max(pad, vh - rect.top + 8),
            maxHeight,
          }
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition, normalizedOptions.length]);

  useEffect(() => {
    if (!open) return;

    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current?.contains(target) ||
        listRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const onViewportChange = () => updatePosition();

    document.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);

    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (open) {
      listRef.current?.children[active]?.scrollIntoView({
        block: "nearest",
      });
    }
  }, [open, active, coords]);

  const toggle = () => {
    if (disabled) return;

    setActive(
      Math.max(
        0,
        normalizedOptions.findIndex((o) => o.value === value)
      )
    );
    setOpen((o) => !o);
  };

  const select = (v: string) => {
    onChange(v);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();

      if (!open) toggle();
      else setActive((i) => Math.min(i + 1, normalizedOptions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();

      if (!open) toggle();
      else setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();

      if (normalizedOptions[active] !== undefined) {
        select(normalizedOptions[active].value);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative mt-1.5">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400">
        {icon}
      </span>

      <button
        id={id}
        type="button"
        onClick={toggle}
        onKeyDown={onKeyDown}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`${inputClass} flex items-center pr-11 text-left disabled:cursor-not-allowed disabled:bg-stone-100 disabled:text-stone-400`}
      >
        <span
          className={`block truncate ${selectedOption ? "" : "text-stone-400"}`}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>
      </button>

      <ChevronDown
        className={`pointer-events-none absolute right-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-400 transition-transform ${open ? "rotate-180" : ""
          }`}
      />

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <ul
            ref={listRef}
            role="listbox"
            aria-labelledby={id}
            style={{
              position: "fixed",
              left: coords.left,
              width: coords.width,
              top: coords.top,
              bottom: coords.bottom,
              maxHeight: coords.maxHeight,
              zIndex: 150,
            }}
            className="overflow-auto overscroll-contain rounded-md border border-stone-300 bg-white py-1 shadow-lg"
          >
            {normalizedOptions.map((opt, i) => (
              <li
                key={opt.value}
                role="option"
                aria-selected={opt.value === value}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => select(opt.value)}
                className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-sm text-stone-800 sm:py-2.5 ${i === active ? "bg-stone-100" : ""
                  } ${opt.value === value ? "font-semibold" : ""}`}
              >
                <span className="truncate">{opt.label}</span>

                {opt.value === value && <Check className="h-4 w-4 shrink-0" />}
              </li>
            ))}
          </ul>,
          document.body
        )}
    </div>
  );
}

function QuizConfigForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [entries, setEntries] = useState<SubjectEntry[]>([]);
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [count, setCount] = useState(15);
  const [difficulty, setDifficulty] = useState("Medium");
  const [mode, setMode] = useState<QuizMode>("hybrid");
  const [forceFresh, setForceFresh] = useState(false);
  const [languages, setLanguages] = useState<TutorLanguage[]>(FALLBACK_LANGUAGES);
  const [allowCustomLanguage, setAllowCustomLanguage] = useState(true);
  const [language, setLanguage] = useState("Auto");
  const [useCustomLanguage, setUseCustomLanguage] = useState(false);
  const [customLanguage, setCustomLanguage] = useState("");
  const [langInitialized, setLangInitialized] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Login popup state
  const [showLoginModal, setShowLoginModal] = useState(false);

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

  const topicDetails = useMemo(
    () => entries.find((e) => e.name === subject)?.details ?? [],
    [entries, subject]
  );

  // Load supported quiz languages & initialize default from user.preferred_language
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
          if (!cancelled) {
            setError(err.message || "Failed to load subjects");
          }
        })
        .finally(() => {
          if (!cancelled) {
            setLoadingSubjects(false);
          }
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

  // Generate quiz only after checking login
  const handleStartQuiz = async (e: React.FormEvent) => {
    e.preventDefault();

    const session = getSession();

    if (!session?.access_token) {
      setShowLoginModal(true);
      return;
    }

    setLoading(true);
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
        // Only send `fresh` when the user opts in; otherwise the backend
        // default (unseen question bank first) applies.
        ...(mode === "ai" && forceFresh ? { fresh: true } : {}),
      });

      sessionStorage.setItem(
        `quiz_${data.quiz_session_id}`,
        JSON.stringify(data),
      );

      router.push(`/quiz/${data.quiz_session_id}`);
    } catch (err: any) {
      // Display detail errors for 422 (validation), 429 (rate limit), 502 (bad gateway)
      if (err instanceof ApiError && [422, 429, 502].includes(err.status)) {
        setError(err.message);
      } else {
        setError(err.message || "Failed to generate quiz");
      }
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex flex-col overflow-y-auto overscroll-contain bg-white lg:flex-row lg:overflow-hidden">

      {/* LEFT / TOP: Image + Content */}
      <div className="relative min-h-[200px] shrink-0 bg-stone-300 sm:min-h-[260px] lg:h-full lg:w-[60%]">
        <Image
          src="/images/quiz-bg1.webp"
          alt=""
          fill
          priority
          sizes="(min-width: 1024px) 60vw, 100vw"
          className="object-cover"
        />

        <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/50 to-black/70 lg:bg-gradient-to-r lg:from-black/65 lg:via-black/25 lg:to-black/10" />

        <div className="relative z-10 flex h-full flex-col justify-between gap-6 px-5 pb-10 pt-5 sm:p-10 lg:p-14">
          <Link
            href="/"
            aria-label="MindMark home"
            className="inline-flex items-center self-start"
          >
            <Image
              src="/images/logowhite.png"
              alt="MindMark"
              width={410}
              height={200}
              className="h-8 w-auto sm:h-24"
              priority
            />
          </Link>

          <div className="max-w-2xl space-y-3 lg:space-y-4 lg:py-0">
            <h1 className="text-3xl font-extrabold leading-[1.1] tracking-tight text-white drop-shadow-md sm:text-5xl xl:text-6xl">
              Turn your syllabus into practice quizzes.
            </h1>

            <p className="hidden max-w-xl text-base leading-relaxed text-white/90 drop-shadow sm:block sm:text-lg">
              Pick a subject and topic, choose how many questions you want, and
              get a timed quiz in seconds. Every wrong answer comes with a
              simple explanation from the AI tutor.
            </p>
          </div>

          <p className="hidden text-sm text-white/80 lg:block">
            &copy; {new Date().getFullYear()} MindMark
          </p>
        </div>
      </div>

      {/* RIGHT / BOTTOM: Compact Form */}
      <div className="relative z-10 -mt-6 flex flex-1 items-start justify-center rounded-t-3xl bg-white px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6 sm:px-12 sm:py-8 lg:mt-0 lg:h-full lg:w-[40%] lg:flex-none lg:items-center lg:overflow-y-auto lg:rounded-none lg:px-6 lg:py-3">

        <form
          onSubmit={handleStartQuiz}
          className="w-full max-w-sm space-y-3 lg:space-y-2.5"
        >
          {/* Heading */}
          <div>
            <h2 className="text-3xl font-extrabold tracking-tight text-black sm:text-4xl lg:text-3xl">
              Set up your quiz
            </h2>

            <p className="mt-1 text-stone-600 sm:mt-2">
              Choose your options to get started.
            </p>
          </div>

          {/* Subject */}
          <div>
            <label
              htmlFor="subject"
              className="block text-sm font-bold text-black"
            >
              Subject
            </label>

            <Dropdown
              id="subject"
              icon={<BookOpen className="h-5 w-5" />}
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
                    ? "No subjects found. Upload a syllabus PDF first"
                    : "Select a subject"
              }
            />
          </div>

          {/* Topic */}
          <div>
            <label
              htmlFor="topic"
              className="block text-sm font-bold text-black"
            >
              Topic
            </label>

            <Dropdown
              id="topic"
              icon={<Layers className="h-5 w-5" />}
              value={topic}
              options={topicDetails.map((d) => ({
                value: d.name,
                label: d.displayName,
              }))}
              onChange={setTopic}
              disabled={loadingSubjects || topicDetails.length === 0}
              placeholder={
                topicDetails.length === 0 ? "No topics available" : "Select a topic"
              }
            />
          </div>

          {/* Number of Questions */}
          <div>
            <span className="block text-sm font-bold text-black">
              Number of Questions
            </span>

            <div className="mt-1.5 grid grid-cols-3 gap-2.5 sm:gap-3">
              {COUNTS.map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => setCount(num)}
                  aria-pressed={count === num}
                  aria-label={`${num} questions`}
                  className={optionClass(count === num)}
                >
                  {num}
                  <span className="hidden sm:inline"> Questions</span>
                </button>
              ))}
            </div>
          </div>

          {/* Difficulty */}
          <div>
            <span className="block text-sm font-bold text-black">
              Difficulty Level
            </span>

            <div className="mt-1.5 grid grid-cols-3 gap-2.5 sm:gap-3">
              {LEVELS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDifficulty(lvl)}
                  aria-pressed={difficulty === lvl}
                  className={optionClass(difficulty === lvl)}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          {/* Question Source */}
          <div>
            <span className="block text-sm font-bold text-black">
              Question Source
            </span>

            <div className="mt-1.5 grid grid-cols-3 gap-2.5 sm:gap-3">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMode(m.id);
                    if (m.id !== "ai") setForceFresh(false);
                  }}
                  aria-pressed={mode === m.id}
                  className={optionClass(mode === m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <p className="mt-1.5 text-xs text-stone-500">
              {MODES.find((m) => m.id === mode)?.hint}
            </p>
          </div>

          {/* Language */}
          <div>
            <label
              htmlFor="quiz-language"
              className="block text-sm font-bold text-black"
            >
              Language
            </label>

            <Dropdown
              id="quiz-language"
              icon={<Languages className="h-5 w-5" />}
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
              disabled={loading}
              placeholder="Select a language"
            />

            {useCustomLanguage && (
              <input
                type="text"
                value={customLanguage}
                onChange={(e) => {
                  userChangedLang.current = true;
                  setCustomLanguage(e.target.value);
                }}
                maxLength={40}
                disabled={loading}
                placeholder="e.g. Dutch, Turkish"
                aria-label="Custom quiz language"
                className="mt-2 w-full rounded-md border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 transition focus:border-black focus:outline-none focus:ring-1 focus:ring-black disabled:opacity-60"
              />
            )}
          </div>

          {/* Force Fresh AI (AI mode only) */}
          {mode === "ai"  && (
            <label
              htmlFor="force-fresh"
              className="flex cursor-pointer items-start gap-3 rounded-md border border-stone-200 bg-stone-50 p-3"
            >
              <input
                id="force-fresh"
                type="checkbox"
                checked={forceFresh}
                onChange={(e) => setForceFresh(e.target.checked)}
                disabled={loading}
                className="mt-0.5 h-4 w-4 shrink-0 accent-black"
              />
              <span>
                <span className="block text-lg font-bold text-black">
                  Prioritise fresh questions over speed
                </span>
                <span className="block text-xs text-stone-500">
                  Takes longer but delivers entirely new questions.
                </span>
              </span>
            </label>
          )}

          {/* Error */}
          {error && (
            <div
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          {/* Generate Quiz */}
          <button
            type="submit"
            disabled={
              loading ||
              !subject ||
              !topic ||
              (useCustomLanguage && !customLanguage.trim())
            }
            className="inline-flex w-full items-center justify-center gap-2.5 rounded-md bg-black py-3 lg:py-2.5 text-base font-semibold text-white transition hover:bg-stone-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>Generating your quiz...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-5 w-5" />
                <span>Generate &amp; Start Quiz</span>
              </>
            )}
          </button>

          {/* Back to Home */}
          <div className="text-center">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 py-1 text-sm text-stone-500 transition-colors hover:text-black"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to home
            </Link>
          </div>
        </form>
      </div>

      {/* LOGIN REQUIRED MODAL */}
      {showLoginModal && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowLoginModal(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="login-modal-title"
            className="relative w-full max-w-md rounded-2xl bg-white p-7 text-center shadow-2xl sm:p-9"
          >
            {/* Close button */}
            <button
              type="button"
              onClick={() => setShowLoginModal(false)}
              aria-label="Close popup"
              className="absolute right-4 top-4 rounded-full p-2 text-stone-400 transition hover:bg-stone-100 hover:text-stone-900"
            >
              <X className="h-5 w-5" />
            </button>

            {/* Icon */}
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50">
              <LockKeyhole className="h-7 w-7 text-amber-600" />
            </div>

            {/* Heading */}
            <h2
              id="login-modal-title"
              className="text-2xl font-extrabold tracking-tight text-stone-900"
            >
              Your quiz is ready to build
            </h2>

            {/* Persuasive line */}
            <p className="mt-3 text-sm leading-relaxed text-stone-600">
              Log in to start. It takes less than a minute, and every quiz you
              take counts toward your progress.
            </p>

            {/* Benefits */}
            <ul className="mx-auto mt-5 max-w-xs space-y-2.5 text-left text-sm text-stone-700">
              {[
                "Every score saved to your quiz history",
                "AI tutor explains each mistake",
                "See your progress improve over time",
              ].map((b) => (
                <li key={b} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black text-white">
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                  {b}
                </li>
              ))}
            </ul>

            {/* Login button */}
            <button
              type="button"
              onClick={() => router.push("/login?redirect=/quiz/new")}
              className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-black px-5 py-3.5 text-sm font-bold text-white transition hover:bg-stone-800"
            >
              <LockKeyhole className="h-4 w-4" />
              Log in to continue
            </button>

            {/* Sign up link */}
            <p className="mt-4 text-sm text-stone-600">
              New to MindMark?{" "}
              <Link
                href="/signup?redirect=/quiz/new"
                className="font-bold text-black hover:underline"
              >
                Create a free account
              </Link>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function DesktopQuizNewPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-stone-500">
          Loading quiz builder...
        </div>
      }
    >
      <QuizConfigForm />
    </Suspense>
  );
}

export default function QuizNewPage() {
  return (
    <ResponsiveView
      desktop={<DesktopQuizNewPage />}
      mobile={<MobileQuizBuilderView />}
    />
  );
}