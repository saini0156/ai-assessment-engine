import io
import re
from typing import Tuple, Dict
from pypdf import PdfReader


MAX_PDF_PAGES = 150
MAX_EXTRACTED_CHARS = 150_000


class PDFService:
    """
    Extracts and sanitizes text from uploaded syllabus PDF files using pypdf.
    Includes empty/scanned PDF detection, page limits, and memory-bounded extraction.
    """

    @staticmethod
    def extract_text_and_pages(
        file_bytes: bytes,
        max_pages: int = MAX_PDF_PAGES,
        max_chars: int = MAX_EXTRACTED_CHARS,
    ) -> Tuple[str, int, Dict[int, str]]:
        """
        Reads a PDF from memory bytes and returns:
          (cleaned_full_text, total_pages, pages_dict)
        where pages_dict maps page_number (1-indexed) -> cleaned_page_text.

        Raises ValueError if the PDF exceeds page bounds or contains no selectable text.
        """
        pdf_stream = io.BytesIO(file_bytes)
        try:
            reader = PdfReader(pdf_stream)
            total_pages = len(reader.pages)
            if total_pages > max_pages:
                raise ValueError(
                    f"PDF has {total_pages} pages, exceeding the maximum supported limit of {max_pages} pages."
                )

            extracted_pages = []
            pages_dict: Dict[int, str] = {}
            total_chars = 0

            for index, page in enumerate(reader.pages):
                if total_chars >= max_chars:
                    break
                page_num = index + 1
                raw_text = page.extract_text() or ""
                cleaned = PDFService.sanitize_text(raw_text)
                if cleaned:
                    remaining = max_chars - total_chars
                    bounded = cleaned[:remaining]
                    pages_dict[page_num] = bounded
                    extracted_pages.append(f"--- Page {page_num} ---\n{bounded}")
                    total_chars += len(bounded)

            full_text = "\n\n".join(extracted_pages).strip()

            # Worst-Case 1 Guardrail: Scanned / Image-only PDF detection
            if len(full_text) < 50:
                raise ValueError(
                    "This PDF appears to be a scanned image or contains no selectable text. "
                    "Please upload a document with digital text."
                )

            return full_text, total_pages, pages_dict
        finally:
            pdf_stream.close()

    @staticmethod
    def extract_text(file_bytes: bytes) -> Tuple[str, int]:
        """
        Reads a PDF from memory bytes and returns (cleaned_text, total_pages).
        Maintains backward compatibility with earlier handlers.
        """
        full_text, total_pages, _ = PDFService.extract_text_and_pages(file_bytes)
        return full_text, total_pages

    @staticmethod
    def sanitize_text(text: str) -> str:
        r"""
        Sanitizes raw text:
        - Replaces non-breaking space with regular space
        - Normalizes Windows CRLF to LF
        - Replaces multiple consecutive spaces/tabs with single space
        - Cleans unicode escape codes (\u{00E2}, \u00e2) and PDF ligature artifacts
        - Fixes common Devanagari OCR/font corruptions (e.g. 'भचâड' -> 'भचक्र')
        - Replaces 3 or more consecutive newlines with two newlines
        """
        if not text:
            return ""
        text = text.replace('\xa0', ' ')
        text = text.replace('\r\n', '\n').replace('\r', '\n')
        text = re.sub(r'[ \t]+', ' ', text)

        # 1. Decode literal ES6 escapes like \u{00E2} or \u{...}
        def _decode_hex_brace(match):
            try:
                return chr(int(match.group(1), 16))
            except Exception:
                return ""
        text = re.sub(r'\\u\{([0-9a-fA-F]+)\}', _decode_hex_brace, text)

        # 2. Decode standard 4-digit \uXXXX if present as literal backslash-u
        def _decode_hex4(match):
            try:
                return chr(int(match.group(1), 16))
            except Exception:
                return ""
        text = re.sub(r'\\u([0-9a-fA-F]{4})', _decode_hex4, text)

        # 3. Clean up common Hindi PDF ligature corruptions
        text = re.sub(r'भच[â\u00e2\?]+ड?', 'भचक्र', text)
        text = text.replace('â€™', "'").replace('â€œ', '"').replace('â€', '"')
        text = text.replace('घुमने', 'घूमने')

        text = re.sub(r'\n{3,}', '\n\n', text)
        return text.strip()


pdf_service = PDFService()
