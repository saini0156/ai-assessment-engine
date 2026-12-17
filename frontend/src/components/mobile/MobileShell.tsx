"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  ChevronLeft,
  Headphones,
  Home,
  Pause,
  Play,
  Plus,
  Receipt,
  ShieldCheck,
} from "lucide-react";

import { BrandLogo } from "@/components/ui/BrandLogo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { usePodcastPlayer } from "@/components/notes/PodcastPlayerContext";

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

export function MobileStudentHeader({
  streakDays,
  totalXp,
  isAdmin,
  onOpenGuide,
}: {
  streakDays?: number;
  totalXp?: number;
  isAdmin?: boolean;
  onOpenGuide?: () => void;
}) {
  return (
    <header
      className="sticky top-0 z-30 flex shrink-0 items-center justify-between gap-2 px-4 py-2.5 backdrop-blur-md"
      style={{
        backgroundColor: "var(--ob-dock)",
        borderBottom: "1px solid var(--ob-border)",
      }}
    >
      <Link href="/" className="flex min-w-0 items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/icons/icon-192.png"
          alt=""
          aria-hidden="true"
          className="h-7 w-7 shrink-0 rounded-lg object-cover ring-1 ring-white/15"
        />
        <span
          className="truncate text-[15px] font-extrabold tracking-tight"
          style={{ color: "var(--ob-text)" }}
        >
          KP Nexora
        </span>
      </Link>

      <div className="flex shrink-0 items-center gap-1.5">
        {isAdmin && (
          <Link
            href="/admin"
            className="tap-btn inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold shadow-sm"
            style={{
              backgroundColor: "var(--ob-pill)",
              color: "var(--ob-pill-fg)",
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={2.1} />
            <span>Admin</span>
          </Link>
        )}

        {typeof streakDays === "number" && (
          <span
            className="inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-bold tabular-nums"
            style={{
              backgroundColor: "var(--ob-card)",
              color: "var(--ob-text)",
              border: "1px solid var(--ob-border)",
            }}
          >
            🔥 {streakDays}d
          </span>
        )}

        {typeof totalXp === "number" && (
          <span
            className="inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-bold tabular-nums"
            style={{
              backgroundColor: "var(--ob-card)",
              color: "var(--ob-text)",
              border: "1px solid var(--ob-border)",
            }}
          >
            {totalXp.toLocaleString()} XP
          </span>
        )}

        {onOpenGuide && (
          <button
            type="button"
            onClick={onOpenGuide}
            title="App Guide"
            aria-label="Open interactive app guide"
            className="tap-btn flex h-8 w-8 items-center justify-center rounded-full text-xs font-extrabold"
            style={{
              backgroundColor: "var(--ob-soft)",
              color: "var(--ob-text)",
              border: "1px solid var(--ob-border)",
            }}
          >
            ?
          </button>
        )}

        <ThemeToggle variant="s8" />
      </div>
    </header>
  );
}

const TABS = [
  { href: "/", label: "Home", icon: Home, match: (p: string) => p === "/" },
  {
    href: "/leaderboard",
    label: "Stats",
    icon: BarChart3,
    match: (p: string) => p.startsWith("/leaderboard"),
  },
  {
    href: "/quiz/new",
    label: "New Quiz",
    icon: Plus,
    isCenterFab: true,
    match: (p: string) => p.startsWith("/quiz"),
  },
  {
    href: "/notes",
    label: "Podcast",
    icon: Headphones,
    match: (p: string) => p.startsWith("/notes"),
  },
  {
    href: "/plans",
    label: "Plans",
    icon: Receipt,
    match: (p: string) =>
      p.startsWith("/plans") ||
      p.startsWith("/history") ||
      p.startsWith("/profile") ||
      p.startsWith("/admin"),
  },
];

export function MobileBottomNav({
  spotlightHref,
}: {
  spotlightHref?: string;
} = {}) {
  const pathname = usePathname();
  const router = useRouter();
  const { track, playing, togglePlayPause } = usePodcastPlayer();
  const showMiniPlayer = Boolean(playing && track && !pathname.startsWith("/notes"));

  return (
    <>
      <div
        aria-hidden="true"
        className={`mt-auto shrink-0 sm:hidden ${showMiniPlayer ? "h-[124px]" : "h-[72px]"}`}
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      />
      <div className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-md sm:hidden">
        {showMiniPlayer && track && (
          <div
            role="button"
            tabIndex={0}
            onClick={() => router.push("/notes")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                router.push("/notes");
              }
            }}
            className="tap-btn mx-3 mb-2 flex cursor-pointer items-center justify-between gap-2.5 rounded-2xl px-3 py-2"
            style={{
              backgroundColor: "var(--primary)",
              color: "var(--primary-fg)",
              boxShadow: "var(--card-shadow)",
            }}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/kp-podcast-cover.jpg"
                alt=""
                className="h-8 w-8 shrink-0 rounded-lg object-cover"
              />
              <div className="min-w-0">
                <div className="truncate text-xs font-bold">{track.title}</div>
                <div className="truncate text-[11px] opacity-80">{track.subtitle}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void togglePlayPause();
              }}
              aria-label={playing ? "Pause podcast" : "Play podcast"}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15"
            >
              {playing ? (
                <Pause className="h-3.5 w-3.5" />
              ) : (
                <Play className="ml-0.5 h-3.5 w-3.5" />
              )}
            </button>
          </div>
        )}

        <nav
          aria-label="Mobile navigation"
          className="grid grid-cols-5 items-center gap-1 px-3 pt-1.5 backdrop-blur-md"
          style={{
            backgroundColor: "var(--surface)",
            boxShadow: "var(--dock-shadow)",
            borderTop: "1px solid var(--border)",
            paddingBottom: "calc(0.45rem + env(safe-area-inset-bottom, 0px))",
          }}
        >
          {TABS.map((tab) => {
            const active = tab.match(pathname);
            const spotlight = spotlightHref === tab.href;
            const Icon = tab.icon;

            if (tab.isCenterFab) {
              return (
                <div key={tab.href} className="flex justify-center">
                  <Link
                    href={tab.href}
                    aria-label="Quick launch quiz"
                    aria-current={active ? "page" : undefined}
                    className={`tap-btn ${spotlight ? "dock-spotlight" : ""} -mt-7 flex items-center justify-center rounded-full shadow-xl`}
                    style={{
                      width: 52,
                      height: 52,
                      background: "var(--fab-grad)",
                      color: "var(--fab-fg)",
                      boxShadow: "0 10px 24px rgba(82, 121, 111, 0.36)",
                    }}
                  >
                    <Plus className="h-6 w-6" strokeWidth={2.4} />
                  </Link>
                </div>
              );
            }

            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                aria-label={tab.label}
                className={`tap-btn ${spotlight ? "dock-spotlight" : ""} flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold`}
                style={
                  active
                    ? {
                        backgroundColor: "var(--accent-soft)",
                        color: "var(--accent)",
                      }
                    : { color: "var(--muted)" }
                }
              >
                <Icon className="h-[19px] w-[19px]" strokeWidth={2} />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </>
  );
}
