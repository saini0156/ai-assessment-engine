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

import { BrandLogo } from "@/components/ui/BrandLogo";

/**
 * Shared KP Nexora logo + crisp wordmark for mobile headers and banners.
 */
export function KPNexoraLogo({
  size = "md",
  tone = "dark",
}: {
  size?: "sm" | "md" | "lg";
  tone?: "dark" | "light";
}) {
  return <BrandLogo size={size} tone={tone} />;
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
    <header className="sticky top-0 z-30 flex min-h-[56px] shrink-0 items-center justify-between border-b border-white/60 bg-white/80 px-4 py-1.5 shadow-[0_1px_12px_rgba(15,23,42,0.04)] backdrop-blur-xl dark:border-slate-800 dark:bg-slate-950/90">
      <div className="flex min-w-0 items-center gap-2">
        {backHref ? (
          <Link
            href={backHref}
            aria-label="Go back"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-900/[0.06] bg-white/90 text-slate-700 transition-colors hover:bg-white active:scale-95 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={1.8} />
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Go back"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-900/[0.06] bg-white/90 text-slate-700 transition-colors hover:bg-white active:scale-95 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={1.8} />
          </button>
        )}
        {title ? (
          <h1 className="truncate text-[15px] font-semibold text-slate-900 dark:text-white">
            {title}
          </h1>
        ) : (
          <KPNexoraLogo size="sm" tone="dark" />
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
  imageAlt = "",
  backHref,
  badge,
  title,
  subtitle,
  rightSlot,
  heightClass = "h-40",
}: {
  imageSrc?: string;
  imageAlt?: string;
  backHref?: string;
  badge?: string;
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  heightClass?: string;
}) {
  const router = useRouter();

  return (
    <div className={`relative w-full overflow-hidden bg-slate-950 ${heightClass}`}>
      {imageSrc ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageSrc}
            alt={imageAlt}
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-slate-950/80 via-slate-950/65 to-slate-950/92"
          />
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-transparent"
          />
        </>
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-br from-[#070d17] via-[#132033] to-[#1e293b]"
        >
          <div className="absolute -right-12 -top-12 h-44 w-44 rounded-full bg-amber-500/15 blur-2xl" />
          <div className="absolute -bottom-10 -left-10 h-36 w-36 rounded-full bg-indigo-500/15 blur-2xl" />
          <svg
            aria-hidden="true"
            className="absolute inset-0 h-full w-full opacity-[0.07]"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <pattern id="kp-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                <path d="M 24 0 L 0 0 0 24" fill="none" stroke="white" strokeWidth="0.75" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#kp-grid)" />
          </svg>
          <div className="absolute inset-0 bg-gradient-to-b from-slate-950/35 via-slate-950/20 to-slate-950/70" />
        </div>
      )}

      {/* Top row inside embedded banner */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-2.5">
        {backHref ? (
          <Link
            href={backHref}
            aria-label="Go back"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/30 bg-slate-950/35 text-white backdrop-blur-md transition-colors hover:bg-slate-950/50 active:scale-95"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2} />
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Go back"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/30 bg-slate-950/35 text-white backdrop-blur-md transition-colors hover:bg-slate-950/50 active:scale-95"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2} />
          </button>
        )}

        <KPNexoraLogo size="sm" tone="light" />

        <div className="flex min-w-[44px] justify-end">{rightSlot}</div>
      </div>

      {/* Bottom title nestled right above overlapping sheet */}
      <div className="relative z-10 px-4 pt-2">
        <div className="flex items-center gap-2">
          {badge && (
            <span className="inline-block rounded-md border border-white/25 bg-slate-950/40 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
              {badge}
            </span>
          )}
        </div>
        <h1 className="mt-1 text-lg font-semibold leading-tight tracking-tight text-white drop-shadow-sm">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-0.5 text-[11px] text-white/85 drop-shadow-sm">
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
      p.startsWith("/admin"),
  },
];

export function MobileBottomNav() {
  const pathname = usePathname();

  return (
    <div className="pointer-events-none sticky bottom-0 z-30 mt-auto px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5">
      <nav
        aria-label="Mobile navigation"
        className="pointer-events-auto rounded-2xl border border-white/80 bg-white/80 shadow-[0_8px_28px_rgba(15,23,42,0.08)] backdrop-blur-xl dark:border-slate-800 dark:bg-slate-950/90"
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
                        ? "bg-slate-700 text-white shadow-sm dark:bg-amber-500 dark:text-slate-950"
                        : "text-slate-500 dark:text-slate-400"
                    }`}
                  >
                    <Icon
                      className="h-[17px] w-[17px]"
                      strokeWidth={active ? 2 : 1.6}
                    />
                  </span>
                  <span
                    className={`text-[10px] font-medium ${
                      active ? "font-semibold text-slate-700 dark:text-amber-300" : "text-slate-500 dark:text-slate-400"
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
