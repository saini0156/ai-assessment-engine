"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { validatePassword } from "@/lib/password";
import { AuthShell } from "@/components/auth/AuthShell";
import { AuthField } from "@/components/auth/AuthField";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { MobileResetPasswordView } from "@/components/mobile/views/MobileResetPasswordView";

function DesktopResetPasswordInner() {
  const searchParams = useSearchParams();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    const qToken = searchParams.get("token");
    if (qToken) setToken(qToken);
  }, [searchParams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!token.trim()) {
      setError("Please enter your reset token");
      return;
    }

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
      const res = await apiClient.resetPassword({
        token: token.trim(),
        password,
        confirm_password: confirm,
      });
      setSuccessMessage(
        res?.message || "Password has been reset successfully. Please log in."
      );
    } catch (err: any) {
      setError(err?.message || "Failed to reset password. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      image="/images/auth-bg2.webp"
      headline="Choose a new password."
      text="Paste your reset token and pick a strong 12+ character password to regain access."
    >
      <div className="space-y-5">
        <div>
          <h2 className="text-4xl font-extrabold tracking-tight text-black">
            Reset password
          </h2>
          <p className="mt-2 text-stone-600">
            Enter your reset token and new password below.
          </p>
        </div>

        {successMessage ? (
          <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
              <p className="text-sm font-medium text-emerald-900">
                {successMessage}
              </p>
            </div>
            <Link
              href="/login"
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#2F3E46] py-3.5 text-sm font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950"
            >
              Log in with new password
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <AuthField
              id="reset-token"
              label="Reset token"
              value={token}
              onChange={setToken}
              icon={KeyRound}
              placeholder="Paste token from email"
              autoComplete="one-time-code"
            />

            <AuthField
              id="reset-password"
              label="New password"
              type="password"
              value={password}
              onChange={setPassword}
              icon={Lock}
              placeholder="At least 12 characters"
              autoComplete="new-password"
              minLength={12}
            />

            <AuthField
              id="reset-confirm"
              label="Confirm password"
              type="password"
              value={confirm}
              onChange={setConfirm}
              icon={Lock}
              placeholder="Re-enter your new password"
              autoComplete="new-password"
              minLength={12}
            />

            {error && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-2.5 rounded-full bg-[#2F3E46] py-4 text-base font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Resetting password...
                </>
              ) : (
                <>
                  Reset password
                  <ArrowRight className="h-5 w-5" />
                </>
              )}
            </button>
          </form>
        )}

        <p className="text-center text-sm text-[#5C6B64] dark:text-stone-400">
          <Link href="/login" className="font-bold text-[#2F3E46] hover:underline dark:text-amber-400">
            Back to log in
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}

function DesktopResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-stone-500">Loading...</div>
      }
    >
      <DesktopResetPasswordInner />
    </Suspense>
  );
}

export default function ResetPasswordPage() {
  return (
    <ResponsiveView
      desktop={<DesktopResetPasswordPage />}
      mobile={<MobileResetPasswordView />}
    />
  );
}
