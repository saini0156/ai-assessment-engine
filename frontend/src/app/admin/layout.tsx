"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  LayoutDashboard,
  Users,
  UploadCloud,
  Library,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  X,
} from "lucide-react";
import { clearSession, getSession, saveSession } from "@/lib/session";
import { apiClient } from "@/lib/api";
import UserMenu from "@/components/admin/UserMenu";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { MobileBottomNav } from "@/components/mobile/MobileShell";

const links = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/upload-pdf", label: "Upload PDF", icon: UploadCloud },
  { href: "/admin/subjects", label: "Subjects", icon: Library },
  { href: "/admin/feedback", label: "Feedback", icon: MessageSquare },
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
  const [menuOpen, setMenuOpen] = useState(false);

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

  // Close the mobile drawer on route change
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Lock body scroll and close on Esc while the drawer is open
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  if (!allowed) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-neutral-500" />
      </div>
    );
  }

  const isActive = (href: string) =>
    href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);

  const current = links.find((l) => isActive(l.href));
  const mobileTitle = !current || current.href === "/admin" ? "Admin Dashboard" : current.label;

  const handleLogout = async () => {
    try {
      await apiClient.logout();
    } catch {
      /* ignore */
    }
    clearSession();
    setMenuOpen(false);
    router.replace("/login");
  };

  return (
    <div className="flex min-h-dvh flex-col bg-neutral-50 dark:bg-[#0f172a] md:flex-row">
      {/* ---------- Desktop sidebar ---------- */}
      <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-64 shrink-0 flex-col border-r border-neutral-200 bg-white md:flex">
        <div className="border-b border-neutral-200 px-6 py-5">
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

      {/* ---------- Mobile: top bar + slide-out drawer ---------- */}
      <div className="md:hidden">
        <div className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-neutral-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              aria-expanded={menuOpen}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-neutral-800 hover:bg-neutral-100 dark:text-white dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm font-semibold text-black dark:text-white">{mobileTitle}</span>
          </div>

          <ThemeToggle />
        </div>

        {/* Backdrop */}
        <div
          onClick={() => setMenuOpen(false)}
          aria-hidden="true"
          className={`fixed inset-0 z-40 bg-black/50 transition-opacity duration-300 ${
            menuOpen ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        />

        {/* Drawer */}
        <aside
          aria-label="Admin menu"
          className={`fixed inset-y-0 left-0 z-50 flex w-[72%] max-w-xs flex-col bg-white shadow-2xl transition-transform duration-300 dark:border-r dark:border-slate-800 dark:bg-slate-950 ${
            menuOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="flex h-16 items-center justify-between border-b border-neutral-100 px-5 dark:border-slate-800">
            <Logo className="h-10" />
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Close menu"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-neutral-600 dark:text-slate-300"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
            {links.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onClick={() => setMenuOpen(false)}
                aria-current={isActive(href) ? "page" : undefined}
                className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-colors ${
                  isActive(href)
                    ? "bg-black text-white dark:bg-white/15 dark:text-white"
                    : "text-neutral-700 hover:bg-neutral-50 dark:text-slate-200 dark:hover:bg-slate-800"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </Link>
            ))}
          </nav>

          <div className="space-y-1 border-t border-neutral-100 px-3 py-3 dark:border-slate-800">
            <Link
              href="/"
              onClick={() => setMenuOpen(false)}
              className="flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-neutral-700 hover:bg-neutral-50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to website
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-red-600 hover:bg-red-50 dark:text-rose-400 dark:hover:bg-rose-500/15"
            >
              <LogOut className="h-4 w-4" />
              Logout
            </button>
          </div>
        </aside>
      </div>

      {/* pb-24 on mobile keeps content clear of the fixed bottom nav */}
      <main className="min-w-0 flex-1 p-4 pb-24 sm:p-8 md:pb-8">
        <div className="mb-4 hidden items-center justify-end md:flex">
          <UserMenu />
        </div>
        {children}
      </main>

      {/* Unified Mobile Bottom Nav for all mobile/tablet Admin routes */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 md:hidden">
        <MobileBottomNav />
      </div>
    </div>
  );
}