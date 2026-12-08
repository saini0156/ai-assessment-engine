"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, Lock, Mail, User } from "lucide-react";
import { apiClient } from "@/lib/api";
import { saveSession } from "@/lib/session";
import { AuthShell } from "@/components/auth/AuthShell";
import { AuthField } from "@/components/auth/AuthField";
import { GoogleButton } from "@/components/auth/GoogleButton";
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redirect, setRedirect] = useState("/");

  // Read the redirect after the page loads (window isn't available on the server)
  useEffect(() => {
    setRedirect(getRedirectTarget());
  }, []);

  const loginHref =
    redirect === "/" ? "/login" : `/login?redirect=${encodeURIComponent(redirect)}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const validatePassword = (pw: string): string | null => {
      if (pw.length < 12) return "At least 12 characters";
      if (!/[A-Z]/.test(pw)) return "Needs uppercase";
      if (!/[a-z]/.test(pw)) return "Needs lowercase";
      if (!/\d/.test(pw)) return "Needs number";
      if (!/[!@#$%^&*]/.test(pw)) return "Needs special char (!@#$%^&*)";
      if (/1234|abcd|password/i.test(pw)) return "Too common";
      if (/(.)\1{3,}/.test(pw)) return "No repeated chars";
      if (/1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|defg|efgh|fghi|ghij|hijk|ijkl|jklm|klmn|lmno|mnop|nopq|opqr|pqrs|qrst|rstu|stuv|tuvw|uvwx|vwxy|wxyz/i.test(pw)) return "No sequential chars";
      return null;
    };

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
      const data = await apiClient.signup({
        name: name.trim(),
        email: email.trim(),
        password,
      });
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
        const data = await apiClient.googleLogin(credential);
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
          placeholder="At least 8 characters"
          autoComplete="new-password"
          minLength={8}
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

        {error && (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="inline-flex w-full items-center justify-center gap-2.5 rounded-md bg-black py-4 text-base font-semibold text-white transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-60"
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

        <p className="text-center text-sm text-stone-600">
          Already have an account?{" "}
          <Link href={loginHref} className="font-bold text-black hover:underline">
            Log in
          </Link>
        </p>

        <p className="text-center">
          <Link href="/" className="text-sm text-stone-500 transition hover:text-black">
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