"use client";

import { usePathname } from "next/navigation";

const MOBILE_APP_PREFIXES = [
  "/login",
  "/signup",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/profile",
  "/plans",
  "/referrals",
  "/verify-email",
  "/quiz",
  "/notes",
  "/leaderboard",
  "/history",
  "/faq",
  "/privacy-policy",
  "/terms",
  "/cookie-policy",
];

function isMobileAppRoute(pathname: string): boolean {
  return (
    pathname === "/" ||
    MOBILE_APP_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

// Hides Navbar / Footer on mobile/tablet (<768px) for all /admin/* and /history pages,
// and below 640px on all other mobile-app routes. Desktop views stay intact.
export function HideOnAdmin({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname.startsWith("/admin") || pathname.startsWith("/history")) {
    return <div className="hidden md:block">{children}</div>;
  }
  if (isMobileAppRoute(pathname)) {
    return <div className="hidden sm:block">{children}</div>;
  }
  return <>{children}</>;
}

// Same <main> as before on desktop (sm+); full-bleed on mobile (<640px) for mobile-app routes
export function PageMain({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  if (pathname.startsWith("/admin")) {
    return <main className="flex-1">{children}</main>;
  }

  const className = isMobileAppRoute(pathname)
    ? "w-full flex-1 bg-[var(--s8-bg)] sm:mx-auto sm:max-w-full sm:bg-transparent sm:px-6 sm:py-6 sm:pb-6 lg:px-8"
    : "w-full mx-auto max-w-full flex-1 px-4 py-6 sm:px-6 sm:pb-6 lg:px-8";

  return <main className={className}>{children}</main>;
}
