"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogIn,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession, saveSession } from "@/lib/session";
import { EmbeddedTopBanner } from "@/components/mobile/MobileShell";

function MobileVerifyEmailInner() {
  const searchParams = useSearchParams();
  const [token, setToken] = useState("");
  const [needsLogin, setNeedsLogin] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const autoTried = useRef(false);

  const confirm = async (tok: string) => {
    const clean = tok.trim();
    if (!clean) {
      setError("Please enter your verification token.");
      return;
    }

    const session = getSession();
    if (!session?.access_token) {
      setNeedsLogin(true);
      return;
    }

    setVerifying(true);
    setError(null);
    try {
      const updatedUser = await apiClient.confirmEmailChange(clean);
      saveSession({ ...session, user: updatedUser });
      setVerifiedEmail(updatedUser.email);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to verify email change."
      );
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    const qToken = searchParams.get("token");
    if (qToken) {
      setToken(qToken);
      const session = getSession();
      if (!session?.access_token) {
        setNeedsLogin(true);
        return;
      }
      if (!autoTried.current) {
        autoTried.current = true;
        void confirm(qToken);
      }
    } else if (!getSession()?.access_token) {
      setNeedsLogin(true);
    }
  }, [searchParams]);

  const redirectTarget = token
    ? `/verify-email?token=${encodeURIComponent(token)}`
    : "/verify-email";

  return (
    <div className="flex flex-1 flex-col pb-8">
      <EmbeddedTopBanner
        imageSrc="/images/auth-bg1.webp"
        imageAlt="Verify new email"
        backHref="/profile"
        badge="Email verification"
        title="Verify new email"
        subtitle="Confirm your updated KP Nexora email address"
        heightClass="h-40"
      />

      <div className="relative z-10 -mt-4 flex flex-1 flex-col px-4">
        <div className="rounded-2xl border border-white/80 bg-white/85 p-5 shadow-[0_8px_30px_rgba(15,23,42,0.06)] backdrop-blur-xl">
          {needsLogin ? (
            <div className="space-y-4 text-center">
              <p className="text-xs leading-relaxed text-slate-600">
                Please log in to confirm your new email address.
              </p>
              <Link
                href={`/login?redirect=${encodeURIComponent(redirectTarget)}`}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white"
              >
                <LogIn className="h-4 w-4" strokeWidth={1.75} />
                Log in to verify
              </Link>
            </div>
          ) : verifiedEmail ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-6 w-6" strokeWidth={1.75} />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  Email updated
                </h2>
                <p className="text-xs text-slate-600">
                  Your account email is now{" "}
                  <span className="font-semibold text-slate-900">
                    {verifiedEmail}
                  </span>
                  .
                </p>
              </div>
              <Link
                href="/profile"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white"
              >
                Back to profile
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </Link>
            </div>
          ) : verifying ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-slate-700" />
              <p className="text-xs font-medium text-slate-600">
                Confirming your new email...
              </p>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void confirm(token);
              }}
              className="space-y-3"
            >
              <div className="relative">
                <KeyRound
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  strokeWidth={1.6}
                />
                <input
                  type="text"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste verification token"
                  className="h-11 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white"
              >
                Confirm email change
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function MobileVerifyEmailView() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
          Loading...
        </div>
      }
    >
      <MobileVerifyEmailInner />
    </Suspense>
  );
}
