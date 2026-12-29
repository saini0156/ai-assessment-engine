"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowRight,
  Gift,
  History,
  Home,
  LayoutDashboard,
  ListChecks,
  LogIn,
  LogOut,
  ShieldCheck,
  Sparkles,
  Trophy,
  User,
} from "lucide-react";
import { clearSession, getSession } from "@/lib/session";
import { apiClient } from "@/lib/api";
import { AuthResponse } from "@/types";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

// Admin link is no longer here: it only shows for admins (see isAdmin below)
const links = [
  { href: "/", label: "Home" },
  { href: "/quiz/new", label: "Quiz" },
  { href: "/notes", label: "Podcast" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/plans", label: "Plans" },
  { href: "/referrals", label: "Refer & Earn" },
];

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const isHome = pathname === "/";
  const [scrolled, setScrolled] = useState(false);
  const [session, setSession] = useState<AuthResponse | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Re-read the session on every page change or profile update
  useEffect(() => {
    setSession(getSession());
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const sync = () => setSession(getSession());
    window.addEventListener("mm-session-updated", sync);
    return () => window.removeEventListener("mm-session-updated", sync);
  }, []);

  // Close the account menu on outside click or Esc
  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href === "/quiz/new" ? "/quiz" : href);

  // Hidden on login, signup, forgot/reset/verify password/email, the quiz builder (/quiz/new) and the test player (/quiz/<id>)
  if (/^\/(login|signup|forgot-password|reset-password|verify-email)$|^\/quiz\/[^/]+$/.test(pathname)) return null;

  // Desktop only: transparent on home before scrolling
  const transparent = isHome && !scrolled;

  // Mobile: header is NOT sticky. Absolute on home (floats over hero), relative elsewhere.
  // sm and up: fixed on home, sticky elsewhere.
  const position = isHome ? "absolute sm:fixed" : "relative sm:sticky";

  const surface = !isHome
    ? "border-b border-[#E1E5DF] bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95 sm:shadow-sm"
    : transparent
      ? "border-b border-transparent bg-transparent"
      : "border-b border-transparent bg-transparent sm:border-[#E1E5DF] sm:bg-white/95 sm:shadow-sm sm:backdrop-blur-md sm:dark:border-slate-800 sm:dark:bg-slate-950/95";

  // "Log in" link colours follow the same on-hero / off-hero rules
  const loginColor = !isHome
    ? "text-[#2F3E46] hover:text-[#1A2320] dark:text-slate-200 dark:hover:text-white"
    : transparent
      ? "text-white hover:text-white/80"
      : "text-white hover:text-white/80 sm:text-[#2F3E46] sm:hover:text-[#1A2320] sm:dark:text-slate-200 sm:dark:hover:text-white";

  // Avatar circle colours
  const avatarColor = !isHome
    ? "bg-[#2F3E46] text-white hover:bg-[#1F2A28] dark:bg-white dark:text-slate-950 dark:hover:bg-stone-200"
    : transparent
      ? "bg-white text-[#1A2320] hover:bg-[#EDF1EE]"
      : "bg-white text-[#1A2320] hover:bg-[#EDF1EE] sm:bg-[#2F3E46] sm:text-white sm:hover:bg-[#1F2A28] sm:dark:bg-white sm:dark:text-slate-950 sm:dark:hover:bg-stone-200";

  const initial = session?.user.name?.trim().charAt(0).toUpperCase() || "U";
  const isAdmin = session?.user?.role === "admin";

  const handleLogout = async () => {
    try {
      await apiClient.logout();
    } catch {
      /* ignore */
    }
    clearSession();
    setSession(null);
    setMenuOpen(false);
    router.replace("/login");
  };

  const goToHighlights = () => {
    if (pathname === "/") {
      const el = document.getElementById("highlights");
      if (el) {
        const top = el.getBoundingClientRect().top + window.scrollY - 16;
        window.scrollTo({ top, behavior: "smooth" });
      }
    } else {
      router.push("/#highlights");
    }
  };

  return (
    <>
      {/* Top header */}
      <header
        className={`${position} inset-x-0 top-0 z-50 w-full transition-all duration-300 ${surface}`}
      >
        <div className="flex h-16 w-full items-center justify-between px-4 sm:px-5 md:px-8 lg:px-12">
          {/* Unified KP Nexora logo */}
          <Link href="/" aria-label="KP Nexora home" className="flex shrink-0 items-center">
            <span
              className={
                transparent
                  ? "inline-flex"
                  : isHome
                    ? "inline-flex sm:hidden"
                    : "hidden"
              }
            >
              <BrandLogo size="md" tone="light" />
            </span>
            <span
              className={
                transparent
                  ? "hidden"
                  : isHome
                    ? "hidden sm:inline-flex"
                    : "inline-flex"
              }
            >
              <BrandLogo size="md" tone="dark" />
            </span>
          </Link>

          {/* Desktop links (tighter spacing and smaller text on tablets) */}
          <nav className="hidden h-full items-center gap-4 sm:flex md:gap-8">
            {links.map((l) => {
              const active = isActive(l.href);
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  className={`flex h-full items-center whitespace-nowrap border-b-2 text-base font-medium transition-colors md:text-lg ${
                    transparent
                      ? active
                        ? "border-white text-white"
                        : "border-transparent text-white/80 hover:text-white"
                      : active
                        ? "border-[#2F3E46] text-[#1A2320] dark:border-amber-400 dark:text-white"
                        : "border-transparent text-[#5C6B64] hover:text-[#1A2320] dark:text-slate-300 dark:hover:text-white"
                  }`}
                >
                  {l.label}
                </Link>
              );
            })}
          </nav>

          {/* Right side: theme + account + desktop CTA */}
          <div className="flex shrink-0 items-center gap-3 sm:gap-3 md:gap-4">
            <ThemeToggle transparent={transparent} />
            {session ? (
              <div ref={menuRef} className="relative">
                <button
                  onClick={() => setMenuOpen((o) => !o)}
                  aria-label="Account menu"
                  aria-expanded={menuOpen}
                  className={`flex h-10 w-10 items-center justify-center overflow-hidden rounded-full text-sm font-bold transition-colors ${avatarColor}`}
                >
                  {session.user.avatar_url ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={session.user.avatar_url}
                      alt={session.user.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    initial
                  )}
                </button>

                {menuOpen && (
                  <div className="absolute right-0 mt-2 w-60 overflow-hidden rounded-2xl border border-[#E1E5DF] bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
                    <div className="border-b border-[#E1E5DF] px-4 py-3 dark:border-slate-800">
                      <p className="truncate text-sm font-bold text-[#1A2320] dark:text-white">
                        {session.user.name}
                      </p>
                      <p className="truncate text-xs text-[#5C6B64] dark:text-slate-400">{session.user.email}</p>
                    </div>

                    {/* Profile & Account */}
                    <Link
                      href="/profile"
                      onClick={() => setMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 px-4 py-3 text-sm font-medium text-[#1A2320] transition-colors hover:bg-[#EDF1EE] dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <User className="h-4 w-4" />
                      My profile
                    </Link>

                    {/* Past quiz attempts */}
                    <Link
                      href="/history"
                      onClick={() => setMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 px-4 py-3 text-sm font-medium text-[#1A2320] transition-colors hover:bg-[#EDF1EE] dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <History className="h-4 w-4" />
                      My history
                    </Link>

                    {/* Refer & Earn + Wallet */}
                    <Link
                      href="/referrals"
                      onClick={() => setMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 px-4 py-3 text-sm font-medium text-[#1A2320] transition-colors hover:bg-[#EDF1EE] dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Gift className="h-4 w-4" />
                      Refer &amp; Earn
                    </Link>

                    {/* Admins only */}
                    {isAdmin && (
                      <Link
                        href="/admin"
                        onClick={() => setMenuOpen(false)}
                        className="flex w-full items-center gap-2.5 px-4 py-3 text-sm font-medium text-[#1A2320] transition-colors hover:bg-[#EDF1EE] dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <LayoutDashboard className="h-4 w-4" />
                        Admin Dashboard
                      </Link>
                    )}

                    <button
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2.5 px-4 py-3 text-sm font-medium text-[#1A2320] transition-colors hover:bg-[#EDF1EE] dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <LogOut className="h-4 w-4" />
                      Log out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link
                href="/login"
                className={`whitespace-nowrap text-base font-semibold transition-colors md:text-lg ${loginColor}`}
              >
                Log in
              </Link>
            )}

            {/* Desktop CTA */}
            <Link
              href="/quiz/new"
              className={`hidden items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-base font-semibold transition-colors sm:inline-flex md:px-5 md:py-2.5 md:text-lg ${
                transparent
                  ? "bg-white text-[#1A2320] hover:bg-[#EDF1EE]"
                  : "bg-[#2F3E46] text-white hover:bg-[#1F2A28] dark:bg-white dark:text-slate-950 dark:hover:bg-stone-200"
              }`}
            >
              Take a Quiz
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Mobile bottom nav: FitPro style */}
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-[#070d17] sm:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <ul className="flex h-16 items-stretch justify-around px-1">
          <NavItem href="/" label="Home" icon={Home} active={isActive("/")} />

          {session ? (
            <NavItem
              href="/history"
              label="History"
              icon={History}
              active={isActive("/history")}
            />
          ) : (
            <NavButton label="Highlights" icon={Sparkles} onClick={goToHighlights} />
          )}

          {/* Center: main action */}
          <li className="flex flex-1">
            <Link
              href="/quiz/new"
              aria-label="Take a quiz"
              aria-current={isActive("/quiz/new") ? "page" : undefined}
              className="flex flex-1 flex-col items-center justify-center gap-1 transition-transform active:scale-95"
            >
              <span
                className={`flex h-9 w-9 items-center justify-center rounded-full bg-amber-500 text-black shadow-sm transition-transform ${
                  isActive("/quiz/new") ? "scale-110" : ""
                }`}
              >
                <ListChecks size={20} strokeWidth={2.4} />
              </span>
              <span className="text-[10px] font-semibold text-white">Quiz</span>
            </Link>
          </li>

          <NavItem
            href="/leaderboard"
            label="Leaderboard"
            icon={Trophy}
            active={isActive("/leaderboard")}
          />

          {/* Last slot: Admin for admins, Log out for users, Log in for guests */}
          {isAdmin ? (
            <NavItem
              href="/admin"
              label="Admin"
              icon={ShieldCheck}
              active={isActive("/admin")}
            />
          ) : session ? (
            <NavButton label="Log out" icon={LogOut} onClick={handleLogout} />
          ) : (
            <NavItem href="/login" label="Log in" icon={LogIn} active={isActive("/login")} />
          )}
        </ul>
      </nav>
    </>
  );
}

type NavIcon = React.ComponentType<{
  size?: number;
  strokeWidth?: number;
  className?: string;
}>;

function NavItem({
  href,
  label,
  icon: Icon,
  active,
}: {
  href: string;
  label: string;
  icon: NavIcon;
  active: boolean;
}) {
  return (
    <li className="flex flex-1">
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className="flex flex-1 flex-col items-center justify-center gap-1 transition-transform active:scale-95"
      >
        <Icon
          size={22}
          strokeWidth={active ? 2.4 : 2}
          className={active ? "text-white" : "text-white/50"}
        />
        <span
          className={`whitespace-nowrap text-[10px] font-medium ${
            active ? "text-white" : "text-white/50"
          }`}
        >
          {label}
        </span>
      </Link>
    </li>
  );
}

function NavButton({
  label,
  icon: Icon,
  onClick,
}: {
  label: string;
  icon: NavIcon;
  onClick: () => void;
}) {
  return (
    <li className="flex flex-1">
      <button
        type="button"
        onClick={onClick}
        className="flex flex-1 flex-col items-center justify-center gap-1 text-white/50 transition-all active:scale-95 active:text-white"
      >
        <Icon size={22} strokeWidth={2} />
        <span className="whitespace-nowrap text-[10px] font-medium">{label}</span>
      </button>
    </li>
  );
}