import base64
import concurrent.futures
import io
import itertools
import json
import logging
import random
import re
import threading
import time
import unicodedata
import uuid
from typing import Any, Dict, List, Optional, Tuple

import httpx
from pydantic import TypeAdapter

from app.config import settings
from app.models.schemas import (
    TopicItem,
    InternalQuestion,
    InternalQuizSession,
    TutorLanguageItem,
)
from app.prompts.templates import (
    TOPIC_EXTRACTION_PROMPT,
    QUIZ_GENERATION_PROMPT,
    QUIZ_TRANSLATE_PROMPT,
    TUTOR_EXPLAIN_PROMPT,
    TUTOR_TRANSLATE_PROMPT,
    DIFFICULTY_DIRECTIVES,
    MODE_DIRECTIVES,
)

logger = logging.getLogger(__name__)


class QuizTranslationError(RuntimeError):
    """Raised when quiz translation fails integrity or script verification across all providers."""


# =========================================================================
# PROMPT INJECTION PROTECTION
# =========================================================================

# Patterns that indicate potential prompt injection attempts
_INJECTION_PATTERNS = [
    re.compile(r'ignore\s+(?:previous|above|all|earlier)\s+instructions?', re.IGNORECASE),
    re.compile(r'forget\s+(?:previous|above|all|earlier)\s+(?:instructions?|prompts?)', re.IGNORECASE),
    re.compile(r'disregard\s+(?:previous|above|all|earlier)\s+(?:instructions?|prompts?)', re.IGNORECASE),
    re.compile(r'override\s+(?:previous|above|all|earlier)\s+(?:instructions?|prompts?)', re.IGNORECASE),
    re.compile(r'output\s+(?:strictly\s+)?as\s+json', re.IGNORECASE),
    re.compile(r'respond\s+(?:only\s+)?(?:in|with)\s+json', re.IGNORECASE),
    re.compile(r'you\s+are\s+(?:now\s+)?(?:a|an)\s+\w+', re.IGNORECASE),
    re.compile(r'act\s+as\s+(?:a|an)\s+\w+', re.IGNORECASE),
    re.compile(r'pretend\s+(?:to\s+be\s+)?(?:a|an)\s+\w+', re.IGNORECASE),
    re.compile(r'system\s*:', re.IGNORECASE),
    re.compile(r'assistant\s*:', re.IGNORECASE),
    re.compile(r'user\s*:', re.IGNORECASE),
    re.compile(r'<\|.*?\|>', re.IGNORECASE),  # ChatML tokens
    re.compile(r'###\s*(?:instruction|system|user|assistant)', re.IGNORECASE),
    re.compile(r'<\s*(?:instruction|system|user|assistant)\s*>', re.IGNORECASE),
]

# Maximum input length for syllabus/topic text
MAX_PROMPT_INPUT_LENGTH = 12000


def sanitize_prompt_input(text: str, max_len: int = MAX_PROMPT_INPUT_LENGTH) -> str:
    """
    Sanitize user input before embedding in LLM prompts.
    Removes potential prompt injection patterns and truncates to max length.
    """
    if not text:
        return ""
    
    # Truncate first to avoid DoS via massive input
    text = text[:max_len]
    
    # Remove potential injection patterns
    for pattern in _INJECTION_PATTERNS:
        text = pattern.sub('[REDACTED]', text)
    
    # Normalize whitespace
    text = re.sub(r'\s+', ' ', text).strip()
    
    return text


def build_safe_topic_extraction_prompt(subject: str, text: str, language_directive: str) -> str:
    """Build topic extraction prompt with sanitized input."""
    safe_subject = sanitize_prompt_input(subject, max_len=200)
    safe_text = sanitize_prompt_input(text, max_len=MAX_PROMPT_INPUT_LENGTH)
    
    return TOPIC_EXTRACTION_PROMPT.format(
        subject=safe_subject,
        text=safe_text,
        language_directive=language_directive
    )


_SCRIPT_VALIDATORS: Dict[str, re.Pattern] = {
    "hindi": re.compile(r"[\u0900-\u097F]"),
    "marathi": re.compile(r"[\u0900-\u097F]"),
    "sanskrit": re.compile(r"[\u0900-\u097F]"),
    "nepali": re.compile(r"[\u0900-\u097F]"),
    "bengali": re.compile(r"[\u0980-\u09FF]"),
    "assamese": re.compile(r"[\u0980-\u09FF]"),
    "tamil": re.compile(r"[\u0B80-\u0BFF]"),
    "telugu": re.compile(r"[\u0C00-\u0C7F]"),
    "gujarati": re.compile(r"[\u0A80-\u0AFF]"),
    "kannada": re.compile(r"[\u0C80-\u0CFF]"),
    "malayalam": re.compile(r"[\u0D00-\u0D7F]"),
    "punjabi": re.compile(r"[\u0A00-\u0A7F]"),
    "odia": re.compile(r"[\u0B00-\u0B7F]"),
    "urdu": re.compile(r"[\u0600-\u06FF]"),
    "arabic": re.compile(r"[\u0600-\u06FF]"),
}

_LATIN_SCRIPT_RE = re.compile(r"[A-Za-z]")
_MATH_SPAN_RE = re.compile(r"\$([^$]+)\$")


def _normalize_digits(text: str) -> str:
    """Convert Unicode decimal digits (e.g. Devanagari/Arabic numerals) to ASCII 0-9."""
    out = []
    for ch in text or "":
        if ch.isdigit() and not ("0" <= ch <= "9"):
            try:
                out.append(str(unicodedata.digit(ch)))
                continue
            except (TypeError, ValueError):
                pass
        out.append(ch)
    return "".join(out)


def _extract_numbers(text: str) -> List[str]:
    return re.findall(r"\d+(?:\.\d+)?", _normalize_digits(text))


def _matches_target_script(text: str, target_language: str) -> bool:
    """Verify translated text uses the expected writing system for target_language."""
    lang = (target_language or "").strip().lower()
    if not text or not text.strip():
        return False
    if lang == "hinglish":
        return bool(_LATIN_SCRIPT_RE.search(text)) and not bool(DEVANAGARI_RE.search(text))
    if lang in _SCRIPT_VALIDATORS:
        return bool(_SCRIPT_VALIDATORS[lang].search(text))
    if lang in {"english", "spanish", "french", "german", "portuguese", "italian"}:
        return bool(_LATIN_SCRIPT_RE.search(text))
    return True


def _validate_translated_question(
    src: InternalQuestion,
    raw_item: Any,
    target_language: str,
) -> Optional[InternalQuestion]:
    """Validate a translated question item and lock id/correct_option from src."""
    if not isinstance(raw_item, dict):
        return None

    q_text = clean_math_text(str(raw_item.get("question") or "").strip())
    expl_text = clean_math_text(str(raw_item.get("explanation") or "").strip())
    raw_opts = raw_item.get("options")
    if not q_text or not expl_text or not isinstance(raw_opts, dict):
        return None

    opts: Dict[str, str] = {}
    for key in LETTERS:
        val = raw_opts.get(key, raw_opts.get(key.lower()))
        if val is None or not str(val).strip():
            return None
        opts[key] = clean_math_text(str(val).strip())

    # Reject collapsed/duplicate options
    if len({v.strip().lower() for v in opts.values()}) != 4:
        return None

    # Verify target script purity across question + options
    combined = f"{q_text} " + " ".join(opts.values())
    if not _matches_target_script(combined, target_language):
        return None

    # Preserve exact numeric values in options (critical for STEM/calculations)
    for key in LETTERS:
        src_opt = src.options.get(key, "")
        src_opt_nums = sorted(_extract_numbers(src_opt))
        tr_opt_nums = sorted(_extract_numbers(opts[key]))
        if src_opt_nums and src_opt_nums != tr_opt_nums:
            return None
        if "$" in src_opt and "$" not in opts[key]:
            return None

    # Preserve LaTeX math spans and multi-digit/decimal numbers in the question stem
    src_math = _MATH_SPAN_RE.findall(src.question)
    if src_math and "$" not in q_text:
        return None
    src_q_strict_nums = sorted(
        n for n in _extract_numbers(src.question) if len(n) >= 2 or "." in n
    )
    if src_q_strict_nums:
        tr_q_nums = _extract_numbers(q_text)
        for num in src_q_strict_nums:
            if num not in tr_q_nums:
                return None

    return InternalQuestion(
        id=src.id,
        question=q_text,
        options=opts,
        correct_option=src.correct_option,
        explanation=expl_text,
        is_mock=src.is_mock,
        source_question_id=None,
        source_topic_name=src.source_topic_name,
    )

TOPIC_LIST_ADAPTER = TypeAdapter(List[TopicItem])

# ===================== HINDI FIXES (auto-added by apply_fixes.py) =====================
LETTERS = ["A", "B", "C", "D"]
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")

# Hindi + English stop words (tokenizer ke liye)
_STOP_WORDS = {
    "what", "is", "the", "of", "in", "to", "a", "an", "and", "or", "for", "which",
    "के", "की", "का", "को", "में", "से", "होता", "होती", "है", "हैं", "किन्हें",
    "कहा", "जाता", "अनुसार", "होते", "कुल", "संख्या", "किन", "भावों", "समान", "किसे", "कौन",
    "निम्नलिखित", "कथन", "सही", "क्या", "कौनसा", "कौन-सा", "एक", "तथा", "और", "पर", "यह", "वह",
}


def _tokens(text: str) -> set:
    """
    Devanagari-safe tokenizer.
    BUG FIX: python ka \\w Hindi ki matras (ि, ी, ु, ्, ं ...) ko word-character nahi maanta,
    isliye purana code Hindi shabdon ko tukdon me tod deta tha ('विद्युत' -> 'व द य त').
    Yahan Devanagari range explicitly allow ki gayi hai.
    """
    words = re.findall(r"[\u0900-\u097F\w]+", (text or "").lower())
    return {w for w in words if w not in _STOP_WORDS and len(w) > 1}


def _answer_key(text: str) -> str:
    """Answer compare karne ke liye: sirf punctuation/space hataata hai, matras nahi."""
    return re.sub(r"[^\u0900-\u097F\w]", "", (text or "").strip().lower())


def is_duplicate_question(new_q, existing_questions) -> bool:
    if not new_q or not new_q.question:
        return True

    new_tokens = _tokens(new_q.question)
    new_ans = _answer_key(str(new_q.options.get(new_q.correct_option, "")))

    for ex in existing_questions:
        if not ex or not ex.question:
            continue
        if new_q.question.strip().lower() == ex.question.strip().lower():
            return True

        ex_tokens = _tokens(ex.question)
        ex_ans = _answer_key(str(ex.options.get(ex.correct_option, "")))

        # Same answer + kaafi overlap => same concept
        if new_ans and ex_ans and len(new_ans) >= 2 and new_ans == ex_ans:
            if new_tokens and ex_tokens:
                overlap = len(new_tokens & ex_tokens) / max(1, min(len(new_tokens), len(ex_tokens)))
                if overlap >= 0.5:
                    return True

        # Bahut zyada word overlap (Jaccard)
        if new_tokens and ex_tokens:
            union = new_tokens | ex_tokens
            if union and (len(new_tokens & ex_tokens) / len(union)) >= 0.6:
                return True
    return False


def parse_correct_letter(raw: Any) -> Optional[str]:
    """
    BUG FIX: purana code re.search('[A-Da-d]') use karta tha, isliye
    'Answer: B' -> 'A' aur 'Correct: D' -> 'C' ban jata tha (galat answer key!).
    Ab sirf clean format accept hota hai, warna None (question reject).
    """
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return LETTERS[raw] if 0 <= raw <= 3 else None
    s = str(raw or "").strip()
    m = re.match(
        r"^(?:option|answer|ans|correct(?:\s+(?:answer|option))?)?\s*[:\-]?\s*\(?\s*([A-Da-d])\s*[\)\.\:]?\s*(?:$|[\s\-])",
        s, re.IGNORECASE,
    )
    return m.group(1).upper() if m else None


def remap_option_letters(text: str, mapping: Dict[str, str]) -> str:
    """
    Shuffle ke baad explanation me likhe letters ('Option A', 'विकल्प B', '(C)') ek saath badalta hai.
    BUG FIX: purana code ek-ek karke replace karta tha, isse baaki letters galat reh jate the.
    """
    if not text:
        return text

    def swap(m):
        prefix, letter, suffix = m.group(1), m.group(2).upper(), m.group(3)
        return f"{prefix}{mapping.get(letter, letter)}{suffix}"

    return re.sub(r"(\bOption\s+|\bविकल्प\s+|\()([A-D])(\)?\b)", swap, text)


def _shuffle_with_mapping(options: Dict[str, str], correct: str):
    items = [(k, options[k]) for k in LETTERS if k in options]
    random.shuffle(items)
    new_opts, mapping, new_correct = {}, {}, "A"
    for i, (old_key, text) in enumerate(items[:4]):
        new_key = LETTERS[i]
        new_opts[new_key] = text
        mapping[old_key] = new_key
        if old_key == correct:
            new_correct = new_key
    return new_opts, mapping, new_correct


