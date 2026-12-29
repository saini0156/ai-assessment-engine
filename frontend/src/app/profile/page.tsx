"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Camera,
  CheckCircle2,
  Languages,
  Loader2,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Trash2,
  User,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { fetchInsightsWithFallback } from "@/lib/insightsFallback";
import { readAvatarFile, validateAvatarInput } from "@/lib/avatar";
import { validatePassword } from "@/lib/password";
import { getSession, saveSession } from "@/lib/session";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { GenericPageSkeleton, ProfilePageSkeleton } from "@/components/ui/Skeletons";
import type { AuthUser, QuizInsightsResponse, TutorLanguage } from "@/types";

const MobileEditProfileView = dynamic(
  () => import("@/components/mobile/views/MobileEditProfileView").then((m) => m.MobileEditProfileView),
  { loading: () => <GenericPageSkeleton /> }
);

const GdprPrivacySection = dynamic(
  () => import("@/components/profile/GdprPrivacySection").then((m) => m.GdprPrivacySection),
  { loading: () => <div className="h-44 animate-pulse rounded-3xl bg-[#E1E5DF]/75 dark:bg-white/10" /> }
);

const FALLBACK_LANGUAGES: TutorLanguage[] = [
  { code: "Auto", label: "Auto (Match Question)", native_name: "Auto", script_group: "auto" },
  { code: "English", label: "English", native_name: "English", script_group: "latin" },
  { code: "Hindi", label: "Hindi", native_name: "हिंदी", script_group: "indic" },
  { code: "Hinglish", label: "Hinglish", native_name: "Hinglish", script_group: "latin" },
];

const inputClass =
  "w-full rounded-xl border border-[#E1E5DF] bg-[#F7F8F6] px-3.5 py-2.5 text-sm text-[#1A2320] placeholder:text-[#5C6B64]/70 transition focus:border-[#2F3E46] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#2F3E46] dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-amber-400";

