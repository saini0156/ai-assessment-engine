"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ChevronLeft,
  Home,
  ListChecks,
  Trophy,
  User,
} from "lucide-react";

/**
 * Clean transparent vector MindMark logo + crisp wordmark (never clipped or boxed).
 */
export function MindMarkLogo({
  size = "md",
  tone = "dark",
}: {
  size?: "sm" | "md" | "lg";
  tone?: "dark" | "light";
}) {
  const iconBox =
    size === "lg" ? "h-8 w-8" : size === "sm" ? "h-6 w-6" : "h-7 w-7";
  const textSize =
    size === "lg" ? "text-lg" : size === "sm" ? "text-sm" : "text-base";
  const isLight = tone === "light";

  return (
    <span className="inline-flex items-center gap-2 select-none">
      <span
        className={`flex shrink-0 items-center justify-center rounded-lg ${iconBox} ${
          isLight
            ? "bg-slate-700 text-white shadow-sm"
            : "bg-slate-700 text-white"
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="h-4 w-4"
        >
          <path
            d="M4.5 5.5A2.5 2.5 0 0 1 7 3h10a2.5 2.5 0 0 1 2.5 2.5v15l-7.5-4-7.5 4v-15Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M9 8.5h6M9 11.5h4"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span
        className={`font-semibold tracking-tight ${textSize} ${
          isLight ? "text-white drop-shadow-sm" : "text-slate-900"
        }`}
      >
        MindMark
      </span>
    </span>
  );
}

export function MobileTopBar({
  title,
  backHref,
  rightSlot,
}: {
  title?: string;
  backHref?: string;
  rightSlot?: React.ReactNode;
}) {
  const router = useRouter();

  return (
    <header className="sticky top-0 z-30 flex h-13 shrink-0 items-center justify-between border-b border-white/60 bg-white/80 px-4 py-2 shadow-[0_1px_12px_rgba(15,23,42,0.04)] backdrop-blur-xl">
      <div className="flex min-w-0 items-center gap-2">
        {backHref ? (
          <Link
            href={backHref}
            aria-label="Go back"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-900/[0.06] bg-white/90 text-slate-700 transition-colors hover:bg-white active:scale-95"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.8} />
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Go back"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-900/[0.06] bg-white/90 text-slate-700 transition-colors hover:bg-white active:scale-95"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.8} />
          </button>
        )}
        {title ? (
          <h1 className="truncate text-[15px] font-semibold text-slate-900">
            {title}
          </h1>
        ) : (
          <MindMarkLogo size="sm" tone="dark" />
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{rightSlot}</div>
    </header>
  );
}

/**
 * Compact full-bleed top banner embedded seamlessly into the #f7f8fa canvas
 * with frosted-glass controls and zero wasted headroom.
 */
export function EmbeddedTopBanner({
  imageSrc,
  imageAlt,
  backHref,
  badge,
  title,
  subtitle,
  rightSlot,
  heightClass = "h-36",
}: {
  imageSrc: string;
  imageAlt: string;
  backHref?: string;
  badge?: string;
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  heightClass?: string;
}) {
  const router = useRouter();

  return (
    <div className={`relative w-full overflow-hidden ${heightClass}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={imageSrc}
        alt={imageAlt}
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-b from-slate-950/60 via-slate-900/45 to-[#f7f8fa]"
      />

      {/* Top row inside embedded banner */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-3">
        {backHref ? (
          <Link
            href={backHref}
            aria-label="Go back"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/35 bg-white/20 text-white backdrop-blur-md transition-colors hover:bg-white/30 active:scale-95"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={2} />
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Go back"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/35 bg-white/20 text-white backdrop-blur-md transition-colors hover:bg-white/30 active:scale-95"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={2} />
          </button>
        )}

        <MindMarkLogo size="sm" tone="light" />

        <div className="flex min-w-[32px] justify-end">{rightSlot}</div>
      </div>

      {/* Bottom title nestled right above overlapping sheet */}
      <div className="relative z-10 px-4 pt-3">
        <div className="flex items-center gap-2">
          {badge && (
            <span className="inline-block rounded-md border border-white/30 bg-white/20 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
              {badge}
            </span>
          )}
        </div>
        <h1 className="mt-1 text-lg font-semibold leading-tight tracking-tight text-white drop-shadow-sm">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-0.5 text-[11px] text-white/90 drop-shadow-sm">
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}

const TABS = [
  { href: "/", label: "Home", icon: Home, match: (p: string) => p === "/" },
  {
    href: "/quiz/new",
    label: "Quiz",
    icon: ListChecks,
    match: (p: string) => p.startsWith("/quiz"),
  },
  {
    href: "/leaderboard",
    label: "Leaderboard",
    icon: Trophy,
    match: (p: string) => p.startsWith("/leaderboard"),
  },
  {
    href: "/history",
    label: "Profile",
    icon: User,
    match: (p: string) =>
      p.startsWith("/history") ||
      p.startsWith("/profile") ||
      p.startsWith("/admin/upload-pdf"),
  },
];

export function MobileBottomNav() {
  const pathname = usePathname();

  return (
    <div className="pointer-events-none sticky bottom-0 z-30 mt-auto px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5">
      <nav
        aria-label="Mobile navigation"
        className="pointer-events-auto rounded-2xl border border-white/80 bg-white/80 shadow-[0_8px_28px_rgba(15,23,42,0.08)] backdrop-blur-xl"
      >
        <ul className="grid grid-cols-4 px-1.5 py-1.5">
          {TABS.map((tab) => {
            const active = tab.match(pathname);
            const Icon = tab.icon;
            return (
              <li key={tab.href} className="flex">
                <Link
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className="flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1 transition-colors active:scale-95"
                >
                  <span
                    className={`flex h-7 w-11 items-center justify-center rounded-xl transition-colors ${
                      active
                        ? "bg-slate-700 text-white shadow-sm"
                        : "text-slate-500"
                    }`}
                  >
                    <Icon
                      className="h-[17px] w-[17px]"
                      strokeWidth={active ? 2 : 1.6}
                    />
                  </span>
                  <span
                    className={`text-[10px] font-medium ${
                      active ? "font-semibold text-slate-700" : "text-slate-500"
                    }`}
                  >
                    {tab.label}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
