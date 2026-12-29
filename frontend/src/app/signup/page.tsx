"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, Lock, Mail, User } from "lucide-react";
import { apiClient } from "@/lib/api";
import { validatePassword } from "@/lib/password";
import { captureReferralFromUrl, clearStoredReferralCode, getStoredReferralCode } from "@/lib/referral";
import { saveSession } from "@/lib/session";
import { AuthShell } from "@/components/auth/AuthShell";
import { AuthField } from "@/components/auth/AuthField";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { ReferralCodeInput } from "@/components/auth/ReferralCodeInput";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { MobileSignupView } from "@/components/mobile/views/MobileSignupView";

// Where to go after signing up: ?redirect=/quiz/new, but only for paths inside the site
function getRedirectTarget(): string {
  const target = new URLSearchParams(window.location.search).get("redirect");
  return target && target.startsWith("/") && !target.startsWith("//") ? target : "/";
}

function DesktopSignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [referralCode, setReferralCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redirect, setRedirect] = useState("/");

  // Read the redirect & ?ref= referral code after page loads
  useEffect(() => {
    setRedirect(getRedirectTarget());
    const ref = captureReferralFromUrl();
    if (ref) setReferralCode(ref);
  }, []);

  const loginHref =
    redirect === "/" ? "/login" : `/login?redirect=${encodeURIComponent(redirect)}`;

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
      router.push(redirect);
    } catch (err: any) {
      setError(err.message || "Could not create your account. Please try again.");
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
        router.push(redirect);
      } catch (err: any) {
        setError(err.message || "Google sign-in failed. Please try again.");
        setLoading(false);
      }
    },
    [router, redirect, referralCode]
  );

  return (
    <AuthShell
      image="/images/auth-bg2.webp"
      headline="Start practising smarter."
      text="Create your account to turn syllabus topics into quizzes, see your score right away and learn from every mistake with the AI tutor."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <h2 className="text-4xl font-extrabold tracking-tight text-black">Sign up</h2>
          <p className="mt-2 text-stone-600">Create your account in less than a minute.</p>
        </div>

        <GoogleButton
          text="signup_with"
          onCredential={handleGoogle}
          onError={setError}
          disabled={loading}
        />

        <div className="flex items-center gap-4 text-xs text-stone-500">
          <span className="h-px flex-1 bg-stone-200" />
          or sign up with email
          <span className="h-px flex-1 bg-stone-200" />
        </div>

        <AuthField
          id="name"
          label="Full name"
          value={name}
          onChange={setName}
          icon={User}
          placeholder="Your name"
          autoComplete="name"
        />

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
          placeholder="At least 12 characters"
          autoComplete="new-password"
          minLength={12}
        />

        <AuthField
          id="confirm"
          label="Confirm password"
          type="password"
          value={confirm}
          onChange={setConfirm}
          icon={Lock}
          placeholder="Re-enter your password"
          autoComplete="new-password"
        />

        <ReferralCodeInput
          value={referralCode}
          onChange={setReferralCode}
          variant="desktop"
          disabled={loading}
        />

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
              Creating account...
            </>
          ) : (
            <>
              Create account
              <ArrowRight className="h-5 w-5" />
            </>
          )}
        </button>

        <p className="text-center text-sm text-[#5C6B64] dark:text-stone-400">
          Already have an account?{" "}
          <Link href={loginHref} className="font-bold text-[#2F3E46] hover:underline dark:text-amber-400">
            Log in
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

export default function SignupPage() {
  return (
    <ResponsiveView
      desktop={<DesktopSignupPage />}
      mobile={<MobileSignupView />}
    />
  );
}