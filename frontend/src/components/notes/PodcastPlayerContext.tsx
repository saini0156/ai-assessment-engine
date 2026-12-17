"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { PodcastDialogueLine, PodcastEpisodeResponse } from "@/types";

export const PODCAST_SPEEDS = [1, 1.25, 1.5] as const;

export interface ActiveTrackMeta {
  key: string;
  title: string;
  subtitle: string;
  audioUrl: string | null;
  language: string;
  episode: PodcastEpisodeResponse | null;
  fallbackText: string;
}

interface PodcastPlayerContextValue {
  track: ActiveTrackMeta | null;
  playing: boolean;
  elapsed: number;
  duration: number;
  speedIdx: number;
  speed: (typeof PODCAST_SPEEDS)[number];
  activeTurnIdx: number | null;
  startTrack: (next: ActiveTrackMeta) => Promise<void>;
  togglePlayPause: () => Promise<void>;
  stopPlayback: () => void;
  seekTo: (nextSeconds: number) => void;
  cycleSpeed: () => void;
  syncDisplayMeta: (next: ActiveTrackMeta) => void;
}

const PodcastPlayerContext = createContext<PodcastPlayerContextValue | null>(null);

export function PodcastPlayerProvider({ children }: { children: React.ReactNode }) {
  const [track, setTrack] = useState<ActiveTrackMeta | null>(null);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(180);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [activeTurnIdx, setActiveTurnIdx] = useState<number | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cancelledSpeechRef = useRef(false);
  const speedIdxRef = useRef(speedIdx);
  speedIdxRef.current = speedIdx;
  const speed = PODCAST_SPEEDS[speedIdx];

  const stopPlayback = useCallback(() => {
    cancelledSpeechRef.current = true;
    setPlaying(false);
    setActiveTurnIdx(null);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (audioRef.current) {
      audioRef.current.pause();
    }
  }, []);

  // Web Speech progress tick while playing without MP3
  useEffect(() => {
    if (!playing || track?.audioUrl) return;
    const id = window.setInterval(() => {
      setElapsed((e) => (e + 1 >= duration ? e : e + 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [playing, track?.audioUrl, duration]);

  useEffect(() => {
    return () => {
      cancelledSpeechRef.current = true;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const speakDialogue = useCallback(
    (meta: ActiveTrackMeta, currentSpeed: number) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setPlaying(true);
        return;
      }
      window.speechSynthesis.cancel();
      cancelledSpeechRef.current = false;

      const lines = meta.episode?.dialogue ?? [];
      const turns: PodcastDialogueLine[] =
        lines.length > 0
          ? lines
          : [{ speaker: "Riya", voice_hint: "female", text: meta.fallbackText }];

      const totalWords = turns.reduce((acc, t) => acc + t.text.split(/\s+/).length, 0);
      setDuration(
        Math.max(
          20,
          meta.episode?.audio_duration_seconds || Math.round(totalWords / 2.2 / currentSpeed)
        )
      );
      setElapsed(0);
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
        utter.lang = meta.language === "English" ? "en-IN" : "hi-IN";
        utter.rate = currentSpeed;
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
    },
    []
  );

  const playMp3 = useCallback(
    async (url: string, knownDuration?: number) => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        cancelledSpeechRef.current = true;
        window.speechSynthesis.cancel();
      }
      setActiveTurnIdx(null);

      // Resume existing paused Audio element if same URL
      if (audioRef.current && audioRef.current.dataset.src === url) {
        audioRef.current.playbackRate = PODCAST_SPEEDS[speedIdxRef.current];
        await audioRef.current.play();
        setPlaying(true);
        return;
      }

      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }

      const el = new Audio(url);
      el.dataset.src = url;
      el.playbackRate = PODCAST_SPEEDS[speedIdxRef.current];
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
      setElapsed(0);
      audioRef.current = el;
      await el.play();
      setPlaying(true);
    },
    []
  );

  const startTrack = useCallback(
    async (next: ActiveTrackMeta) => {
      setTrack(next);
      if (next.audioUrl) {
        await playMp3(next.audioUrl, next.episode?.audio_duration_seconds);
      } else {
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current = null;
        }
        speakDialogue(next, PODCAST_SPEEDS[speedIdxRef.current]);
      }
    },
    [playMp3, speakDialogue]
  );

  const togglePlayPause = useCallback(async () => {
    if (!track) return;
    if (playing) {
      stopPlayback();
      return;
    }
    if (track.audioUrl) {
      await playMp3(track.audioUrl, track.episode?.audio_duration_seconds);
    } else {
      speakDialogue(track, PODCAST_SPEEDS[speedIdxRef.current]);
    }
  }, [track, playing, stopPlayback, playMp3, speakDialogue]);

  const seekTo = useCallback(
    (nextSeconds: number) => {
      const clamped = Math.max(0, Math.min(duration || 0, Math.floor(nextSeconds)));
      setElapsed(clamped);
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
      }
    },
    [duration]
  );

  const cycleSpeed = useCallback(() => {
    const nextIdx = (speedIdxRef.current + 1) % PODCAST_SPEEDS.length;
    setSpeedIdx(nextIdx);
    const nextSpeed = PODCAST_SPEEDS[nextIdx];
    if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
    }
  }, []);

  const syncDisplayMeta = useCallback((next: ActiveTrackMeta) => {
    setTrack((prev) => {
      if (prev && playing && prev.key !== next.key) return prev;
      if (next.episode?.audio_duration_seconds && next.episode.audio_duration_seconds > 0) {
        setDuration(next.episode.audio_duration_seconds);
      }
      return next;
    });
  }, [playing]);

  return (
    <PodcastPlayerContext.Provider
      value={{
        track,
        playing,
        elapsed,
        duration,
        speedIdx,
        speed,
        activeTurnIdx,
        startTrack,
        togglePlayPause,
        stopPlayback,
        seekTo,
        cycleSpeed,
        syncDisplayMeta,
      }}
    >
      {children}
    </PodcastPlayerContext.Provider>
  );
}

export function usePodcastPlayer(): PodcastPlayerContextValue {
  const ctx = useContext(PodcastPlayerContext);
  if (!ctx) {
    throw new Error("usePodcastPlayer must be used inside PodcastPlayerProvider");
  }
  return ctx;
}
