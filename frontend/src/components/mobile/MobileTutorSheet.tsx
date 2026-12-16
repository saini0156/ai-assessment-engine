"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Globe2,
  Languages,
  Lightbulb,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession } from "@/lib/session";
import { MathText } from "@/components/ui/MathText";
import { MobileDropdown } from "@/components/mobile/MobileDropdown";
import type { TutorExplainResponse, TutorLanguage } from "@/types";

interface MobileTutorSheetProps {
  isOpen: boolean;
  onClose: () => void;
  question: string;
  selectedOption: string | null;
  selectedOptionText?: string | null;
  correctOption: string;
  correctOptionText?: string | null;
  explanation: string;
  initialLanguage?: string;
}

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
    <svg viewBox="0 0 48 48" className="h-10 w-10" aria-hidden="true">
      <line x1="24" y1="4" x2="24" y2="10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="24" cy="4" r="2.5" className={`fill-emerald-400 ${thinking ? "tm-pulse" : ""}`} />
      <rect x="6" y="10" width="36" height="30" rx="10" className="fill-slate-800" />
      <rect x="2" y="21" width="4" height="9" rx="2" className="fill-slate-400" />
      <rect x="42" y="21" width="4" height="9" rx="2" className="fill-slate-400" />
      <g className="tm-blink" style={{ transformOrigin: "24px 25px" }}>
        <ellipse cx="17" cy="25" rx="3.2" ry="4" className="fill-white" />
        <ellipse cx="31" cy="25" rx="3.2" ry="4" className="fill-white" />
      </g>
      <path d="M17 34 Q24 38 31 34" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function Bubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="tm-pop flex items-start gap-2">
      <div className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-700 text-white">
        <Sparkles className="h-3 w-3" />
      </div>
      <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm border border-slate-900/[0.06] bg-[#f7f8fa] px-3.5 py-2.5 text-xs leading-relaxed text-slate-800">
        {children}
      </div>
    </div>
  );
}

function TypingDots() {
  return (
    <div className="tm-pop flex items-start gap-2">
      <div className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-700 text-white">
        <Sparkles className="h-3 w-3" />
      </div>
      <div
        className="flex items-center gap-1.5 rounded-2xl rounded-tl-sm border border-slate-900/[0.06] bg-[#f7f8fa] px-3.5 py-3"
        aria-label="QuizBot is thinking"
      >
        <span className="tm-dot h-1.5 w-1.5 rounded-full bg-slate-400" />
        <span className="tm-dot h-1.5 w-1.5 rounded-full bg-slate-400" style={{ animationDelay: "150ms" }} />
        <span className="tm-dot h-1.5 w-1.5 rounded-full bg-slate-400" style={{ animationDelay: "300ms" }} />
      </div>
    </div>
  );
}

