import asyncio
import logging
import os
from typing import Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

# Cap concurrent neural TTS streams on memory-constrained servers (e.g. Render 512MB)
_TTS_SEMAPHORE = asyncio.Semaphore(2)
_TTS_TOTAL_TIMEOUT_SECONDS = 45.0

try:
    import edge_tts  # type: ignore
    HAS_EDGE_TTS = True
except ImportError:
    edge_tts = None
    HAS_EDGE_TTS = False


def sample_representative_chunks(chunks: List[str], max_chars: int = 24000) -> str:
    """
    Sample representative text evenly across short or 150-page documents so LLM script
    generation captures beginning, middle, and ending sections without timeout or OOM.
    """
    clean_chunks = [c.strip() for c in chunks if c and c.strip()]
    if not clean_chunks:
        return ""

    joined_len = sum(len(c) + 2 for c in clean_chunks)
    if joined_len <= max_chars:
        return "\n\n".join(clean_chunks)

    total = len(clean_chunks)
    target_slices = min(total, 12)
    indices = sorted(
        {
            min(total - 1, round(i * (total - 1) / max(1, target_slices - 1)))
            for i in range(target_slices)
        }
    )
    per_slice_budget = max(50, (max_chars - (2 * max(0, len(indices) - 1))) // max(1, len(indices)))
    parts: List[str] = []
    used = 0
    for idx in indices:
        snippet = clean_chunks[idx][:per_slice_budget].strip()
        if not snippet:
            continue
        sep = 2 if parts else 0
        if used + sep + len(snippet) > max_chars:
            break
        parts.append(snippet)
        used += sep + len(snippet)
    return "\n\n".join(parts)


def estimate_dialogue_duration_seconds(dialogue: List[Dict[str, str]]) -> int:
    """Estimate spoken duration from word count (~135 words per minute) with a sane floor."""
    words = sum(len((turn.get("text") or "").split()) for turn in dialogue)
    return max(15, int(round((words / 135.0) * 60.0)))


def _select_voices(language: str) -> Dict[str, str]:
    """Choose free Indian neural voices matching English vs Hindi/Hinglish scripts."""
    lang_low = (language or "").strip().lower()
    if "hindi" in lang_low or "hinglish" in lang_low:
        return {
            "female": "hi-IN-SwaraNeural",
            "male": "hi-IN-MadhurNeural",
        }
    return {
        "female": "en-IN-NeerjaNeural",
        "male": "en-IN-PrabhatNeural",
    }


async def _synthesize_turn_bytes(text: str, voice: str) -> bytes:
    """Stream one spoken turn into MP3 bytes in memory using edge-tts."""
    communicate = edge_tts.Communicate(text=text, voice=voice)
    chunks: List[bytes] = []
    async for msg in communicate.stream():
        if msg.get("type") == "audio" and msg.get("data"):
            chunks.append(msg["data"])
    return b"".join(chunks)


async def synthesize_podcast_mp3(
    dialogue: List[Dict[str, str]],
    language: str = "Hinglish",
) -> Tuple[Optional[bytes], int]:
    """
    Convert 2-speaker podcast turns into a single MP3 byte buffer via free edge-tts.
    Returns (mp3_bytes_or_None, estimated_duration_seconds). Never raises on TTS unavailability.
    """
    est_seconds = estimate_dialogue_duration_seconds(dialogue)
    if os.getenv("TESTING", "").strip() == "1" or not HAS_EDGE_TTS or not dialogue:
        return None, est_seconds

    voices = _select_voices(language)

    async def _run() -> bytes:
        turn_sem = asyncio.Semaphore(4)

        async def _synth_indexed(idx: int, turn: Dict[str, str]) -> Tuple[int, bytes]:
            text = (turn.get("text") or "").strip()
            if not text:
                return idx, b""
            hint = "male" if str(turn.get("voice_hint") or "").lower() == "male" else "female"
            async with turn_sem:
                try:
                    data = await _synthesize_turn_bytes(text, voices[hint])
                    return idx, data
                except Exception as turn_exc:
                    logger.warning("Turn %s synthesis skipped: %s", idx, turn_exc)
                    return idx, b""

        tasks = [_synth_indexed(i, t) for i, t in enumerate(dialogue)]
        parts = await asyncio.gather(*tasks)
        parts.sort(key=lambda item: item[0])
        return b"".join(buf for _, buf in parts if buf)

    try:
        async with _TTS_SEMAPHORE:
            mp3_bytes = await asyncio.wait_for(_run(), timeout=_TTS_TOTAL_TIMEOUT_SECONDS)
        if mp3_bytes:
            # edge-tts outputs ~24 kbps / 3 KB per second; keep estimate realistic if audio is valid
            audio_secs = max(est_seconds, int(round(len(mp3_bytes) / 3000.0)))
            return mp3_bytes, audio_secs
    except Exception as exc:
        logger.warning("Podcast edge-tts synthesis skipped/failed (falling back to script/browser TTS): %s", exc)

    return None, est_seconds