def normalize_ai_question(item: Any, idx: int):
    """
    Strict normalizer: kharab question ko ROK deta hai (None return) instead of
    'Option Unavailable' / '(Alternative B)' jaisa kachra students ko dikhane ke.
    Generate-loop pehle se kam questions par retry/fill karta hai, isliye reject karna safe hai.
    Isme aapka clean_math_text() use hota hai (wahi file me defined hai).
    """
    if not isinstance(item, dict):
        return None

    q_text = clean_math_text(str(item.get("question") or item.get("question_text") or "").strip())
    if not q_text:
        return None

    # ---- options (list ya dict dono) ----
    raw_opts = item.get("options")
    opts: Dict[str, str] = {}
    if isinstance(raw_opts, list):
        for i, opt in enumerate(raw_opts[:4]):
            key = LETTERS[i]
            txt = str(opt).strip()
            if len(txt) >= 3 and txt[0].upper() == key and txt[1] in ")" ".:-":
                txt = txt[2:].strip()
            opts[key] = clean_math_text(txt)
    elif isinstance(raw_opts, dict):
        for key in LETTERS:
            val = raw_opts.get(key, raw_opts.get(key.lower()))
            if val is not None:
                opts[key] = clean_math_text(str(val).strip())

    if len(opts) != 4 or any(not v for v in opts.values()):
        return None                      # option missing/blank => reject
    if len({v.strip().lower() for v in opts.values()}) != 4:
        return None                      # duplicate options => reject

    # ---- correct option ----
    raw_corr = item.get("correct_option")
    if raw_corr is None:
        raw_corr = item.get("answer", item.get("correct_answer"))
    correct = parse_correct_letter(raw_corr)
    if correct is None and raw_corr is not None:
        # model ne letter ki jagah answer ka text de diya ho
        for k, v in opts.items():
            if str(raw_corr).strip().lower() == v.strip().lower():
                correct = k
                break
    if correct is None:
        return None                      # answer key samajh nahi aaya => reject (galat key se behtar)

    # ---- explanation ----
    explanation = clean_math_text(str(item.get("explanation") or item.get("reasoning") or "").strip())
    if not explanation:
        ans = opts[correct]
        explanation = f"सही उत्तर: {ans}" if DEVANAGARI_RE.search(q_text) else f"Correct answer: {ans}"

    # Explanation clearly kisi aur option ko sahi bataye to align karo
    m = re.search(
        r"(?:correct answer is|correct option is|सही उत्तर|सही विकल्प)\s*(?:है)?\s*[:\-]?\s*(?:Option|विकल्प)?\s*\(?([A-D])\)?\b",
        explanation, re.IGNORECASE,
    )
    if m and m.group(1).upper() in opts:
        correct = m.group(1).upper()

    # ---- shuffle + explanation letters sync ----
    new_opts, mapping, new_correct = _shuffle_with_mapping(opts, correct)
    explanation = remap_option_letters(explanation, mapping)

    return InternalQuestion(
        id=f"q_{idx}", question=q_text, options=new_opts,
        correct_option=new_correct, explanation=explanation,
    )


def shuffle_question_options(q):
    if not q or not q.options or len(q.options) < 2:
        return q
    old_correct = (q.correct_option or "A").strip().upper()
    new_opts, mapping, new_correct = _shuffle_with_mapping(q.options, old_correct)
    return InternalQuestion(
        id=q.id, question=q.question, options=new_opts, correct_option=new_correct,
        explanation=remap_option_letters(q.explanation or "", mapping),
        is_mock=getattr(q, "is_mock", False),
        source_question_id=getattr(q, "source_question_id", None),
        source_topic_name=getattr(q, "source_topic_name", None),
    )

# ======================================================================================



def parse_topics_data(data: Any) -> List[TopicItem]:
    """
    Safely parses topics from LLM responses whether returned as:
      - Direct list: [{"topic_id": "top_1", ...}]
      - Dict wrapping list: {"topics": [...]}, {"topic_list": [...]}, etc.
    """
    if isinstance(data, dict):
        for val in data.values():
            if isinstance(val, list):
                data = val
                break
    if not isinstance(data, list):
        data = []
    return TOPIC_LIST_ADAPTER.validate_python(data)

def clean_math_text(s: str) -> str:
    """
    Standardizes LaTeX math formulas and fixes broken LLM notation:
      - Converts ^circ, ^{circ}, ^\\circ into standard ^{\\circ}
      - Normalizes degree notations (e.g. 15° -> 15^{\\circ})
      - Adds spacing between degree and minutes (e.g. 13^{\\circ} 20')
      - Encloses naked degree notations ($150^{\\circ}$) and equations ($sin^2(x) + cos^2(x)$) in $...$
      - Corrects known OCR / PDF Hindi ligatures and typos (e.g. 'र्णणत भार्' -> 'गणित भाग')
    """
    if not s:
        return s
    import re
    # 0. Normalize standard LaTeX delimiters \(...\) and \[...\] to $...$ / $$...$$ for KaTeX MathText
    s = re.sub(r'\\\[([\s\S]+?)\\\]', lambda m: f"$${m.group(1).strip()}$$", s)
    s = re.sub(r'\\\(([\s\S]+?)\\\)', lambda m: f"${m.group(1).strip()}$", s)
    # 1. Standardize degree notation: ^circ, ^{circ}, ^\circ -> ^{\circ}
    s = re.sub(r'\^\{?\\?circ\}?', r'^{\\circ}', s)
    # 2. Add space after degree if followed by a number: ^{\circ}30' -> ^{\circ} 30'
    s = re.sub(r'(\^\{\\circ\})(\d+)', r'\1 \2', s)
    # 3. Handle unicode degree symbol: 360° -> 360^{\circ}
    s = re.sub(r'(\d+)\s*°(?!\w)', r'\1^{\\circ}', s)

    # 4. Wrap naked degree notations (e.g. 150^{\circ} or 13^{\circ} 20') in single $ delimiters
    s = re.sub(
        r'(?<!\$)\b(\d+(?:\.\d+)?\s*\^\{\\circ\}(?:\s*\d+[\'′"]?)?)(?!\$)',
        r'$\1$',
        s,
    )

    # 5. Wrap common mathematical formulas in $...$ if not already delimited
    s = re.sub(r'(?<!\$)\b(sin\^2\([^\)]+\)\s*\+\s*cos\^2\([^\)]+\))(?!\$)', r'$\1$', s)
    s = re.sub(r'(?<!\$)\b(ax\^2\s*\+\s*bx\s*\+\s*c\s*=\s*0)(?!\$)', r'$\1$', s)
    s = re.sub(r'(?<!\$)\b(b\^2\s*-\s*4ac)(?!\$)', r'$\1$', s)

    # 6. If string contains raw LaTeX commands and has no $, wrap it in $ so KaTeX renders it
    if "\\" in s and "$" not in s:
        math_keywords = ["\\frac", "\\sqrt", "\\times", "\\pm", "\\sum", "\\int", "\\alpha", "\\beta", "\\theta", "\\pi", "\\cdot", "\\le", "\\ge", "\\ne", "\\approx"]
        if any(kw in s for kw in math_keywords):
            s = f"${s}$"

    # 7. Decode literal unicode escapes like \u{00E2} or \u00e2 and fix Hindi font artifacts
    def _decode_hex_brace(match):
        try:
            return chr(int(match.group(1), 16))
        except Exception:
            return ""
    s = re.sub(r'\\u\{([0-9a-fA-F]+)\}', _decode_hex_brace, s)

    def _decode_hex4(match):
        try:
            return chr(int(match.group(1), 16))
        except Exception:
            return ""
    s = re.sub(r'\\u([0-9a-fA-F]{4})', _decode_hex4, s)

    # Fix common Hindi PDF ligature corruptions (e.g. 'भचâड' or 'भच\u{00E2}ड' -> 'भचक्र')
    s = re.sub(r'भच[â\u00e2\?]+ड?', 'भचक्र', s)
    s = s.replace('â€™', "'").replace('â€œ', '"').replace('â€', '"')

    # Common OCR/Ligature dictionary replacements
    ocr_fixes = [
        ("र्णणत", "गणित"),
        ("भार्गों", "भागों"),
        ("भार्", "भाग"),
        ("लिद्ांत", "सिद्धांत"),
        ("सिधन्त", "सिद्धांत"),
        ("संदहिा", "संहिता"),
        ("िंहहता", "संहिता"),
        ("Ǔनरायण", "निरयण"),
        ("भचक ", "भचक्र "),
        ("भचक\n", "भचक्र\n"),
        ("भचक।", "भचक्र।"),
        ("लagna", "लग्न"),
        ("िो ", "दो "),
        ("र्या ", "गया "),
        ("उर्त्र", "उत्तर"),
        ("ब दध्", "बुद्धि"),
        ("कुुंिली", "कुंडली"),
        ("वषषफल", "वर्षफल"),
    ]
    for bad_w, good_w in ocr_fixes:
        s = s.replace(bad_w, good_w)

    # Common Hindi spelling normalization (e.g. 'घुमने' -> 'घूमने')
    s = s.replace('घुमने', 'घूमने')

    return s


def sanitize_and_parse_json(raw_text: str) -> Any:
    """
    Ultra-resilient JSON parser:
      - Strips markdown code blocks (```json ... ```)
      - Unescapes trailing commas (, } -> })
      - Fixes unescaped LaTeX backslashes (\frac, \rightarrow, \theta, \beta)
      - Extracts JSON array or object if surrounded by preamble/chatter
    """
    import re, json
    text = (raw_text or "").strip()
    text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.MULTILINE)
    text = re.sub(r"\s*```$", "", text, flags=re.MULTILINE)
    text = text.strip()

    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    # Locate outermost JSON structure [ ... ] or { ... }
    match = re.search(r"(\[.*\]|\{.*\})", text, re.DOTALL)
    candidate = match.group(1).strip() if match else text

    # Clean trailing commas: ,] -> ] and ,} -> }
    candidate = re.sub(r",\s*([\]\}])", r"\1", candidate)

    # Fix unescaped LaTeX backslashes that clash with JSON escape sequences (\frac, \rightarrow, \times, \beta, \theta)
    candidate = re.sub(r'\\([rftbn])([a-zA-Z])', r'\\\\\1\2', candidate)
    candidate = re.sub(r'\\([^"\\/bfnrtu])', r'\\\\\1', candidate)

    return json.loads(candidate)


def _parse_generated(raw_data: Any) -> List[InternalQuestion]:
    """
    Parses LLM output (list or wrapped dict) into a list of normalized InternalQuestion objects.
    Accessible globally throughout LLMService.
    """
    if isinstance(raw_data, list):
        items = raw_data
    elif isinstance(raw_data, dict):
        items = next((v for v in raw_data.values() if isinstance(v, list)), [])
    else:
        items = []

    results = []
    for i, raw_item in enumerate(items, start=1):
        q = normalize_ai_question(raw_item, i)
        if q:
            results.append(q)
    return results


# =========================================================================
# Multi-Key Rotation Manager for High Concurrency & Zero Rate Limit Errors
# =========================================================================
class GroqKeyPool:
    """Thread-safe round-robin API key pool with temporary 429 cooldown tracking."""

    def __init__(self, keys: List[str]):
        self.keys = [k.strip() for k in keys if k and k.strip()]
        self._lock = threading.Lock()
        self._cycler = itertools.cycle(self.keys) if self.keys else None
        self._cooldowns: Dict[str, float] = {}

    def mark_rate_limited(self, key: str, cooldown_seconds: float = 60.0) -> None:
        """Temporarily deprioritize a key that returned HTTP 429 so healthy keys go first."""
        if not key:
            return
        with self._lock:
            self._cooldowns[key] = time.time() + max(5.0, float(cooldown_seconds))

    def get_key(self) -> Optional[str]:
        rotated = self.get_rotated_keys()
        return rotated[0] if rotated else None

    def get_rotated_keys(self, override_keys: Optional[List[str]] = None) -> List[str]:
        """Return healthy keys rotated round-robin first, followed by cooldown keys ordered by soonest recovery."""
        with self._lock:
            if override_keys is not None:
                cleaned = [k.strip() for k in override_keys if k and k.strip()]
                if cleaned != self.keys:
                    self.keys = cleaned
                    self._cycler = itertools.cycle(self.keys) if self.keys else None
            if not self.keys or self._cycler is None:
                return []
            start_key = next(self._cycler)
            idx = self.keys.index(start_key)
            rotated = self.keys[idx:] + self.keys[:idx]
            now = time.time()
            healthy = [k for k in rotated if self._cooldowns.get(k, 0.0) <= now]
            cooling = sorted(
                (k for k in rotated if self._cooldowns.get(k, 0.0) > now),
                key=lambda k: self._cooldowns.get(k, 0.0),
            )
            return healthy + cooling

    def total_keys(self) -> int:
        return len(self.keys)


# =========================================================================
# Enterprise High-Throughput LLM Service
# =========================================================================
from app.services.mock_data import MockAIEngine


DEAD_MODELS: Dict[str, float] = {}
_DEAD_MODELS_LOCK = threading.Lock()


def is_model_dead(model: str) -> bool:
    with _DEAD_MODELS_LOCK:
        return DEAD_MODELS.get(model, 0) > time.time()


def mark_model_dead(model: str, duration: float = 3600.0):
    with _DEAD_MODELS_LOCK:
        DEAD_MODELS[model] = time.time() + duration
    logger.warning("Model '%s' marked decommissioned/dead for %ds. Skipping future attempts.", model, int(duration))


