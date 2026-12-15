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
import { EmbeddedTopBanner } from "@/components/mobile/MobileShell";

function MobileResetPasswordInner() {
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
    <div className="flex flex-1 flex-col pb-8">
      <EmbeddedTopBanner
        imageSrc="/images/auth-bg2.webp"
        imageAlt="Reset KP Nexora password"
        backHref="/forgot-password"
        badge="Account recovery"
        title="Set new password"
        subtitle="Use your reset token and choose a 12+ character password"
        heightClass="h-40"
      />

      <div className="relative z-10 -mt-4 flex flex-1 flex-col px-4">
        <div className="rounded-2xl border border-white/80 bg-white/85 p-5 shadow-[0_8px_30px_rgba(15,23,42,0.06)] backdrop-blur-xl">
          {successMessage ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-6 w-6" strokeWidth={1.75} />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  Password updated
                </h2>
                <p className="text-xs leading-relaxed text-slate-600">
                  {successMessage}
                </p>
              </div>
              <Link
                href="/login"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
              >
                Log in with new password
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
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
                  placeholder="Reset token"
                  autoComplete="one-time-code"
                  className="h-11 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
                />
              </div>

              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  strokeWidth={1.6}
                />
                <input
                  type="password"
                  required
                  minLength={12}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="New password (12+ chars, A-z, 0-9, !@#)"
                  autoComplete="new-password"
                  className="h-11 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
                />
              </div>

              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  strokeWidth={1.6}
                />
                <input
                  type="password"
                  required
                  minLength={12}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Confirm new password"
                  autoComplete="new-password"
                  className="h-11 w-full rounded-xl border border-slate-900/10 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-700"
                />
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
                    Resetting password...
                  </>
                ) : (
                  <>
                    Reset password
                    <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <p className="mt-5 text-center text-xs text-slate-600">
          <Link href="/login" className="font-semibold text-slate-700 hover:underline">
            Back to log in
          </Link>
        </p>
      </div>
    </div>
  );
}

export function MobileResetPasswordView() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
          Loading...
        </div>
      }
    >
      <MobileResetPasswordInner />
    </Suspense>
  );
}
