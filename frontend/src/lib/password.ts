const SEQUENTIAL_CHARS_RE =
  /0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|defg|efgh|fghi|ghij|hijk|ijkl|jklm|klmn|lmno|mnop|nopq|opqr|pqrs|qrst|rstu|stuv|tuvw|uvwx|vwxy|wxyz/i;

const SPECIAL_CHAR_RE = /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/;

export function validatePassword(pw: string): string | null {
  if (pw.length < 12) return "At least 12 characters";
  if (!/[A-Z]/.test(pw)) return "Needs uppercase";
  if (!/[a-z]/.test(pw)) return "Needs lowercase";
  if (!/\d/.test(pw)) return "Needs number";
  if (!SPECIAL_CHAR_RE.test(pw)) return "Needs special character";
  if (/password|1234|abcd/i.test(pw)) return "Too common";
  if (/(.)\1{3,}/.test(pw)) return "No repeated chars (4+)";
  if (SEQUENTIAL_CHARS_RE.test(pw)) return "No sequential chars (4+)";
  return null;
}
