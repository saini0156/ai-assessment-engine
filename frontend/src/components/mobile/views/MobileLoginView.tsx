"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Loader2, Lock, Mail } from "lucide-react";
import { apiClient } from "@/lib/api";
import { captureReferralFromUrl, clearStoredReferralCode, getStoredReferralCode } from "@/lib/referral";
import { saveSession } from "@/lib/session";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { MobileTopBar } from "@/components/mobile/MobileShell";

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
    captureReferralFromUrl();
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
        const storedRef = getStoredReferralCode().trim() || undefined;
        const data = await apiClient.googleLogin(credential, storedRef);
        clearStoredReferralCode();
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
      <MobileTopBar title="Sign in" backHref="/" />

      <div className="flex flex-1 flex-col justify-center gap-4 p-4">
        <div
          className="anim-enter rounded-[26px] p-5 space-y-4"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
          }}
        >
          <div className="space-y-1 text-center">
            <svg className="float-art mx-auto" width="110" height="72" viewBox="0 0 120 76" fill="none">
              <circle cx="60" cy="38" r="32" fill="var(--s8-sage-soft)" />
              <path d="M26 48L48 26L74 42L96 20" stroke="var(--s8-sage)" strokeWidth="1.8" strokeDasharray="3 3" />
              <circle cx="26" cy="48" r="4" fill="var(--s8-sage)" />
              <circle cx="48" cy="26" r="5" fill="var(--s8-primary)" />
              <circle cx="74" cy="42" r="4" fill="var(--s8-ok)" />
              <circle cx="96" cy="20" r="3.5" fill="var(--s8-sage)" />
            </svg>
            <h1 className="text-base font-extrabold tracking-tight">
              Welcome back to KP Nexora
            </h1>
            <p className="text-xs" style={{ color: "var(--s8-muted)" }}>
              Sign in to sync your quizzes, XP &amp; private notes
            </p>
          </div>

          <GoogleButton
            text="continue_with"
            onCredential={handleGoogle}
            onError={setError}
            disabled={loading}
          />

          <div className="flex items-center gap-3 text-[11px]" style={{ color: "var(--s8-muted)" }}>
            <span className="h-px flex-1" style={{ backgroundColor: "var(--s8-border)" }} />
            or email sign in
            <span className="h-px flex-1" style={{ backgroundColor: "var(--s8-border)" }} />
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="relative">
              <Mail
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--s8-muted)" }}
                strokeWidth={1.6}
              />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                autoComplete="email"
                className="h-12 w-full rounded-full pl-10 pr-4 text-sm focus:outline-none"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  border: "1px solid var(--ob-border)",
                  color: "var(--ob-text)",
                }}
              />
            </div>

            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--s8-muted)" }}
                strokeWidth={1.6}
              />
              <input
                type={showPw ? "text" : "password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                autoComplete="current-password"
                className="h-12 w-full rounded-full pl-10 pr-11 text-sm focus:outline-none"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  border: "1px solid var(--ob-border)",
                  color: "var(--ob-text)",
                }}
              />
              <button
                type="button"
                onClick={() => setShowPw((s) => !s)}
                aria-label={showPw ? "Hide password" : "Show password"}
                className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center"
                style={{ color: "var(--s8-muted)" }}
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
                className="inline-flex min-h-[44px] items-center px-1 text-xs font-semibold hover:underline"
                style={{ color: "var(--s8-sage)" }}
              >
                Forgot password?
              </Link>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-2xl p-3 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--s8-danger-soft)",
                  color: "var(--s8-danger)",
                }}
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="tap-btn flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-extrabold disabled:opacity-60"
              style={{
                backgroundColor: "var(--ob-pill)",
                color: "var(--ob-pill-fg)",
              }}
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Signing in...
                </>
              ) : (
                <>
                  Sign In
                  <ArrowRight className="h-4 w-4" strokeWidth={1.85} />
                </>
              )}
            </button>
          </form>
        </div>

        <div className="space-y-1 text-center text-xs">
          <p style={{ color: "var(--s8-muted)" }}>
            New to KP Nexora?{" "}
            <Link
              href={signupHref}
              className="inline-flex min-h-[44px] items-center px-1.5 font-bold hover:underline"
              style={{ color: "var(--s8-sage)" }}
            >
              Create account
            </Link>
          </p>
          <p className="flex items-center justify-center">
            <Link
              href="/"
              onClick={() => sessionStorage.setItem("mm_mobile_onboarded", "1")}
              className="inline-flex min-h-[44px] items-center px-3 font-medium"
              style={{ color: "var(--s8-muted)" }}
            >
              Browse as guest
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
