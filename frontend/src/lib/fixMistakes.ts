import { apiClient, ApiError } from "@/lib/api";
import { getSession } from "@/lib/session";
import type { FixMistakesRequest } from "@/types";

export const EMPTY_MISTAKES_MESSAGE =
  "Great job! You have no pending mistakes to revise right now.";

export type FixMistakesOutcome =
  | { ok: true; quizSessionId: string }
  | { ok: false; empty: boolean; message: string };

export async function startFixMistakesQuiz(
  params: FixMistakesRequest = {}
): Promise<FixMistakesOutcome> {
  const session = getSession();
  const preferredLang = session?.user?.preferred_language?.trim() || "Auto";

  try {
    const data = await apiClient.fixMistakes({
      language: params.language ?? preferredLang,
      ...params,
    });
    sessionStorage.setItem(`quiz_${data.quiz_session_id}`, JSON.stringify(data));
    sessionStorage.setItem(`quiz_started_${data.quiz_session_id}`, String(Date.now()));
    return { ok: true, quizSessionId: data.quiz_session_id };
  } catch (err: unknown) {
    if (err instanceof ApiError && err.status === 404) {
      return { ok: false, empty: true, message: EMPTY_MISTAKES_MESSAGE };
    }
    return {
      ok: false,
      empty: false,
      message:
        err instanceof Error
          ? err.message
          : "Could not start your revision quiz. Please try again.",
    };
  }
}
