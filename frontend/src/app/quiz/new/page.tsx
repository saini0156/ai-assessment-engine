"use client";

import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, Suspense } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { apiClient, ApiError } from "@/lib/api";
import { getSession, saveSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import type { TutorLanguage, QuizConfigResponse } from "@/types";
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

const LEVELS = ["Easy", "Medium", "Hard"];
const CUSTOM_LANGUAGE = "__custom__";
const FULL_SYLLABUS_TOPIC = "Full Syllabus (All Topics)";

// Used only if GET /quiz/languages fails
const FALLBACK_LANGUAGES: TutorLanguage[] = [
  { code: "Auto", label: "Auto (Match Question)", native_name: "Auto", script_group: "auto" },
  { code: "English", label: "English", native_name: "English", script_group: "latin" },
  { code: "Hindi", label: "Hindi", native_name: "हिंदी", script_group: "indic" },
  { code: "Hinglish", label: "Hinglish", native_name: "Hinglish", script_group: "latin" },
];

type QuizMode = "notes" | "hybrid" | "ai";

const MODES: { id: QuizMode; label: string; hint: string }[] = [
  { id: "notes", label: "Notes", hint: "Generate questions using your uploaded syllabus notes." },
  { id: "hybrid", label: "Hybrid", hint: "Combine your syllabus notes with AI-generated questions." },
  { id: "ai", label: "AI", hint: "Generate questions using AI." },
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

function Dropdown({ id, icon, value, options, onChange, placeholder, disabled }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const normalizedOptions = useMemo(() => options.map(toDropdownOption), [options]);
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
        : { left, width, bottom: Math.max(pad, vh - rect.top + 8), maxHeight }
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
      if (rootRef.current?.contains(target) || listRef.current?.contains(target)) return;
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
      listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
    }
  }, [open, active, coords]);

  const toggle = () => {
    if (disabled) return;
    setActive(Math.max(0, normalizedOptions.findIndex((o) => o.value === value)));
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
        <span className={`block truncate ${selectedOption ? "" : "text-stone-400"}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
      </button>

      <ChevronDown
        className={`pointer-events-none absolute right-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-400 transition-transform ${open ? "rotate-180" : ""}`}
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
                className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-sm text-stone-800 sm:py-2.5 ${i === active ? "bg-stone-100" : ""} ${opt.value === value ? "font-semibold" : ""}`}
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

// Compact Language Dropdown Component
function CompactLanguageDropdown({
  value,
  options,
  onChange,
  disabled,
  buttonRef,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
  buttonRef: React.RefObject<HTMLButtonElement>;
}) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    const list = listRef.current;
    if (!btn || !list) return;

    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 12;
    const dropdownWidth = 240;

    // Below the button, aligned to its right edge, kept within the viewport
    let left = rect.right - dropdownWidth;
    if (left < pad) left = pad;
    if (left + dropdownWidth > vw - pad) left = vw - pad - dropdownWidth;

    const top = rect.bottom + 4;

    list.style.left = `${left}px`;
    list.style.top = `${top}px`;
    list.style.width = `${dropdownWidth}px`;
    list.style.maxHeight = `${Math.min(300, vh - top - pad)}px`;
  }, [buttonRef]);

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target) || listRef.current?.contains(target)) return;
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
  }, [open, updatePosition, buttonRef]);

  const select = (v: string) => {
    onChange(v);
    setOpen(false);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-label="Select language"
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={disabled}
        className="flex h-10 w-10 items-center justify-center rounded-full bg-stone-100 text-stone-700 transition-colors hover:bg-stone-200 focus:outline-none focus:ring-2 focus:ring-black disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Languages className="h-5 w-5" />
      </button>

      {open && (
        <ul
          ref={listRef}
          role="listbox"
          aria-label="Select language"
          className="fixed z-50 overflow-y-auto overscroll-contain rounded-xl border border-stone-200 bg-white py-1 shadow-xl"
          style={{ width: 240 }}
        >
          {options.map((opt) => (
            <li
              key={opt.value}
              role="option"
              aria-selected={opt.value === value}
              onClick={() => select(opt.value)}
              className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm text-stone-800 hover:bg-stone-100 ${opt.value === value ? "bg-stone-100 font-semibold" : ""}`}
            >
              <span className="truncate">{opt.label}</span>
              {opt.value === value && <Check className="h-4 w-4 shrink-0" />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
function QuizConfigForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [entries, setEntries] = useState<SubjectEntry[]>([]);
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [count, setCount] = useState(30);
  const [difficulty, setDifficulty] = useState("Easy");
  const [mode, setMode] = useState<QuizMode>("notes");
  const [forceFresh, setForceFresh] = useState(false);
  const [languages, setLanguages] = useState<TutorLanguage[]>(FALLBACK_LANGUAGES);
  const [allowCustomLanguage, setAllowCustomLanguage] = useState(true);
  const [language, setLanguage] = useState("Auto");
  const [useCustomLanguage, setUseCustomLanguage] = useState(false);
  const [customLanguage, setCustomLanguage] = useState("");
  const [langInitialized, setLangInitialized] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subjectsError, setSubjectsError] = useState<string | null>(null);
  const [subjectsAttempt, setSubjectsAttempt] = useState(0);
  const [quizConfig, setQuizConfig] = useState<QuizConfigResponse | null>(null);
  const [isFullSyllabus, setIsFullSyllabus] = useState(false);
  const [aiQuestionCount, setAiQuestionCount] = useState(0);
  const [showAiOptionsModal, setShowAiOptionsModal] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);

  const initialParams = useRef({
    subject: searchParams.get("subject"),
    topic: searchParams.get("topic"),
  });
  const subjectRef = useRef("");
  const topicRef = useRef("");
  const userChangedLang = useRef(false);
  const languageButtonRef = useRef<HTMLButtonElement>(null as unknown as HTMLButtonElement);

  useEffect(() => {
    subjectRef.current = subject;
    topicRef.current = topic;
  }, [subject, topic]);

  const topicDetails = useMemo(
    () => entries.find((e) => e.name === subject)?.details ?? [],
    [entries, subject]
  );

  // Load quiz languages and apply the user's preferred language in parallel
  useEffect(() => {
    let cancelled = false;

    const applyPreferred = (pref: string, list: TutorLanguage[], allowCustomMode = true) => {
      const clean = pref.trim();
      if (!clean || clean === "Auto") {
        setUseCustomLanguage(false);
        setLanguage("Auto");
        return;
      }
      const listed = list.find((l) => l.code.toLowerCase() === clean.toLowerCase());
      if (listed || !allowCustomMode) {
        setUseCustomLanguage(false);
        setLanguage(listed ? listed.code : clean);
      } else {
        setUseCustomLanguage(true);
        setCustomLanguage(clean);
      }
    };

    const session = getSession();
    const initialPref = session?.user?.preferred_language?.trim() || "Auto";
    applyPreferred(initialPref, FALLBACK_LANGUAGES, false);
    setLangInitialized(true);

    (async () => {
      const [langResult, meResult] = await Promise.allSettled([
        apiClient.getQuizLanguages(),
        session?.access_token ? apiClient.getMe() : Promise.resolve(null),
      ]);
      if (cancelled) return;

      let langList = FALLBACK_LANGUAGES;
      if (langResult.status === "fulfilled" && langResult.value) {
        const res = langResult.value;
        if (res.languages?.length) {
          langList = res.languages;
          setLanguages(res.languages);
        }
        setAllowCustomLanguage(!!res.supports_custom_language);
      }

      let pref = initialPref;
      if (meResult.status === "fulfilled" && meResult.value) {
        const me = meResult.value;
        const latest = getSession();
        if (latest) saveSession({ ...latest, user: me });
        pref = me.preferred_language?.trim() || "Auto";
      }

      if (!cancelled && !userChangedLang.current) {
        applyPreferred(pref, langList, true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const activeLanguage = useCustomLanguage ? customLanguage.trim() || "Auto" : language;

  useEffect(() => {
    if (!langInitialized) return;
    let cancelled = false;

    const timer = setTimeout(() => {
      setLoadingSubjects(true);
      setSubjectsError(null);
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
              curTopic && match.topics.includes(curTopic) ? curTopic : (match.topics[0] ?? "")
            );
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSubjectsError(
              "Couldn't load subjects right now. Check your connection and try again."
            );
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingSubjects(false);
        });
    }, useCustomLanguage ? 350 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [langInitialized, activeLanguage, useCustomLanguage, subjectsAttempt]);

  // Load quiz config (presets, max questions)
  useEffect(() => {
    let cancelled = false;
    apiClient
      .getQuizConfig()
      .then((res) => {
        if (!cancelled) setQuizConfig(res);
      })
      .catch(() => {
        // Fall back to defaults
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubjectChange = (name: string) => {
    setSubject(name);
    setTopic(entries.find((e) => e.name === name)?.topics[0] ?? "");
    setIsFullSyllabus(false);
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
      const selectedLanguage = useCustomLanguage ? customLanguage.trim() : language;
      const topicToSend = isFullSyllabus ? "Full Syllabus" : topic;

      const data = await apiClient.generateQuiz({
        subject,
        topic: topicToSend,
        count: Number(count),
        difficulty,
        mode,
        language: selectedLanguage || "Auto",
        ...(mode === "ai" && forceFresh ? { fresh: true } : {}),
        ...(isFullSyllabus ? { is_full_syllabus: true } : {}),
        ...(mode === "hybrid" && aiQuestionCount > 0
          ? { ai_question_count: aiQuestionCount }
          : {}),
      });

      sessionStorage.setItem(`quiz_${data.quiz_session_id}`, JSON.stringify(data));
      router.push(`/quiz/${data.quiz_session_id}`);
    } catch (err: any) {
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
          <Link href="/" aria-label="KP Nexora home" className="inline-flex items-center self-start">
            <Image
              src="/images/logowhite.png"
              alt="KP Nexora"
              width={934}
              height={468}
              className="h-12 w-auto sm:h-20"
              priority
            />
          </Link>

          <div className="max-w-2xl space-y-3 lg:space-y-4 lg:py-0">
            <h1 className="text-3xl font-extrabold leading-[1.1] tracking-tight text-white drop-shadow-md sm:text-5xl xl:text-6xl">
              Turn your syllabus into practice quizzes.
            </h1>
            <p className="hidden max-w-xl text-base leading-relaxed text-white/90 drop-shadow sm:block sm:text-lg">
              Pick a subject and topic, choose how many questions you want, and get a timed quiz in
              seconds. Every wrong answer comes with a simple explanation from the AI tutor.
            </p>
          </div>

          <p className="hidden text-sm text-white/80 lg:block">
            &copy; {new Date().getFullYear()} KP Nexora
          </p>
        </div>
      </div>

      {/* RIGHT / BOTTOM: Compact Form */}
      <div className="relative z-10 -mt-6 flex flex-1 items-start justify-center rounded-t-3xl bg-white px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6 sm:px-12 sm:py-8 lg:mt-0 lg:h-full lg:w-[40%] lg:flex-none lg:items-center lg:overflow-y-auto lg:rounded-none lg:px-6 lg:py-3">
        <form onSubmit={handleStartQuiz} className="w-full max-w-sm space-y-3 lg:space-y-2.5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-3xl font-extrabold tracking-tight text-black sm:text-4xl lg:text-3xl">
                Set up your quiz
              </h2>
              <p className="mt-1 text-stone-600 sm:mt-2">Choose your options to get started.</p>
            </div>

            <div className="relative flex-shrink-0">
              <CompactLanguageDropdown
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
                buttonRef={languageButtonRef}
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
                  className="mt-2 w-full max-w-[calc(100vw-1rem)] rounded-md border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 transition focus:border-black focus:outline-none focus:ring-1 focus:ring-black disabled:opacity-60"
                />
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="subject" className="block text-sm font-bold text-black">
                Subject
              </label>
              {entries.find((e) => e.name === subject)?.isPrivate && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                  🔒 My Private Notes
                </span>
              )}
            </div>
            <Dropdown
              id="subject"
              icon={<BookOpen className="h-5 w-5" />}
              value={subject}
              options={entries.map((e) => ({
                value: e.name,
                label: e.isPrivate ? `🔒 ${e.displayName} (My Private Notes)` : e.displayName,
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

          <div>
            <label htmlFor="topic" className="block text-sm font-bold text-black">
              Topic
            </label>
            <Dropdown
              id="topic"
              icon={<Layers className="h-5 w-5" />}
              value={isFullSyllabus ? FULL_SYLLABUS_TOPIC : topic}
              options={[
                ...topicDetails.map((d) => ({ value: d.name, label: d.displayName })),
                ...(topicDetails.length > 0
                  ? [{ value: FULL_SYLLABUS_TOPIC, label: "Full Syllabus (All Topics)" }]
                  : []),
              ]}
              onChange={(val) => {
                if (val === FULL_SYLLABUS_TOPIC) {
                  setIsFullSyllabus(true);
                  setTopic("Full Syllabus");
                } else {
                  setIsFullSyllabus(false);
                  setTopic(val);
                }
              }}
              disabled={loadingSubjects || topicDetails.length === 0}
              placeholder={topicDetails.length === 0 ? "No topics available" : "Select a topic"}
            />
          </div>

          <div>
            <span className="block text-sm font-bold text-black">Number of Questions</span>
            <div className="mt-1.5 grid grid-cols-3 gap-2.5 sm:gap-3">
              {(quizConfig?.presets ?? [30, 45, 60]).map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => {
                    setCount(num);
                    if (aiQuestionCount > num) setAiQuestionCount(num);
                  }}
                  aria-pressed={count === num}
                  aria-label={`${num} questions`}
                  className={optionClass(count === num)}
                >
                  {num}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-sm font-bold text-black">Difficulty Level</span>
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

          <div>
            <span className="block text-sm font-bold text-black">Question Source</span>
            <div className="mt-1.5 grid grid-cols-3 gap-2.5 sm:gap-3">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMode(m.id);
                    if (m.id === "notes") setForceFresh(false);
                    else setShowAiOptionsModal(true);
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

          {subjectsError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
            >
              <span>{subjectsError}</span>
              <button
                type="button"
                onClick={() => setSubjectsAttempt((n) => n + 1)}
                className="shrink-0 rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
              >
                Retry
              </button>
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !subject || !topic || (useCustomLanguage && !customLanguage.trim())}
            className="inline-flex w-full items-center justify-center gap-2.5 rounded-md bg-black py-3 lg:py-2.5 text-base font-semibold text-white transition hover:bg-stone-800 active:scale-[0.99] dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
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

      {/* AI MODE OPTIONS MODAL */}
      {showAiOptionsModal && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAiOptionsModal(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-options-title"
            className="relative w-full max-w-md rounded-2xl bg-white p-7 text-center shadow-2xl sm:p-9"
          >
            <button
              type="button"
              onClick={() => setShowAiOptionsModal(false)}
              aria-label="Close popup"
              className="absolute right-4 top-4 rounded-full p-2 text-stone-400 transition hover:bg-stone-100 hover:text-stone-900"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50">
              <Sparkles className="h-7 w-7 text-amber-600" />
            </div>

            <h2 id="ai-options-title" className="text-2xl font-extrabold tracking-tight text-stone-900">
              {mode === "hybrid" ? "Hybrid Options" : "AI Options"}
            </h2>

            {mode === "hybrid" ? (
              <>
                <p className="mt-3 text-sm leading-relaxed text-stone-600">
                  Choose how many questions come from AI. The rest come from your Question Bank.
                </p>

                <label htmlFor="ai-question-count-modal" className="mt-5 block text-sm font-bold text-stone-900">
                  How many questions from AI?
                </label>
                <div className="mt-2 flex items-center justify-center gap-3">
                  <input
                    id="ai-question-count-modal"
                    type="number"
                    min={0}
                    max={Math.min(count, quizConfig?.max_questions ?? 60)}
                    value={aiQuestionCount || ""}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => {
                      const max = Math.min(count, quizConfig?.max_questions ?? 60);
                      setAiQuestionCount(Math.max(0, Math.min(Number(e.target.value) || 0, max)));
                    }}
                    disabled={loading}
                    className="w-24 rounded-xl border border-stone-300 bg-white px-3.5 py-3 text-center text-base text-stone-900 transition focus:border-black focus:outline-none focus:ring-1 focus:ring-black disabled:opacity-60"
                  />
                  <span className="text-sm text-stone-500">of {count} total</span>
                </div>
                <p className="mt-2 text-xs text-stone-500">
                  Remaining <span className="font-medium">{Math.max(0, count - aiQuestionCount)}</span> questions
                  will be filled from your unseen Question Bank.
                </p>

                <button
                  type="button"
                  onClick={() => setShowAiOptionsModal(false)}
                  className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-black px-5 py-3.5 text-sm font-bold text-white transition hover:bg-stone-800"
                >
                  <Check className="h-4 w-4" />
                  Done
                </button>
              </>
            ) : (
              <>
                <p className="mt-3 text-base font-bold text-stone-900">
                  Prioritise fresh questions over speed?
                </p>
                <p className="mt-1 text-sm text-stone-600">
                  Takes longer but delivers entirely new questions.
                </p>

                <div className="mt-7 grid grid-cols-2 gap-3">
                  {[true, false].map((choice) => (
                    <button
                      key={String(choice)}
                      type="button"
                      onClick={() => {
                        setForceFresh(choice);
                        setShowAiOptionsModal(false);
                      }}
                      aria-pressed={forceFresh === choice}
                      disabled={loading}
                      className={`rounded-xl border px-5 py-3.5 text-sm font-bold transition ${
                        forceFresh === choice
                          ? "border-black bg-black text-white hover:bg-stone-800"
                          : "border-stone-300 text-stone-700 hover:bg-stone-50"
                      }`}
                    >
                      {choice ? "Yes" : "No"}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* LOGIN REQUIRED MODAL */}
      {showLoginModal && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowLoginModal(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="login-modal-title"
            className="relative w-full max-w-md rounded-2xl bg-white p-7 text-center shadow-2xl sm:p-9"
          >
            <button
              type="button"
              onClick={() => setShowLoginModal(false)}
              aria-label="Close popup"
              className="absolute right-4 top-4 rounded-full p-2 text-stone-400 transition hover:bg-stone-100 hover:text-stone-900"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50">
              <LockKeyhole className="h-7 w-7 text-amber-600" />
            </div>

            <h2 id="login-modal-title" className="text-2xl font-extrabold tracking-tight text-stone-900">
              Your quiz is ready to build
            </h2>

            <p className="mt-3 text-sm leading-relaxed text-stone-600">
              Log in to start. It takes less than a minute, and every quiz you take counts toward
              your progress.
            </p>

            <ul className="mx-auto mt-5 max-w-xs space-y-2.5 text-left text-sm text-stone-700">
              {["Every score saved to your quiz history", "AI tutor explains each mistake", "See your progress improve over time"].map((b) => (
                <li key={b} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black text-white">
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                  {b}
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => router.push("/login?redirect=/quiz/new")}
              className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-black px-5 py-3.5 text-sm font-bold text-white transition hover:bg-stone-800"
            >
              <LockKeyhole className="h-4 w-4" />
              Log in to continue
            </button>

            <p className="mt-4 text-sm text-stone-600">
              New to KP Nexora?{" "}
              <Link href="/signup?redirect=/quiz/new" className="font-bold text-black hover:underline">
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
      fallback={<div className="py-12 text-center text-stone-500">Loading quiz builder...</div>}
    >
      <QuizConfigForm />
    </Suspense>
  );
}

export default function QuizNewPage() {
  return <ResponsiveView desktop={<DesktopQuizNewPage />} mobile={<MobileQuizBuilderView />} />;
}