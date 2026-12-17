"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Pause,
  Play,
  RefreshCw,
} from "lucide-react";
import { apiClient, ApiError } from "@/lib/api";
import { AstroBannerArt } from "@/components/mobile/ObsidianArt";
import type { PodcastDialogueLine, PodcastEpisodeResponse } from "@/types";

const SPEEDS = [1, 1.25, 1.5] as const;
const PODCAST_LANGUAGES = ["Hinglish", "English", "Hindi"] as const;
const BAR_HEIGHTS = [
  40, 70, 95, 55, 80, 100, 65, 45, 90, 75,
  55, 90, 65, 45, 80, 60, 85, 50, 70, 40,
];

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function AudioPodcastPlayer({
  documentId,
  subjectKey,
  title,
  subject,
  fallbackScript,
  initialEpisode,
  onEpisodeLoaded,
}: {
  documentId?: string;
  subjectKey?: string;
  title: string;
  subject: string;
  fallbackScript: string;
  initialEpisode?: PodcastEpisodeResponse | null;
  onEpisodeLoaded?: (ep: PodcastEpisodeResponse) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1); // default 1.25x
  const [language, setLanguage] = useState<(typeof PODCAST_LANGUAGES)[number]>("Hinglish");
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(180);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [episode, setEpisode] = useState<PodcastEpisodeResponse | null>(initialEpisode ?? null);
  const [activeTurnIdx, setActiveTurnIdx] = useState<number | null>(null);
  const [showScript, setShowScript] = useState(false);
  const [focusPrompt, setFocusPrompt] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cancelledSpeechRef = useRef(false);
  const speed = SPEEDS[speedIdx];

  const stopAllPlayback = useCallback(() => {
    cancelledSpeechRef.current = true;
    setPlaying(false);
    setActiveTurnIdx(null);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
  }, []);

  // Sync external initialEpisode selection (e.g. from Saved Episodes)
  useEffect(() => {
    stopAllPlayback();
    setElapsed(0);
    setErrorMsg(null);
    setUpgradePrompt(false);
    if (initialEpisode) {
      setEpisode(initialEpisode);
      setAudioUrl(initialEpisode.audio_url ?? null);
      if (initialEpisode.audio_duration_seconds > 0) {
        setDuration(initialEpisode.audio_duration_seconds);
      }
      const matchedLang = PODCAST_LANGUAGES.find(
        (l) => l.toLowerCase() === initialEpisode.language?.toLowerCase()
      );
      if (matchedLang) setLanguage(matchedLang);
    } else {
      setEpisode(null);
      setAudioUrl(null);
    }
  }, [initialEpisode, documentId, subjectKey, title, stopAllPlayback]);

  useEffect(() => {
    return () => {
      stopAllPlayback();
    };
  }, [stopAllPlayback]);

  // Progress timer during browser Web Speech fallback
  useEffect(() => {
    if (!playing || audioUrl) return;
    const id = window.setInterval(() => {
      setElapsed((e) => (e + 1 >= duration ? e : e + 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [playing, audioUrl, duration]);

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(nextIdx);
    const nextSpeed = SPEEDS[nextIdx];
    if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
    }
  };

  const speakDialogueLines = (lines: PodcastDialogueLine[], fallbackText: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setPlaying(true);
      return;
    }

    window.speechSynthesis.cancel();
    cancelledSpeechRef.current = false;

    const turns: PodcastDialogueLine[] =
      lines.length > 0
        ? lines
        : [{ speaker: "Riya", voice_hint: "female", text: fallbackText }];

    const totalWords = turns.reduce((acc, t) => acc + t.text.split(/\s+/).length, 0);
    setDuration((prev) =>
      Math.max(20, episode?.audio_duration_seconds || prev || Math.round((totalWords / 2.2) / speed))
    );
    setPlaying(true);

    let idx = 0;
    const speakNext = () => {
      if (cancelledSpeechRef.current || idx >= turns.length) {
        if (!cancelledSpeechRef.current) {
          setPlaying(false);
          setActiveTurnIdx(null);
          setElapsed(0);
        }
        return;
      }
      const turn = turns[idx];
      setActiveTurnIdx(idx);
      const utter = new SpeechSynthesisUtterance(turn.text);
      utter.lang = language === "English" ? "en-IN" : "hi-IN";
      utter.rate = speed;
      utter.pitch = turn.voice_hint === "male" ? 0.92 : 1.08;
      utter.onend = () => {
        idx += 1;
        speakNext();
      };
      utter.onerror = () => {
        setPlaying(false);
        setActiveTurnIdx(null);
      };
      window.speechSynthesis.speak(utter);
    };
    speakNext();
  };

  const playAudioUrl = async (url: string, knownDuration?: number) => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    const el = new Audio(url);
    el.playbackRate = speed;
    el.ontimeupdate = () => setElapsed(Math.floor(el.currentTime));
    el.onloadedmetadata = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(Math.round(el.duration));
      }
    };
    el.onended = () => {
      setPlaying(false);
      setElapsed(0);
    };
    if (knownDuration && knownDuration > 0) setDuration(knownDuration);
    audioRef.current = el;
    await el.play();
    setPlaying(true);
  };

  const loadAndPlay = async (regenerate = false) => {
    try {
      localStorage.setItem("kp_audio_explored", "1");
    } catch {
      /* ignore */
    }

    setErrorMsg(null);
    setUpgradePrompt(false);

    if (!regenerate && playing) {
      stopAllPlayback();
      return;
    }

    if (regenerate) {
      stopAllPlayback();
      setAudioUrl(null);
    }

    // Resume/start loaded MP3 if same language & not regenerating
    if (
      !regenerate &&
      audioUrl &&
      episode &&
      episode.language.toLowerCase() === language.toLowerCase()
    ) {
      await playAudioUrl(audioUrl, episode.audio_duration_seconds);
      return;
    }

    // Resume dialogue via speech fallback if episode already matches
    if (
      !regenerate &&
      episode &&
      episode.dialogue.length > 0 &&
      episode.language.toLowerCase() === language.toLowerCase() &&
      !episode.audio_available
    ) {
      speakDialogueLines(episode.dialogue, episode.summary || fallbackScript);
      return;
    }

    const canCallBackend = Boolean(documentId || subjectKey || subject);
    if (canCallBackend) {
      setLoadingAudio(true);
      try {
        const res = await apiClient.generatePodcast({
          document_id: documentId || null,
          subject: documentId ? null : subjectKey || subject,
          language,
          focus_prompt: focusPrompt.trim() || null,
          regenerate,
        });
        setEpisode(res);
        setAudioUrl(res.audio_url ?? null);
        if (res.audio_duration_seconds > 0) {
          setDuration(res.audio_duration_seconds);
        }
        onEpisodeLoaded?.(res);

        if (res.audio_url) {
          await playAudioUrl(res.audio_url, res.audio_duration_seconds);
        } else {
          speakDialogueLines(res.dialogue ?? [], res.summary || fallbackScript);
        }
        setLoadingAudio(false);
        return;
      } catch (err) {
        if (err instanceof ApiError && err.status === 402) {
          setUpgradePrompt(true);
          setErrorMsg(
            err.message ||
              "Personal PDF podcast limit reached — replay yours, delete one, or upgrade your plan."
          );
          setLoadingAudio(false);
          return;
        }
        if (err instanceof ApiError && err.status === 401) {
          setErrorMsg("Log in to generate full AI MP3 podcasts.");
        } else if (err instanceof ApiError && err.status !== 404) {
          setErrorMsg(err.message);
        }
      } finally {
        setLoadingAudio(false);
      }
    }

    speakDialogueLines([], fallbackScript);
  };

  const displayTitle = episode?.title || title || subject;
  const subtitle = episode
    ? episode.audio_available
      ? `Studio MP3 · ${episode.language}${episode.cached ? " · Cached" : ""}`
      : `2-Host Voice Walkthrough · ${episode.language}`
    : "2-Host AI Podcast (Riya & Kabir)";

  return (
    <div className="space-y-4">
      <div
        className="anim-enter rounded-[24px] p-4 space-y-3.5"
        style={{
          backgroundColor: "var(--ob-card)",
          border: "1px solid var(--ob-border)",
        }}
      >
        <AstroBannerArt className="h-32 w-full rounded-[18px]" />

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold">{displayTitle}</div>
            <div className="truncate text-xs" style={{ color: "var(--ob-muted)" }}>
              {subtitle}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={cycleSpeed}
              className="tap-btn inline-flex min-h-[36px] items-center rounded-full px-3 text-[11px] font-bold"
              style={{
                backgroundColor: "var(--ob-soft)",
                color: "var(--ob-text)",
                border: "1px solid var(--ob-border)",
              }}
            >
              {speed}x
            </button>
            <button
              type="button"
              onClick={() => void loadAndPlay(false)}
              disabled={loadingAudio}
              aria-label={playing ? "Pause podcast" : "Play podcast"}
              className="tap-btn flex h-10 w-10 items-center justify-center rounded-full text-xs font-black disabled:opacity-60"
              style={{
                backgroundColor: "var(--ob-pill)",
                color: "var(--ob-pill-fg)",
              }}
            >
              {loadingAudio ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : playing ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4 ml-0.5" />
              )}
            </button>
          </div>
        </div>

        {/* Equalizer */}
        <div className="space-y-1.5">
          <div className="flex h-7 items-end gap-1">
            {BAR_HEIGHTS.map((h, i) => {
              const pctProgress = duration > 0 ? elapsed / duration : 0;
              const activeBar = i / BAR_HEIGHTS.length <= pctProgress;
              return (
                <div
                  key={i}
                  className={`flex-1 rounded-full ${playing ? "eq-anim" : ""}`}
                  style={{
                    height: `${h}%`,
                    animationDelay: `${(i % 5) * 0.12}s`,
                    backgroundColor:
                      playing || activeBar ? "var(--ob-text)" : "var(--ob-border)",
                  }}
                />
              );
            })}
          </div>
          <div className="flex justify-between font-mono text-[10px]" style={{ color: "var(--ob-muted)" }}>
            <span>{formatClock(elapsed)}</span>
            <span>{formatClock(duration)}</span>
          </div>
        </div>

        {/* Language switch + Regenerate */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="inline-flex rounded-full p-1 text-[11px] font-bold"
            style={{ backgroundColor: "var(--ob-soft)" }}
          >
            {PODCAST_LANGUAGES.map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => {
                  if (lang !== language) {
                    stopAllPlayback();
                    setLanguage(lang);
                  }
                }}
                className="tap-btn inline-flex min-h-[34px] items-center rounded-full px-3 transition-colors"
                style={
                  language === lang
                    ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                    : { color: "var(--ob-muted)" }
                }
              >
                {lang}
              </button>
            ))}
          </div>

          {episode && (
            <button
              type="button"
              disabled={loadingAudio}
              onClick={() => void loadAndPlay(true)}
              className="tap-btn inline-flex min-h-[34px] items-center gap-1 rounded-full px-3 text-[11px] font-bold disabled:opacity-50"
              style={{
                backgroundColor: "var(--ob-soft)",
                color: "var(--ob-text)",
                border: "1px solid var(--ob-border)",
              }}
            >
              <RefreshCw className={`h-3 w-3 ${loadingAudio ? "animate-spin" : ""}`} />
              Regenerate
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2" style={{ backgroundColor: "var(--ob-warn-soft)" }}>
            <p className="text-[11px] font-semibold" style={{ color: "var(--ob-warn)" }}>
              {errorMsg}
            </p>
            {upgradePrompt && (
              <Link
                href="/plans"
                className="shrink-0 rounded-full px-3 py-1 text-[11px] font-extrabold"
                style={{
                  backgroundColor: "var(--ob-pill)",
                  color: "var(--ob-pill-fg)",
                }}
              >
                Upgrade Plan →
              </Link>
            )}
          </div>
        )}

        <input
          type="text"
          maxLength={200}
          value={focusPrompt}
          onChange={(e) => setFocusPrompt(e.target.value)}
          placeholder="Optional focus (e.g. formulas, definitions, traps)..."
          className="w-full rounded-full px-3.5 py-2 text-[11px] focus:outline-none"
          style={{
            backgroundColor: "var(--ob-soft)",
            color: "var(--ob-text)",
            border: "1px solid var(--ob-border)",
          }}
        />
      </div>

      {/* PDF Concept Explanation & Upgrade Pro footer */}
      {episode &&
        ((episode.keywords?.length ?? 0) > 0 ||
          (episode.main_sections?.length ?? 0) > 0 ||
          episode.key_takeaways.length > 0 ||
          episode.dialogue.length > 0) && (
        <div
          className="space-y-3 rounded-[24px] p-4"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
              PDF Concept Explanation
            </span>
            {episode.dialogue.length > 0 && (
              <button
                type="button"
                onClick={() => setShowScript((v) => !v)}
                className="inline-flex min-h-[32px] items-center gap-1 text-[11px] font-semibold"
                style={{ color: "var(--ob-muted)" }}
              >
                {showScript ? "Collapse" : `All ${episode.dialogue.length} turns`}
                {showScript ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>

          {episode.keywords && episode.keywords.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
                Key Keywords Analyzed
              </div>
              <div className="flex flex-wrap gap-1.5">
                {episode.keywords.slice(0, 8).map((kw, idx) => (
                  <span
                    key={idx}
                    className="max-w-full whitespace-normal break-words rounded-2xl px-2.5 py-1 text-[11px] font-bold leading-snug"
                    style={{
                      backgroundColor: "var(--ob-ok-soft)",
                      color: "var(--ob-ok)",
                    }}
                  >
                    #{kw}
                  </span>
                ))}
              </div>
            </div>
          )}

          {episode.main_sections && episode.main_sections.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
                Main Parts Summarized
              </div>
              <div className="space-y-1.5">
                {episode.main_sections.slice(0, 5).map((sec, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-2 rounded-xl px-2.5 py-2 text-[11px] leading-relaxed"
                    style={{
                      backgroundColor: "var(--ob-soft)",
                      color: "var(--ob-text)",
                    }}
                  >
                    <span
                      className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-extrabold"
                      style={{
                        backgroundColor: "var(--ob-pill)",
                        color: "var(--ob-pill-fg)",
                      }}
                    >
                      {idx + 1}
                    </span>
                    <span className="min-w-0 flex-1 break-words">{sec}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {episode.key_takeaways.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {episode.key_takeaways.slice(0, 4).map((t, idx) => (
                <span
                  key={idx}
                  className="max-w-full whitespace-normal break-words rounded-2xl px-2.5 py-1 text-[11px] font-semibold leading-snug"
                  style={{
                    backgroundColor: "var(--ob-soft)",
                    color: "var(--ob-text)",
                  }}
                >
                  • {t}
                </span>
              ))}
            </div>
          )}

          {episode.dialogue.length > 0 && (
            <div className={`space-y-1.5 ${showScript ? "max-h-56 overflow-y-auto pr-1" : ""}`}>
              {(showScript ? episode.dialogue : episode.dialogue.slice(0, 3)).map((line, i) => {
                const active = activeTurnIdx === i;
                return (
                  <div
                    key={i}
                    className="rounded-2xl p-2.5 text-xs leading-relaxed"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--ob-soft)",
                            border: "1px solid var(--ob-border-hi)",
                          }
                        : { color: "var(--ob-muted)" }
                    }
                  >
                    <b style={{ color: "var(--ob-text)" }}>{line.speaker}:</b> {line.text}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between pt-1 text-xs">
            <span style={{ color: "var(--ob-muted)" }}>Want more PDFs?</span>
            <Link href="/plans" className="font-bold underline">
              Upgrade Pro →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
