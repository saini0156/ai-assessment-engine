"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Loader2, Lock, Mail } from "lucide-react";
import { apiClient } from "@/lib/api";
import { saveSession } from "@/lib/session";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { EmbeddedTopBanner } from "@/components/mobile/MobileShell";

function getRedirectTarget(): string {
  const target = new URLSearchParams(window.location.search).get("redirect");
  return target && target.startsWith("/") && !target.startsWith("//")
    ? target
    : "/";
}

export function MobileLoginView() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redirect, setRedirect] = useState("/");

  useEffect(() => {
    setRedirect(getRedirectTarget());
  }, []);

  const signupHref =
    redirect === "/"
      ? "/signup"
      : `/signup?redirect=${encodeURIComponent(redirect)}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const data = await apiClient.login({ email: email.trim(), password });
      saveSession(data);
      sessionStorage.setItem("mm_mobile_onboarded", "1");
      router.push(redirect);
    } catch (err: any) {
      setError(err?.message || "Could not log you in. Please try again.");
      setLoading(false);
    }
  };

  const handleGoogle = useCallback(
    async (credential: string) => {
      setLoading(true);
      setError(null);
      try {
        const data = await apiClient.googleLogin(credential);
        saveSession(data);
        sessionStorage.setItem("mm_mobile_onboarded", "1");
        router.push(redirect);
      } catch (err: any) {
        setError(err?.message || "Google sign-in failed. Please try again.");
        setLoading(false);
      }
    },
    [router, redirect]
  );

  return (
    <div className="flex flex-1 flex-col pb-8">
      <EmbeddedTopBanner
        backHref="/"
        badge="Student & teacher access"
        title="Sign in to KP Nexora"
        subtitle="Take timed quizzes and save your progress"
        heightClass="h-40"
      />

      <div className="relative z-10 -mt-4 flex flex-1 flex-col px-4">
        <div className="rounded-2xl border border-white/80 bg-white/85 p-5 shadow-[0_8px_30px_rgba(15,23,42,0.06)] backdrop-blur-xl">
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="relative">
              <Mail
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                autoComplete="email"
                className="h-12 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
              />
            </div>

            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
              <input
                type={showPw ? "text" : "password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                autoComplete="current-password"
                className="h-12 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
              />
              <button
                type="button"
                onClick={() => setShowPw((s) => !s)}
                aria-label={showPw ? "Hide password" : "Show password"}
                className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-700"
              >
                {showPw ? (
                  <EyeOff className="h-4 w-4" strokeWidth={1.6} />
                ) : (
                  <Eye className="h-4 w-4" strokeWidth={1.6} />
                )}
              </button>
            </div>

            <div className="flex justify-end">
              <Link
                href="/forgot-password"
                className="inline-flex min-h-[44px] items-center px-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
              >
                Forgot password?
              </Link>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white transition-colors hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Logging in...
                </>
              ) : (
                <>
                  Log in
                  <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                </>
              )}
            </button>

            <div className="flex items-center gap-3 py-1 text-[11px] text-slate-400">
              <span className="h-px flex-1 bg-slate-200" />
              or
              <span className="h-px flex-1 bg-slate-200" />
            </div>

            <GoogleButton
              text="continue_with"
              onCredential={handleGoogle}
              onError={setError}
              disabled={loading}
            />
          </form>
        </div>

        <div className="mt-4 space-y-1 text-center text-xs">
          <p className="text-slate-600">
            New to KP Nexora?{" "}
            <Link
              href={signupHref}
              className="inline-flex min-h-[44px] items-center px-1.5 font-semibold text-slate-700 hover:underline"
            >
              Create account
            </Link>
          </p>
          <p className="flex items-center justify-center gap-1">
            <Link
              href="/admin/upload-pdf"
              className="inline-flex min-h-[44px] items-center px-2.5 text-slate-500 hover:text-slate-900"
            >
              Teacher upload
            </Link>
            <span className="text-slate-300">·</span>
            <Link
              href="/"
              onClick={() => sessionStorage.setItem("mm_mobile_onboarded", "1")}
              className="inline-flex min-h-[44px] items-center px-2.5 text-slate-500 hover:text-slate-900"
            >
              Browse as guest
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
