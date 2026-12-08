"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Globe2,
  Languages,
  Lightbulb,
  Loader2,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { MathText } from "@/components/ui/MathText";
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

  const fetchReply = useCallback(
    async (isCancelled: () => boolean) => {
      const startLanguage = initialLanguage?.trim() || "Auto";
      sessionRef.current += 1;
      setLoading(true);
      setError(null);
      setData(null);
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
          ...(startLanguage !== "Auto" ? { language: startLanguage } : {}),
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

  const translating = language !== "Auto" && translatingLang === language;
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
      aria-label="Answer feedback and AI tutor"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border-t border-slate-900/[0.08] bg-white shadow-xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-900/[0.08] px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="h-4 w-1 rounded-full bg-orange-500" />
            <h2 className="text-sm font-semibold text-slate-900">Answer feedback</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-xl p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Language bar */}
        <div className="border-b border-slate-900/[0.06] bg-[#f7f8fa] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Languages className="h-4 w-4 shrink-0 text-slate-500" strokeWidth={1.6} />
            <select
              value={showCustom ? CUSTOM : language}
              disabled={!data}
              onChange={(e) => {
                const v = e.target.value;
                if (v === CUSTOM) setShowCustom(true);
                else {
                  setShowCustom(false);
                  selectLanguage(v);
                }
              }}
              className="min-w-0 flex-1 rounded-xl border border-slate-900/10 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-orange-500 focus:outline-none disabled:opacity-50"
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
              {allowCustom && <option value={CUSTOM}>Other language…</option>}
            </select>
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
                className="min-w-0 flex-1 rounded-xl border border-slate-900/10 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-orange-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!customValid || translating}
                className="rounded-xl bg-orange-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
              >
                Translate
              </button>
            </form>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
          <div className="rounded-xl border border-rose-200/80 bg-rose-50/70 p-3.5">
            <div className="flex items-center justify-between text-xs font-medium text-rose-700">
              <span>Your answer</span>
              <XCircle className="h-4 w-4 text-rose-600" strokeWidth={1.6} />
            </div>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {selectedOption ? `Option ${selectedOption}` : "Skipped"}
              {selectedOptionText ? (
                <span className="ml-1.5 font-normal text-slate-700">
                  · <MathText text={selectedOptionText} />
                </span>
              ) : null}
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3.5">
            <div className="flex items-center justify-between text-xs font-medium text-emerald-700">
              <span>Correct answer</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" strokeWidth={1.6} />
            </div>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              Option {correctOption}
              {correctOptionText ? (
                <span className="ml-1.5 font-normal text-slate-700">
                  · <MathText text={correctOptionText} />
                </span>
              ) : null}
            </p>
          </div>

          <div className="pt-1">
            <h3 className="text-sm font-semibold text-slate-900">Explain my mistake</h3>
          </div>

          {loading && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-900/[0.08] bg-[#f7f8fa] p-4 text-xs text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
              Preparing explanation...
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => setAttempt((a) => a + 1)}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-1.5 font-medium text-rose-700"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                Try again
              </button>
            </div>
          )}

          {translateError && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {translateError}
            </p>
          )}

          {view && (
            <div className={`space-y-2.5 transition-opacity ${translating ? "opacity-50" : ""}`}>
              <div className="rounded-xl border border-slate-900/[0.08] bg-[#f7f8fa] p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-orange-500">
                  <BookOpen className="h-3.5 w-3.5" strokeWidth={1.6} />
                  Simple explanation
                </p>
                <div className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  <MathText text={view.simplified_explanation} />
                </div>
              </div>

              <div className="rounded-xl border border-slate-900/[0.08] bg-[#f7f8fa] p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                  <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.6} />
                  Memory tip
                </p>
                <div className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  <MathText text={view.memory_tip} />
                </div>
              </div>

              <div className="rounded-xl border border-slate-900/[0.08] bg-[#f7f8fa] p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Globe2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                  Real-world analogy
                </p>
                <div className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  <MathText text={view.real_world_example} />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-slate-900/[0.08] bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="h-11 w-full rounded-xl bg-orange-500 text-sm font-semibold text-white transition-colors hover:bg-orange-600"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
