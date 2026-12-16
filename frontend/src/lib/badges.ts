import type { AdminUserHistoryItem, QuizInsightsResponse } from "@/types";

export interface LearnerBadge {
  id: string;
  icon: string;
  name: string;
  description?: string;
  progress: string;
  unlocked: boolean;
}

export function computeLearnerBadges(
  insights: QuizInsightsResponse | null,
  history: AdminUserHistoryItem[] = [],
  privateDocsCount = 0
): LearnerBadge[] {
  // Prefer authoritative badges array returned by GET /api/v1/quiz/insights
  if (Array.isArray(insights?.badges) && insights.badges.length > 0) {
    return insights.badges.map((b) => ({
      id: b.id,
      icon: b.icon,
      name: b.name,
      description: b.description,
      progress: `${b.progress_current}/${b.progress_target}`,
      unlocked: b.unlocked,
    }));
  }

  const quizzes = insights?.total_quizzes ?? history.length;
  const streak = Math.max(
    insights?.current_streak_days ?? 0,
    insights?.longest_streak_days ?? 0
  );
  const xp = insights?.total_xp ?? 0;
  const has90 = history.some((h) => h.score_percentage >= 90);
  const strongCount = insights?.strong_topics?.length ?? 0;
  const weakCount = insights?.weak_topics?.length ?? 0;
  const accuracy = insights?.overall_accuracy_pct ?? 0;
  const hasAudioUsed =
    typeof window !== "undefined" &&
    localStorage.getItem("kp_audio_explored") === "1";

  return [
    {
      id: "first_step",
      icon: "🎯",
      name: "First Step",
      progress: `${Math.min(1, quizzes)}/1`,
      unlocked: quizzes >= 1,
    },
    {
      id: "streak_3",
      icon: "🔥",
      name: "3-Day Streak",
      progress: `${Math.min(3, streak)}/3`,
      unlocked: streak >= 3,
    },
    {
      id: "perfectionist",
      icon: "💯",
      name: "Perfectionist",
      progress: `${has90 ? 1 : 0}/1`,
      unlocked: has90,
    },
    {
      id: "mistake_crusher",
      icon: "🧠",
      name: "Mistake Crusher",
      progress: `${strongCount >= 1 || accuracy >= 70 ? 1 : 0}/1`,
      unlocked: strongCount >= 1 || accuracy >= 70,
    },
    {
      id: "bronze",
      icon: "🥉",
      name: "Bronze Learner",
      progress: `${Math.min(100, xp)}/100`,
      unlocked: xp >= 100,
    },
    {
      id: "silver",
      icon: "🥈",
      name: "Silver Scholar",
      progress: `${Math.min(500, xp)}/500`,
      unlocked: xp >= 500,
    },
    {
      id: "weekly_warrior",
      icon: "⚡",
      name: "Weekly Warrior",
      progress: `${Math.min(7, streak)}/7`,
      unlocked: streak >= 7,
    },
    {
      id: "syllabus_master",
      icon: "📚",
      name: "Syllabus Master",
      progress: `${Math.min(3, strongCount)}/3`,
      unlocked: strongCount >= 3 && weakCount === 0,
    },
    {
      id: "note_maker",
      icon: "📄",
      name: "Note Maker",
      progress: `${Math.min(1, privateDocsCount)}/1`,
      unlocked: privateDocsCount >= 1,
    },
    {
      id: "audio_explorer",
      icon: "🎧",
      name: "Audio Explorer",
      progress: `${hasAudioUsed ? 1 : 0}/1`,
      unlocked: hasAudioUsed,
    },
    {
      id: "legend",
      icon: "👑",
      name: "Legend",
      progress: `${Math.min(3000, xp)}/3000`,
      unlocked: xp >= 3000,
    },
  ];
}