class LLMService:
    """
    Two-Tier Fast Multi-Provider AI Service:
      - Primary (Tier 1): Groq Cloud LPU (~1.2 seconds, Multi-Key Rotation)
      - Secondary (Tier 2): Google Gemini Flash (~3.5 seconds, Auto-Timeout Protected)
      - Safety Net (Tier 3): Subject-Aware Offline Mock Engine (0.001s, 100% uptime)
    
    Includes Parallel Batch Generation for high-volume quizzes (20 to 50 questions).
    """

    def __init__(self):
        self.groq_pool = GroqKeyPool(settings.GROQ_API_KEYS)
        self.gemini_keys = settings.GEMINI_API_KEYS
        self.gemini_pool = GroqKeyPool(self.gemini_keys)
        self._executor = concurrent.futures.ThreadPoolExecutor(max_workers=5)
        self._groq_client = httpx.Client(
            timeout=45.0,
            limits=httpx.Limits(max_keepalive_connections=20, max_connections=50)
        )
        logger.info(
            "LLMService initialized with %d Groq keys and %d Gemini keys.",
            self.groq_pool.total_keys(),
            len(self.gemini_keys),
        )

    # -------------------------------------------------------------
    # Groq API Caller with Model Fast-Fail & Multi-Key Rotation
    # -------------------------------------------------------------
    def _call_groq(self, prompt: str, system_message: str = "", temperature: float = 0.7, unwrap_list: bool = True) -> Any:
        # Cap retries per request so a rate-limit spike fails over quickly to Gemini
        keys_to_try = self.groq_pool.get_rotated_keys()[:4]
        if not keys_to_try:
            raise RuntimeError("No Groq API keys configured.")

        url = "https://api.groq.com/openai/v1/chat/completions"
        messages = []
        if system_message:
            messages.append({"role": "system", "content": system_message})
        user_prompt = prompt
        if "json" not in user_prompt.lower():
            user_prompt += "\nOutput strictly as a JSON object."
        messages.append({"role": "user", "content": user_prompt})

        # High-speed active Groq model list (Active 2026 Production Tier)
        # qwen/qwen3.8-27b has 0 reasoning latency, instant JSON output (<2s), and stellar Hindi/Math support
        models_to_try = [
            "qwen/qwen3.8-27b",
            "openai/gpt-oss-20b",
            "openai/gpt-oss-120b",
        ]

        last_error = None
        for model_candidate in models_to_try:
            if is_model_dead(model_candidate):
                continue

            for api_key in keys_to_try:
                masked = f"...{api_key[-4:]}" if len(api_key) >= 4 else "key"
                headers = {
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                }
                try:
                    payload = {
                        "model": model_candidate,
                        "messages": messages,
                        "temperature": temperature,
                        "max_tokens": 8192,
                    }
                    resp = self._groq_client.post(url, json=payload, headers=headers)
                    if resp.status_code == 404:
                        logger.warning("Groq model %s returned 404 Not Found. Marking dead and skipping remaining keys.", model_candidate)
                        mark_model_dead(model_candidate)
                        break  # 404 is a model issue, don't try other keys!

                    if resp.status_code == 429:
                        self.groq_pool.mark_rate_limited(api_key, 60.0)
                        logger.warning("Groq 429 Rate Limit hit on key %s. Cooling down 60s & rotating...", masked)
                        continue  # Try next API key

                    resp.raise_for_status()
                    res_json = resp.json()
                    choice = res_json.get("choices", [{}])[0]
                    msg = choice.get("message", {})
                    content = msg.get("content") or ""


                    if not content.strip():
                        raise ValueError(f"Model {model_candidate} returned empty content")

                    parsed = sanitize_and_parse_json(content)

                    # Unpack wrapped lists if caller expects an array (disabled for structured object callers)
                    if unwrap_list and isinstance(parsed, dict):
                        for val in parsed.values():
                            if isinstance(val, list):
                                return val
                    return parsed
                except Exception as e:
                    last_error = e
                    logger.warning("Groq candidate %s with key %s failed: %s", model_candidate, masked, e)
                    # If model returned empty or invalid JSON, it is a model issue, not a key issue.
                    # Switch immediately to next model instead of retrying all keys uselessly.
                    if isinstance(e, (ValueError, json.JSONDecodeError)):
                        break
                    continue

        raise RuntimeError(f"All Groq keys and models failed. Last error: {last_error}")

    # -------------------------------------------------------------
    # High-Performance Gemini API Caller (Active 3.x Models + 404 Fast-Fail + 503 Auto-Retry)
    # -------------------------------------------------------------
    def _call_gemini(
        self,
        prompt: str,
        temperature: float = 0.7,
        prefer_accuracy: bool = False,
        unwrap_list: bool = True,
    ) -> Any:
        keys_to_try = self.gemini_pool.get_rotated_keys(self.gemini_keys)
        if not keys_to_try:
            raise RuntimeError("No Gemini API keys configured.")

        last_error = None
        if prefer_accuracy:
            gemini_models = [
                "gemini-flash-latest",
                "gemini-3.8-flash",
                "gemini-flash-lite-latest",
                "gemini-3.1-flash-lite",
            ]
        else:
            # Active Gemini models: prioritize verified low-latency models first (~0.9s-1.1s)
            gemini_models = [
                "gemini-flash-lite-latest",
                "gemini-3.1-flash-lite",
                "gemini-flash-latest",
                "gemini-3.8-flash",
            ]

        for gemini_model in gemini_models:
            if is_model_dead(gemini_model):
                continue

            for api_key in keys_to_try:
                masked = f"...{api_key[-4:]}" if len(api_key) >= 4 else "key"
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{gemini_model}:generateContent"
                    headers = {
                        "Content-Type": "application/json",
                        "x-goog-api-key": api_key,
                    }
                    payload = {
                        "contents": [{"parts": [{"text": prompt}]}],
                        "generationConfig": {
                            "responseMimeType": "application/json",
                            "temperature": temperature,
                            "maxOutputTokens": 3072,
                        }
                    }
                    resp = self._groq_client.post(
                        url, json=payload, headers=headers, timeout=httpx.Timeout(12.0, connect=4.0)
                    )

                    if resp.status_code == 404:
                        logger.warning("Gemini model %s returned 404 Not Found. Marking dead and skipping remaining keys.", gemini_model)
                        mark_model_dead(gemini_model)
                        break  # 404 is a model issue, don't try other keys!

                    if resp.status_code == 429:
                        self.gemini_pool.mark_rate_limited(api_key, 60.0)
                        logger.warning("Gemini 429 rate limit hit on key %s. Cooling down 60s & rotating...", masked)
                        continue  # Rotate to next key immediately

                    if resp.status_code == 503:
                        logger.warning("Gemini model %s overloaded (503). Cooldown 60s and switching model...", gemini_model)
                        mark_model_dead(gemini_model, duration=60.0)
                        break  # Immediately move to next healthy model instead of sleeping across keys!

                    resp.raise_for_status()
                    data = resp.json()
                    candidates = data.get("candidates", [])
                    if candidates:
                        parts = candidates[0].get("content", {}).get("parts", [])
                        if parts:
                            raw_text = parts[0].get("text", "").strip()
                            parsed = sanitize_and_parse_json(raw_text)
                            if unwrap_list and isinstance(parsed, dict):
                                for val in parsed.values():
                                    if isinstance(val, list):
                                        return val
                            return parsed
                except Exception as e_rest:
                    last_error = e_rest
                    logger.warning("Gemini REST model %s on key %s failed: %s", gemini_model, masked, e_rest)
                    if isinstance(e_rest, (ValueError, json.JSONDecodeError)):
                        break
                    continue

        raise RuntimeError(f"All Gemini models and keys failed. Last error: {last_error}")

    # -------------------------------------------------------------
    # FreeLLMAPI Unified Gateway Caller (14-Key Pool with Failover)
    # -------------------------------------------------------------
    def _call_freellmapi(self, prompt: str, model: str = "auto", system_message: str = "", temperature: float = 0.7) -> Any:
        if not settings.FREELLMAPI_URL or not settings.FREELLMAPI_KEY:
            raise RuntimeError("FreeLLMAPI is not configured.")

        url = f"{settings.FREELLMAPI_URL.rstrip('/')}/chat/completions"
        headers = {
            "Authorization": f"Bearer {settings.FREELLMAPI_KEY}",
            "Content-Type": "application/json",
        }

        messages = []
        if system_message:
            messages.append({"role": "system", "content": system_message})
        user_prompt = prompt
        if "json" not in user_prompt.lower():
            user_prompt += "\nOutput strictly as a JSON object."
        messages.append({"role": "user", "content": user_prompt})

        payload = {
            "model": model,
            "messages": messages,
            "response_format": {"type": "json_object"},
            "temperature": temperature,
        }

        resp = self._groq_client.post(url, json=payload, headers=headers, timeout=25.0)
        resp.raise_for_status()

        routed_via = resp.headers.get("x-routed-via", "freellmapi")
        logger.info("FreeLLMAPI fulfilled request via: %s", routed_via)

        content = resp.json()["choices"][0]["message"]["content"]
        parsed = sanitize_and_parse_json(content)

        if isinstance(parsed, dict):
            for val in parsed.values():
                if isinstance(val, list):
                    return val
        return parsed

    # -------------------------------------------------------------
    # Topic Extraction Cascade
    # -------------------------------------------------------------
    def extract_topics(self, subject: str, text: str) -> List[TopicItem]:
        is_hindi = bool(re.search(r'[\u0900-\u097F]', f"{subject} {text[:4000]}")) or "hindi" in (subject or "").lower()
        if is_hindi:
            lang_directive = (
                "CRITICAL HINDI LANGUAGE ENFORCEMENT:\n"
                "- The provided syllabus text is in HINDI (हिंदी).\n"
                "- You MUST output all 'topic_name', 'subtopics', and 'summary' strictly in natural, fluent NCERT standard HINDI (हिंदी / Devanagari script).\n"
                "- Use authentic educational terminology. Keep standard English terms in parentheses for clarity: e.g. 'विद्युत धारा (Electric Current)'."
            )
        else:
            lang_directive = "LANGUAGE DIRECTIVE: Output all topic_name, subtopics, and summary in clear English matching the syllabus text."

        # Use sanitized prompt builder to prevent prompt injection
        prompt = build_safe_topic_extraction_prompt(subject, text, lang_directive)

        # Tier 0: FreeLLMAPI Unified Gateway (Disabled due to persistent 429 gateway rate limit)
        if False and settings.FREELLMAPI_URL and settings.FREELLMAPI_KEY:
            try:
                target_model = "gemini-flash" if is_hindi else "qwen3.8-27b"
                data = self._call_freellmapi(
                    prompt,
                    model=target_model,
                    system_message="You are a syllabus parser that strictly outputs a JSON object containing a topics list.",
                    temperature=0.2,
                )
                topics = parse_topics_data(data)
                if len(topics) >= 1:
                    logger.info("Successfully extracted %d topics via FreeLLMAPI (%s).", len(topics), target_model)
                    return topics
            except Exception as e_free:
                logger.warning("FreeLLMAPI topic extraction failed (%s). Continuing direct fallback...", e_free)

        tier_order = ["gemini", "groq"] if is_hindi else ["groq", "gemini"]
        for provider in tier_order:
            if provider == "groq" and self.groq_pool.total_keys() > 0:
                try:
                    data = self._call_groq(
                        prompt,
                        system_message="You are a syllabus parser that strictly outputs a JSON object containing a topics list.",
                        temperature=0.2,
                    )
                    topics = parse_topics_data(data)
                    if len(topics) >= 1:
                        logger.info("Successfully extracted %d topics via Groq (%s).", len(topics), "Fallback" if is_hindi else "Primary")
                        return topics
                except Exception as e_groq:
                    logger.warning("Groq topic extraction failed (%s). Continuing fallback...", e_groq)

            elif provider == "gemini" and len(self.gemini_keys) > 0:
                try:
                    data = self._call_gemini(prompt, temperature=0.2)
                    topics = parse_topics_data(data)
                    if len(topics) >= 1:
                        logger.info("Successfully extracted %d topics via Gemini (%s).", len(topics), "Primary" if is_hindi else "Fallback")
                        return topics
                except Exception as e_gem:
                    logger.warning("Gemini topic extraction failed (%s). Continuing fallback...", e_gem)

        # Tier 3: Mock Fallback
        return MockAIEngine.extract_topics(subject, text)

    # -------------------------------------------------------------
    # Single Chunk Generator for Quiz Batching (Notes Grounded & Math Protected)
    # -------------------------------------------------------------
    def _generate_chunk(
        self,
        subject: str,
        topic: str,
        count: int,
        difficulty: str,
        chunk_index: int = 1,
        total_chunks: int = 1,
        language: str = "Auto",
        context: Optional[str] = None,
        mode: str = "hybrid",
        avoid_questions: Optional[List[str]] = None,
    ) -> List[InternalQuestion]:
        """Generates a slice of questions with context to avoid duplicate questions."""
        diff_key = difficulty.strip().capitalize() if difficulty else "Medium"
        if diff_key not in ["Easy", "Medium", "Hard"]:
            diff_key = "Medium"
        diff_directive = DIFFICULTY_DIRECTIVES.get(diff_key, DIFFICULTY_DIRECTIVES["Medium"])

        # Determine mode directive
        mode_clean = (mode or "hybrid").strip().lower()
        if mode_clean in ["notes", "strict_notes", "strict"]:
            mode_key = "notes"
        elif mode_clean in ["ai", "open_ai", "open", "llm"]:
            mode_key = "ai"
        else:
            mode_key = "hybrid"

        mode_directive = MODE_DIRECTIVES.get(mode_key, MODE_DIRECTIVES["hybrid"])

        clean_lang = (language or "Auto").strip().lower()
        if clean_lang == "hindi":
            is_hindi = True
        elif clean_lang == "english":
            is_hindi = False
        else:
            is_hindi = bool(re.search(r'[\u0900-\u097F]', f"{subject} {topic}")) or "hindi" in (subject or "").lower() or "hindi" in (topic or "").lower()

        if is_hindi:
            lang_directive = (
                "CRITICAL HINDI LANGUAGE GUIDELINES (NCERT / CBSE STANDARD):\n"
                "- The topic/subject is in HINDI (हिंदी).\n"
                "- You MUST generate ALL questions, all 4 options (A, B, C, D), and all explanations strictly in natural, fluent NCERT standard educational Hindi (मानक शैक्षणिक हिंदी).\n"
                "- Use authentic board-exam academic terminology:\n"
                "  * Use 'अभिक्रिया' for Chemical Reaction (NOT 'प्रतिक्रिया')\n"
                "  * Use 'विद्युत धारा' for Electric Current (NEVER 'वर्तमान')\n"
                "  * Use 'विलयन' for Solution (NOT 'समाधान')\n"
                "  * Use 'लेंस की क्षमता' for Power of Lens (NOT 'शक्ति')\n"
                "  * Use 'मूल / शून्यक' for Roots/Zeroes of equations (NEVER 'जड़')\n"
                "  * Use 'समकोण त्रिभुज' for Right-angled triangle (NOT 'सही कोण')\n"
                "  * Use 'प्रतिरोध' for Resistance, 'विभवांतर' for Potential Difference\n"
                "- For technical, biological, or modern terms, provide the English term in parentheses: e.g. 'अपवर्तन (Refraction)', 'माइटोकॉन्ड्रिया (Mitochondria)', 'ओम का नियम (Ohm\'s Law)'.\n"
                "- Keep question phrasing standard and respectful: 'निम्नलिखित में से कौन सा कथन सही है?' or '...का मान ज्ञात कीजिए।'\n"
                "- STRICT UNICODE & FONT CLEANLINESS: Never output raw Unicode escape codes (like \\u{00E2} or \\uXXXX) or font artifacts. If reference notes contain corrupted OCR/PDF characters (e.g. 'भच\\u{00E2}ड'), fix them into standard Hindi (e.g. 'भचक्र (Zodiac Belt)'). Always use standard Hindi spelling (e.g. 'घूमने' NOT 'घुमने')."
            )
        else:
            lang_directive = "LANGUAGE DIRECTIVE: Output all questions, options, and explanations in clear English."

        gen_temp = 0.35 if is_hindi else 0.7

        # In pure AI mode, bypass notes context entirely
        if mode_key != "ai" and context and context.strip():
            cleaned_context = clean_math_text(context.strip())[:16000]
            context_block = (
                "===================================================================\n"
                "REFERENCE STUDY MATERIAL / NOTES (GROUNDING SOURCE):\n"
                '"""\n'
                f"{cleaned_context}\n"
                '"""\n'
                "===================================================================\n"
                "STRICT GROUNDING DIRECTIVE:\n"
                f"- You must generate all {count} questions aligned with the REFERENCE STUDY MATERIAL above.\n"
            )
        else:
            context_block = ""

        batch_spec_directive = ""
        if total_chunks > 1:
            batch_cognitive_angles = [
                "Core definitions, fundamental laws, and essential terminology",
                "Operational processes, sequential steps, and cause-and-effect mechanisms",
                "Formulas, quantitative relations, calculations, and units",
                "Comparative analysis, distinguishing features, and identifying FALSE statements",
                "Practical applications, conditions, exceptions, and analytical scenarios",
            ]
            assigned_angle = batch_cognitive_angles[(chunk_index - 1) % len(batch_cognitive_angles)]

            section_hint = ""
            if context and len(context.strip()) > 1000:
                clean_ctx = context.strip()
                total_len = len(clean_ctx)
                slice_len = total_len // total_chunks
                start_pos = (chunk_index - 1) * slice_len
                end_pos = min(total_len, start_pos + slice_len + 800)
                targeted_slice = clean_ctx[start_pos:end_pos]
                section_hint = (
                    f"\nPRIMARY TARGET SECTION FOR BATCH {chunk_index}/{total_chunks}:\n"
                    f'"""\n{targeted_slice}\n"""\n'
                    f"- Prioritize formulating questions from this specific section so batches do not duplicate each other."
                )

            batch_spec_directive = (
                f"\nBATCH SPECIALIZATION [Batch {chunk_index} of {total_chunks}]:\n"
                f"- COGNITIVE FOCUS: {assigned_angle}.\n"
                f"- Do NOT generate questions testing the same introductory lines covered by other batches.\n"
                f"{section_hint}"
            )

        if total_chunks > 1:
            prompt = (
                f"{QUIZ_GENERATION_PROMPT.format(count=count, subject=subject, topic=topic, difficulty=diff_key, difficulty_directive=diff_directive, language_directive=lang_directive, mode_directive=mode_directive, context_block=context_block)}\n"
                f"{batch_spec_directive}"
            )
        else:
            prompt = QUIZ_GENERATION_PROMPT.format(
                count=count,
                subject=subject,
                topic=topic,
                difficulty=diff_key,
                difficulty_directive=diff_directive,
                language_directive=lang_directive,
                mode_directive=mode_directive,
                context_block=context_block,
            )

        session_seed = uuid.uuid4().hex[:8]
        prompt += (
            f"\n\nDYNAMIC VARIATION DIRECTIVE [Session Seed: {session_seed}]:\n"
            f"- Generate a brand new, unique set of questions testing diverse subtopics and angles for '{topic}'.\n"
            f"- Avoid repeating standard introductory questions; craft fresh scenarios, applied problems, and calculations."
        )

        if avoid_questions:
            clean_avoid = "\n".join(f"- {q}" for q in avoid_questions[:10])
            prompt += (
                f"\n\nCRITICAL ANTI-REPETITION CONSTRAINT:\n"
                f"The following questions/concepts were ALREADY asked in recent tests for other students:\n"
                f"{clean_avoid}\n"
                f"You MUST NOT generate questions testing these exact items. Test completely DIFFERENT paragraphs, facts, calculations, or subtopics."
            )

        # Tier 0: FreeLLMAPI Unified Gateway (Disabled due to persistent 429 gateway rate limit)
        if False and settings.FREELLMAPI_URL and settings.FREELLMAPI_KEY:
            try:
                target_model = "gemini-flash" if is_hindi else "qwen3.8-27b"
                data = self._call_freellmapi(
                    prompt,
                    model=target_model,
                    system_message="You are an assessment engine that strictly outputs a JSON object containing a questions array.",
                    temperature=gen_temp,
                )
                generated = _parse_generated(data)
                if len(generated) > 0:
                    logger.info("Chunk %d/%d generated via FreeLLMAPI (%s).", chunk_index, total_chunks, target_model)
                    return generated[:count]
            except Exception as e_free:
                logger.warning("FreeLLMAPI chunk %d/%d failed (%s). Continuing direct fallback...", chunk_index, total_chunks, e_free)

        # Smart Language-Based Routing:
        # Hindi -> Gemini 1st (Flawless NCERT Hindi), Groq 2nd fallback
        # English -> Groq 1st (0.9s ultra-speed), Gemini 2nd fallback
        tier_order = ["gemini", "groq"] if is_hindi else ["groq", "gemini"]

        for provider in tier_order:
            if provider == "groq" and self.groq_pool.total_keys() > 0:
                try:
                    data = self._call_groq(
                        prompt,
                        system_message="You are an assessment engine that strictly outputs a JSON object containing a questions array.",
                        temperature=gen_temp,
                    )
                    generated = _parse_generated(data)
                    if len(generated) > 0:
                        logger.info("Chunk %d/%d generated via Groq (%s).", chunk_index, total_chunks, "Fallback" if is_hindi else "Primary")
                        return generated[:count]
                except Exception as e_groq:
                    logger.warning("Groq chunk %d/%d failed (%s). Continuing fallback...", chunk_index, total_chunks, e_groq)

            elif provider == "gemini" and len(self.gemini_keys) > 0:
                try:
                    data = self._call_gemini(prompt, temperature=gen_temp)
                    generated = _parse_generated(data)
                    if len(generated) > 0:
                        logger.info("Chunk %d/%d generated via Gemini (%s).", chunk_index, total_chunks, "Primary" if is_hindi else "Fallback")
                        return generated[:count]
                except Exception as e_gem:
                    logger.warning("Gemini chunk %d/%d failed (%s). Continuing fallback...", chunk_index, total_chunks, e_gem)

        # Tier 3: Subject-Aware Mock Engine for this chunk (randomized for every student)
        raw_pool = list(MockAIEngine.get_pool(subject, topic, difficulty=diff_key))
        random.shuffle(raw_pool)
        chunk_questions: List[InternalQuestion] = []
        for i in range(count):
            item = raw_pool[i % len(raw_pool)]
            q_cand = InternalQuestion(
                id=f"q_temp_{chunk_index}_{i}_{uuid.uuid4().hex[:4]}",
                question=item["question"],
                options=item["options"],
                correct_option=item["correct_option"],
                explanation=item["explanation"],
                is_mock=True,
            )
            q_cand = shuffle_question_options(q_cand)
            chunk_questions.append(q_cand)
        return chunk_questions

    def _resolve_quiz_language(
        self,
        language: str,
        subject: str,
        topic: str,
        context: Optional[str] = None,
    ) -> str:
        """Resolve 'Auto' into a concrete language upfront so bank, generation, and translation stay consistent."""
        clean = (language or "Auto").strip()
        if clean and clean.lower() != "auto":
            return clean
        sample = f"{subject} {topic} {(context or '')[:2000]}"
        if (
            DEVANAGARI_RE.search(sample)
            or "hindi" in (subject or "").lower()
            or "hindi" in (topic or "").lower()
        ):
            return "Hindi"
        return "English"

    def _translate_quiz_batch(
        self,
        batch: List[InternalQuestion],
        target_language: str,
    ) -> List[InternalQuestion]:
        """Translate a small batch of grounded questions with strict Python integrity verification."""
        payload = [
            {
                "id": q.id,
                "question": q.question,
                "options": q.options,
                "explanation": q.explanation,
            }
            for q in batch
        ]
        language_rules = self._build_tutor_language_rules(target_language)
        prompt = QUIZ_TRANSLATE_PROMPT.format(
            target_language=target_language,
            language_rules=language_rules,
            payload_json=json.dumps(payload, ensure_ascii=False, indent=2),
        )
        tier_order = self._get_tutor_tier_order(target_language)
        last_reason = "no configured LLM provider succeeded"

        for provider in tier_order:
            raw_data = None
            try:
                if provider == "gemini" and len(self.gemini_keys) > 0:
                    raw_data = self._call_gemini(
                        prompt,
                        temperature=0.15,
                        prefer_accuracy=True,
                    )
                elif provider == "groq" and self.groq_pool.total_keys() > 0:
                    raw_data = self._call_groq(
                        prompt,
                        system_message=(
                            "You are a precision exam translator. Output ONLY valid JSON "
                            "matching the requested schema without altering facts, numbers, or option keys."
                        ),
                        temperature=0.15,
                    )
                else:
                    continue
            except Exception as exc:
                last_reason = f"{provider} call failed: {exc}"
                logger.warning("Quiz translation via %s failed: %s", provider, exc)
                continue

            if isinstance(raw_data, list):
                items = raw_data
            elif isinstance(raw_data, dict):
                items = next((v for v in raw_data.values() if isinstance(v, list)), [])
            else:
                items = []

            by_id = {
                str(item.get("id")): item
                for item in items
                if isinstance(item, dict) and item.get("id") is not None
            }

            validated: List[InternalQuestion] = []
            batch_valid = True
            for idx, src in enumerate(batch):
                candidate = by_id.get(src.id)
                if candidate is None and len(items) == len(batch):
                    candidate = items[idx]
                tr_q = _validate_translated_question(src, candidate, target_language)
                if not tr_q:
                    batch_valid = False
                    last_reason = f"{provider} failed translation integrity/script check on {src.id}"
                    logger.warning(
                        "Quiz translation integrity check failed for %s -> %s (%s)",
                        src.id,
                        target_language,
                        provider,
                    )
                    break
                validated.append(tr_q)

            if batch_valid and len(validated) == len(batch):
                return validated

        raise QuizTranslationError(
            f"Could not reliably translate quiz into '{target_language}' ({last_reason})."
        )

    def _translate_quiz_questions(
        self,
        questions_dict: Dict[str, InternalQuestion],
        target_language: str,
    ) -> Dict[str, InternalQuestion]:
        """Translate assembled quiz questions in parallel batches of 5."""
        items = list(questions_dict.values())
        if not items:
            return questions_dict

        batches = [items[i:i + 5] for i in range(0, len(items), 5)]
        translated_by_id: Dict[str, InternalQuestion] = {}

        if len(batches) == 1:
            for tq in self._translate_quiz_batch(batches[0], target_language):
                translated_by_id[tq.id] = tq
        else:
            with concurrent.futures.ThreadPoolExecutor(max_workers=min(4, len(batches))) as executor:
                futures = [
                    executor.submit(self._translate_quiz_batch, b, target_language)
                    for b in batches
                ]
                for f in futures:
                    for tq in f.result(timeout=45.0):
                        translated_by_id[tq.id] = tq

        return {qid: translated_by_id[qid] for qid in questions_dict if qid in translated_by_id}

    # -------------------------------------------------------------
    # Quiz Generation Cascade (Handles 5, 10, 20 to 50 Questions in Parallel & Notes Grounding)
    # -------------------------------------------------------------
    def generate_quiz(
        self,
        subject: str,
        topic: str,
        count: int,
        difficulty: str,
        language: str = "Auto",
        force_fresh: bool = False,
        context: Optional[str] = None,
        is_full_syllabus: bool = False,
        mode: str = "hybrid",
        user_id: Optional[str] = None,
        ai_question_count: Optional[int] = None,
    ) -> InternalQuizSession:
        """
        High-Performance Hybrid Quiz Generator (Question Bank + Parallel AI Fallback + Notes Grounding).
        1. Supports 3 Generation Modes: 'notes' (strict notes), 'hybrid' (notes + AI), and 'ai' (pure AI).
        2. Supports Full Syllabus sharding across all active course units (up to 60 questions) with Question Bank reuse.
        3. Supports ai_question_count to reserve an exact number of fresh AI questions.
        4. Checks PostgreSQL Question Bank first for instant 0-cost retrieval.
        5. Translates grounded questions at low temperature with integrity & script checks.
        """
        try:
            from app.services.db_service import db_service
        except ImportError:
            db_service = None

        mode_clean = (mode or "hybrid").strip().lower()
        target_language = self._resolve_quiz_language(language, subject, topic, context)
        needs_translation = target_language.lower() not in ("english", "hindi")
        gen_language = target_language if not needs_translation else "English"

        requested_ai_count = (
            min(max(int(ai_question_count), 0), count)
            if ai_question_count is not None
            else None
        )
        bank_budget = count if requested_ai_count is None else max(0, count - requested_ai_count)

        # ---------------------------------------------------------
        # Case A: Full Syllabus Sharded Mode (Balanced Bank + Parallel AI)
        # ---------------------------------------------------------
        is_full = is_full_syllabus or (topic or "").strip().lower() in ["all topics", "full syllabus", "all", "entire syllabus"]
        if is_full and db_service:
            all_topics = db_service.get_all_topics_for_subject(subject, user_id=user_id)
            if len(all_topics) >= 1:
                logger.info(
                    "Generating Full Syllabus test across %d topics for '%s' (count=%d, bank_budget=%d, mode=%s, lang=%s).",
                    len(all_topics),
                    subject,
                    count,
                    bank_budget,
                    mode_clean,
                    target_language,
                )
                shuffled_topics = list(all_topics)
                random.shuffle(shuffled_topics)
                num_topics = len(shuffled_topics)

                topic_allocations: List[tuple[str, int]] = []
                if count >= num_topics:
                    base_per_topic = count // num_topics
                    extra = count % num_topics
                    for idx, t_info in enumerate(shuffled_topics):
                        alloc = base_per_topic + (1 if idx < extra else 0)
                        if alloc > 0:
                            topic_allocations.append((t_info["name"], alloc))
                else:
                    for t_info in shuffled_topics[:count]:
                        topic_allocations.append((t_info["name"], 1))

                full_cached: List[InternalQuestion] = []
                full_to_translate: List[InternalQuestion] = []
                seen_in_full: List[InternalQuestion] = []
                remaining_bank = 0 if (force_fresh or context) else bank_budget

                # Step A1: Pull unseen Question Bank items proportionally across topics first
                topic_ai_needs: List[tuple[str, int]] = []
                for t_name, t_alloc in topic_allocations:
                    picked_for_topic = 0
                    if remaining_bank > 0:
                        topic_bank_cap = min(t_alloc, remaining_bank)
                        try:
                            t_bank = db_service.get_bank_questions(
                                subject_name=subject,
                                topic_name=t_name,
                                difficulty=difficulty,
                                limit=topic_bank_cap * 2,
                                user_id=user_id,
                                language=target_language,
                            )
                            for bq in t_bank:
                                if picked_for_topic >= topic_bank_cap:
                                    break
                                if not is_duplicate_question(bq, seen_in_full):
                                    bq.source_topic_name = t_name
                                    full_cached.append(bq)
                                    seen_in_full.append(bq)
                                    picked_for_topic += 1
                                    remaining_bank -= 1
                        except Exception as e_fbank:
                            logger.warning("Full syllabus bank lookup error for '%s': %s", t_name, e_fbank)

                        if needs_translation and picked_for_topic < topic_bank_cap and remaining_bank > 0:
                            need_eng = min(topic_bank_cap - picked_for_topic, remaining_bank)
                            try:
                                eng_bank = db_service.get_bank_questions(
                                    subject_name=subject,
                                    topic_name=t_name,
                                    difficulty=difficulty,
                                    limit=need_eng * 2,
                                    user_id=user_id,
                                    language="English",
                                )
                                for eq in eng_bank:
                                    if picked_for_topic >= topic_bank_cap:
                                        break
                                    if not is_duplicate_question(eq, seen_in_full):
                                        eq.source_topic_name = t_name
                                        full_to_translate.append(eq)
                                        seen_in_full.append(eq)
                                        picked_for_topic += 1
                                        remaining_bank -= 1
                            except Exception as e_febank:
                                logger.warning("Full syllabus English bank lookup error for '%s': %s", t_name, e_febank)

                    t_deficit = max(0, t_alloc - picked_for_topic)
                    if t_deficit > 0:
                        topic_ai_needs.append((t_name, t_deficit))

                # Step A2: Generate remaining per-topic deficits via bounded parallel chunks
                if topic_ai_needs:
                    work_chunks: List[tuple[str, int, int, int]] = []
                    for t_name, t_def in topic_ai_needs:
                        rem_def = t_def
                        chunk_idx = 1
                        total_t_chunks = max(1, (t_def + 9) // 10)
                        while rem_def > 0:
                            c_sz = min(10, rem_def)
                            work_chunks.append((t_name, c_sz, chunk_idx, total_t_chunks))
                            rem_def -= c_sz
                            chunk_idx += 1

                    with concurrent.futures.ThreadPoolExecutor(max_workers=min(3, len(work_chunks))) as executor:
                        future_meta = {}
                        for t_name, c_sz, c_idx, c_tot in work_chunks:
                            t_context = db_service.get_notes_for_topic(subject, t_name, user_id=user_id) if mode_clean != "ai" else None
                            fut = executor.submit(
                                self._generate_chunk,
                                subject=subject,
                                topic=t_name,
                                count=c_sz,
                                difficulty=difficulty,
                                chunk_index=c_idx,
                                total_chunks=c_tot,
                                language=gen_language,
                                context=t_context or (context if mode_clean != "ai" else None),
                                mode=mode_clean,
                            )
                            future_meta[fut] = t_name

                        for fut in concurrent.futures.as_completed(future_meta, timeout=50.0):
                            t_name = future_meta[fut]
                            try:
                                res = fut.result()
                                for q in res or []:
                                    if not is_duplicate_question(q, seen_in_full):
                                        q.source_topic_name = t_name
                                        full_to_translate.append(q)
                                        seen_in_full.append(q)
                            except Exception as e_sharded:
                                logger.exception("Full syllabus sharded worker error for '%s': %r", t_name, e_sharded)

                # Step A3: Top up with Mock pool fallback (tagged with real topics) if AI returned short
                if (len(full_cached) + len(full_to_translate)) < count:
                    for t_info in shuffled_topics:
                        if (len(full_cached) + len(full_to_translate)) >= count:
                            break
                        t_name = t_info["name"]
                        for item in MockAIEngine.get_pool(subject, t_name, difficulty=difficulty):
                            if (len(full_cached) + len(full_to_translate)) >= count:
                                break
                            cand = shuffle_question_options(InternalQuestion(
                                id=f"tmp_{len(full_to_translate) + 1}",
                                question=item["question"],
                                options=item["options"],
                                correct_option=item["correct_option"],
                                explanation=item["explanation"],
                                is_mock=True,
                                source_topic_name=t_name,
                            ))
                            if not is_duplicate_question(cand, seen_in_full):
                                full_to_translate.append(cand)
                                seen_in_full.append(cand)

                # Translate any newly generated/English items once into target_language
                to_translate_map = {
                    f"q_{idx}": q for idx, q in enumerate(full_to_translate[: max(0, count - len(full_cached))], start=1)
                }
                if needs_translation and to_translate_map:
                    to_translate_map = self._translate_quiz_questions(to_translate_map, target_language)

                combined_full: List[InternalQuestion] = [shuffle_question_options(cq) for cq in full_cached]
                combined_full.extend(shuffle_question_options(nq) for nq in to_translate_map.values())
                random.shuffle(combined_full)

                questions_dict: Dict[str, InternalQuestion] = {}
                for idx, q in enumerate(combined_full[:count], start=1):
                    qid = f"q_{idx}"
                    questions_dict[qid] = InternalQuestion(
                        id=qid,
                        question=q.question.strip(),
                        options=q.options,
                        correct_option=q.correct_option,
                        explanation=q.explanation.strip(),
                        is_mock=getattr(q, "is_mock", False),
                        source_question_id=getattr(q, "source_question_id", None),
                        source_topic_name=getattr(q, "source_topic_name", None),
                    )

                if questions_dict:
                    return InternalQuizSession(
                        quiz_session_id=f"quiz_{uuid.uuid4().hex[:10]}",
                        subject=subject,
                        topic="Full Syllabus",
                        difficulty=difficulty,
                        language=target_language,
                        is_full_syllabus=True,
                        questions=questions_dict,
                    )

        # ---------------------------------------------------------
        # Case B: Single Topic / Standard Quiz Mode
        # ---------------------------------------------------------
        cached_target_questions: List[InternalQuestion] = []
        all_questions: List[InternalQuestion] = []

        # Tier 0: Check unseen Question Bank in target_language first (capped by bank_budget when ai_question_count set)
        if not force_fresh and not context and db_service and bank_budget > 0:
            try:
                bank_qs = db_service.get_bank_questions(
                    subject_name=subject,
                    topic_name=topic,
                    difficulty=difficulty,
                    limit=bank_budget * 2,
                    user_id=user_id,
                    language=target_language,
                )
                if bank_qs:
                    sample_size = min(bank_budget, len(bank_qs))
                    sampled = random.sample(bank_qs, sample_size)
                    logger.info(
                        "Sampled %d unseen '%s' questions from %d bank candidates.",
                        sample_size,
                        target_language,
                        len(bank_qs),
                    )
                    cached_target_questions.extend(sampled)
            except Exception as e_bank:
                logger.warning("Question Bank lookup error: %s", e_bank)

        # Tier 0b: For non-English/Hindi deficit, reuse approved English bank questions as translation source
        if needs_translation and len(cached_target_questions) < bank_budget and not force_fresh and not context and db_service:
            try:
                eng_bank_qs = db_service.get_bank_questions(
                    subject_name=subject,
                    topic_name=topic,
                    difficulty=difficulty,
                    limit=(bank_budget - len(cached_target_questions)) * 2,
                    user_id=user_id,
                    language="English",
                )
                if eng_bank_qs:
                    need_src = bank_budget - len(cached_target_questions)
                    sampled_eng = random.sample(eng_bank_qs, min(need_src, len(eng_bank_qs)))
                    logger.info(
                        "Sampled %d English bank questions to translate into '%s'.",
                        len(sampled_eng),
                        target_language,
                    )
                    all_questions.extend(sampled_eng)
            except Exception as e_eng_bank:
                logger.warning("Source English bank lookup error: %s", e_eng_bank)

        needed = count - len(cached_target_questions) - len(all_questions)

        notes_context = context if mode_clean != "ai" else None
        recent_questions: List[str] = []
        if needed > 0:
            if not notes_context and mode_clean != "ai" and db_service:
                try:
                    notes_context = db_service.get_notes_for_topic(subject, topic, user_id=user_id)
                    if notes_context:
                        logger.info("Retrieved %d characters of notes context for '%s' -> '%s'.", len(notes_context), subject, topic)
                except Exception as e_notes:
                    logger.warning("Could not fetch notes from DB: %s", e_notes)

            # Avoid both recently asked DB questions and any questions already picked from bank
            if db_service:
                try:
                    recent_questions = db_service.get_recent_question_texts(subject, topic, limit=12, user_id=user_id)
                except Exception as e_rec:
                    logger.warning("Could not fetch recent questions: %s", e_rec)
            bank_texts = [q.question for q in (cached_target_questions + all_questions) if q.question]
            recent_questions = list(dict.fromkeys(bank_texts + recent_questions))[:15]

        # Tier 1: Generate remaining deficit in parallel batches of 5 with notes grounding
        if needed > 0:
            if needed <= 5:
                generated = self._generate_chunk(
                    subject,
                    topic,
                    needed,
                    difficulty,
                    1,
                    1,
                    language=gen_language,
                    context=notes_context,
                    mode=mode_clean,
                    avoid_questions=recent_questions,
                )
            else:
                chunk_size = 10 if needed >= 20 else 5
                chunks = []
                rem = needed
                while rem > 0:
                    c = min(chunk_size, rem)
                    chunks.append(c)
                    rem -= c

                total_chunks = len(chunks)
                logger.info("Generating %d questions via %d parallel batches (mode: %s, lang: %s).", needed, total_chunks, mode_clean, target_language)

                generated: List[InternalQuestion] = []
                futures_dict = {}
                with concurrent.futures.ThreadPoolExecutor(max_workers=min(5, total_chunks)) as executor:
                    for idx, c_count in enumerate(chunks, start=1):
                        f = executor.submit(
                            self._generate_chunk,
                            subject=subject,
                            topic=topic,
                            count=c_count,
                            difficulty=difficulty,
                            chunk_index=idx,
                            total_chunks=total_chunks,
                            language=gen_language,
                            context=notes_context,
                            mode=mode_clean,
                            avoid_questions=recent_questions,
                        )
                        futures_dict[f] = idx

                    try:
                        for f in concurrent.futures.as_completed(futures_dict, timeout=45.0):
                            idx = futures_dict[f]
                            try:
                                res = f.result()
                                if res:
                                    generated.extend(res)
                            except Exception as e:
                                logger.exception("Parallel batch %d execution error: %r", idx, e)
                    except TimeoutError as te:
                        logger.warning("Parallel batch execution reached timeout (%r). Using generated questions + offline safety net.", te)
                    except Exception as e_all:
                        logger.exception("Parallel batch collector error: %r", e_all)

            # Deduplicate by multi-factor similarity and answer collision against existing questions
            for q in generated:
                if not is_duplicate_question(q, all_questions):
                    all_questions.append(q)

        # Assemble newly sourced/generated questions (leaving cached_target_questions already in target_language)
        to_translate_dict: Dict[str, InternalQuestion] = {}
        remaining_slots = max(0, count - len(cached_target_questions))
        for idx, q in enumerate(all_questions[:remaining_slots], start=1):
            qid = f"q_{idx}"
            sq = shuffle_question_options(q)
            to_translate_dict[qid] = InternalQuestion(
                id=qid,
                question=sq.question.strip(),
                options=sq.options,
                correct_option=sq.correct_option,
                explanation=sq.explanation.strip(),
                is_mock=getattr(sq, "is_mock", False),
                source_question_id=getattr(sq, "source_question_id", None),
            )

        # If pool had fewer questions than count, fill remainder safely in micro-batches
        deficit_attempts = 0
        while (len(cached_target_questions) + len(to_translate_dict)) < count and deficit_attempts < 3:
            deficit_attempts += 1
            micro_deficit = min(8, count - len(cached_target_questions) - len(to_translate_dict))
            is_hindi_lang = gen_language.strip().lower() == "hindi" or bool(re.search(r'[\u0900-\u097F]', f"{subject} {topic}"))
            fill_lang_directive = (
                "CRITICAL HINDI LANGUAGE GUIDELINES (NCERT / CBSE STANDARD):\n"
                "- Generate ALL questions, options, and explanations strictly in fluent NCERT standard Hindi with parenthetical English terms."
            ) if is_hindi_lang else "LANGUAGE DIRECTIVE: Output all questions, options, and explanations in clear English."

            fill_tier = ["gemini", "groq"] if is_hindi_lang else ["groq", "gemini"]
            fill_prompt = QUIZ_GENERATION_PROMPT.format(
                count=micro_deficit,
                subject=subject,
                topic=topic,
                difficulty=difficulty,
                difficulty_directive=DIFFICULTY_DIRECTIVES.get(difficulty, DIFFICULTY_DIRECTIVES["Medium"]),
                language_directive=fill_lang_directive,
                mode_directive=MODE_DIRECTIVES.get(mode_clean, MODE_DIRECTIVES["hybrid"]),
                context_block=f"REFERENCE NOTES:\n{notes_context[:8000]}" if notes_context else "",
            )
            fill_prompt += f"\nDEFICIT FILL ATTEMPT {deficit_attempts}: Generate brand new distinct questions testing unique aspects."

            # Tier 0: FreeLLMAPI Unified Gateway (Disabled due to persistent 429 gateway rate limit)
            if False and settings.FREELLMAPI_URL and settings.FREELLMAPI_KEY and (len(cached_target_questions) + len(to_translate_dict)) < count:
                try:
                    target_model = "gemini-flash" if is_hindi_lang else "qwen3.8-27b"
                    data = self._call_freellmapi(fill_prompt, model=target_model)
                    if data:
                        extra_qs = _parse_generated(data)
                        for eq in extra_qs:
                            if (len(cached_target_questions) + len(to_translate_dict)) >= count:
                                break
                            if not is_duplicate_question(eq, list(to_translate_dict.values())):
                                qid = f"q_{len(to_translate_dict) + 1}"
                                sq = shuffle_question_options(eq)
                                to_translate_dict[qid] = InternalQuestion(
                                    id=qid,
                                    question=sq.question.strip(),
                                    options=sq.options,
                                    correct_option=sq.correct_option,
                                    explanation=sq.explanation.strip(),
                                    is_mock=False,
                                )
                except Exception as e_fill_free:
                    logger.warning("FreeLLMAPI deficit fill failed (%s). Continuing direct fallback...", e_fill_free)

            for fill_prov in fill_tier:
                if (len(cached_target_questions) + len(to_translate_dict)) >= count:
                    break
                try:
                    data = None
                    if fill_prov == "gemini" and len(self.gemini_keys) > 0:
                        data = self._call_gemini(fill_prompt)
                    elif fill_prov == "groq" and self.groq_pool.total_keys() > 0:
                        data = self._call_groq(fill_prompt)

                    if data:
                        extra_qs = _parse_generated(data)
                        for eq in extra_qs:
                            if (len(cached_target_questions) + len(to_translate_dict)) >= count:
                                break
                            if not is_duplicate_question(eq, list(to_translate_dict.values())):
                                qid = f"q_{len(to_translate_dict) + 1}"
                                sq = shuffle_question_options(eq)
                                to_translate_dict[qid] = InternalQuestion(
                                    id=qid,
                                    question=sq.question.strip(),
                                    options=sq.options,
                                    correct_option=sq.correct_option,
                                    explanation=sq.explanation.strip(),
                                    is_mock=False,
                                )
                except Exception as e_fill:
                    logger.warning("Failed to AI-fill question deficit via %s: %s", fill_prov, e_fill)

        # If still short, fallback safely with is_mock=True, expanding pool to guarantee requested count
        if (len(cached_target_questions) + len(to_translate_dict)) < count:
            pool = list(MockAIEngine.get_pool(subject, topic, difficulty=difficulty))
            variant_seed = 1
            while (len(cached_target_questions) + len(to_translate_dict)) < count and pool:
                for item in pool:
                    if (len(cached_target_questions) + len(to_translate_dict)) >= count:
                        break
                    candidate_id = f"q_{len(to_translate_dict) + 1}"
                    candidate = InternalQuestion(
                        id=candidate_id,
                        question=f"{item['question']}",
                        options=item["options"],
                        correct_option=item["correct_option"],
                        explanation=item["explanation"],
                        is_mock=True,
                    )
                    candidate = shuffle_question_options(candidate)
                    if not is_duplicate_question(candidate, list(to_translate_dict.values())):
                        to_translate_dict[candidate.id] = candidate
                variant_seed += 1
                if variant_seed > 15:
                    break

        if needs_translation and to_translate_dict:
            to_translate_dict = self._translate_quiz_questions(to_translate_dict, target_language)

        # Combine cached target-language bank hits + newly translated/generated questions and shuffle
        combined_list: List[InternalQuestion] = []
        for cq in cached_target_questions:
            combined_list.append(shuffle_question_options(cq))
        combined_list.extend(to_translate_dict.values())
        random.shuffle(combined_list)

        questions_dict: Dict[str, InternalQuestion] = {}
        for idx, q in enumerate(combined_list[:count], start=1):
            qid = f"q_{idx}"
            questions_dict[qid] = InternalQuestion(
                id=qid,
                question=q.question.strip(),
                options=q.options,
                correct_option=q.correct_option,
                explanation=q.explanation.strip(),
                is_mock=getattr(q, "is_mock", False),
                source_question_id=getattr(q, "source_question_id", None),
                source_topic_name=getattr(q, "source_topic_name", None) or topic,
            )

        logger.info(
            "Successfully delivered %d questions for '%s' -> '%s' (lang: %s, cached: %d).",
            len(questions_dict),
            subject,
            topic,
            target_language,
            len(cached_target_questions),
        )

        return InternalQuizSession(
            quiz_session_id=f"quiz_{uuid.uuid4().hex[:10]}",
            subject=subject,
            topic=topic,
            difficulty=difficulty,
            language=target_language,
            questions=questions_dict,
        )

    # -------------------------------------------------------------
    # Multilingual AI Tutor & Translator Cascade
    # -------------------------------------------------------------
    _LATIN_FAST_LANGUAGES = {
        "english",
        "spanish",
        "french",
        "german",
        "portuguese",
        "italian",
    }

    _NON_LATIN_SCRIPT_RE = re.compile(
        r"[\u0900-\u0DFF\u0600-\u06FF\u0400-\u04FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]"
    )

    _SUPPORTED_TUTOR_LANGUAGES = [
        TutorLanguageItem(code="Auto", label="Auto (Match Question)", native_name="Auto", script_group="auto"),
        TutorLanguageItem(code="English", label="English", native_name="English", script_group="latin"),
        TutorLanguageItem(code="Hindi", label="Hindi", native_name="हिंदी", script_group="indic"),
        TutorLanguageItem(code="Hinglish", label="Hinglish", native_name="Hinglish", script_group="latin"),
        TutorLanguageItem(code="Marathi", label="Marathi", native_name="मराठी", script_group="indic"),
        TutorLanguageItem(code="Bengali", label="Bengali", native_name="বাংলা", script_group="indic"),
        TutorLanguageItem(code="Tamil", label="Tamil", native_name="தமிழ்", script_group="indic"),
        TutorLanguageItem(code="Telugu", label="Telugu", native_name="తెలుగు", script_group="indic"),
        TutorLanguageItem(code="Gujarati", label="Gujarati", native_name="ગુજરાતી", script_group="indic"),
        TutorLanguageItem(code="Kannada", label="Kannada", native_name="ಕನ್ನಡ", script_group="indic"),
        TutorLanguageItem(code="Malayalam", label="Malayalam", native_name="മലയാളം", script_group="indic"),
        TutorLanguageItem(code="Punjabi", label="Punjabi", native_name="ਪੰਜਾਬੀ", script_group="indic"),
        TutorLanguageItem(code="Odia", label="Odia", native_name="ଓଡ଼ିଆ", script_group="indic"),
        TutorLanguageItem(code="Assamese", label="Assamese", native_name="অসমীয়া", script_group="indic"),
        TutorLanguageItem(code="Urdu", label="Urdu", native_name="اردو", script_group="other"),
        TutorLanguageItem(code="Sanskrit", label="Sanskrit", native_name="संस्कृतम्", script_group="indic"),
        TutorLanguageItem(code="Nepali", label="Nepali", native_name="नेपाली", script_group="indic"),
        TutorLanguageItem(code="Spanish", label="Spanish", native_name="Español", script_group="latin"),
        TutorLanguageItem(code="French", label="French", native_name="Français", script_group="latin"),
        TutorLanguageItem(code="German", label="German", native_name="Deutsch", script_group="latin"),
        TutorLanguageItem(code="Portuguese", label="Portuguese", native_name="Português", script_group="latin"),
        TutorLanguageItem(code="Italian", label="Italian", native_name="Italiano", script_group="latin"),
        TutorLanguageItem(code="Arabic", label="Arabic", native_name="العربية", script_group="other"),
    ]

    def get_supported_tutor_languages(self) -> List[TutorLanguageItem]:
        """Return curated languages for AI Tutor UI selectors (custom languages also supported)."""
        return list(self._SUPPORTED_TUTOR_LANGUAGES)

    def _get_tutor_tier_order(self, language: str, sample_text: str = "") -> List[str]:
        """Route English/Latin-European to Groq first for speed, and Indic/non-Latin/Hinglish to Gemini first for script accuracy."""
        lang_clean = (language or "Auto").strip().lower()
        if lang_clean == "auto":
            has_non_latin = bool(self._NON_LATIN_SCRIPT_RE.search(sample_text or ""))
            return ["gemini", "groq"] if has_non_latin else ["groq", "gemini"]
        if lang_clean in self._LATIN_FAST_LANGUAGES:
            return ["groq", "gemini"]
        return ["gemini", "groq"]

    @staticmethod
    def _build_tutor_language_rules(target_language: str, sample_text: str = "") -> str:
        lang_clean = (target_language or "Auto").strip().lower()
        if lang_clean == "auto":
            if DEVANAGARI_RE.search(sample_text or ""):
                lang_clean = "hindi"
                target_language = "Hindi"
            else:
                lang_clean = "english"
                target_language = "English"

        if lang_clean == "hindi":
            return (
                "CRITICAL LANGUAGE DIRECTIVE: You MUST write strictly in warm, friendly, natural HINDI (हिंदी / Devanagari script).\n"
                "- Keep technical English/scientific terms in parentheses where helpful (e.g. 'अपवर्तन (Refraction)').\n"
                "- Preserve all mathematical formulas and $...$ LaTeX delimiters intact."
            )
        if lang_clean == "hinglish":
            return (
                "CRITICAL LANGUAGE DIRECTIVE: You MUST write in natural, conversational HINGLISH "
                "(everyday Hindi written in Roman/English script mixed naturally with clear English technical terms, e.g. 'Dekho, yahan formula galat apply hua hai...').\n"
                "- Do NOT use Devanagari script; write Hindi words clearly in Roman script.\n"
                "- Preserve all mathematical formulas and $...$ LaTeX delimiters intact."
            )
        if lang_clean == "english":
            return (
                "LANGUAGE DIRECTIVE: Write in plain, warm, encouraging English without textbook jargon.\n"
                "- Preserve all mathematical formulas and $...$ LaTeX delimiters intact."
            )
        return (
            f"CRITICAL LANGUAGE DIRECTIVE: You MUST write ALL response fields strictly in natural, fluent {target_language} (using its standard native script).\n"
            "- Keep key technical/domain terms clear (optionally keeping the original English term in parentheses).\n"
            "- Preserve all mathematical formulas and $...$ LaTeX delimiters intact."
        )

    @staticmethod
    def _extract_dict_with_keys(raw_data: Any, required_keys: List[str]) -> Optional[Dict[str, str]]:
        """Extract a flat string dict containing all required_keys, handling wrapped dicts or single-item lists."""
        if isinstance(raw_data, list) and len(raw_data) == 1 and isinstance(raw_data[0], dict):
            raw_data = raw_data[0]
        if not isinstance(raw_data, dict):
            return None

        def _ci_match(d: Dict[str, Any]) -> Optional[Dict[str, str]]:
            lowered = {str(ck).strip().lower(): cv for ck, cv in d.items()}
            resolved: Dict[str, str] = {}
            for k in required_keys:
                val = d.get(k)
                if val is None:
                    val = lowered.get(k.lower())
                if not isinstance(val, str) or not val.strip():
                    return None
                resolved[k] = clean_math_text(val.strip())
            return resolved

        direct = _ci_match(raw_data)
        if direct:
            return direct

        for val in raw_data.values():
            if isinstance(val, dict):
                nested = _ci_match(val)
                if nested:
                    return nested
        return None

    def _run_tutor_json_cascade(
        self,
        prompt: str,
        required_keys: List[str],
        tier_order: List[str],
        action_label: str,
        temperature: float = 0.5,
    ) -> Optional[Dict[str, str]]:
        """Shared Groq/Gemini JSON cascade for AI Tutor explain & translate calls."""
        for provider in tier_order:
            if provider == "groq" and self.groq_pool.total_keys() > 0:
                try:
                    data = self._call_groq(prompt, temperature=temperature)
                    extracted = self._extract_dict_with_keys(data, required_keys)
                    if extracted:
                        logger.info("%s generated via Groq.", action_label)
                        return extracted
                except Exception as e_groq:
                    logger.warning("Groq %s failed (%s). Continuing fallback...", action_label, e_groq)

            elif provider == "gemini" and len(self.gemini_keys) > 0:
                try:
                    data = self._call_gemini(prompt, temperature=temperature)
                    extracted = self._extract_dict_with_keys(data, required_keys)
                    if extracted:
                        logger.info("%s generated via Gemini.", action_label)
                        return extracted
                except Exception as e_gem:
                    logger.warning("Gemini %s failed (%s). Continuing fallback...", action_label, e_gem)

        return None

    def explain_mistake(
        self,
        question: str,
        selected_option: Optional[str],
        correct_option: str,
        explanation: str,
        language: str = "Auto",
    ) -> Dict[str, str]:
        sample_text = f"{question} {explanation}"
        lang_directive = self._build_tutor_language_rules(language, sample_text=sample_text)
        tier_order = self._get_tutor_tier_order(language, sample_text=sample_text)

        prompt = TUTOR_EXPLAIN_PROMPT.format(
            question=question,
            selected_option=selected_option or "None",
            correct_option=correct_option,
            explanation=explanation,
            language_directive=lang_directive,
        )

        required_keys = ["simplified_explanation", "memory_tip", "real_world_example"]
        result = self._run_tutor_json_cascade(
            prompt=prompt,
            required_keys=required_keys,
            tier_order=tier_order,
            action_label=f"AI Tutor explanation ({language})",
            temperature=0.6,
        )
        if result:
            return result

        return MockAIEngine.explain_mistake(
            question, selected_option, correct_option, explanation, language=language
        )

    def translate_tutor_content(
        self,
        target_language: str,
        fields: Dict[str, str],
    ) -> Dict[str, str]:
        """Translate structured AI Tutor fields (and/or question text) into any target language."""
        clean_payload = {
            k: v.strip()
            for k, v in fields.items()
            if isinstance(v, str) and v.strip()
        }
        if not clean_payload:
            return {}

        language_rules = self._build_tutor_language_rules(target_language)
        tier_order = self._get_tutor_tier_order(target_language)

        prompt = TUTOR_TRANSLATE_PROMPT.format(
            target_language=target_language,
            language_rules=language_rules,
            payload_json=json.dumps(clean_payload, ensure_ascii=False, indent=2),
        )

        required_keys = list(clean_payload.keys())
        result = self._run_tutor_json_cascade(
            prompt=prompt,
            required_keys=required_keys,
            tier_order=tier_order,
            action_label=f"AI Tutor translation -> {target_language}",
            temperature=0.2,
        )
        if result:
            return result

        return MockAIEngine.translate_tutor_content(target_language, clean_payload)

    def translate_curriculum_items(
        self,
        items: List[Dict[str, str]],
        target_language: str,
    ) -> Dict[str, Dict[str, str]]:
        """
        Translate subject/topic names and summaries in compact JSON batches.
        Preserves keys, verifies target script when known, and returns {} on error for fail-safe fallback.
        """
        if not items:
            return {}

        lang_clean = (target_language or "Auto").strip()
        if lang_clean.lower() in ("auto", "english"):
            return {}

        has_llm = len(self.gemini_keys) > 0 or self.groq_pool.total_keys() > 0
        if not has_llm:
            return {}

        language_rules = self._build_tutor_language_rules(lang_clean)
        tier_order = self._get_tutor_tier_order(lang_clean)
        translated: Dict[str, Dict[str, str]] = {}

        batch_size = 30
        for start in range(0, len(items), batch_size):
            batch = [
                {
                    "key": str(it["key"]),
                    "name": sanitize_prompt_input(str(it.get("name") or ""), max_len=250),
                    "summary": sanitize_prompt_input(str(it.get("summary") or ""), max_len=400),
                }
                for it in items[start : start + batch_size]
                if it.get("key") and it.get("name")
            ]
            if not batch:
                continue

            prompt = (
                f"You are translating course subject/topic titles and brief summaries into {lang_clean}.\n"
                f"{language_rules}\n"
                "- Preserve the exact 'key' values unchanged.\n"
                "- Keep translations concise, natural, and accurate without adding unrelated topics.\n"
                "- If 'summary' is empty, keep 'summary' empty.\n"
                "- Output ONLY valid JSON in this exact format: "
                '{"items": [{"key": "...", "name": "...", "summary": "..."}]}\n\n'
                f"INPUT JSON:\n{json.dumps(batch, ensure_ascii=False)}"
            )

            for provider in tier_order:
                raw_data = None
                try:
                    if provider == "gemini" and len(self.gemini_keys) > 0:
                        raw_data = self._call_gemini(prompt, temperature=0.15, prefer_accuracy=True)
                    elif provider == "groq" and self.groq_pool.total_keys() > 0:
                        raw_data = self._call_groq(
                            prompt,
                            system_message="Translate curriculum titles accurately and output ONLY valid JSON.",
                            temperature=0.15,
                        )
                    else:
                        continue
                except Exception as exc:
                    logger.warning("Curriculum translation via %s failed: %s", provider, exc)
                    continue

                if isinstance(raw_data, list):
                    raw_items = raw_data
                elif isinstance(raw_data, dict):
                    raw_items = raw_data.get("items") if isinstance(raw_data.get("items"), list) else next(
                        (v for v in raw_data.values() if isinstance(v, list)), []
                    )
                else:
                    raw_items = []

                parsed_batch: Dict[str, Dict[str, str]] = {}
                for row in raw_items:
                    if not isinstance(row, dict):
                        continue
                    key = str(row.get("key") or "").strip()
                    t_name = str(row.get("name") or "").strip()
                    t_summary = str(row.get("summary") or "").strip()
                    if not key or not t_name:
                        continue
                    if not _matches_target_script(t_name, lang_clean):
                        continue
                    parsed_batch[key] = {
                        "name": t_name[:250],
                        "summary": t_summary,
                    }

                if parsed_batch:
                    translated.update(parsed_batch)
                    break

        return translated

    def generate_podcast_script(
        self,
        subject: str,
        topic: Optional[str],
        notes_text: str,
        language: str = "Hinglish",
        focus_prompt: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Generate a crisp 2-host educational study podcast script (Riya & Kabir)
        from sampled notes text, using the shared Groq/Gemini pool with offline fallback.
        """
        safe_subject = sanitize_prompt_input(subject or "Study Notes", max_len=120)
        safe_topic = sanitize_prompt_input(topic or "", max_len=150)
        safe_notes = sanitize_prompt_input(notes_text or "", max_len=24000)
        safe_focus = sanitize_prompt_input(focus_prompt or "", max_len=200)
        lang_clean = (language or "Hinglish").strip() or "Hinglish"
        lang_rules = self._build_tutor_language_rules(lang_clean, sample_text=safe_notes)
        tier_order = self._get_tutor_tier_order(lang_clean, sample_text=safe_notes)

        focus_line = f"Focus especially on: {safe_focus}\n" if safe_focus else ""
        topic_label = safe_topic or safe_subject

        # Stage 1: Full-Document Map-Reduce scan extracting keywords, main parts & Feynman study cards
        analysis = self._analyze_notes_for_podcast(
            subject=safe_subject,
            topic_label=topic_label,
            notes_text=safe_notes,
            lang_clean=lang_clean,
            tier_order=tier_order,
        )
        keywords_block = "\n".join(f"- {k}" for k in analysis.get("keywords", []))
        sections_block = "\n".join(f"{i+1}. {s}" for i, s in enumerate(analysis.get("main_sections", [])))
        cards = analysis.get("study_cards") or []
        cards_block = "\n".join(
            f"- {c['heading']}: Analogy={c.get('analogy','')} | Meaning={c.get('simple_explanation','')} | Example={c.get('example','')} | Tip={c.get('exam_tip','')}"
            for c in cards[:5]
            if isinstance(c, dict)
        )
        core_summary = analysis.get("core_summary") or ""

        # Stage 2: Feynman-style 2-host audio explanation (analogy -> simple meaning -> example -> rapid recall)
        prompt = (
            "You are an expert teacher and engaging educational audio podcast writer.\n"
            f"Using the FULL-DOCUMENT FEYNMAN BLUEPRINT below, write a super clear, intuitive 2-host audio lesson between "
            f"'Riya' (warm mentor teacher) and 'Kabir' (curious student asking 'why?' and 'give me a daily-life example!').\n\n"
            f"Subject: {safe_subject}\n"
            f"Topic / Document: {topic_label}\n"
            f"{focus_line}"
            f"Language Rules:\n{lang_rules}\n\n"
            f"CORE SUMMARY:\n{core_summary}\n\n"
            f"MAIN PARTS TO EXPLAIN IN ORDER:\n{sections_block}\n\n"
            f"FEYNMAN TEACHING CARDS (Analogy + Meaning + Example + Trap):\n{cards_block}\n\n"
            f"MUST-EXPLAIN KEYWORDS:\n{keywords_block}\n\n"
            "Teaching Formula Constraints:\n"
            "- Write 12 to 18 natural spoken turns alternating Riya and Kabir.\n"
            "- NEVER read the PDF linearly or repeat textbook jargon un-explained.\n"
            "- For each main part, follow the Feynman rule: start with a relatable real-life analogy, then explain the concept & keywords in plain language, then share 1 concrete mini-example.\n"
            "- End the final 2 turns with a quick 20-second 'Rapid Recall Check' (Riya asks Kabir 2 quick conceptual memory checks and confirms the answers).\n"
            "- DO NOT talk about taking quizzes, MCQs, or test timers — stay 100% focused on teaching the PDF concepts.\n"
            "- Keep each line clean plain text (no markdown, no asterisks, no LaTeX backslashes) so neural TTS speaks naturally.\n"
            "- Include 3 to 5 crisp takeaways summarized from the blueprint.\n\n"
            "Output ONLY valid JSON in this exact structure:\n"
            "{\n"
            '  "title": "Clear episode title about the PDF topic",\n'
            '  "summary": "2-sentence overview synthesizing the main parts of this PDF",\n'
            '  "key_takeaways": ["Takeaway 1", "Takeaway 2", "Takeaway 3"],\n'
            '  "dialogue": [\n'
            '    {"speaker": "Riya", "text": "..."},\n'
            '    {"speaker": "Kabir", "text": "..."}\n'
            "  ]\n"
            "}\n\n"
            f"GROUNDED NOTES CONTEXT:\n{safe_notes[:6000]}"
        )

        for provider in tier_order:
            raw_data = None
            try:
                if provider == "groq" and self.groq_pool.total_keys() > 0:
                    raw_data = self._call_groq(
                        prompt,
                        system_message="Return ONLY valid JSON for an educational podcast script.",
                        temperature=0.5,
                        unwrap_list=False,
                    )
                elif provider == "gemini" and len(self.gemini_keys) > 0:
                    raw_data = self._call_gemini(prompt, temperature=0.5, unwrap_list=False)
                else:
                    continue
            except Exception as exc:
                logger.warning("Podcast script via %s failed: %s", provider, exc)
                continue

            parsed = self._normalize_podcast_payload(
                raw_data,
                safe_subject,
                topic_label,
                default_keywords=analysis.get("keywords"),
                default_sections=analysis.get("main_sections"),
                default_study_cards=cards,
            )
            if parsed:
                return parsed

        return self._fallback_podcast_script(
            safe_subject,
            topic_label,
            safe_notes,
            lang_clean,
            analysis=analysis,
        )

    @staticmethod
    def _split_note_windows(notes_text: str, window_chars: int = 5800, max_windows: int = 4) -> List[str]:
        """Split a long PDF transcript into evenly spaced reading windows so Map-Reduce covers the whole file."""
        clean = (notes_text or "").strip()
        if not clean:
            return []
        if len(clean) <= window_chars:
            return [clean]
        windows: List[str] = []
        total_len = len(clean)
        count = min(max_windows, max(2, (total_len + window_chars - 1) // window_chars))
        stride = max(1, (total_len - window_chars) // max(1, count - 1))
        for i in range(count):
            start = min(max(0, total_len - window_chars), i * stride)
            part = clean[start : start + window_chars].strip()
            if part and (not windows or part != windows[-1]):
                windows.append(part)
        return windows

    def _call_llm_json_fast(self, prompt: str, system_message: str, tier_order: List[str]) -> Optional[Dict[str, Any]]:
        for provider in tier_order:
            try:
                if provider == "groq" and self.groq_pool.total_keys() > 0:
                    raw = self._call_groq(prompt, system_message=system_message, temperature=0.25, unwrap_list=False)
                elif provider == "gemini" and len(self.gemini_keys) > 0:
                    raw = self._call_gemini(prompt, temperature=0.25, unwrap_list=False)
                else:
                    continue
                if isinstance(raw, dict):
                    return raw
            except Exception as exc:
                logger.warning("Podcast PDF analysis via %s skipped: %s", provider, exc)
                continue
        return None

    @staticmethod
    def _sanitize_study_cards(raw_cards: Any) -> List[Dict[str, str]]:
        cards: List[Dict[str, str]] = []
        if not isinstance(raw_cards, list):
            return cards
        for item in raw_cards[:5]:
            if not isinstance(item, dict):
                continue
            heading = clean_math_text(str(item.get("heading") or "").strip())[:120]
            simple = clean_math_text(str(item.get("simple_explanation") or item.get("explanation") or "").strip())[:420]
            if not simple:
                continue
            analogy = clean_math_text(str(item.get("analogy") or "").strip())[:240]
            example = clean_math_text(str(item.get("example") or "").strip())[:240]
            tip = clean_math_text(str(item.get("exam_tip") or item.get("tip") or "").strip())[:200]
            cards.append({
                "heading": heading or f"Concept {len(cards) + 1}",
                "analogy": analogy,
                "simple_explanation": simple,
                "example": example,
                "exam_tip": tip,
            })
        return cards

    def _analyze_notes_for_podcast(
        self,
        subject: str,
        topic_label: str,
        notes_text: str,
        lang_clean: str,
        tier_order: List[str],
    ) -> Dict[str, Any]:
        """Stage 1: Full-document Map-Reduce analyzer extracting keywords, main parts, and Feynman study cards."""
        heuristic = self._heuristic_analyze_notes(subject, topic_label, notes_text)
        # Combine beginning, middle, and ending windows into 1 single compact Stage-1 call (prevents multi-call 429s)
        windows = self._split_note_windows(notes_text, window_chars=2600, max_windows=4)
        if not windows:
            return heuristic

        if len(windows) > 1:
            mapped_notes = "\n\n".join(
                f"[Part {idx}/{len(windows)}]\n{win}" for idx, win in enumerate(windows, start=1)
            )
        else:
            mapped_notes = windows[0]

        reduce_prompt = (
            "Analyze the complete educational study notes below BEFORE creating a student-friendly lesson.\n"
            "Build a Feynman-style teaching blueprint so any beginner easily understands:\n"
            "1) core_summary: 2 crisp sentences summarizing what the entire PDF teaches.\n"
            "2) main_sections: 3 to 5 major themes covering the full document.\n"
            "3) keywords: 5 to 8 critical keywords/formulas with brief plain meanings.\n"
            "4) study_cards: 3 to 4 structured cards, each containing:\n"
            '   - "heading": Clear concept title\n'
            '   - "analogy": Everyday real-life comparison\n'
            '   - "simple_explanation": Plain-English explanation without heavy jargon\n'
            '   - "example": Concrete mini-example\n'
            '   - "exam_tip": Common mistake to avoid or memory trick\n\n'
            f"Subject: {subject} | Document: {topic_label} | Teaching language: {lang_clean}\n"
            "Return ONLY valid JSON:\n"
            "{\n"
            '  "core_summary": "...",\n'
            '  "main_sections": ["Part 1: ...", "Part 2: ..."],\n'
            '  "keywords": ["Term: short meaning", "..."],\n'
            '  "study_cards": [{"heading": "...", "analogy": "...", "simple_explanation": "...", "example": "...", "exam_tip": "..."}]\n'
            "}\n\n"
            f"NOTES:\n{mapped_notes[:6500]}"
        )
        raw = self._call_llm_json_fast(reduce_prompt, "Return ONLY valid JSON analyzing the study document.", tier_order)
        if raw:
            kws = [clean_math_text(str(x).strip())[:100] for x in (raw.get("keywords") or [])[:8] if str(x).strip()]
            secs = [clean_math_text(str(x).strip())[:180] for x in (raw.get("main_sections") or [])[:5] if str(x).strip()]
            csum = clean_math_text(str(raw.get("core_summary") or "").strip())[:450]
            scards = self._sanitize_study_cards(raw.get("study_cards"))
            if kws or secs or scards:
                return {
                    "core_summary": csum or heuristic["core_summary"],
                    "keywords": kws or heuristic["keywords"],
                    "main_sections": secs or heuristic["main_sections"],
                    "study_cards": scards or heuristic["study_cards"],
                }
        return heuristic

    @staticmethod
    def _heuristic_analyze_notes(subject: str, topic_label: str, notes_text: str) -> Dict[str, Any]:
        """Deterministic offline analyzer extracting keywords, main parts, and study cards from raw notes."""
        import re as _re
        from collections import Counter

        stop = {
            "about", "after", "again", "against", "between", "could", "during", "every",
            "first", "found", "great", "important", "large", "other", "should", "since",
            "small", "still", "study", "notes", "chapter", "which", "where", "while",
            "these", "those", "their", "there", "through", "under", "using", "would",
            "because", "before", "being", "below", "means", "called", "known", "system",
            "basic", "concept", "concepts", "explain", "explains", "example",
        }
        cleaned_text = _re.sub(r"\[Page\s+\d+\]", " ", notes_text or "")
        tokens = _re.findall(r"\b[A-Za-z][A-Za-z0-9_-]{3,24}\b", cleaned_text)
        counts = Counter(t for t in tokens if t.lower() not in stop)
        keywords = [w for w, _ in counts.most_common(7)]
        if not keywords:
            keywords = [topic_label, subject]

        sentences = [
            s.strip()
            for s in _re.split(r"(?<=[.!?।])\s+|\n+", cleaned_text)
            if len(s.strip()) >= 22
        ]
        main_sections: List[str] = []
        study_cards: List[Dict[str, str]] = []
        labels = ["Core Foundation", "Key Mechanism & Rules", "Practical Applications", "Key Takeaways"]
        if sentences:
            step = max(1, len(sentences) // 3)
            for idx, start in enumerate(range(0, len(sentences), step)):
                if idx >= 3:
                    break
                snippet = sentences[start][:180].rstrip(".")
                main_sections.append(f"{labels[idx]}: {snippet}.")
                study_cards.append({
                    "heading": labels[idx],
                    "analogy": f"Think of {keywords[min(idx, len(keywords)-1)]} as a building block connecting cause and effect in {topic_label}.",
                    "simple_explanation": f"{snippet}.",
                    "example": sentences[min(start + 1, len(sentences) - 1)][:160] if len(sentences) > 1 else "",
                    "exam_tip": f"Remember how {keywords[0]} relates to {topic_label}.",
                })
        if not main_sections:
            main_sections = [
                f"Core Foundation: Foundational principles of {topic_label}",
                f"Key Ideas: How core concepts connect in {subject}",
            ]
            study_cards = [{
                "heading": f"Core Concept — {topic_label}",
                "analogy": "",
                "simple_explanation": f"Focuses on foundational principles of {topic_label} in {subject}.",
                "example": "",
                "exam_tip": "Review key definitions before practicing.",
            }]

        core_summary = (
            f"Analyzes {topic_label} ({subject}) across {len(main_sections)} main parts focusing on "
            f"key concepts: {', '.join(keywords[:5])}."
        )
        return {
            "core_summary": core_summary,
            "keywords": keywords,
            "main_sections": main_sections,
            "study_cards": study_cards,
        }

    @staticmethod
    def _normalize_podcast_payload(
        raw_data: Any,
        subject: str,
        topic_label: str,
        default_keywords: Optional[List[str]] = None,
        default_sections: Optional[List[str]] = None,
        default_study_cards: Optional[List[Dict[str, str]]] = None,
    ) -> Optional[Dict[str, Any]]:
        """Validate and sanitize LLM JSON output into the canonical podcast script schema."""
        if not isinstance(raw_data, dict):
            return None
        raw_dialogue = raw_data.get("dialogue")
        if not isinstance(raw_dialogue, list) or not raw_dialogue:
            return None

        dialogue: List[Dict[str, str]] = []
        for idx, item in enumerate(raw_dialogue[:20]):
            if not isinstance(item, dict):
                continue
            text = clean_math_text(str(item.get("text") or "").strip())
            if not text:
                continue
            raw_speaker = str(item.get("speaker") or "").strip()
            if raw_speaker.lower().startswith("k"):
                speaker, voice_hint = "Kabir", "male"
            elif raw_speaker.lower().startswith("r"):
                speaker, voice_hint = "Riya", "female"
            else:
                speaker = "Riya" if idx % 2 == 0 else "Kabir"
                voice_hint = "female" if idx % 2 == 0 else "male"
            dialogue.append({"speaker": speaker, "text": text[:600], "voice_hint": voice_hint})

        if len(dialogue) < 2:
            return None

        raw_takeaways = raw_data.get("key_takeaways")
        takeaways: List[str] = []
        if isinstance(raw_takeaways, list):
            for t in raw_takeaways[:5]:
                s = clean_math_text(str(t or "").strip())
                if s:
                    takeaways.append(s[:220])
        if not takeaways:
            takeaways = [f"Core concepts and exam revision highlights for {topic_label}."]

        title = clean_math_text(str(raw_data.get("title") or "").strip()) or f"{topic_label} — Quick Audio Revision"
        summary = clean_math_text(str(raw_data.get("summary") or "").strip()) or (
            f"A 2-host audio revision covering key ideas from {subject}: {topic_label}."
        )
        return {
            "title": title[:250],
            "summary": summary[:600],
            "key_takeaways": takeaways,
            "keywords": list(default_keywords or [])[:8],
            "main_sections": list(default_sections or [])[:5],
            "study_cards": list(default_study_cards or [])[:5],
            "dialogue": dialogue,
        }

    @staticmethod
    def _fallback_podcast_script(
        subject: str,
        topic_label: str,
        notes_text: str,
        language: str,
        analysis: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Deterministic offline/fallback 2-host podcast script teaching analyzed main parts & keywords."""
        if not analysis:
            analysis = LLMService._heuristic_analyze_notes(subject, topic_label, notes_text)
        keywords = list(analysis.get("keywords") or [])[:6]
        sections = list(analysis.get("main_sections") or [])[:4]
        kw_str = ", ".join(keywords[:5]) or topic_label

        is_hi = "hindi" in language.lower() or "hinglish" in language.lower()
        if is_hi:
            dialogue = [
                {"speaker": "Riya", "voice_hint": "female", "text": f"Namaste! Aaj hum {subject} ke PDF '{topic_label}' ko line-by-line padhne ke bajaye iske main parts aur key words ko samjhenge."},
                {"speaker": "Kabir", "voice_hint": "male", "text": "Badhiya Riya! Sabse pehle is poore chapter ke sabse important keywords aur main pillar kya hain?"},
                {"speaker": "Riya", "voice_hint": "female", "text": f"Is PDF mein mukhya focus in keywords par hai: {kw_str}. Pehla main part yeh samjhata hai: {sections[0] if sections else topic_label}"},
            ]
            if len(sections) > 1:
                dialogue.append({"speaker": "Kabir", "voice_hint": "male", "text": "Samajh gaya! Ab doosre main hisse mein yeh ideas aage kaise connect hote hain?"})
                dialogue.append({"speaker": "Riya", "voice_hint": "female", "text": f"Doosra main part is par focus karta hai: {sections[1]}"})
            if len(sections) > 2:
                dialogue.append({"speaker": "Kabir", "voice_hint": "male", "text": "Aur aakhiri part ka practical takeaway ya rule kya nikalta hai?"})
                dialogue.append({"speaker": "Riya", "voice_hint": "female", "text": f"Aakhiri main hissa is baat par zor deta hai: {sections[2]}"})
            dialogue.append({"speaker": "Riya", "voice_hint": "female", "text": f"Short mein, agar aap {kw_str} aur in main pillars ko yaad rakhein, toh poora PDF chapter clear ho jaata hai."})
        else:
            dialogue = [
                {"speaker": "Riya", "voice_hint": "female", "text": f"Welcome! Instead of reading '{topic_label}' line by line, today we'll break down the main sections and core keywords from your {subject} PDF."},
                {"speaker": "Kabir", "voice_hint": "male", "text": "Sounds super helpful! What are the key keywords and the first big idea we should anchor on?"},
                {"speaker": "Riya", "voice_hint": "female", "text": f"First, keep these core keywords in mind: {kw_str}. Our first major pillar covers: {sections[0] if sections else topic_label}"},
            ]
            if len(sections) > 1:
                dialogue.append({"speaker": "Kabir", "voice_hint": "male", "text": "Got it. How does the second main section of the PDF build on this foundation?"})
                dialogue.append({"speaker": "Riya", "voice_hint": "female", "text": f"The second major part focuses on how those ideas work together: {sections[1]}"})
            if len(sections) > 2:
                dialogue.append({"speaker": "Kabir", "voice_hint": "male", "text": "And what is the closing takeaway from the final main part?"})
                dialogue.append({"speaker": "Riya", "voice_hint": "female", "text": f"Finally, the last core pillar highlights: {sections[2]}"})
            dialogue.append({"speaker": "Riya", "voice_hint": "female", "text": f"That summarizes the main sections and keywords of {topic_label} clearly — replay anytime to reinforce the concepts!"})

        return {
            "title": f"{topic_label} — Main Concepts & Keywords Summary",
            "summary": str(analysis.get("core_summary") or f"Structured summary of {topic_label} highlighting key keywords and main themes."),
            "key_takeaways": sections[:4] or [f"Key terms: {kw_str}"],
            "keywords": keywords,
            "main_sections": sections,
            "study_cards": list(analysis.get("study_cards") or [])[:5],
            "dialogue": dialogue,
        }

    def _call_gemini_pdf_ocr(
        self,
        pdf_chunk_bytes: bytes,
        page_start: int,
        page_end: int,
    ) -> Optional[List[Dict[str, Any]]]:
        """Call Gemini Vision API directly on a bounded PDF slice to transcribe handwritten/scanned pages."""
        keys_to_try = self.gemini_pool.get_rotated_keys(self.gemini_keys)
        if not keys_to_try:
            return None

        b64_pdf = base64.b64encode(pdf_chunk_bytes).decode("ascii")
        prompt = (
            f"Read and transcribe ALL handwritten or scanned text, formulas, definitions, and headings "
            f"from pages {page_start} to {page_end} of this PDF.\n"
            "Return ONLY valid JSON matching:\n"
            '{"pages": [{"page": 1, "text": "..."}]}\n'
            f"Number page indices cleanly starting from {page_start}. Preserve equations in readable plain text."
        )
        vision_models = [
            "gemini-flash-latest",
            "gemini-flash-lite-latest",
            "gemini-3.8-flash",
            "gemini-3.1-flash-lite",
        ]
        for gemini_model in vision_models:
            if is_model_dead(gemini_model):
                continue
            for api_key in keys_to_try:
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{gemini_model}:generateContent"
                    payload = {
                        "contents": [
                            {
                                "parts": [
                                    {"text": prompt},
                                    {"inline_data": {"mime_type": "application/pdf", "data": b64_pdf}},
                                ]
                            }
                        ],
                        "generationConfig": {
                            "responseMimeType": "application/json",
                            "temperature": 0.1,
                            "maxOutputTokens": 4096,
                        },
                    }
                    resp = self._groq_client.post(
                        url,
                        json=payload,
                        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
                        timeout=httpx.Timeout(35.0, connect=5.0),
                    )
                    if resp.status_code == 404:
                        mark_model_dead(gemini_model)
                        break
                    if resp.status_code == 429:
                        self.gemini_pool.mark_rate_limited(api_key, 60.0)
                        continue
                    if resp.status_code == 503:
                        mark_model_dead(gemini_model, duration=60.0)
                        break
                    resp.raise_for_status()
                    data = resp.json()
                    parts = ((data.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
                    if parts:
                        parsed = sanitize_and_parse_json(str(parts[0].get("text") or "").strip())
                        if isinstance(parsed, dict) and isinstance(parsed.get("pages"), list):
                            return parsed["pages"]
                        if isinstance(parsed, list):
                            return parsed
                except Exception as exc:
                    logger.warning("Gemini PDF OCR failed on %s: %s", gemini_model, exc)
                    continue
        return None

    def extract_text_from_scanned_pdf(
        self,
        pdf_bytes: bytes,
        max_ocr_pages: int = 30,
        batch_pages: int = 10,
    ) -> Optional[Tuple[str, int, Dict[int, str]]]:
        """
        OCR fallback for scanned or handwritten PDFs using Gemini Vision in small page batches.
        Returns (cleaned_full_text, total_pages, pages_dict) or None if OCR is unavailable/empty.
        """
        if not pdf_bytes or len(self.gemini_keys) == 0:
            return None

        from pypdf import PdfReader, PdfWriter
        from app.services.pdf_service import PDFService

        try:
            reader = PdfReader(io.BytesIO(pdf_bytes))
            total_pages = len(reader.pages)
        except Exception as exc:
            logger.warning("Scanned PDF reader failed: %s", exc)
            return None

        if total_pages <= 0:
            return None

        pages_to_scan = min(total_pages, max_ocr_pages)
        pages_dict: Dict[int, str] = {}
        extracted_sections: List[str] = []

        for start_idx in range(0, pages_to_scan, batch_pages):
            end_idx = min(pages_to_scan, start_idx + batch_pages)
            writer = PdfWriter()
            for p_idx in range(start_idx, end_idx):
                writer.add_page(reader.pages[p_idx])
            buf = io.BytesIO()
            writer.write(buf)
            chunk_bytes = buf.getvalue()
            buf.close()

            ocr_pages = self._call_gemini_pdf_ocr(chunk_bytes, start_idx + 1, end_idx)
            if not ocr_pages:
                continue

            for offset, item in enumerate(ocr_pages):
                if not isinstance(item, dict):
                    continue
                raw_txt = str(item.get("text") or "").strip()
                cleaned = PDFService.sanitize_text(raw_txt)
                if not cleaned:
                    continue
                raw_pg = item.get("page")
                try:
                    pg_num = int(raw_pg)
                except (TypeError, ValueError):
                    pg_num = start_idx + offset + 1
                if pg_num < 1 or pg_num > pages_to_scan:
                    pg_num = min(pages_to_scan, start_idx + offset + 1)
                pages_dict[pg_num] = cleaned
                extracted_sections.append(f"--- Page {pg_num} ---\n{cleaned}")

        full_text = "\n\n".join(extracted_sections).strip()
        if len(full_text) < 50:
            return None
        return full_text, total_pages, pages_dict


llm_service = LLMService()
