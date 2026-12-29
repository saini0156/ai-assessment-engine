"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, Lock, Mail } from "lucide-react";
import { apiClient } from "@/lib/api";
import { captureReferralFromUrl, clearStoredReferralCode, getStoredReferralCode } from "@/lib/referral";
import { saveSession } from "@/lib/session";
import { AuthShell } from "@/components/auth/AuthShell";
import { AuthField } from "@/components/auth/AuthField";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { MobileLoginView } from "@/components/mobile/views/MobileLoginView";

// Where to go after logging in: ?redirect=/quiz/new, but only for paths inside the site
function getRedirectTarget(): string {
  const target = new URLSearchParams(window.location.search).get("redirect");
  return target && target.startsWith("/") && !target.startsWith("//") ? target : "/";
}

function DesktopLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redirect, setRedirect] = useState("/");

  // Read the redirect & any ?ref= code after the page loads
  useEffect(() => {
    setRedirect(getRedirectTarget());
    captureReferralFromUrl();
  }, []);

  const signupHref =
    redirect === "/" ? "/signup" : `/signup?redirect=${encodeURIComponent(redirect)}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const data = await apiClient.login({ email: email.trim(), password });
      saveSession(data);
      router.push(redirect);
    } catch (err: any) {
      setError(err.message || "Could not log you in. Please try again.");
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
        router.push(redirect);
      } catch (err: any) {
        setError(err.message || "Google sign-in failed. Please try again.");
        setLoading(false);
      }
    },
    [router, redirect]
  );

  return (
    <AuthShell
      headline="Welcome back."
      text="Log in to practise your topics, take timed quizzes and get instant help from the AI tutor."
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <h2 className="text-4xl font-extrabold tracking-tight text-black">Log in</h2>
          <p className="mt-2 text-stone-600">Welcome back. Enter your details to continue.</p>
        </div>

        <GoogleButton
          text="signin_with"
          onCredential={handleGoogle}
          onError={setError}
          disabled={loading}
        />

        <div className="flex items-center gap-4 text-xs text-stone-500">
          <span className="h-px flex-1 bg-stone-200" />
          or log in with email
          <span className="h-px flex-1 bg-stone-200" />
        </div>

        <AuthField
          id="email"
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          icon={Mail}
          placeholder="you@example.com"
          autoComplete="email"
        />

        <AuthField
          id="password"
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          icon={Lock}
          placeholder="Enter your password"
          autoComplete="current-password"
        />

        <div className="flex justify-end -mt-2">
          <Link
            href="/forgot-password"
            className="text-sm font-medium text-stone-600 transition hover:text-black hover:underline"
          >
            Forgot password?
          </Link>
        </div>

        {error && (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="inline-flex w-full items-center justify-center gap-2.5 rounded-full bg-[#2F3E46] py-4 text-base font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              Logging in...
            </>
          ) : (
            <>
              Log in
              <ArrowRight className="h-5 w-5" />
            </>
          )}
        </button>

        <p className="text-center text-sm text-[#5C6B64] dark:text-stone-400">
          Don&apos;t have an account?{" "}
          <Link href={signupHref} className="font-bold text-[#2F3E46] hover:underline dark:text-amber-400">
            Sign up
          </Link>
        </p>

        <p className="text-center">
          <Link href="/" className="text-sm text-[#5C6B64] transition hover:text-[#1A2320] dark:text-stone-400 dark:hover:text-white">
            Continue browsing as guest
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <ResponsiveView
      desktop={<DesktopLoginPage />}
      mobile={<MobileLoginView />}
    />
  );
}