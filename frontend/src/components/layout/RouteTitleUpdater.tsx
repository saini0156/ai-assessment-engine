"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

const STATIC_TITLES: Record<string, string> = {
  "/": "KP Nexora | Syllabus to Practice Quizzes",
  "/quiz/new": "Quiz Builder | KP Nexora",
  "/notes": "Study Notes | KP Nexora",
  "/leaderboard": "Leaderboard | KP Nexora",
  "/history": "Quiz History | KP Nexora",
  "/profile": "Profile | KP Nexora",
  "/plans": "Pro Plans | KP Nexora",
  "/login": "Sign In | KP Nexora",
  "/signup": "Create Account | KP Nexora",
  "/register": "Create Account | KP Nexora",
  "/forgot-password": "Forgot Password | KP Nexora",
  "/reset-password": "Reset Password | KP Nexora",
  "/verify-email": "Verify Email | KP Nexora",
  "/faq": "FAQ | KP Nexora",
  "/privacy-policy": "Privacy Policy | KP Nexora",
  "/terms": "Terms & Conditions | KP Nexora",
  "/cookie-policy": "Cookie Policy | KP Nexora",
  "/admin": "Admin Dashboard | KP Nexora",
  "/admin/users": "Admin Users | KP Nexora",
  "/admin/plans": "Plans & Payments | KP Nexora",
  "/admin/upload-pdf": "Upload PDF | KP Nexora",
  "/admin/subjects": "Admin Subjects | KP Nexora",
  "/admin/feedback": "Admin Feedback | KP Nexora",
};

function resolveTitle(pathname: string): string {
  if (STATIC_TITLES[pathname]) return STATIC_TITLES[pathname];
  if (/^\/quiz\/[^/]+\/results$/.test(pathname)) return "Quiz Results | KP Nexora";
  if (/^\/quiz\/[^/]+$/.test(pathname)) return "Practice Quiz | KP Nexora";
  return "KP Nexora | Syllabus to Practice Quizzes";
}

export function RouteTitleUpdater() {
  const pathname = usePathname();

  useEffect(() => {
    document.title = resolveTitle(pathname);
  }, [pathname]);

  return null;
}
