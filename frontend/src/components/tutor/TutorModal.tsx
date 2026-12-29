"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "@/lib/api";
import { getSession } from "@/lib/session";
import { TutorExplainResponse, TutorLanguage } from "@/types";
import { MathText } from "@/components/ui/MathText";
import {
  Globe2,
  Languages,
  Lightbulb,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";

interface TutorModalProps {
  isOpen: boolean;
  onClose: () => void;
  question: string;
  selectedOption: string | null;
  correctOption: string;
  explanation: string;
  initialLanguage?: string;
}

// Used only if GET /tutor/languages fails
const FALLBACK_LANGUAGES: TutorLanguage[] = [
  { code: "Auto", label: "Auto (Match Question)", native_name: "Auto", script_group: "auto" },
  { code: "English", label: "English", native_name: "English", script_group: "latin" },
  { code: "Hindi", label: "Hindi", native_name: "हिंदी", script_group: "indic" },
  { code: "Hinglish", label: "Hinglish", native_name: "Hinglish", script_group: "latin" },
];

const CUSTOM = "__custom__";

type TutorView = {
  question: string;
  simplified_explanation: string;
  memory_tip: string;
  real_world_example: string;
};

function RobotFace({ thinking }: { thinking: boolean }) {
  return (
    <svg viewBox="0 0 48 48" className="h-11 w-11" aria-hidden="true">
      {/* antenna */}
      <line x1="24" y1="4" x2="24" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="24" cy="4" r="2.5" className={`fill-emerald-400 ${thinking ? "tm-pulse" : ""}`} />
      {/* head */}
      <rect x="6" y="10" width="36" height="30" rx="10" className="fill-[#2F3E46] dark:fill-white" />
      {/* ears */}
      <rect x="2" y="21" width="4" height="9" rx="2" className="fill-[#52796F] dark:fill-stone-400" />
      <rect x="42" y="21" width="4" height="9" rx="2" className="fill-[#52796F] dark:fill-stone-400" />
      {/* eyes */}
      <g className="tm-blink" style={{ transformOrigin: "24px 25px" }}>
        <ellipse cx="17" cy="25" rx="3.2" ry="4" className="fill-white dark:fill-[#11100F]" />
        <ellipse cx="31" cy="25" rx="3.2" ry="4" className="fill-white dark:fill-[#11100F]" />
      </g>
      {/* mouth */}
      <path d="M17 34 Q24 38 31 34" fill="none" stroke="white" className="dark:stroke-[#11100F]" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function Bubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="tm-pop flex items-start gap-2.5">
      <div className="mt-1 hidden h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#2F3E46] text-white dark:bg-white dark:text-[#11100F] sm:flex">
        <Sparkles className="h-3.5 w-3.5" />
      </div>
      <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm border border-[#E1E5DF] bg-[#EDF1EE] px-4 py-3 text-sm leading-relaxed text-[#1A2320] dark:border-white/10 dark:bg-[#24211F] dark:text-stone-100">
        {children}
      </div>
    </div>
  );
}

function TypingDots() {
  return (
    <div className="tm-pop flex items-start gap-2.5">
      <div className="mt-1 hidden h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#2F3E46] text-white dark:bg-white dark:text-[#11100F] sm:flex">
        <Sparkles className="h-3.5 w-3.5" />
      </div>
      <div
        className="flex items-center gap-1.5 rounded-2xl rounded-tl-sm border border-[#E1E5DF] bg-[#EDF1EE] px-4 py-3.5 dark:border-white/10 dark:bg-[#24211F]"
        aria-label="QuizBot is thinking"
      >
        <span className="tm-dot h-2 w-2 rounded-full bg-[#52796F] dark:bg-stone-400" />
        <span className="tm-dot h-2 w-2 rounded-full bg-[#52796F] dark:bg-stone-400" style={{ animationDelay: "150ms" }} />
        <span className="tm-dot h-2 w-2 rounded-full bg-[#52796F] dark:bg-stone-400" style={{ animationDelay: "300ms" }} />
      </div>
    </div>
  );
}

export function TutorModal({
  isOpen,
  onClose,
  question,
  selectedOption,
  correctOption,
  explanation,
  initialLanguage,
}: TutorModalProps) {
  const [data, setData] = useState<TutorExplainResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(0); // how many reply bubbles are visible (0-3)
  const [attempt, setAttempt] = useState(0);

  // --- language state ---
  const [languages, setLanguages] = useState<TutorLanguage[]>(FALLBACK_LANGUAGES);
  const [allowCustom, setAllowCustom] = useState(true);
  const [language, setLanguage] = useState("Auto");
  const [showCustom, setShowCustom] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const [translations, setTranslations] = useState<Record<string, TutorView>>({});
  const [translatingLang, setTranslatingLang] = useState<string | null>(null);
  const [translateError, setTranslateError] = useState<{
    lang: string;
    message: string;
  } | null>(null);

  // Bumps on every fresh explain call so stale translate results are dropped
  const sessionRef = useRef(0);
  const languagesLoaded = useRef(false);

  const fetchReply = useCallback(
    async (isCancelled: () => boolean) => {
      const startLanguage =
        initialLanguage?.trim() ||
        getSession()?.user?.preferred_language?.trim() ||
        "Auto";

      sessionRef.current += 1;
      setLoading(true);
      setError(null);
      setData(null);
      setShown(0);
      setLanguage(startLanguage);
      setShowCustom(false);
      setCustomDraft("");
      setTranslations({});
      setTranslatingLang(null);
      setTranslateError(null);

      try {
        const res = await apiClient.explainMistake({
          question,
          selected_option: selectedOption,
          correct_option: correctOption,
          explanation,
          language: startLanguage,
        });
        if (!isCancelled()) setData(res);
      } catch (err: any) {
        if (!isCancelled()) setError(err?.message || "Failed to load explanation");
      } finally {
        if (!isCancelled()) setLoading(false);
      }
    },
    [question, selectedOption, correctOption, explanation, initialLanguage]
  );

  // Fetch when the modal opens (or when "Try again" is pressed)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetchReply(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [isOpen, attempt, fetchReply]);

  // Load the language list once; keep the fallback list if it fails
  useEffect(() => {
    if (!isOpen || languagesLoaded.current) return;
    languagesLoaded.current = true;
    apiClient
      .getTutorLanguages()
      .then((res) => {
        if (res.languages?.length) setLanguages(res.languages);
        setAllowCustom(!!res.supports_custom_language);
      })
      .catch(() => {
        languagesLoaded.current = false; // retry next time the modal opens
      });
  }, [isOpen]);

  // Reveal the reply one bubble at a time (only on a fresh explain response)
  useEffect(() => {
    if (!data) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(3);
      return;
    }
    const timers = [
      setTimeout(() => setShown(1), 300),
      setTimeout(() => setShown(2), 1500),
      setTimeout(() => setShown(3), 2700),
    ];
    return () => timers.forEach(clearTimeout);
  }, [data]);

  // Esc to close + lock page scroll while open
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [isOpen, onClose]);

  const selectLanguage = useCallback(
    async (lang: string) => {
      setLanguage(lang);
      setTranslateError(null);

      // "Auto" = original response, no API call. Cached language = no API call.
      if (lang === "Auto" || !data || translations[lang]) return;

      const session = sessionRef.current;
      setTranslatingLang(lang);
      try {
        const res = await apiClient.translateTutor({
          target_language: lang,
          question,
          simplified_explanation: data.simplified_explanation,
          memory_tip: data.memory_tip,
          real_world_example: data.real_world_example,
        });
        if (session !== sessionRef.current) return;
        setTranslations((prev) => ({
          ...prev,
          [lang]: {
            question: res.question || question,
            simplified_explanation: res.simplified_explanation || data.simplified_explanation,
            memory_tip: res.memory_tip || data.memory_tip,
            real_world_example: res.real_world_example || data.real_world_example,
          },
        }));
      } catch (err: any) {
        if (session !== sessionRef.current) return;
        setTranslateError({ lang, message: err?.message || "Translation failed" });
      } finally {
        if (session === sessionRef.current) {
          setTranslatingLang((cur) => (cur === lang ? null : cur));
        }
      }
    },
    [data, question, translations]
  );

  const onSelectChange = (value: string) => {
    if (value === CUSTOM) {
      setShowCustom(true);
      return;
    }
    setShowCustom(false);
    selectLanguage(value);
  };

  if (!isOpen) return null;

  const customName = customDraft.trim();
  const customValid =
    customName.length >= 2 &&
    customName.length <= 40 &&
    customName.toLowerCase() !== "auto";

  const translating = language !== "Auto" && translatingLang === language;
  const currentError =
    translateError && translateError.lang === language ? translateError : null;

  const view: TutorView | null = data
    ? language !== "Auto" && translations[language]
      ? translations[language]
      : {
          question,
          simplified_explanation: data.simplified_explanation,
          memory_tip: data.memory_tip,
          real_world_example: data.real_world_example,
        }
    : null;

  const thinking = loading || (!!data && shown < 3) || translating;
  const selectValue = showCustom ? CUSTOM : language;
  const selectIsListed =
    showCustom || languages.some((l) => l.code === language);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutor-title"
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <style>{`
        @keyframes tm-pop { from { opacity: 0; transform: translateY(12px) scale(.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes tm-up { from { transform: translateY(100%); } to { transform: translateY(0); } }
        @keyframes tm-dot { 0%,80%,100% { transform: translateY(0); opacity: .4; } 40% { transform: translateY(-5px); opacity: 1; } }
        @keyframes tm-blink { 0%,92%,100% { transform: scaleY(1); } 95% { transform: scaleY(.1); } }
        @keyframes tm-pulse { 0%,100% { opacity: 1; } 50% { opacity: .25; } }
        .tm-pop { opacity: 0; animation: tm-pop .45s cubic-bezier(.2,.8,.2,1) forwards; }
        .tm-sheet { animation: tm-up .35s cubic-bezier(.2,.8,.2,1); }
        .tm-dot { animation: tm-dot 1s ease-in-out infinite; }
        .tm-blink { animation: tm-blink 4s infinite; }
        .tm-pulse { animation: tm-pulse .8s ease-in-out infinite; }
        @media (min-width: 640px) { .tm-sheet { animation: tm-pop .35s cubic-bezier(.2,.8,.2,1) forwards; } }
        @media (prefers-reduced-motion: reduce) {
          .tm-pop, .tm-sheet, .tm-dot, .tm-blink, .tm-pulse { animation: none !important; opacity: 1 !important; }
        }
      `}</style>

      <div
        className="tm-sheet flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-[#E1E5DF] bg-white text-[#1A2320] shadow-2xl dark:border-white/15 dark:bg-[#1C1917] dark:text-white sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E1E5DF] px-4 py-3 dark:border-white/10 sm:px-5">
          <div className="flex items-center gap-3">
            <div className="text-[#2F3E46] dark:text-white">
              <RobotFace thinking={thinking} />
            </div>
            <div className="leading-tight">
              <h2 id="tutor-title" className="text-base font-extrabold text-[#1A2320] dark:text-white">
                QuizBot <span className="font-medium text-[#5C6B64] dark:text-stone-400">· AI Tutor</span>
              </h2>
              <p className="flex items-center gap-1.5 text-xs text-[#5C6B64] dark:text-stone-400">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                {translating ? "Translating..." : thinking ? "Thinking..." : "Online"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-2 text-[#5C6B64] transition hover:bg-[#EDF1EE] hover:text-[#1A2320] dark:text-stone-400 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Language bar */}
        <div className="border-b border-[#E1E5DF] bg-[#F7F8F6] px-4 py-2.5 dark:border-white/10 dark:bg-[#11100F] sm:px-5">
          <div className="flex items-center gap-2">
            <Languages className="h-4 w-4 shrink-0 text-[#52796F] dark:text-stone-400" aria-hidden="true" />
            <label htmlFor="tutor-lang" className="sr-only">
              Explanation language
            </label>
            <select
              id="tutor-lang"
              value={selectValue}
              disabled={!data}
              onChange={(e) => onSelectChange(e.target.value)}
              className="min-w-0 flex-1 rounded-xl border border-[#E1E5DF] bg-white px-3 py-1.5 text-sm font-medium text-[#1A2320] disabled:opacity-50 dark:border-white/15 dark:bg-[#24211F] dark:text-white"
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
              {!selectIsListed && <option value={language}>{language}</option>}
              {allowCustom && <option value={CUSTOM}>Other language…</option>}
            </select>
          </div>

          {showCustom && (
            <form
              className="mt-2 flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (customValid) selectLanguage(customName);
              }}
            >
              <input
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                maxLength={40}
                placeholder="e.g. Dutch, Turkish"
                className="min-w-0 flex-1 rounded-xl border border-[#E1E5DF] bg-white px-3 py-1.5 text-sm text-[#1A2320] dark:border-white/15 dark:bg-[#24211F] dark:text-white"
              />
              <button
                type="submit"
                disabled={!customValid || translating}
                className="rounded-xl bg-[#2F3E46] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1F2A28] dark:bg-white dark:text-[#11100F] disabled:opacity-40"
              >
                Translate
              </button>
            </form>
          )}
        </div>

        {/* Chat */}
        <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          <Bubble>
            <p className="font-semibold text-[#1A2320] dark:text-white">Hi! Let&apos;s look at the one you missed.</p>
            <p className="mt-2 rounded-xl bg-white px-3 py-2 text-[#1A2320] ring-1 ring-[#E1E5DF] dark:bg-[#1C1917] dark:text-stone-100 dark:ring-white/10">
              <MathText text={view?.question ?? question} />
            </p>
            <p className="mt-2 text-xs">
              You chose{" "}
              <span className="font-bold text-red-600 dark:text-rose-400">
                {selectedOption ? `Option ${selectedOption}` : "no option"}
              </span>
              . The correct answer is{" "}
              <span className="font-bold text-[#16A34A] dark:text-emerald-400">Option {correctOption}</span>.
            </p>
          </Bubble>

          {loading && <TypingDots />}

          {error && (
            <Bubble>
              <p className="font-semibold text-red-600 dark:text-rose-400">Oops, something went wrong.</p>
              <p className="mt-1 text-[#5C6B64] dark:text-stone-300">{error}</p>
              <button
                onClick={() => setAttempt((a) => a + 1)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#2F3E46] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-white dark:text-[#11100F]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Try again
              </button>
            </Bubble>
          )}

          {data && view && (
            <div
              className={`space-y-3 transition-opacity ${translating ? "opacity-50" : ""}`}
            >
              {shown >= 1 && (
                <Bubble>
                  <p className="mb-1 text-xs font-bold uppercase tracking-widest text-[#52796F] dark:text-stone-400">
                    Simplified explanation
                  </p>
                  <MathText text={view.simplified_explanation} />
                </Bubble>
              )}

              {shown === 1 && <TypingDots />}

              {shown >= 2 && (
                <Bubble>
                  <p className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-amber-700 dark:text-amber-400">
                    <Lightbulb className="h-3.5 w-3.5" />
                    Memory tip &amp; catchphrase
                  </p>
                  <span className="font-medium">
                    <MathText text={view.memory_tip} />
                  </span>
                </Bubble>
              )}

              {shown === 2 && <TypingDots />}

              {shown >= 3 && (
                <Bubble>
                  <p className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-[#2F3E46] dark:text-emerald-400">
                    <Globe2 className="h-3.5 w-3.5" />
                    Real-world analogy
                  </p>
                  <MathText text={view.real_world_example} />
                </Bubble>
              )}
            </div>
          )}

          {translating && <TypingDots />}

          {currentError && (
            <Bubble>
              <p className="font-semibold text-red-600 dark:text-rose-400">
                Couldn&apos;t translate to {language}.
              </p>
              <p className="mt-1 text-[#5C6B64] dark:text-stone-300">{currentError.message}</p>
              <button
                onClick={() => selectLanguage(language)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#2F3E46] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-white dark:text-[#11100F]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Try again
              </button>
            </Bubble>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-[#E1E5DF] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-white/10 sm:p-4">
          <button
            onClick={onClose}
            className="w-full rounded-full bg-[#2F3E46] py-3 text-sm font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-white dark:text-[#11100F]"
          >
            Got it, thanks
          </button>
        </div>
      </div>
    </div>
  );
}