export function MobileTutorSheet({
  isOpen,
  onClose,
  question,
  selectedOption,
  selectedOptionText,
  correctOption,
  correctOptionText,
  explanation,
  initialLanguage,
}: MobileTutorSheetProps) {
  const [data, setData] = useState<TutorExplainResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(0);
  const [attempt, setAttempt] = useState(0);

  const [languages, setLanguages] = useState<TutorLanguage[]>(FALLBACK_LANGUAGES);
  const [allowCustom, setAllowCustom] = useState(true);
  const [language, setLanguage] = useState("Auto");
  const [showCustom, setShowCustom] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const [translations, setTranslations] = useState<Record<string, TutorView>>({});
  const [translatingLang, setTranslatingLang] = useState<string | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);

  const sessionRef = useRef(0);
  const languagesLoaded = useRef(false);
  const chatRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetchReply(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [isOpen, attempt, fetchReply]);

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
        languagesLoaded.current = false;
      });
  }, [isOpen]);

  // Progressive one-by-one bubble reveal matching desktop TutorModal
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

  const translating = language !== "Auto" && translatingLang === language;

  // Smoothly keep the latest revealed message in view
  useEffect(() => {
    if (!isOpen || !chatRef.current) return;
    chatRef.current.scrollTo({
      top: chatRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [isOpen, shown, loading, translating, error, translateError]);

  // Esc to close + lock body scroll while open
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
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
            simplified_explanation:
              res.simplified_explanation || data.simplified_explanation,
            memory_tip: res.memory_tip || data.memory_tip,
            real_world_example: res.real_world_example || data.real_world_example,
          },
        }));
      } catch (err: any) {
        if (session !== sessionRef.current) return;
        setTranslateError(err?.message || "Translation failed");
      } finally {
        if (session === sessionRef.current) {
          setTranslatingLang((cur) => (cur === lang ? null : cur));
        }
      }
    },
    [data, question, translations]
  );

  if (!isOpen) return null;

  const thinking = loading || (!!data && shown < 3) || translating;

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

  const customName = customDraft.trim();
  const customValid =
    customName.length >= 2 &&
    customName.length <= 40 &&
    customName.toLowerCase() !== "auto";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-tutor-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3.5 backdrop-blur-sm"
    >
      <style>{`
        @keyframes tm-pop { from { opacity: 0; transform: translateY(10px) scale(.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes tm-dot { 0%,80%,100% { transform: translateY(0); opacity: .4; } 40% { transform: translateY(-4px); opacity: 1; } }
        @keyframes tm-blink { 0%,92%,100% { transform: scaleY(1); } 95% { transform: scaleY(.1); } }
        @keyframes tm-pulse { 0%,100% { opacity: 1; } 50% { opacity: .25; } }
        .tm-pop { opacity: 0; animation: tm-pop .38s cubic-bezier(.2,.8,.2,1) forwards; }
        .tm-modal { animation: tm-pop .32s cubic-bezier(.2,.8,.2,1) forwards; }
        .tm-dot { animation: tm-dot 1s ease-in-out infinite; }
        .tm-blink { animation: tm-blink 4s infinite; }
        .tm-pulse { animation: tm-pulse .8s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .tm-pop, .tm-modal, .tm-dot, .tm-blink, .tm-pulse { animation: none !important; opacity: 1 !important; }
        }
      `}</style>

      <div
        onClick={(e) => e.stopPropagation()}
        className="tm-modal flex max-h-[86dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl shadow-2xl"
        style={{
          backgroundColor: "var(--ob-card)",
          border: "1px solid var(--ob-border)",
          color: "var(--ob-text)",
        }}
      >
        {/* Header with QuizBot face */}
        <div
          className="flex items-center justify-between gap-3 px-4 py-3"
          style={{ borderBottom: "1px solid var(--ob-border)" }}
        >
          <div className="flex items-center gap-2.5">
            <RobotFace thinking={thinking} />
            <div className="leading-tight">
              <h2 id="mobile-tutor-title" className="text-sm font-bold">
                QuizBot <span className="font-medium" style={{ color: "var(--ob-muted)" }}>· AI Tutor</span>
              </h2>
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px]" style={{ color: "var(--ob-muted)" }}>
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--ob-ok)" }} />
                {translating ? "Translating..." : thinking ? "Thinking..." : "Online"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="tap-btn flex h-8 w-8 items-center justify-center rounded-full"
            style={{ backgroundColor: "var(--ob-soft)", color: "var(--ob-text)" }}
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Language bar */}
        <div
          className="px-4 py-2.5"
          style={{
            backgroundColor: "var(--ob-soft)",
            borderBottom: "1px solid var(--ob-border)",
          }}
        >
          <div className="flex items-center gap-2">
            <Languages className="h-4 w-4 shrink-0 text-slate-500" strokeWidth={1.6} />
            <div className="min-w-0 flex-1">
              <MobileDropdown
                ariaLabel="Explanation language"
                value={showCustom ? CUSTOM : language}
                disabled={!data}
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
                  ...(allowCustom
                    ? [{ value: CUSTOM, label: "Other language…" }]
                    : []),
                ]}
                onChange={(v) => {
                  if (v === CUSTOM) setShowCustom(true);
                  else {
                    setShowCustom(false);
                    selectLanguage(v);
                  }
                }}
                triggerClassName="h-8 bg-white px-2.5 text-slate-800"
              />
            </div>
          </div>

          {showCustom && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (customValid) selectLanguage(customName);
              }}
            >
              <input
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                maxLength={40}
                placeholder="Dutch, Turkish"
                className="min-w-0 flex-1 rounded-xl border border-slate-900/10 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-700 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!customValid || translating}
                className="rounded-xl bg-slate-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
              >
                Translate
              </button>
            </form>
          )}
        </div>

        {/* Chat Body */}
        <div
          ref={chatRef}
          className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3.5"
        >
          <Bubble>
            <p className="font-semibold text-slate-900">
              Hi! Let&apos;s look at the one you missed.
            </p>
            <div className="mt-2 rounded-xl border border-slate-900/[0.06] bg-white px-3 py-2 text-slate-700">
              <MathText text={view?.question ?? question} />
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
              You chose{" "}
              <span className="font-semibold text-rose-600">
                {selectedOption ? `Option ${selectedOption}` : "no option"}
                {selectedOptionText ? (
                  <>
                    {" "}
                    (<MathText text={selectedOptionText} />)
                  </>
                ) : null}
              </span>
              . Correct:{" "}
              <span className="font-semibold text-emerald-700">
                Option {correctOption}
                {correctOptionText ? (
                  <>
                    {" "}
                    (<MathText text={correctOptionText} />)
                  </>
                ) : null}
              </span>
              .
            </p>
          </Bubble>

          {loading && <TypingDots />}

          {error && (
            <Bubble>
              <p className="font-semibold text-rose-700">
                Oops, something went wrong.
              </p>
              <p className="mt-1 text-slate-600">{error}</p>
              <button
                type="button"
                onClick={() => setAttempt((a) => a + 1)}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-slate-700 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                Try again
              </button>
            </Bubble>
          )}

          {data && view && (
            <div className={`space-y-3 transition-opacity ${translating ? "opacity-50" : ""}`}>
              {shown >= 1 && (
                <Bubble>
                  <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Simplified explanation
                  </p>
                  <MathText text={view.simplified_explanation} />
                </Bubble>
              )}

              {shown === 1 && <TypingDots />}

              {shown >= 2 && (
                <Bubble>
                  <p className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-700">
                    <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Memory tip &amp; catchphrase
                  </p>
                  <span className="font-medium text-slate-900">
                    <MathText text={view.memory_tip} />
                  </span>
                </Bubble>
              )}

              {shown === 2 && <TypingDots />}

              {shown >= 3 && (
                <Bubble>
                  <p className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-700">
                    <Globe2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Real-world analogy
                  </p>
                  <MathText text={view.real_world_example} />
                </Bubble>
              )}
            </div>
          )}

          {translating && <TypingDots />}

          {translateError && (
            <Bubble>
              <p className="font-semibold text-rose-700">
                Couldn&apos;t translate to {language}.
              </p>
              <p className="mt-1 text-slate-600">{translateError}</p>
              <button
                type="button"
                onClick={() => selectLanguage(language)}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-slate-700 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                Try again
              </button>
            </Bubble>
          )}
        </div>

        <div
          className="space-y-2.5 p-3"
          style={{
            backgroundColor: "var(--ob-card)",
            borderTop: "1px solid var(--ob-border)",
          }}
        >
          <div className="flex flex-wrap gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => selectLanguage("Hinglish")}
              className="tap-btn rounded-full px-3 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: "var(--ob-soft)",
                color: "var(--ob-text)",
                border: "1px solid var(--ob-border)",
              }}
            >
              Explain simpler (Hinglish)
            </button>
            <button
              type="button"
              onClick={() => selectLanguage("Hindi")}
              className="tap-btn rounded-full px-3 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: "var(--ob-soft)",
                color: "var(--ob-text)",
                border: "1px solid var(--ob-border)",
              }}
            >
              Hindi analogy
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tap-btn h-11 w-full rounded-full text-xs font-extrabold"
            style={{
              backgroundColor: "var(--ob-pill)",
              color: "var(--ob-pill-fg)",
            }}
          >
            Got it, thanks
          </button>
        </div>
      </div>
    </div>
  );
}
