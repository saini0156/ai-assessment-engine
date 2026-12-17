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
import { ThemeToggle } from "@/components/ui/ThemeToggle";

const links = [
  { href: "/admin", label: "Dashboard", shortLabel: "Overview", icon: LayoutDashboard },
  { href: "/admin/upload-pdf", label: "Upload PDF", shortLabel: "PDFs", icon: UploadCloud },
  { href: "/admin/subjects", label: "Subjects", shortLabel: "Subjects", icon: Library },
  { href: "/admin/users", label: "Users", shortLabel: "Users", icon: Users },
  { href: "/admin/plans", label: "Plans & Payments", shortLabel: "Plans", icon: Crown },
  { href: "/admin/feedback", label: "Feedback", shortLabel: "Reports", icon: MessageSquare },
];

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
    <div className="flex min-h-dvh flex-col bg-[var(--s8-bg)] text-[var(--s8-text)] md:flex-row md:bg-[var(--bg)] md:text-[var(--ink)] md:dark:bg-[#0f172a] md:dark:text-white">
      {/* ---------- Desktop w-60 Theme 08 Gradient Sidebar ---------- */}
      <aside
        className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col justify-between p-5 text-white md:flex"
        style={{ background: "var(--hdr-grad)" }}
      >
        <div className="space-y-6">
          <Link href="/admin" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 text-sm font-extrabold text-white">
              KP
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-extrabold leading-tight">KP Nexora</div>
              <div className="truncate text-xs opacity-80">Admin Portal</div>
            </div>
          </Link>

          <nav className="space-y-1">
            {links.map(({ href, label, icon: Icon }) => {
              const on = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className="tap-btn flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-bold transition-colors"
                  style={{
                    backgroundColor: on ? "rgba(255, 255, 255, 0.22)" : "transparent",
                    color: "#FFFFFF",
                  }}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5">
          <div className="rounded-2xl bg-white/10 p-3 text-xs backdrop-blur-sm">
            <div className="font-bold">Admin Role · Active</div>
            <div className="mt-0.5 text-[11px] opacity-80">
              Supabase Storage + Plans Live
            </div>
          </div>

          <Link
            href="/"
            className="flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2.5 text-xs font-bold text-white transition hover:bg-white/20"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to website
          </Link>
        </div>
      </aside>

      {/* ---------- Theme 08 Mobile Admin Header ---------- */}
      <header
        className="sticky top-0 z-30 flex items-center justify-between gap-2 px-4 py-2.5 text-white md:hidden"
        style={{ background: "var(--hdr-grad)" }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/admin"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 text-xs font-black text-white"
          >
            KP
          </Link>
          <div className="min-w-0">
            <div className="truncate text-sm font-extrabold leading-tight">KP Admin</div>
            <div className="truncate text-[11px] opacity-80">{pathname}</div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="inline-flex h-7 items-center rounded-full bg-white/15 px-2.5 text-[11px] font-bold text-emerald-300">
            ● Online
          </span>
          <Link
            href="/"
            className="tap-btn inline-flex h-9 items-center gap-1 rounded-full bg-white/15 px-3 text-[11px] font-bold text-white backdrop-blur-sm"
          >
            <ArrowLeft className="h-3 w-3" />
            App
          </Link>
          <ThemeToggle variant="hero" />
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
              className="tap-btn flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-0.5 text-[9.5px] font-bold leading-none tracking-tight"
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