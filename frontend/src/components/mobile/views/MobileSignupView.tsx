"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Loader2, Lock, Mail, User } from "lucide-react";
import { apiClient } from "@/lib/api";
import { validatePassword } from "@/lib/password";
import { captureReferralFromUrl, clearStoredReferralCode, getStoredReferralCode } from "@/lib/referral";
import { saveSession } from "@/lib/session";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { ReferralCodeInput } from "@/components/auth/ReferralCodeInput";
import { MobileTopBar } from "@/components/mobile/MobileShell";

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
  const [referralCode, setReferralCode] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redirect, setRedirect] = useState("/");

  useEffect(() => {
    setRedirect(getRedirectTarget());
    const ref = captureReferralFromUrl();
    if (ref) setReferralCode(ref);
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
      const activeRef = (referralCode || getStoredReferralCode()).trim() || undefined;
      const data = await apiClient.signup({
        name: name.trim(),
        email: email.trim(),
        password,
        referral_code: activeRef,
      });
      clearStoredReferralCode();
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
        const activeRef = (referralCode || getStoredReferralCode()).trim() || undefined;
        const data = await apiClient.googleLogin(credential, activeRef);
        clearStoredReferralCode();
        saveSession(data);
        sessionStorage.setItem("mm_mobile_onboarded", "1");
        router.push(redirect);
      } catch (err: any) {
        setError(err?.message || "Google sign-in failed. Please try again.");
        setLoading(false);
      }
    },
    [router, redirect, referralCode]
  );

  return (
    <div className="flex flex-1 flex-col pb-8">
      <MobileTopBar title="Create account" backHref={loginHref} />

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
              Join KP Nexora
            </h1>
            <p className="text-xs" style={{ color: "var(--s8-muted)" }}>
              Save quiz scores, badges &amp; AI tutor explanations
            </p>
          </div>

          <GoogleButton
            text="signup_with"
            onCredential={handleGoogle}
            onError={setError}
            disabled={loading}
          />

          <div className="flex items-center gap-3 text-[11px]" style={{ color: "var(--s8-muted)" }}>
            <span className="h-px flex-1" style={{ backgroundColor: "var(--s8-border)" }} />
            or create with email
            <span className="h-px flex-1" style={{ backgroundColor: "var(--s8-border)" }} />
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="relative">
              <User
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--s8-muted)" }}
                strokeWidth={1.6}
              />
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                autoComplete="name"
                className="h-11 w-full rounded-full pl-10 pr-4 text-sm focus:outline-none"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  border: "1px solid var(--ob-border)",
                  color: "var(--ob-text)",
                }}
              />
            </div>

            <div className="relative">
              <Mail
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--ob-muted)" }}
                strokeWidth={1.6}
              />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                autoComplete="email"
                className="h-11 w-full rounded-full pl-10 pr-4 text-sm focus:outline-none"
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
                style={{ color: "var(--ob-muted)" }}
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
                className="h-11 w-full rounded-full pl-10 pr-11 text-sm focus:outline-none"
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
                style={{ color: "var(--ob-muted)" }}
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
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--ob-muted)" }}
                strokeWidth={1.6}
              />
              <input
                type={showConfirmPw ? "text" : "password"}
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Confirm password"
                autoComplete="new-password"
                className="h-11 w-full rounded-full pl-10 pr-11 text-sm focus:outline-none"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  border: "1px solid var(--ob-border)",
                  color: "var(--ob-text)",
                }}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPw((s) => !s)}
                aria-label={showConfirmPw ? "Hide confirm password" : "Show confirm password"}
                className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center"
                style={{ color: "var(--s8-muted)" }}
              >
                {showConfirmPw ? (
                  <EyeOff className="h-4 w-4" strokeWidth={1.6} />
                ) : (
                  <Eye className="h-4 w-4" strokeWidth={1.6} />
                )}
              </button>
            </div>

            <ReferralCodeInput
              value={referralCode}
              onChange={setReferralCode}
              variant="mobile"
              disabled={loading}
            />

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
                  Creating account...
                </>
              ) : (
                <>
                  Create account
                  <ArrowRight className="h-4 w-4" strokeWidth={1.85} />
                </>
              )}
            </button>
          </form>
        </div>

        <p className="text-center text-xs" style={{ color: "var(--s8-muted)" }}>
          Already have an account?{" "}
          <Link
            href={loginHref}
            className="inline-flex min-h-[44px] items-center px-1.5 font-bold hover:underline"
            style={{ color: "var(--s8-sage)" }}
          >
            Log in
          </Link>
        </p>
      </div>
    </div>
  );
}
