"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Loader2, Mail } from "lucide-react";
import { apiClient } from "@/lib/api";
import { AuthShell } from "@/components/auth/AuthShell";
import { AuthField } from "@/components/auth/AuthField";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { MobileForgotPasswordView } from "@/components/mobile/views/MobileForgotPasswordView";

function DesktopForgotPasswordPage() {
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
    <AuthShell
      headline="Recover your account."
      text="Enter the email linked to your KP Nexora account to receive password reset instructions."
    >
      <div className="space-y-5">
        <div>
          <h2 className="text-4xl font-extrabold tracking-tight text-black">
            Forgot password
          </h2>
          <p className="mt-2 text-stone-600">
            We&apos;ll send reset instructions if an account matches your email.
          </p>
        </div>

        {sentMessage ? (
          <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
              <p className="text-sm font-medium text-emerald-900">
                {sentMessage}
              </p>
            </div>
            <Link
              href="/reset-password"
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#2F3E46] py-3.5 text-sm font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950"
            >
              Reset password with token
              <ArrowRight className="h-4 w-4" />
            </Link>
            <button
              type="button"
              onClick={() => setSentMessage(null)}
              className="block w-full text-center text-sm text-stone-600 hover:text-black"
            >
              Try another email
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <AuthField
              id="forgot-email"
              label="Email"
              type="email"
              value={email}
              onChange={setEmail}
              icon={Mail}
              placeholder="you@example.com"
              autoComplete="email"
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
                  Sending request...
                </>
              ) : (
                <>
                  Send reset instructions
                  <ArrowRight className="h-5 w-5" />
                </>
              )}
            </button>
          </form>
        )}

        <div className="space-y-2 text-center text-sm text-[#5C6B64] dark:text-stone-400">
          <p>
            <Link
              href="/reset-password"
              className="font-semibold text-[#2F3E46] hover:underline dark:text-amber-400"
            >
              Already have a reset token?
            </Link>
          </p>
          <p>
            Remembered your password?{" "}
            <Link href="/login" className="font-bold text-[#2F3E46] hover:underline dark:text-amber-400">
              Back to log in
            </Link>
          </p>
        </div>
      </div>
    </AuthShell>
  );
}

export default function ForgotPasswordPage() {
  return (
    <ResponsiveView
      desktop={<DesktopForgotPasswordPage />}
      mobile={<MobileForgotPasswordView />}
    />
  );
}
