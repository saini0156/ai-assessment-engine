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
import { AuthShell } from "@/components/auth/AuthShell";
import { AuthField } from "@/components/auth/AuthField";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { MobileVerifyEmailView } from "@/components/mobile/views/MobileVerifyEmailView";

function DesktopVerifyEmailInner() {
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
    <AuthShell
      headline="Confirm your new email."
      text="Verify your email change link to update your KP Nexora login address."
    >
      <div className="space-y-5">
        <div>
          <h2 className="text-4xl font-extrabold tracking-tight text-[#1A2320] dark:text-white">
            Verify email
          </h2>
          <p className="mt-2 text-[#5C6B64] dark:text-stone-400">
            Confirming your updated email address.
          </p>
        </div>

        {needsLogin ? (
          <div className="space-y-4 rounded-2xl border border-[#E1E5DF] bg-[#EDF1EE] p-5 dark:border-white/15 dark:bg-[#24211F]">
            <p className="text-sm text-[#1A2320] dark:text-stone-200">
              Please sign in first to confirm your email change.
            </p>
            <Link
              href={`/login?redirect=${encodeURIComponent(redirectTarget)}`}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#2F3E46] py-3.5 text-sm font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950"
            >
              <LogIn className="h-4 w-4" />
              Log in to verify
            </Link>
          </div>
        ) : verifiedEmail ? (
          <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
              <div>
                <p className="text-sm font-bold text-emerald-900">
                  Email address updated
                </p>
                <p className="mt-1 text-sm text-emerald-800">
                  Your account email is now <strong>{verifiedEmail}</strong>.
                </p>
              </div>
            </div>
            <Link
              href="/profile"
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#2F3E46] py-3.5 text-sm font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950"
            >
              Back to profile
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : verifying ? (
          <div className="flex items-center gap-3 rounded-xl border border-stone-200 bg-stone-50 p-5">
            <Loader2 className="h-5 w-5 animate-spin text-black" />
            <p className="text-sm font-medium text-stone-700">
              Verifying your new email address...
            </p>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void confirm(token);
            }}
            className="space-y-4"
          >
            <AuthField
              id="verify-email-token"
              label="Verification token"
              value={token}
              onChange={setToken}
              icon={KeyRound}
              placeholder="Paste token from verification email"
              autoComplete="one-time-code"
            />

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-2.5 rounded-full bg-[#2F3E46] py-4 text-base font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950"
            >
              Confirm email change
              <ArrowRight className="h-5 w-5" />
            </button>
          </form>
        )}

        <p className="text-center text-sm text-[#5C6B64] dark:text-stone-400">
          <Link href="/profile" className="font-bold text-[#2F3E46] hover:underline dark:text-amber-400">
            Go to profile
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}

function DesktopVerifyEmailPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-stone-500">Loading...</div>
      }
    >
      <DesktopVerifyEmailInner />
    </Suspense>
  );
}

export default function VerifyEmailPage() {
  return (
    <ResponsiveView
      desktop={<DesktopVerifyEmailPage />}
      mobile={<MobileVerifyEmailView />}
    />
  );
}
