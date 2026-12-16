"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Loader2, Lock, Mail, User } from "lucide-react";
import { apiClient } from "@/lib/api";
import { validatePassword } from "@/lib/password";
import { saveSession } from "@/lib/session";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { EmbeddedTopBanner } from "@/components/mobile/MobileShell";

function getRedirectTarget(): string {
  const target = new URLSearchParams(window.location.search).get("redirect");
  return target && target.startsWith("/") && !target.startsWith("//")
    ? target
    : "/";
}

export function MobileSignupView() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redirect, setRedirect] = useState("/");

  useEffect(() => {
    setRedirect(getRedirectTarget());
  }, []);

  const loginHref =
    redirect === "/"
      ? "/login"
      : `/login?redirect=${encodeURIComponent(redirect)}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const pwError = validatePassword(password);
    if (pwError) {
      setError(pwError);
      return;
    }
    if (password !== confirm) {
      setError("Passwords don't match");
      return;
    }

    setLoading(true);
    try {
      const data = await apiClient.signup({
        name: name.trim(),
        email: email.trim(),
        password,
      });
      saveSession(data);
      sessionStorage.setItem("mm_mobile_onboarded", "1");
      router.push(redirect);
    } catch (err: any) {
      setError(err?.message || "Could not create your account. Please try again.");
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
        backHref={loginHref}
        badge="Free account"
        title="Create account"
        subtitle="Save scores and get AI tutor explanations"
        heightClass="h-40"
      />

      <div className="relative z-10 -mt-4 flex flex-1 flex-col px-4">
        <div className="rounded-2xl border border-white/80 bg-white/85 p-5 shadow-[0_8px_30px_rgba(15,23,42,0.06)] backdrop-blur-xl">
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="relative">
              <User
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                autoComplete="name"
                className="h-11 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
              />
            </div>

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
                className="h-11 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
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
                minLength={12}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (12+ chars, A-z, 0-9, !@#)"
                autoComplete="new-password"
                className="h-11 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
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

            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
              <input
                type={showConfirmPw ? "text" : "password"}
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Confirm password"
                autoComplete="new-password"
                className="h-11 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPw((s) => !s)}
                aria-label={showConfirmPw ? "Hide confirm password" : "Show confirm password"}
                className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-700"
              >
                {showConfirmPw ? (
                  <EyeOff className="h-4 w-4" strokeWidth={1.6} />
                ) : (
                  <Eye className="h-4 w-4" strokeWidth={1.6} />
                )}
              </button>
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
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 text-sm font-semibold text-white transition-colors hover:bg-black active:scale-[0.99] dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating account...
                </>
              ) : (
                <>
                  Create account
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
              text="signup_with"
              onCredential={handleGoogle}
              onError={setError}
              disabled={loading}
            />
          </form>
        </div>

        <p className="mt-4 text-center text-xs text-slate-600">
          Already have an account?{" "}
          <Link
            href={loginHref}
            className="inline-flex min-h-[44px] items-center px-1.5 font-semibold text-slate-700 hover:underline"
          >
            Log in
          </Link>
        </p>
      </div>
    </div>
  );
}
