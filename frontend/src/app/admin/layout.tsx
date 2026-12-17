"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Crown,
  LayoutDashboard,
  Users,
  UploadCloud,
  Library,
  Loader2,
  MessageSquare,
} from "lucide-react";
import { getSession, saveSession } from "@/lib/session";
import { apiClient } from "@/lib/api";
import UserMenu from "@/components/admin/UserMenu";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

const links = [
  { href: "/admin", label: "Dashboard", shortLabel: "Overview", icon: LayoutDashboard },
  { href: "/admin/upload-pdf", label: "Upload PDF", shortLabel: "PDFs", icon: UploadCloud },
  { href: "/admin/subjects", label: "Subjects", shortLabel: "Subjects", icon: Library },
  { href: "/admin/users", label: "Users", shortLabel: "Users", icon: Users },
  { href: "/admin/plans", label: "Plans & Payments", shortLabel: "Plans", icon: Crown },
  { href: "/admin/feedback", label: "Feedback", shortLabel: "Reports", icon: MessageSquare },
];

function Logo({ className }: { className?: string }) {
  return (
    <Link href="/" aria-label="KP Nexora home" className={`inline-flex items-center ${className ?? ""}`}>
      <BrandLogo size={className ? "sm" : "md"} tone="dark" />
    </Link>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [allowed, setAllowed] = useState(false);

  // Session lives in the browser, so check it after mount.
  // Optimistically show the layout right away if cached role is admin, then verify with getMe().
  useEffect(() => {
    const session = getSession();
    if (!session) {
      router.replace("/login");
      return;
    }

    if (session.user?.role === "admin") {
      setAllowed(true);
    }

    let cancelled = false;

    apiClient
      .getMe()
      .then((me) => {
        if (cancelled) return;
        saveSession({ ...session, user: me }); // also refreshes a stale or missing role
        if (me.role === "admin") setAllowed(true);
        else {
          setAllowed(false);
          router.replace("/");
        }
      })
      .catch(() => {
        // Expired token or backend offline: send them to log in again
        if (!cancelled) {
          setAllowed(false);
          router.replace("/login");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [router]);

  if (!allowed) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[var(--s8-bg)]">
        <Loader2 className="h-6 w-6 animate-spin" style={{ color: "var(--s8-sage)" }} />
      </div>
    );
  }

  const isActive = (href: string) =>
    href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--s8-bg)] text-[var(--s8-text)] md:flex-row md:bg-neutral-50 md:text-neutral-900 md:dark:bg-[#0f172a] md:dark:text-white">
      {/* ---------- Desktop sidebar ---------- */}
      <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-64 shrink-0 flex-col border-r border-neutral-200 bg-white dark:border-slate-800 dark:bg-slate-900 md:flex">
        <div className="border-b border-neutral-200 px-6 py-5 dark:border-slate-800">
          <Logo />
        </div>

        <nav className="flex-1 space-y-1.5 overflow-y-auto p-5">
          {links.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`flex items-center gap-3 rounded-xl px-4 py-3 text-[15px] font-semibold transition ${
                isActive(href)
                  ? "bg-black text-white dark:bg-white/15 dark:text-white"
                  : "text-neutral-700 hover:bg-neutral-100 dark:text-slate-200 dark:hover:bg-slate-800"
              }`}
            >
              <Icon className="h-5 w-5" />
              {label}
            </Link>
          ))}
        </nav>

        <div className="border-t border-neutral-200 p-5 dark:border-slate-800">
          <Link
            href="/"
            className="flex items-center gap-3 rounded-xl border border-neutral-300 px-4 py-3 text-[15px] font-semibold text-neutral-800 transition hover:border-neutral-900 hover:bg-neutral-100 dark:border-slate-700 dark:text-slate-200 dark:hover:border-slate-500 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-5 w-5" />
            Back to website
          </Link>
        </div>
      </aside>

      {/* ---------- Theme 08 Mobile Admin Header ---------- */}
      <header
        className="sticky top-0 z-30 flex items-center justify-between gap-2 px-4 py-2.5 md:hidden"
        style={{
          backgroundColor: "var(--s8-surface)",
          borderBottom: "1px solid var(--s8-border)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/admin"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-black"
            style={{
              backgroundColor: "var(--s8-primary)",
              color: "var(--s8-primary-fg)",
            }}
          >
            KP
          </Link>
          <div className="min-w-0">
            <div className="truncate text-sm font-extrabold leading-tight">
              KP Admin
            </div>
            <div className="truncate text-[11px]" style={{ color: "var(--s8-muted)" }}>
              {pathname}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className="inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-bold"
            style={{
              backgroundColor: "var(--s8-ok-soft)",
              color: "var(--s8-ok)",
            }}
          >
            ● Online
          </span>
          <Link
            href="/"
            className="tap-btn inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold"
            style={{
              backgroundColor: "var(--s8-elevated)",
              color: "var(--s8-text)",
              border: "1px solid var(--s8-border)",
            }}
          >
            <ArrowLeft className="h-3 w-3" />
            App
          </Link>
          <ThemeToggle variant="s8" />
        </div>
      </header>

      {/* pb-24 on mobile keeps content clear of the fixed 5-tab admin dock */}
      <main className="min-w-0 flex-1 p-4 pb-24 sm:p-6 md:p-8 md:pb-8">
        <div className="mb-4 hidden items-center justify-end md:flex">
          <UserMenu />
        </div>
        {children}
      </main>

      {/* Theme 08 Native 6-Tab Admin Bottom Dock */}
      <nav
        aria-label="Admin mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 gap-0.5 px-1 pt-1.5 backdrop-blur-md md:hidden"
        style={{
          backgroundColor: "var(--s8-dock)",
          borderTop: "1px solid var(--s8-border)",
          paddingBottom: "calc(0.4rem + env(safe-area-inset-bottom, 0px))",
        }}
      >
        {links.map(({ href, shortLabel, icon: Icon }) => {
          const on = isActive(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={on ? "page" : undefined}
              className="tap-btn flex min-h-[42px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-0.5 text-[9.5px] font-bold leading-none tracking-tight"
              style={
                on
                  ? {
                      backgroundColor: "var(--ob-pill)",
                      color: "var(--ob-pill-fg)",
                    }
                  : { color: "var(--ob-muted)" }
              }
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span className="max-w-full truncate">{shortLabel}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}