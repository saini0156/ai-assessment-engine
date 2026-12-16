"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Volume2,
} from "lucide-react";
import { apiClient, ApiError } from "@/lib/api";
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
          setErrorMsg(
            "Free plan includes 1 personal PDF podcast — replay yours or delete it first to generate a new one."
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
    <div
      className="anim-enter d-2 rounded-[24px] p-4 space-y-3"
      style={{
        backgroundColor: "var(--s8-sage-soft)",
        color: "var(--s8-sage)",
        border: "1px solid var(--s8-sage-border)",
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <svg className="shrink-0" width="54" height="54" viewBox="0 0 64 64" fill="none">
          <circle cx="32" cy="32" r="28" fill="var(--s8-surface)" stroke="var(--s8-sage)" strokeWidth="1.6" />
          <g className={playing ? "orbit-spin" : ""}>
            <circle
              cx="32"
              cy="32"
              r="20"
              stroke="var(--s8-sage)"
              strokeOpacity="0.35"
              strokeWidth="1.4"
              strokeDasharray="6 4"
            />
            <circle cx="32" cy="32" r="13" stroke="var(--s8-primary)" strokeOpacity="0.45" strokeWidth="1.2" />
            <circle cx="48" cy="19" r="2.5" fill="var(--s8-sage)" />
          </g>
          <circle cx="32" cy="32" r="8" fill="var(--s8-primary)" />
          <path d="M30 28.5l6 3.5-6 3.5v-7z" fill="var(--s8-primary-fg)" />
        </svg>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-bold">
            <Volume2 className="h-3.5 w-3.5 shrink-0" />
            <span>AI Audio Podcast</span>
          </div>
          <div
            className="truncate text-xs font-extrabold"
            style={{ color: "var(--s8-text)" }}
          >
            {displayTitle}
          </div>
          <div className="truncate text-[11px] opacity-85">{subtitle}</div>
        </div>

        <button
          type="button"
          onClick={cycleSpeed}
          className="tap-btn shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold"
          style={{
            backgroundColor: "var(--s8-surface)",
            color: "var(--s8-text)",
            border: "1px solid var(--s8-border)",
          }}
        >
          {speed}x
        </button>
      </div>

      {/* Language switch + Regenerate */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-xl p-0.5 text-[11px] font-bold"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
          }}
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
              className="tap-btn rounded-lg px-2.5 py-1 transition-colors"
              style={
                language === lang
                  ? { backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }
                  : { color: "var(--s8-muted)" }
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
            className="tap-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-bold disabled:opacity-50"
            style={{
              backgroundColor: "var(--s8-surface)",
              color: "var(--s8-text)",
              border: "1px solid var(--s8-border)",
            }}
          >
            <RefreshCw className={`h-3 w-3 ${loadingAudio ? "animate-spin" : ""}`} />
            Regenerate
          </button>
        )}
      </div>

      {errorMsg && (
        <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
          {errorMsg}
        </p>
      )}

      {/* Optional Focus Prompt for custom revision emphasis */}
      <input
        type="text"
        maxLength={200}
        value={focusPrompt}
        onChange={(e) => setFocusPrompt(e.target.value)}
        placeholder="Optional focus (e.g. formulas, definitions, traps)..."
        className="w-full rounded-xl px-3 py-1.5 text-[11px] focus:outline-none"
        style={{
          backgroundColor: "var(--s8-surface)",
          color: "var(--s8-text)",
          border: "1px solid var(--s8-border)",
        }}
      />

      {/* 20-bar animated equalizer */}
      <div className="flex h-9 items-end justify-between gap-1 px-1">
        {BAR_HEIGHTS.map((h, i) => {
          const pctProgress = duration > 0 ? elapsed / duration : 0;
          const activeBar = i / BAR_HEIGHTS.length <= pctProgress;
          return (
            <div
              key={i}
              className={`flex-1 rounded-full ${playing ? "eq-anim" : ""}`}
              style={{
                height: `${h}%`,
                animationDelay: `${(i % 6) * 0.12}s`,
                backgroundColor:
                  playing || activeBar ? "var(--s8-sage)" : "var(--s8-border)",
              }}
            />
          );
        })}
      </div>

      <div className="flex items-center justify-between font-mono text-xs">
        <span>{formatClock(elapsed)}</span>
        <button
          type="button"
          onClick={() => void loadAndPlay(false)}
          disabled={loadingAudio}
          className="tap-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-2xl px-6 font-sans text-xs font-bold disabled:opacity-60"
          style={{
            backgroundColor: "var(--s8-primary)",
            color: "var(--s8-primary-fg)",
          }}
        >
          {loadingAudio ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Preparing...
            </>
          ) : playing ? (
            <>
              <Pause className="h-3.5 w-3.5" />
              Pause
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5" />
              Play
            </>
          )}
        </button>
        <span>{formatClock(duration)}</span>
      </div>

      {/* Key Takeaways & 2-Host Dialogue Preview */}
      {episode && (episode.key_takeaways.length > 0 || episode.dialogue.length > 0) && (
        <div
          className="space-y-2 rounded-2xl p-3"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
            color: "var(--s8-text)",
          }}
        >
          {episode.key_takeaways.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {episode.key_takeaways.slice(0, 4).map((t, idx) => (
                <span
                  key={idx}
                  className="rounded-lg px-2 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: "var(--s8-sage-soft)",
                    color: "var(--s8-sage)",
                  }}
                >
                  • {t}
                </span>
              ))}
            </div>
          )}

          {episode.dialogue.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setShowScript((v) => !v)}
                className="flex w-full items-center justify-between text-[11px] font-bold"
                style={{ color: "var(--s8-muted)" }}
              >
                <span>2-Host Transcript ({episode.dialogue.length} turns)</span>
                {showScript ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>

              {showScript && (
                <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {episode.dialogue.map((line, i) => (
                    <div
                      key={i}
                      className="rounded-xl px-2.5 py-1.5 text-[11px] leading-relaxed"
                      style={{
                        backgroundColor:
                          activeTurnIdx === i ? "var(--s8-sage-soft)" : "var(--s8-elevated)",
                        border:
                          activeTurnIdx === i
                            ? "1px solid var(--s8-sage)"
                            : "1px solid transparent",
                      }}
                    >
                      <span
                        className="mr-1.5 font-extrabold"
                        style={{ color: "var(--s8-sage)" }}
                      >
                        {line.speaker}:
                      </span>
                      <span>{line.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
