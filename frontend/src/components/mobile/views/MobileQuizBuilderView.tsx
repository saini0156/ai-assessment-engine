"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Clock,
  Languages,
  Layers,
  Loader2,
  LockKeyhole,
  Sparkles,
  X,
} from "lucide-react";
import { apiClient, ApiError } from "@/lib/api";
import { getSession, saveSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import type { TutorLanguage, QuizConfigResponse } from "@/types";
import { MobileBottomNav } from "@/components/mobile/MobileShell";
import { LanguageFlag, SubjAstroArt, SubjNotesArt } from "@/components/mobile/ObsidianArt";
import { MobileDropdown } from "@/components/mobile/MobileDropdown";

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
const FULL_SYLLABUS_TOPIC = "Full Syllabus (All Topics)";

function MobileQuizBuilderInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [entries, setEntries] = useState<SubjectEntry[]>([]);
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [count, setCount] = useState(30);
  const [difficulty, setDifficulty] = useState("Easy");
  const [mode, setMode] = useState<"notes" | "hybrid" | "ai">("notes");
  const [forceFresh, setForceFresh] = useState(false);
  const [languages, setLanguages] = useState<TutorLanguage[]>(FALLBACK_LANGUAGES);
  const [allowCustomLanguage, setAllowCustomLanguage] = useState(true);
  const [language, setLanguage] = useState("Auto");
  const [useCustomLanguage, setUseCustomLanguage] = useState(false);
  const [customLanguage, setCustomLanguage] = useState("");
  const [langInitialized, setLangInitialized] = useState(false);
  const [quizConfig, setQuizConfig] = useState<QuizConfigResponse | null>(null);
  const [isFullSyllabus, setIsFullSyllabus] = useState(false);
  const [aiQuestionCount, setAiQuestionCount] = useState(0);
  const [showLanguagePicker, setShowLanguagePicker] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, right: 0 });
  const [showAiOptionsModal, setShowAiOptionsModal] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subjectsError, setSubjectsError] = useState<string | null>(null);
  const [subjectsAttempt, setSubjectsAttempt] = useState(0);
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

  // The menu is positioned from the button, so close it if the page moves.
  useEffect(() => {
    if (!showLanguagePicker) return;
    const close = () => setShowLanguagePicker(false);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close);
    };
  }, [showLanguagePicker]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.name === subject),
    [entries, subject]
  );
  const topicDetails = useMemo(() => selectedEntry?.details ?? [], [selectedEntry]);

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
      sessionStorage.setItem(`quiz_started_${data.quiz_session_id}`, String(Date.now()));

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
        <div className="flex items-center justify-between px-4 pt-3 pb-1">
          <Link
            href="/"
            aria-label="Back to Home"
            className="tap-btn flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold"
            style={{
              backgroundColor: "var(--ob-soft)",
              color: "var(--ob-text)",
            }}
          >
            ←
          </Link>
          <span className="text-xs font-bold" style={{ color: "var(--ob-muted)" }}>
            Building quiz
          </span>
          <div className="w-9" />
        </div>
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div
            className="flex h-16 w-16 items-center justify-center rounded-2xl shadow-sm"
            style={{
              backgroundColor: "var(--ob-card)",
              border: "1px solid var(--ob-border)",
              color: "var(--ob-text)",
            }}
          >
            <Loader2 className="h-7 w-7 animate-spin" strokeWidth={1.75} />
          </div>

          <h2 className="mt-5 text-lg font-bold">Building your quiz</h2>
          <p className="mt-1 max-w-xs text-xs tabular-nums" style={{ color: "var(--ob-muted)" }}>
            {selectedEntry?.displayName || subject} ·{" "}
            {topicDetails.find((d) => d.name === topic)?.displayName || topic} ·{" "}
            {count} {difficulty} questions
          </p>

          <div
            className="mt-7 w-full max-w-xs space-y-2.5 rounded-[22px] p-4"
            style={{
              backgroundColor: "var(--ob-card)",
              border: "1px solid var(--ob-border)",
            }}
          >
            <div className="h-3 w-3/4 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="h-2.5 w-full animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="h-2.5 w-5/6 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
          </div>
        </div>
        <MobileBottomNav />
      </div>
    );
  }

  const estMinutes = Math.round(((count * 30) / 60) * 10) / 10;
  const maxAi = Math.min(count, quizConfig?.max_questions ?? 60);
  const sourceNote = { notes: "From syllabus PDF", hybrid: "Notes + AI", ai: "AI generated" }[mode];
  const choiceClass = (on: boolean) =>
    `tap-btn h-11 rounded-2xl border text-xs font-bold tabular-nums transition-colors ${
      on
        ? "border-transparent shadow-sm"
        : "border-[var(--s8-border)] bg-[var(--s8-elevated)] text-[var(--s8-text)]"
    }`;

  const choiceStyle = (on: boolean) =>
    on
      ? { backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }
      : undefined;

  const shortLangTag = (val: string) => {
    const c = val.trim();
    if (!c || c === "Auto") return "Auto";
    if (/^english$/i.test(c)) return "EN";
    if (/^hindi$/i.test(c)) return "HI";
    if (/^hinglish$/i.test(c)) return "HG";
    if (/^spanish$/i.test(c)) return "ES";
    if (/^tamil$/i.test(c)) return "TA";
    if (/^telugu$/i.test(c)) return "TE";
    if (/^kannada$/i.test(c)) return "KN";
    if (/^marathi$/i.test(c)) return "MR";
    if (/^gujarati$/i.test(c)) return "GU";
    if (/^bengali$/i.test(c)) return "BN";
    return c.slice(0, 4).toUpperCase();
  };

  const languageOptions = [
    ...languages.map((l) => ({
      value: l.code,
      label:
        l.code === "Auto"
          ? "Original"
          : l.native_name && l.native_name !== l.label
          ? `${l.label} · ${l.native_name}`
          : l.label,
    })),
    ...(allowCustomLanguage ? [{ value: CUSTOM_LANGUAGE, label: "Other language…" }] : []),
  ];
  const selectedLang = useCustomLanguage ? CUSTOM_LANGUAGE : language;

  const languageButton = (
    <>
      <button
        type="button"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setMenuPos({ top: rect.bottom + 6, right: window.innerWidth - rect.right });
          setShowLanguagePicker((open) => !open);
        }}
        aria-expanded={showLanguagePicker}
        aria-haspopup="listbox"
        aria-label={`Select quiz language (current: ${activeLanguage})`}
        className="tap-btn flex h-9 min-w-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold"
        style={{
          backgroundColor: "var(--s8-sage-soft)",
          color: "var(--s8-sage)",
          border: "1px solid var(--s8-sage-border)",
        }}
      >
        <Languages className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
        <span className="text-[11px] font-bold tracking-wide">
          {shortLangTag(activeLanguage)}
        </span>
      </button>

      {showLanguagePicker &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[60] bg-slate-950/35 backdrop-blur-[1px]"
              onClick={() => setShowLanguagePicker(false)}
              aria-hidden="true"
            />
            <ul
              role="listbox"
              aria-label="Select language"
              style={menuPos}
              className="fixed z-[70] max-h-64 w-56 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
            >
              {languageOptions.map((o) => (
                <li
                  key={o.value}
                  role="option"
                  aria-selected={selectedLang === o.value}
                  onClick={() => {
                    userChangedLang.current = true;
                    if (o.value === CUSTOM_LANGUAGE) {
                      setUseCustomLanguage(true);
                    } else {
                      setUseCustomLanguage(false);
                      setLanguage(o.value);
                    }
                    setShowLanguagePicker(false);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium ${
                    selectedLang === o.value ? "bg-slate-100 font-semibold text-slate-900" : "text-slate-700"
                  }`}
                >
                  <span className="truncate">{o.label}</span>
                  {selectedLang === o.value && <Check className="h-4 w-4 shrink-0" />}
                </li>
              ))}
            </ul>
          </>,
          document.body
        )}
    </>
  );

  return (
    <div className="flex flex-1 flex-col">
      {/* Obsidian Top Header */}
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <Link
          href="/"
          aria-label="Back to Home"
          className="tap-btn flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold"
          style={{
            backgroundColor: "var(--ob-soft)",
            color: "var(--ob-text)",
          }}
        >
          ←
        </Link>
        <span className="text-xs font-bold" style={{ color: "var(--ob-muted)" }}>
          Quiz Builder · {shortLangTag(activeLanguage)}
        </span>
        <button
          type="button"
          onClick={() => setShowLanguagePicker((open) => !open)}
          aria-label="Select quiz language"
          className="tap-btn flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-bold"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
            color: "var(--ob-text)",
          }}
        >
          <LanguageFlag code={activeLanguage} />
          <span>{shortLangTag(activeLanguage)}</span>
        </button>
      </div>

      {showLanguagePicker &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-[1px]"
              onClick={() => setShowLanguagePicker(false)}
              aria-hidden="true"
            />
            <ul
              role="listbox"
              aria-label="Select language"
              style={{
                top: 64,
                right: 16,
                backgroundColor: "var(--ob-card)",
                border: "1px solid var(--ob-border)",
                color: "var(--ob-text)",
              }}
              className="fixed z-[70] max-h-64 w-56 overflow-y-auto rounded-2xl py-1.5 shadow-2xl"
            >
              {languageOptions.map((o) => (
                <li
                  key={o.value}
                  role="option"
                  aria-selected={selectedLang === o.value}
                  onClick={() => {
                    userChangedLang.current = true;
                    if (o.value === CUSTOM_LANGUAGE) {
                      setUseCustomLanguage(true);
                    } else {
                      setUseCustomLanguage(false);
                      setLanguage(o.value);
                    }
                    setShowLanguagePicker(false);
                  }}
                  className="flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold"
                  style={
                    selectedLang === o.value
                      ? { backgroundColor: "var(--ob-soft)" }
                      : undefined
                  }
                >
                  <span className="truncate">{o.label}</span>
                  {selectedLang === o.value && <Check className="h-4 w-4 shrink-0" />}
                </li>
              ))}
            </ul>
          </>,
          document.body
        )}

      <div className="flex flex-1 flex-col gap-4 p-4 pb-6">
        <form onSubmit={handleStartQuiz} className="anim-enter flex flex-1 flex-col gap-4">
          {subjectsError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-2xl p-3 text-xs font-medium"
              style={{
                backgroundColor: "var(--ob-warn-soft)",
                color: "var(--ob-warn)",
              }}
            >
              <span>{subjectsError}</span>
              <button
                type="button"
                onClick={() => setSubjectsAttempt((n) => n + 1)}
                className="min-h-[36px] shrink-0 rounded-full px-3 text-xs font-bold"
                style={{
                  backgroundColor: "var(--ob-pill)",
                  color: "var(--ob-pill-fg)",
                }}
              >
                Retry
              </button>
            </div>
          )}

          {/* Choose subjects to learn: tappable artwork cards */}
          <div className="space-y-2.5">
            <h1 className="text-xl font-bold leading-tight">
              Choose subjects to learn:
            </h1>

            <div className="space-y-2">
              {entries.slice(0, 6).map((e) => {
                const on = e.name === subject;
                return (
                  <button
                    key={e.name}
                    type="button"
                    onClick={() => handleSubjectChange(e.name)}
                    className="tap-btn relative flex w-full items-center justify-between overflow-hidden rounded-[22px] p-3.5 text-left"
                    style={{
                      backgroundColor: "var(--ob-card)",
                      border: on
                        ? "1.5px solid var(--ob-border-hi)"
                        : "1px solid var(--ob-border)",
                    }}
                  >
                    <div className="z-10 min-w-0 pr-2 space-y-1">
                      <div className="truncate text-sm font-bold">
                        {e.isPrivate ? `🔒 ${e.displayName}` : e.displayName}
                      </div>
                      <div className="text-xs" style={{ color: "var(--ob-muted)" }}>
                        {e.isPrivate
                          ? "Private PDF Notes"
                          : `Official Syllabus · ${e.topics.length} Topics`}
                      </div>
                    </div>
                    <div className="-mr-2">
                      {e.isPrivate ? <SubjNotesArt size={78} /> : <SubjAstroArt size={78} />}
                    </div>
                    <span
                      className="absolute bottom-3 right-3 flex h-7 w-7 items-center justify-center rounded-full text-xs font-black"
                      style={
                        on
                          ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                          : { backgroundColor: "var(--ob-soft)", color: "var(--ob-text)" }
                      }
                    >
                      {on ? "✓" : "+"}
                    </span>
                  </button>
                );
              })}
            </div>

            {entries.length > 6 && (
              <MobileDropdown
                id="m-subject"
                icon={<BookOpen className="h-4 w-4" strokeWidth={1.6} />}
                value={subject}
                options={entries.map((e) => ({
                  value: e.name,
                  label: e.isPrivate ? `🔒 ${e.displayName}` : e.displayName,
                }))}
                onChange={handleSubjectChange}
                disabled={loadingSubjects || entries.length === 0}
                placeholder="All subjects…"
                triggerClassName="h-12"
              />
            )}
          </div>

          {/* Language Picker Rows (English / Hindi / Hinglish with circular flags) */}
          <div className="space-y-2.5">
            <h2 className="text-base font-bold leading-tight">
              Language &amp; Session Setup
            </h2>

            <div className="space-y-2">
              {languageOptions
                .filter((l) => l.value !== CUSTOM_LANGUAGE && l.value !== "Auto")
                .slice(0, 4)
                .map((l) => {
                  const on = selectedLang === l.value;
                  return (
                    <button
                      key={l.value}
                      type="button"
                      onClick={() => {
                        userChangedLang.current = true;
                        setUseCustomLanguage(false);
                        setLanguage(l.value);
                      }}
                      className="tap-btn flex min-h-[46px] w-full items-center justify-between rounded-full pl-4 pr-2.5 text-xs font-semibold"
                      style={{
                        backgroundColor: "var(--ob-card)",
                        border: on
                          ? "1.5px solid var(--ob-border-hi)"
                          : "1px solid var(--ob-border)",
                      }}
                    >
                      <span>{l.label}</span>
                      <LanguageFlag code={l.value} />
                    </button>
                  );
                })}
            </div>

            {useCustomLanguage && (
              <input
                id="m-language"
                type="text"
                value={customLanguage}
                onChange={(e) => {
                  userChangedLang.current = true;
                  setCustomLanguage(e.target.value);
                }}
                maxLength={40}
                placeholder="Custom language (e.g. Marathi, Tamil)"
                className="h-11 w-full rounded-full px-4 text-xs focus:outline-none"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  border: "1px solid var(--ob-border)",
                  color: "var(--ob-text)",
                }}
              />
            )}
          </div>

          {/* Topic & Session Setup Card */}
          <div
            className="space-y-3 rounded-[24px] p-4"
            style={{
              backgroundColor: "var(--ob-card)",
              border: "1px solid var(--ob-border)",
            }}
          >
            <div>
              <label htmlFor="m-topic" className="block text-xs font-bold" style={{ color: "var(--ob-muted)" }}>
                Topic
              </label>
              <div className="mt-1.5">
                <MobileDropdown
                  id="m-topic"
                  icon={<Layers className="h-4 w-4" strokeWidth={1.6} />}
                  value={isFullSyllabus ? FULL_SYLLABUS_TOPIC : topic}
                  options={[
                    ...topicDetails.map((d) => ({ value: d.name, label: d.displayName })),
                    ...(topicDetails.length > 0
                      ? [{ value: FULL_SYLLABUS_TOPIC, label: "Full Syllabus (All Topics)" }]
                      : []),
                  ]}
                  onChange={(val) => {
                    const full = val === FULL_SYLLABUS_TOPIC;
                    setIsFullSyllabus(full);
                    setTopic(full ? "Full Syllabus" : val);
                  }}
                  disabled={loadingSubjects || topicDetails.length === 0}
                  placeholder="No topics available"
                  triggerClassName="h-11"
                />
              </div>
            </div>

            {/* Topic vs Full Syllabus rounded pills */}
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setIsFullSyllabus(false);
                  if (topic === "Full Syllabus") {
                    setTopic(topicDetails[0]?.name ?? "");
                  }
                }}
                aria-pressed={!isFullSyllabus}
                className="tap-btn min-h-[38px] rounded-full font-bold"
                style={
                  !isFullSyllabus
                    ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                    : { backgroundColor: "var(--ob-soft)", color: "var(--ob-muted)" }
                }
              >
                Topic
              </button>
              <button
                type="button"
                disabled={topicDetails.length === 0}
                onClick={() => {
                  setIsFullSyllabus(true);
                  setTopic("Full Syllabus");
                }}
                aria-pressed={isFullSyllabus}
                className="tap-btn min-h-[38px] rounded-full font-bold disabled:opacity-40"
                style={
                  isFullSyllabus
                    ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                    : { backgroundColor: "var(--ob-soft)", color: "var(--ob-muted)" }
                }
              >
                Full Syllabus
              </button>
            </div>

            {/* Count Presets */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-bold" style={{ color: "var(--ob-muted)" }}>
                  Questions
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums" style={{ color: "var(--ob-muted)" }}>
                  <Clock className="h-3 w-3" strokeWidth={1.6} />
                  {estMinutes} min limit
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5 text-xs">
                {Array.from(new Set([10, ...(quizConfig?.presets ?? [30, 45, 60])])).map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => {
                      setCount(num);
                      if (aiQuestionCount > num) setAiQuestionCount(num);
                    }}
                    aria-pressed={count === num}
                    className="tap-btn min-h-[38px] rounded-full font-bold tabular-nums"
                    style={
                      count === num
                        ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                        : { backgroundColor: "var(--ob-soft)", color: "var(--ob-muted)" }
                    }
                  >
                    {num} Qs
                  </button>
                ))}
              </div>
            </div>

            {/* Difficulty */}
            <div className="grid grid-cols-3 gap-1.5 text-xs">
              {LEVELS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDifficulty(lvl)}
                  aria-pressed={difficulty === lvl}
                  className="tap-btn min-h-[38px] rounded-full font-bold"
                  style={
                    difficulty === lvl
                      ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                      : { backgroundColor: "var(--ob-soft)", color: "var(--ob-muted)" }
                  }
                >
                  {lvl}
                </button>
              ))}
            </div>

            {/* Source */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--ob-muted)" }}>
                <span>Source</span>
                <span>{sourceNote}</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-xs">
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
                    className="tap-btn min-h-[38px] rounded-full font-bold"
                    style={
                      mode === m.id
                        ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                        : { backgroundColor: "var(--ob-soft)", color: "var(--ob-muted)" }
                    }
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {mode !== "notes" && (
              <button
                type="button"
                onClick={() => setShowAiOptionsModal(true)}
                className="tap-btn flex w-full items-center gap-2 rounded-full px-3.5 py-2.5 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  border: "1px solid var(--ob-border)",
                }}
              >
                <Sparkles className="h-4 w-4 text-amber-500" strokeWidth={1.6} />
                <span>Configure AI options</span>
                <ChevronDown className="ml-auto h-3.5 w-3.5" style={{ color: "var(--ob-muted)" }} />
              </button>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-2xl p-2.5 text-xs font-medium"
                style={{
                  backgroundColor: "var(--ob-danger-soft)",
                  color: "var(--ob-danger)",
                }}
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={!subject || !topic || (useCustomLanguage && !customLanguage.trim())}
              className="tap-btn flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full text-xs font-extrabold disabled:opacity-50"
              style={{
                backgroundColor: "var(--ob-pill)",
                color: "var(--ob-pill-fg)",
              }}
            >
              Begin {count}-Q {shortLangTag(activeLanguage)} Quiz
              <ArrowRight className="h-4 w-4" strokeWidth={2} />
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
            <h3 className="mt-3 text-base font-semibold text-slate-900">Sign in to start your quiz</h3>
            <p className="mt-1 text-xs text-slate-600">
              Your score and AI tutor feedback will be saved to your history.
            </p>
            <Link
              href="/login?redirect=/quiz/new"
              className="mt-5 flex h-11 w-full items-center justify-center rounded-xl bg-slate-700 text-sm font-semibold text-white"
            >
              Log in to continue
            </Link>
            <button type="button" onClick={() => setShowLoginPrompt(false)} className="mt-2 py-2 text-xs font-medium text-slate-500">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* HYBRID / AI OPTIONS POPUP */}
      {showAiOptionsModal && mode !== "notes" && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 px-6 backdrop-blur-sm"
          onClick={() => setShowAiOptionsModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setShowAiOptionsModal(false)}
              aria-label="Close"
              className="absolute right-3 top-3 rounded-full p-2 text-stone-400 hover:bg-stone-100"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-50">
              <Sparkles className="h-6 w-6 text-amber-600" />
            </div>
            <h3 className="text-xl font-extrabold text-stone-900">
              {mode === "hybrid" ? "Hybrid Options" : "AI Options"}
            </h3>

            {mode === "hybrid" ? (
              <>
                <label htmlFor="m-ai-count" className="mt-3 block text-sm font-bold text-stone-900">
                  How many questions from AI?
                </label>
                <div className="mt-2 flex items-center justify-center gap-3">
                  <input
                    id="m-ai-count"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={maxAi}
                    value={aiQuestionCount || ""}
                    placeholder="0"
                    onChange={(e) =>
                      setAiQuestionCount(Math.max(0, Math.min(Number(e.target.value) || 0, maxAi)))
                    }
                    className="w-24 rounded-xl border border-stone-300 py-3 text-center text-base text-stone-900 focus:border-black focus:outline-none"
                  />
                  <span className="text-sm text-stone-500">of {count} total</span>
                </div>
                <p className="mt-2 text-xs text-stone-500">
                  Remaining {Math.max(0, count - aiQuestionCount)} questions will be filled from your unseen Question Bank.
                </p>
                <button
                  type="button"
                  onClick={() => setShowAiOptionsModal(false)}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-black py-3.5 text-sm font-bold text-white"
                >
                  <Check className="h-4 w-4" />
                  Done
                </button>
              </>
            ) : (
              <>
                <p className="mt-3 text-sm font-bold text-stone-900">Prioritise fresh questions over speed?</p>
                <p className="mt-1 text-xs text-stone-500">Takes longer but delivers entirely new questions.</p>
                <div className="mt-6 grid grid-cols-2 gap-3">
                  {[true, false].map((choice) => (
                    <button
                      key={String(choice)}
                      type="button"
                      onClick={() => {
                        setForceFresh(choice);
                        setShowAiOptionsModal(false);
                      }}
                      aria-pressed={forceFresh === choice}
                      className={`rounded-xl border py-3.5 text-sm font-bold ${
                        forceFresh === choice
                          ? "border-black bg-black text-white"
                          : "border-stone-300 text-stone-700"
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