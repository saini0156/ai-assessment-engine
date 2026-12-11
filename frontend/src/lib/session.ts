import { AuthResponse } from "@/types";

const KEY = "quizpro_session";

export function saveSession(data: AuthResponse) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("mm-session-updated"));
    }
  } catch {
    /* storage unavailable: ignore */
  }
}

export function getSession(): AuthResponse | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as AuthResponse) : null;
  } catch {
    return null;
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(KEY);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("mm-session-updated"));
    }
  } catch {
    /* ignore */
  }
}