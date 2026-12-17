"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

const STORAGE_KEY = "kpnexora_theme";

function applyTheme(dark: boolean) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", dark);
  window.dispatchEvent(new CustomEvent("kpnexora-theme-change", { detail: dark }));
}

export function ThemeInitializer() {
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "dark") applyTheme(true);
      else if (saved === "light") applyTheme(false);
    } catch {
      /* ignore */
    }
  }, []);

  return null;
}

export function ThemeToggle({
  variant = "icon",
  transparent = false,
}: {
  variant?: "icon" | "row" | "compact" | "s8" | "hero";
  transparent?: boolean;
}) {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const sync = () => {
      setDark(document.documentElement.classList.contains("dark"));
    };
    sync();
    window.addEventListener("kpnexora-theme-change", sync);
    return () => window.removeEventListener("kpnexora-theme-change", sync);
  }, []);

  const setMode = (next: boolean) => {
    setDark(next);
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? "dark" : "light");
    } catch {
      /* ignore */
    }
  };

  if (variant === "row") {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={dark}
        onClick={() => setMode(!dark)}
        className="flex min-h-[48px] w-full items-center justify-between px-2.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:text-white dark:hover:bg-slate-800/60"
      >
        <span className="flex items-center gap-2.5">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-lg ${
              dark ? "bg-amber-500/20 text-amber-300" : "bg-slate-100 text-slate-700"
            }`}
          >
            {dark ? (
              <Moon className="h-3.5 w-3.5" strokeWidth={1.85} />
            ) : (
              <Sun className="h-3.5 w-3.5" strokeWidth={1.85} />
            )}
          </span>
          <span className="font-semibold">
            {dark ? "Dark mode" : "Light mode"}
          </span>
        </span>

        <span className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
            {dark ? "On" : "Off"}
          </span>
          <span
            aria-hidden="true"
            style={{
              backgroundColor: dark ? "#f59e0b" : "#cbd5e1",
            }}
            className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
          >
            <span
              style={{ backgroundColor: "#ffffff" }}
              className={`inline-block h-4 w-4 rounded-full shadow-sm transition-transform ${
                dark ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </span>
        </span>
      </button>
    );
  }

  if (variant === "hero") {
    return (
      <button
        type="button"
        onClick={() => setMode(!dark)}
        aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
        title={dark ? "Switch to light mode" : "Switch to dark mode"}
        className="tap-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-sm transition-colors hover:bg-white/25"
      >
        {dark ? (
          <Sun className="h-4 w-4 text-amber-300" strokeWidth={2} />
        ) : (
          <Moon className="h-4 w-4" strokeWidth={2} />
        )}
      </button>
    );
  }

  if (variant === "s8") {
    return (
      <button
        type="button"
        onClick={() => setMode(!dark)}
        aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
        title={dark ? "Switch to light mode" : "Switch to dark mode"}
        className="tap-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold"
        style={{
          backgroundColor: "var(--s8-elevated)",
          color: "var(--s8-text)",
          border: "1px solid var(--s8-border)",
        }}
      >
        {dark ? (
          <Sun className="h-3.5 w-3.5" strokeWidth={2} style={{ color: "var(--s8-warn)" }} />
        ) : (
          <Moon className="h-3.5 w-3.5" strokeWidth={2} style={{ color: "var(--s8-primary)" }} />
        )}
      </button>
    );
  }

  if (variant === "compact") {
    return (
      <button
        type="button"
        onClick={() => setMode(!dark)}
        aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
        title={dark ? "Switch to light mode" : "Switch to dark mode"}
        className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/25 bg-slate-950/35 text-white backdrop-blur-md transition-colors hover:bg-slate-950/55 active:scale-95"
      >
        {dark ? (
          <Sun className="h-4 w-4 text-amber-300" strokeWidth={1.9} />
        ) : (
          <Moon className="h-4 w-4 text-white" strokeWidth={1.9} />
        )}
      </button>
    );
  }

  // Desktop Navbar segmented pill switch
  return (
    <div
      role="group"
      aria-label="Color theme"
      className={`inline-flex items-center rounded-full border p-0.5 transition-colors ${
        transparent
          ? "border-white/30 bg-slate-950/40 backdrop-blur-md"
          : "border-stone-200 bg-stone-100 dark:border-slate-700 dark:bg-slate-800/90"
      }`}
    >
      <button
        type="button"
        onClick={() => setMode(false)}
        aria-pressed={!dark}
        aria-label="Light mode"
        title="Light mode"
        className={`flex h-7 w-7 items-center justify-center rounded-full transition-all ${
          !dark
            ? "bg-white text-amber-600 shadow-sm"
            : transparent
            ? "text-white/70 hover:text-white"
            : "text-slate-400 hover:text-white"
        }`}
      >
        <Sun className="h-3.5 w-3.5" strokeWidth={2.1} />
      </button>
      <button
        type="button"
        onClick={() => setMode(true)}
        aria-pressed={dark}
        aria-label="Dark mode"
        title="Dark mode"
        className={`flex h-7 w-7 items-center justify-center rounded-full transition-all ${
          dark
            ? "bg-slate-950 text-amber-300 shadow-sm ring-1 ring-amber-400/40"
            : transparent
            ? "text-white/80 hover:text-white"
            : "text-stone-500 hover:text-stone-900"
        }`}
      >
        <Moon className="h-3.5 w-3.5" strokeWidth={2.1} />
      </button>
    </div>
  );
}
