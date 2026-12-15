import { ApiError, apiClient } from "@/lib/api";
import type {
  AdminUserHistoryItem,
  QuizInsightsResponse,
  TopicMasteryItem,
} from "@/types";

function toDayKey(iso: string): string | null {
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(iso);
  const d = new Date(hasZone ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function prevDayKey(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() - 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function tierForXp(xp: number): string {
  if (xp >= 1000) return "Gold Scholar";
  if (xp >= 400) return "Silver Achiever";
  if (xp >= 100) return "Bronze Learner";
  return "Starter";
}

export function deriveInsightsFromHistory(
  history: AdminUserHistoryItem[]
): QuizInsightsResponse {
  const days = new Set<string>();
  let totalQuestions = 0;
  let totalCorrect = 0;
  const byTopic = new Map<
    string,
    { subject: string; topic: string; attempts: number; correct: number }
  >();

  for (const item of history) {
    const day = toDayKey(item.submitted_at);
    if (day) days.add(day);

    const q = Math.max(0, Number(item.total_questions) || 0);
    const c = Math.max(0, Number(item.correct_count) || 0);
    totalQuestions += q;
    totalCorrect += c;

    const subj = (item.subject || "General").trim();
    const top = (item.topic || "General").trim();
    const key = `${subj}::${top}`;
    const entry = byTopic.get(key) ?? {
      subject: subj,
      topic: top,
      attempts: 0,
      correct: 0,
    };
    entry.attempts += q;
    entry.correct += c;
    byTopic.set(key, entry);
  }

  // Compute current streak (allowing streak to still be active if latest quiz was today or yesterday)
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const yesterdayKey = prevDayKey(todayKey);

  let currentStreak = 0;
  let cursor = days.has(todayKey)
    ? todayKey
    : days.has(yesterdayKey)
    ? yesterdayKey
    : "";
  while (cursor && days.has(cursor)) {
    currentStreak += 1;
    cursor = prevDayKey(cursor);
  }

  // Compute longest streak across active days
  const sortedDays = Array.from(days).sort();
  let longestStreak = 0;
  let run = 0;
  for (let i = 0; i < sortedDays.length; i++) {
    if (i === 0 || prevDayKey(sortedDays[i]) === sortedDays[i - 1]) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreak) longestStreak = run;
  }

  const totalXp = totalCorrect * 10 + history.length * 10;
  const overallAcc =
    totalQuestions > 0
      ? Math.round((totalCorrect / totalQuestions) * 1000) / 10
      : 0;

  const topicStats: TopicMasteryItem[] = Array.from(byTopic.values())
    .filter((t) => t.attempts > 0)
    .map((t) => ({
      subject: t.subject,
      topic: t.topic,
      attempts: t.attempts,
      correct_count: t.correct,
      wrong_count: Math.max(0, t.attempts - t.correct),
      accuracy_pct: Math.round((t.correct / t.attempts) * 1000) / 10,
    }));

  const weak_topics = topicStats
    .filter((t) => t.accuracy_pct < 70)
    .sort((a, b) => a.accuracy_pct - b.accuracy_pct)
    .slice(0, 6);

  const strong_topics = topicStats
    .filter((t) => t.accuracy_pct >= 70)
    .sort((a, b) => b.accuracy_pct - a.accuracy_pct)
    .slice(0, 6);

  return {
    current_streak_days: currentStreak,
    longest_streak_days: Math.max(longestStreak, currentStreak),
    total_xp: totalXp,
    tier: tierForXp(totalXp),
    total_quizzes: history.length,
    total_questions_answered: totalQuestions,
    overall_accuracy_pct: overallAcc,
    mistake_bank_count: 0,
    weak_topics,
    strong_topics,
  };
}

const INSIGHTS_404_KEY = "kp_insights_404_until";
const INSIGHTS_404_TTL_MS = 5 * 60 * 1000;
let insights404UntilMem = 0;

function isInsightsEndpointMissing(): boolean {
  const now = Date.now();
  if (insights404UntilMem > now) return true;
  if (typeof window === "undefined") return false;
  try {
    const raw = window.sessionStorage.getItem(INSIGHTS_404_KEY);
    const until = raw ? Number(raw) : 0;
    if (Number.isFinite(until) && until > now) {
      insights404UntilMem = until;
      return true;
    }
    if (raw) window.sessionStorage.removeItem(INSIGHTS_404_KEY);
  } catch {
    /* ignore storage errors */
  }
  return false;
}

function markInsightsEndpointMissing(): void {
  const until = Date.now() + INSIGHTS_404_TTL_MS;
  insights404UntilMem = until;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(INSIGHTS_404_KEY, String(until));
  } catch {
    /* ignore storage errors */
  }
}

export async function fetchInsightsWithFallback(
  existingHistory?: AdminUserHistoryItem[]
): Promise<QuizInsightsResponse | null> {
  if (!isInsightsEndpointMissing()) {
    try {
      return await apiClient.getQuizInsights();
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
        markInsightsEndpointMissing();
      }
    }
  }

  try {
    const history = existingHistory ?? (await apiClient.getMyQuizHistory());
    if (!Array.isArray(history)) return null;
    return deriveInsightsFromHistory(history);
  } catch {
    return null;
  }
}
