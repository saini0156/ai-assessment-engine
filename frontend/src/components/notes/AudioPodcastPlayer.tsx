"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  Download,
  Lightbulb,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
} from "lucide-react";
import { apiClient, ApiError } from "@/lib/api";
import { usePodcastPlayer } from "@/components/notes/PodcastPlayerContext";
import type { PodcastEpisodeResponse } from "@/types";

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
  topic,
  title,
  subject,
  fallbackScript,
  initialEpisode,
  onEpisodeLoaded,
}: {
  documentId?: string;
  subjectKey?: string;
  topic?: string;
  title: string;
  subject: string;
  fallbackScript: string;
  initialEpisode?: PodcastEpisodeResponse | null;
  onEpisodeLoaded?: (ep: PodcastEpisodeResponse) => void;
}) {
  const {
    track: activeTrack,
    playing: globalPlaying,
    elapsed: globalElapsed,
    duration: globalDuration,
    speed,
    activeTurnIdx: globalActiveTurnIdx,
    startTrack,
    togglePlayPause,
    stopPlayback,
    seekTo: globalSeekTo,
    cycleSpeed,
  } = usePodcastPlayer();

  const [loadingAudio, setLoadingAudio] = useState(false);
  const [language, setLanguage] = useState<(typeof PODCAST_LANGUAGES)[number]>("Hinglish");
  const [localEpisode, setLocalEpisode] = useState<PodcastEpisodeResponse | null>(initialEpisode ?? null);
  const [showScript, setShowScript] = useState(false);
  const [showStudyCards, setShowStudyCards] = useState(true);
  const [focusPrompt, setFocusPrompt] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState(false);

  const trackKey = `${documentId ?? ""}|${subjectKey ?? ""}|${topic ?? ""}|${title}`;
  const isCurrentGlobal = Boolean(
    activeTrack &&
      (activeTrack.key === trackKey ||
        (initialEpisode && activeTrack.episode?.id === initialEpisode.id) ||
        (!initialEpisode && globalPlaying))
  );

  const episode = isCurrentGlobal && activeTrack?.episode ? activeTrack.episode : localEpisode;
  const playing = isCurrentGlobal ? globalPlaying : false;
  const elapsed = isCurrentGlobal ? globalElapsed : 0;
  const duration = isCurrentGlobal
    ? globalDuration
    : episode?.audio_duration_seconds && episode.audio_duration_seconds > 0
      ? episode.audio_duration_seconds
      : 180;
  const audioUrl = episode?.audio_url ?? (isCurrentGlobal ? activeTrack?.audioUrl ?? null : null);

  // Sync external initialEpisode selection (e.g. from Saved Episodes) without stopping active track unless changed
  useEffect(() => {
    setErrorMsg(null);
    setUpgradePrompt(false);
    if (initialEpisode) {
      setLocalEpisode(initialEpisode);
      const matchedLang = PODCAST_LANGUAGES.find(
        (l) => l.toLowerCase() === initialEpisode.language?.toLowerCase()
      );
      if (matchedLang) setLanguage(matchedLang);
    } else if (!globalPlaying) {
      setLocalEpisode(null);
    }
  }, [initialEpisode, documentId, subjectKey, title, globalPlaying]);

  const stopAllPlayback = useCallback(() => {
    stopPlayback();
  }, [stopPlayback]);

  const seekTo = (nextSeconds: number) => {
    globalSeekTo(nextSeconds);
  };

  // Approximate active dialogue line during Studio MP3 playback by word-count proportion
  const syncedTurnIdx = useMemo(() => {
    if (isCurrentGlobal && globalActiveTurnIdx !== null) return globalActiveTurnIdx;
    if (!playing || !audioUrl || !episode?.dialogue?.length || duration <= 0) {
      return null;
    }
    const weights = episode.dialogue.map((d) => Math.max(4, (d.text || "").split(/\s+/).length));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const target = (Math.min(elapsed, duration) / duration) * total;
    let cum = 0;
    for (let i = 0; i < weights.length; i++) {
      cum += weights[i];
      if (target <= cum) return i;
    }
    return episode.dialogue.length - 1;
  }, [isCurrentGlobal, globalActiveTurnIdx, playing, audioUrl, episode, elapsed, duration]);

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
    }

    // Resume already loaded track if same language & not regenerating
    if (
      !regenerate &&
      isCurrentGlobal &&
      activeTrack &&
      activeTrack.language.toLowerCase() === language.toLowerCase()
    ) {
      await togglePlayPause();
      return;
    }

    if (
      !regenerate &&
      episode &&
      episode.language.toLowerCase() === language.toLowerCase() &&
      (episode.audio_url || episode.dialogue.length > 0)
    ) {
      await startTrack({
        key: trackKey,
        title: episode.title || title || subject,
        subtitle: episode.audio_available
          ? `Studio MP3 · ${episode.language}`
          : `2-Host Voice Walkthrough · ${episode.language}`,
        audioUrl: episode.audio_url ?? null,
        language,
        episode,
        fallbackText: episode.summary || fallbackScript,
      });
      return;
    }

    const canCallBackend = Boolean(documentId || subjectKey || subject);
    if (canCallBackend) {
      setLoadingAudio(true);
      try {
        const res = await apiClient.generatePodcast({
          document_id: documentId || null,
          subject: documentId ? null : subjectKey || subject,
          topic: topic || null,
          language,
          focus_prompt: focusPrompt.trim() || null,
          regenerate,
        });
        setLocalEpisode(res);
        onEpisodeLoaded?.(res);

        await startTrack({
          key: trackKey,
          title: res.title || title || subject,
          subtitle: res.audio_available
            ? `Studio MP3 · ${res.language}${res.cached ? " · Cached" : ""}`
            : `2-Host Voice Walkthrough · ${res.language}`,
          audioUrl: res.audio_url ?? null,
          language,
          episode: res,
          fallbackText: res.summary || fallbackScript,
        });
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

    await startTrack({
      key: trackKey,
      title: title || subject,
      subtitle: `2-Host AI Podcast · ${language}`,
      audioUrl: null,
      language,
      episode: null,
      fallbackText: fallbackScript,
    });
  };

  const displayTitle = episode?.title || title || subject;
  const subtitle = episode
    ? episode.audio_available
      ? `Studio MP3 · ${episode.language}${episode.cached ? " · Cached" : ""}`
      : `2-Host Voice Walkthrough · ${episode.language}`
    : "2-Host AI Podcast (Riya & Kabir)";

  const seekPct = duration > 0 ? Math.min(100, Math.max(0, (elapsed / duration) * 100)) : 0;

  return (
    <div className="space-y-4">
      <div
        className="anim-enter space-y-3.5 rounded-3xl p-4"
        style={{
          backgroundColor: "var(--ob-card)",
          border: "1px solid var(--ob-border)",
          boxShadow: "var(--card-shadow)",
        }}
      >
        <div className="relative h-28 w-full overflow-hidden rounded-2xl sm:h-32">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/kp-podcast-cover.jpg"
            alt="AI Audio Podcast cover"
            className="h-full w-full object-cover"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(24,35,32,0.12) 0%, rgba(24,35,32,0.88) 100%)",
            }}
          />
          <div className="absolute bottom-2.5 left-3.5 right-3.5 flex items-end justify-between gap-2 text-white">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-85">
                {documentId ? "PDF Audio Studio" : "AI Audio Studio"}
              </div>
              <div className="truncate text-sm font-extrabold">{displayTitle}</div>
            </div>
            <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold backdrop-blur-sm">
              {language}
            </span>
          </div>
        </div>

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
              aria-label={`Playback speed ${speed}x`}
              className="tap-btn inline-flex min-h-[44px] items-center rounded-full px-3.5 text-xs font-bold"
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
              className="tap-btn flex h-11 w-11 items-center justify-center rounded-full text-xs font-black disabled:opacity-60"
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

        {/* Equalizer + Seek Timeline */}
        <div className="space-y-2">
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
          <input
            type="range"
            aria-label="Seek podcast timeline"
            min={0}
            max={Math.max(1, duration)}
            value={Math.min(elapsed, duration)}
            disabled={!audioUrl}
            onChange={(e) => seekTo(Number(e.target.value))}
            className="ob-range w-full cursor-pointer disabled:cursor-default disabled:opacity-60"
            style={{ "--seek-pct": `${seekPct}%` } as React.CSSProperties}
          />
          <div className="flex justify-between font-mono text-[10px]" style={{ color: "var(--ob-muted)" }}>
            <span>{formatClock(elapsed)}</span>
            <span>{formatClock(duration)}</span>
          </div>

          {audioUrl && (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => seekTo(elapsed - 15)}
                  aria-label="Rewind 15 seconds"
                  title="-15s"
                  className="tap-btn inline-flex min-h-[44px] items-center gap-1 rounded-full px-3 text-[11px] font-bold"
                  style={{
                    backgroundColor: "var(--ob-soft)",
                    color: "var(--ob-text)",
                    border: "1px solid var(--ob-border)",
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  -15s
                </button>
                <button
                  type="button"
                  onClick={() => seekTo(elapsed + 15)}
                  aria-label="Forward 15 seconds"
                  title="+15s"
                  className="tap-btn inline-flex min-h-[44px] items-center gap-1 rounded-full px-3 text-[11px] font-bold"
                  style={{
                    backgroundColor: "var(--ob-soft)",
                    color: "var(--ob-text)",
                    border: "1px solid var(--ob-border)",
                  }}
                >
                  +15s
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
              </div>
              <a
                href={audioUrl}
                download={`${(displayTitle || "kpnexora-podcast").replace(/[^a-z0-9_-]+/gi, "_")}.mp3`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Download MP3"
                className="tap-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3.5 text-[11px] font-bold"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  color: "var(--ob-text)",
                  border: "1px solid var(--ob-border)",
                }}
              >
                <Download className="h-3.5 w-3.5" />
                Download MP3
              </a>
            </div>
          )}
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

      {/* Generating / Loading Concept Explanation Skeleton */}
      {loadingAudio && (
        <div
          className="anim-enter space-y-3 rounded-[24px] p-4"
          aria-busy="true"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="h-3.5 w-44 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="h-3.5 w-20 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-7 w-28 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
            ))}
          </div>
          <div className="space-y-2">
            <div className="h-24 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="h-24 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
          </div>
        </div>
      )}

      {/* PDF Concept Explanation & Upgrade Pro footer */}
      {!loadingAudio && episode &&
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

          {episode.study_cards && episode.study_cards.length > 0 && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowStudyCards((v) => !v)}
                aria-expanded={showStudyCards}
                className="flex min-h-[36px] w-full items-center justify-between gap-2 text-left"
              >
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
                  <Lightbulb className="h-3.5 w-3.5" style={{ color: "var(--ob-ok)" }} />
                  Easy Concept Breakdown ({episode.study_cards.length})
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold" style={{ color: "var(--ob-muted)" }}>
                  {showStudyCards ? "Hide" : "Show"}
                  {showStudyCards ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </span>
              </button>
              {showStudyCards && (
                <div className="space-y-2.5">
                  {episode.study_cards.map((card, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded-2xl p-3.5 text-xs"
                      style={{
                        backgroundColor: "var(--ob-soft)",
                        border: "1px solid var(--ob-border)",
                      }}
                    >
                      <p className="break-words text-xs font-bold leading-snug" style={{ color: "var(--ob-text)" }}>
                        {idx + 1}. {card.heading}
                      </p>
                      {card.analogy && (
                        <p className="break-words text-[11px] leading-relaxed" style={{ color: "var(--ob-ok)" }}>
                          <b>Analogy:</b> {card.analogy}
                        </p>
                      )}
                      <p className="break-words text-[11px] leading-relaxed" style={{ color: "var(--ob-text)" }}>
                        {card.simple_explanation}
                      </p>
                      {card.example && (
                        <p className="break-words text-[11px] leading-relaxed" style={{ color: "var(--ob-muted)" }}>
                          <b style={{ color: "var(--ob-text)" }}>Example:</b> {card.example}
                        </p>
                      )}
                      {card.exam_tip && (
                        <p
                          className="break-words rounded-xl px-2.5 py-1.5 text-[11px] font-semibold leading-relaxed"
                          style={{
                            backgroundColor: "var(--ob-warn-soft)",
                            color: "var(--ob-warn)",
                          }}
                        >
                          Tip: {card.exam_tip}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {episode.dialogue.length > 0 && (
            <div className={`space-y-1.5 ${showScript ? "max-h-56 overflow-y-auto pr-1" : ""}`}>
              {(showScript ? episode.dialogue : episode.dialogue.slice(0, 3)).map((line, i) => {
                const active = syncedTurnIdx === i;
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

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <Link
              href={`/quiz/new?subject=${encodeURIComponent(subjectKey || subject)}`}
              className="tap-btn inline-flex min-h-[44px] items-center font-bold underline"
              style={{ color: "var(--ob-ok)" }}
            >
              Take Practice Quiz on This →
            </Link>
            <Link
              href="/plans"
              className="tap-btn inline-flex min-h-[44px] items-center font-bold underline"
              style={{ color: "var(--ob-text)" }}
            >
              Upgrade Pro →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