function DesktopProfilePage() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [insights, setInsights] = useState<QuizInsightsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [bio, setBio] = useState("");
  const [preferredLanguage, setPreferredLanguage] = useState("Auto");
  const [savingLang, setSavingLang] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState("");
  const [languages, setLanguages] = useState<TutorLanguage[]>(FALLBACK_LANGUAGES);

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [savingPw, setSavingPw] = useState(false);
  const [pwNotice, setPwNotice] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const [newEmail, setNewEmail] = useState("");
  const [emailPw, setEmailPw] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailNotice, setEmailNotice] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    const session = getSession();
    if (!session?.access_token) {
      router.replace("/login?redirect=/profile");
      return;
    }

    const hydrate = (u: AuthUser) => {
      setUser(u);
      setFullName(u.name || "");
      setPhone(u.phone || "");
      setBio(u.bio || "");
      setPreferredLanguage(u.preferred_language?.trim() || "Auto");
      setAvatarUrl(u.avatar_url || "");
    };

    hydrate(session.user);

    apiClient
      .getMe()
      .then((me) => {
        const cur = getSession();
        if (cur) saveSession({ ...cur, user: me });
        hydrate(me);
      })
      .catch(() => {})
      .finally(() => setLoading(false));

    apiClient
      .getQuizLanguages()
      .then((res) => {
        if (res.languages?.length) setLanguages(res.languages);
      })
      .catch(() => {});

    fetchInsightsWithFallback()
      .then((ins) => {
        if (ins) setInsights(ins);
      })
      .catch(() => {});
  }, [router]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setProfileNotice(null);
    try {
      const dataUrl = await readAvatarFile(file);
      setAvatarUrl(dataUrl);
    } catch (err: unknown) {
      setProfileNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Could not load avatar.",
      });
    }
  };

  const handleLanguageChange = async (nextLang: string) => {
    setPreferredLanguage(nextLang);
    setSavingLang(true);
    setProfileNotice(null);
    try {
      const updated = await apiClient.updateProfile({
        preferred_language: nextLang,
      });
      const cur = getSession();
      if (cur) saveSession({ ...cur, user: updated });
      setUser(updated);
      await apiClient.getSubjects(nextLang).catch(() => {});
      setProfileNotice({
        type: "ok",
        text: "Preferred language updated.",
      });
    } catch (err: unknown) {
      setProfileNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to update preferred language.",
      });
    } finally {
      setSavingLang(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);

    if (!fullName.trim()) {
      setProfileNotice({ type: "error", text: "Full name is required." });
      return;
    }
    if (bio.length > 500) {
      setProfileNotice({ type: "error", text: "Bio cannot exceed 500 characters." });
      return;
    }
    const avatarErr = validateAvatarInput(avatarUrl);
    if (avatarErr) {
      setProfileNotice({ type: "error", text: avatarErr });
      return;
    }

    setSavingProfile(true);
    try {
      const updated = await apiClient.updateProfile({
        full_name: fullName.trim(),
        phone: phone.trim(),
        bio: bio.trim(),
        preferred_language: preferredLanguage.trim(),
        avatar_url: avatarUrl.trim(),
      });
      const cur = getSession();
      if (cur) saveSession({ ...cur, user: updated });
      setUser(updated);
      setProfileNotice({ type: "ok", text: "Profile updated successfully." });
    } catch (err: unknown) {
      setProfileNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to update profile.",
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwNotice(null);

    const pwErr = validatePassword(newPw);
    if (pwErr) {
      setPwNotice({ type: "error", text: pwErr });
      return;
    }
    if (newPw !== confirmPw) {
      setPwNotice({ type: "error", text: "Passwords don't match." });
      return;
    }

    setSavingPw(true);
    try {
      const res = await apiClient.changePassword({
        current_password: currentPw,
        new_password: newPw,
        confirm_password: confirmPw,
      });
      setCurrentPw("");
      setNewPw("");
      setConfirmPw("");
      setPwNotice({
        type: "ok",
        text: res?.message || "Password changed successfully.",
      });
    } catch (err: unknown) {
      setPwNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to change password.",
      });
    } finally {
      setSavingPw(false);
    }
  };

  const handleEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailNotice(null);

    if (!newEmail.trim()) {
      setEmailNotice({ type: "error", text: "Enter a new email address." });
      return;
    }

    setSavingEmail(true);
    try {
      const res = await apiClient.requestEmailChange({
        new_email: newEmail.trim(),
        ...(emailPw ? { current_password: emailPw } : {}),
      });
      setEmailPw("");
      setEmailNotice({
        type: "ok",
        text:
          res?.message ||
          "Verification link sent to your new email. Open it to confirm.",
      });
    } catch (err: unknown) {
      setEmailNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to request email change.",
      });
    } finally {
      setSavingEmail(false);
    }
  };

  if (loading && !user) {
    return <ProfilePageSkeleton />;
  }

  return (
    <div className="mx-auto w-full max-w-full space-y-6 px-2 py-4 sm:px-4">
      {/* Theme 08 Gradient Hero Header */}
      <section
        className="relative overflow-hidden rounded-3xl p-6 text-white sm:p-8"
        style={{ background: "var(--hdr-grad)", boxShadow: "var(--card-shadow)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            {avatarUrl && !validateAvatarInput(avatarUrl) ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={avatarUrl}
                alt={fullName || "Avatar"}
                className="h-16 w-16 shrink-0 rounded-full border-2 border-white/40 object-cover shadow-md"
              />
            ) : (
              <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-white/30 bg-white/15 text-xl font-bold text-white backdrop-blur-sm">
                {(fullName || user?.name || "U").charAt(0).toUpperCase()}
              </span>
            )}
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                {user?.name || "Your Profile"} — Profile &amp; Security
              </h1>
              <p className="mt-1 text-xs text-white/85 sm:text-sm">
                {user?.email} · Preferred Language: {preferredLanguage}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/history"
              className="rounded-full bg-white px-4 py-2 text-xs font-bold text-[#1A2320] shadow-sm transition hover:bg-[#EDF1EE]"
            >
              My quiz history →
            </Link>
            {user?.role === "admin" && (
              <Link
                href="/admin"
                className="rounded-full border border-white/35 bg-white/15 px-4 py-2 text-xs font-bold text-white backdrop-blur-sm transition hover:bg-white/25"
              >
                Admin Dashboard
              </Link>
            )}
          </div>
        </div>

        {insights && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/15 pt-4">
            <div className="flex flex-wrap items-center gap-2.5 text-xs font-bold">
              <span className="rounded-full bg-white/15 px-3 py-1.5 backdrop-blur-sm">
                🔥 {insights.current_streak_days}d Streak
              </span>
              <span className="rounded-full bg-white/15 px-3 py-1.5 tabular-nums backdrop-blur-sm">
                ⭐ {insights.total_xp} XP
              </span>
              <span className="rounded-full bg-white/15 px-3 py-1.5 backdrop-blur-sm">
                🏅 {insights.tier}
              </span>
            </div>
            <Link
              href="/history"
              className="text-xs font-bold text-white/95 underline-offset-4 hover:underline"
            >
              View Mastery &amp; Badges →
            </Link>
          </div>
        )}
      </section>

      {/* Edit Profile Card */}
      <form
        onSubmit={handleSaveProfile}
        className="space-y-6 rounded-3xl border border-[#E1E5DF] bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:p-8"
        style={{ boxShadow: "var(--card-shadow)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E1E5DF] pb-6 dark:border-slate-800">
          <div className="flex items-center gap-4">
            {avatarUrl && !validateAvatarInput(avatarUrl) ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={avatarUrl}
                alt={fullName || "Avatar"}
                className="h-14 w-14 shrink-0 rounded-2xl object-cover shadow-sm"
              />
            ) : (
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#2F3E46] text-lg font-bold text-white dark:bg-amber-500 dark:text-slate-950">
                {(fullName || user?.name || "U").charAt(0).toUpperCase()}
              </span>
            )}
            <div>
              <p className="text-base font-bold text-[#1A2320] dark:text-white">
                {user?.name || "Your Profile"}
              </p>
              <p className="text-xs text-[#5C6B64] dark:text-slate-400">{user?.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#E1E5DF] bg-[#EDF1EE] px-4 py-2 text-xs font-semibold text-[#1A2320] transition hover:bg-[#E1E5DF] dark:border-slate-700 dark:bg-slate-800 dark:text-white">
              <Camera className="h-4 w-4" />
              Upload avatar
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={handleAvatarUpload}
              />
            </label>
            {avatarUrl && (
              <button
                type="button"
                onClick={() => setAvatarUrl("")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-100"
              >
                <Trash2 className="h-4 w-4" />
                Remove
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="dp-name" className="block text-sm font-bold text-stone-900">
              Full name
            </label>
            <div className="relative mt-1.5">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                id="dp-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className={`${inputClass} pl-10`}
              />
            </div>
          </div>

          <div>
            <label htmlFor="dp-phone" className="block text-sm font-bold text-stone-900">
              Phone (optional)
            </label>
            <div className="relative mt-1.5">
              <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                id="dp-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className={`${inputClass} pl-10`}
              />
            </div>
          </div>

          <div>
            <label htmlFor="dp-lang" className="block text-sm font-bold text-stone-900">
              Preferred language
            </label>
            <div className="relative mt-1.5">
              <Languages className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <select
                id="dp-lang"
                value={preferredLanguage}
                disabled={savingLang}
                onChange={(e) => void handleLanguageChange(e.target.value)}
                className={`${inputClass} pl-10 disabled:opacity-60`}
              >
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.code === "Auto"
                      ? "Auto (Match Question)"
                      : l.native_name && l.native_name !== l.label
                        ? `${l.label} · ${l.native_name}`
                        : l.label}
                  </option>
                ))}
                {preferredLanguage &&
                  !languages.some((l) => l.code === preferredLanguage) && (
                    <option value={preferredLanguage}>{preferredLanguage}</option>
                  )}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="dp-avatar" className="block text-sm font-bold text-stone-900">
              Avatar URL (optional)
            </label>
            <input
              id="dp-avatar"
              type="text"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://... or upload PNG/JPEG/WebP/GIF (max 300 KB)"
              className={`${inputClass} mt-1.5`}
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="dp-bio" className="block text-sm font-bold text-stone-900">
              Bio (optional)
            </label>
            <span className="text-xs tabular-nums text-stone-400">
              {bio.length}/500
            </span>
          </div>
          <textarea
            id="dp-bio"
            rows={3}
            maxLength={500}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Tell us what subjects or exams you are preparing for"
            className={`${inputClass} mt-1.5`}
          />
        </div>

        {profileNotice && (
          <div
            role="status"
            className={`rounded-xl border p-3.5 text-sm font-medium ${
              profileNotice.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-red-200 bg-red-50 text-red-700"
            }`}
          >
            {profileNotice.text}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-2 rounded-xl bg-[#2F3E46] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 disabled:opacity-60"
          >
            {savingProfile ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving...
              </>
            ) : (
              "Save changes"
            )}
          </button>
        </div>
      </form>

      <div className="grid gap-6 md:grid-cols-2">
        {/* Change Password */}
        <form
          onSubmit={handleChangePassword}
          className="space-y-4 rounded-3xl border border-[#E1E5DF] bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          style={{ boxShadow: "var(--card-shadow)" }}
        >
          <div className="flex items-center gap-2">
            <Lock className="h-5 w-5 text-stone-800" />
            <h2 className="text-lg font-extrabold text-stone-900">
              Change password
            </h2>
          </div>

          <div>
            <label htmlFor="dp-cur-pw" className="block text-xs font-bold text-stone-700">
              Current password
            </label>
            <input
              id="dp-cur-pw"
              type="password"
              required
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              autoComplete="current-password"
              className={`${inputClass} mt-1`}
            />
          </div>

          <div>
            <label htmlFor="dp-new-pw" className="block text-xs font-bold text-stone-700">
              New password
            </label>
            <input
              id="dp-new-pw"
              type="password"
              required
              minLength={12}
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              placeholder="12+ chars, A-z, 0-9, special char"
              autoComplete="new-password"
              className={`${inputClass} mt-1`}
            />
          </div>

          <div>
            <label htmlFor="dp-conf-pw" className="block text-xs font-bold text-stone-700">
              Confirm new password
            </label>
            <input
              id="dp-conf-pw"
              type="password"
              required
              minLength={12}
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              autoComplete="new-password"
              className={`${inputClass} mt-1`}
            />
          </div>

          {pwNotice && (
            <div
              role="status"
              className={`rounded-xl border p-3 text-sm font-medium ${
                pwNotice.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-red-200 bg-red-50 text-red-700"
              }`}
            >
              {pwNotice.text}
            </div>
          )}

          <button
            type="submit"
            disabled={savingPw}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#2F3E46] py-3 text-sm font-semibold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 disabled:opacity-60"
          >
            {savingPw ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Updating...
              </>
            ) : (
              "Update password"
            )}
          </button>
        </form>

        {/* Verified Email Change */}
        <form
          onSubmit={handleEmailChange}
          className="space-y-4 rounded-3xl border border-[#E1E5DF] bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          style={{ boxShadow: "var(--card-shadow)" }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mail className="h-5 w-5 text-stone-800" />
              <h2 className="text-lg font-extrabold text-stone-900">
                Change email
              </h2>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" />
              Verified
            </span>
          </div>

          <p className="text-xs leading-relaxed text-stone-600">
            We&apos;ll send a confirmation link to your new email address before
            updating your account.
          </p>

          <div>
            <label htmlFor="dp-new-email" className="block text-xs font-bold text-stone-700">
              New email address
            </label>
            <input
              id="dp-new-email"
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="newemail@example.com"
              autoComplete="email"
              className={`${inputClass} mt-1`}
            />
          </div>

          <div>
            <label htmlFor="dp-email-pw" className="block text-xs font-bold text-stone-700">
              Current password (optional for Google accounts)
            </label>
            <input
              id="dp-email-pw"
              type="password"
              value={emailPw}
              onChange={(e) => setEmailPw(e.target.value)}
              autoComplete="current-password"
              className={`${inputClass} mt-1`}
            />
          </div>

          {emailNotice && (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-xl border p-3 text-sm font-medium ${
                emailNotice.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-red-200 bg-red-50 text-red-700"
              }`}
            >
              {emailNotice.type === "ok" && (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{emailNotice.text}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={savingEmail}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-[#E1E5DF] bg-[#EDF1EE] py-3 text-sm font-semibold text-[#1A2320] transition hover:bg-[#E1E5DF] dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700 disabled:opacity-60"
          >
            {savingEmail ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Sending link...
              </>
            ) : (
              "Send verification email"
            )}
          </button>

          <p className="text-center text-xs text-[#5C6B64] dark:text-slate-400">
            Already have a token?{" "}
            <Link href="/verify-email" className="font-bold text-[#2F3E46] hover:underline dark:text-amber-400">
              Verify email change
            </Link>
          </p>
        </form>
      </div>

      <GdprPrivacySection variant="desktop" />
    </div>
  );
}

export default function ProfilePage() {
  return (
    <ResponsiveView
      desktop={<DesktopProfilePage />}
      mobile={<MobileEditProfileView />}
    />
  );
}
