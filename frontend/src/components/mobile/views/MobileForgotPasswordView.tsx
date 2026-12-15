"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Loader2, Mail } from "lucide-react";
import { apiClient } from "@/lib/api";
import { EmbeddedTopBanner } from "@/components/mobile/MobileShell";

export function MobileForgotPasswordView() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await apiClient.forgotPassword(email.trim());
      setSentMessage(
        res?.message ||
          "If the email exists, a password reset link has been sent."
      );
    } catch (err: any) {
      setError(
        err?.message || "Could not process your request. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col pb-8">
      <EmbeddedTopBanner
        imageSrc="/images/auth-bg1.webp"
        imageAlt="KP Nexora account recovery"
        backHref="/login"
        badge="Account recovery"
        title="Forgot password?"
        subtitle="Enter your email to request a reset token"
        heightClass="h-40"
      />

      <div className="relative z-10 -mt-4 flex flex-1 flex-col px-4">
        <div className="rounded-2xl border border-white/80 bg-white/85 p-5 shadow-[0_8px_30px_rgba(15,23,42,0.06)] backdrop-blur-xl">
          {sentMessage ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-6 w-6" strokeWidth={1.75} />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  Check your email
                </h2>
                <p className="text-xs leading-relaxed text-slate-600">
                  {sentMessage}
                </p>
              </div>
              <Link
                href="/reset-password"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-700 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
              >
                Enter reset token
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </Link>
              <button
                type="button"
                onClick={() => setSentMessage(null)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900"
              >
                Try a different email
              </button>
            </div>
          ) : (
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
                    Sending reset request...
                  </>
                ) : (
                  <>
                    Send reset instructions
                    <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <div className="mt-5 space-y-2 text-center text-xs">
          <p>
            <Link
              href="/reset-password"
              className="font-medium text-slate-700 hover:underline"
            >
              Already have a reset token?
            </Link>
          </p>
          <p className="text-slate-600">
            Remembered it?{" "}
            <Link
              href="/login"
              className="font-semibold text-slate-700 hover:underline"
            >
              Back to log in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
