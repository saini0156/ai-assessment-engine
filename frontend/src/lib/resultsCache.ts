import { QuizSubmitResponse } from "@/types";
import { getSession } from "./session";

// Keeps the full graded result (every question, answer and explanation) of the
// user's latest attempts on this device, so the history page can reopen them.
// Scoped per user so accounts sharing a browser never see each other's quizzes.

const MAX_STORED = 30;

type Store = {
  order: string[]; // quiz ids, newest first
  items: Record<string, QuizSubmitResponse>;
};

const storageKey = (): string | null => {
  const uid = getSession()?.user?.id;
  return uid ? `kpnexora_results_${uid}` : null;
};

const legacyKey = (): string | null => {
  const uid = getSession()?.user?.id;
  return uid ? `mindmark_results_${uid}` : null;
};

function read(key: string): Store {
  try {
    const raw =
      localStorage.getItem(key) ??
      (legacyKey() ? localStorage.getItem(legacyKey()!) : null);
    if (raw) {
      const parsed = JSON.parse(raw) as Store;
      if (parsed && Array.isArray(parsed.order) && parsed.items) return parsed;
    }
  } catch {
    /* corrupted or unavailable: start fresh */
  }
  return { order: [], items: {} };
}

export function saveResultLocally(quizId: string, data: QuizSubmitResponse) {
  try {
    const key = storageKey();
    if (!key) return;

    const store = read(key);

    store.order = [quizId, ...store.order.filter((id) => id !== quizId)].slice(
      0,
      MAX_STORED,
    );
    store.items[quizId] = data;

    // Drop anything that fell out of the newest-N window
    for (const id of Object.keys(store.items)) {
      if (!store.order.includes(id)) delete store.items[id];
    }

    localStorage.setItem(key, JSON.stringify(store));
  } catch {
    /* storage full or unavailable: ignore */
  }
}

export function getResultLocally(quizId: string): QuizSubmitResponse | null {
  try {
    const key = storageKey();
    if (!key) return null;
    return read(key).items[quizId] ?? null;
  } catch {
    return null;
  }
}