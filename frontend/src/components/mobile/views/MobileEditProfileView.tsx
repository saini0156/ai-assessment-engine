"use client";

import { useEffect, useState } from "react";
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
import { readAvatarFile, validateAvatarInput } from "@/lib/avatar";
import { validatePassword } from "@/lib/password";
import { getSession, saveSession } from "@/lib/session";
import {
  EmbeddedTopBanner,
  MobileBottomNav,
} from "@/components/mobile/MobileShell";
import { MobileDropdown } from "@/components/mobile/MobileDropdown";
import { GdprPrivacySection } from "@/components/profile/GdprPrivacySection";
import type { AuthUser, TutorLanguage } from "@/types";

const FALLBACK_LANGUAGES: TutorLanguage[] = [
  { code: "Auto", label: "Auto (Match Question)", native_name: "Auto", script_group: "auto" },
  { code: "English", label: "English", native_name: "English", script_group: "latin" },
  { code: "Hindi", label: "Hindi", native_name: "हिंदी", script_group: "indic" },
  { code: "Hinglish", label: "Hinglish", native_name: "Hinglish", script_group: "latin" },
];

export function MobileEditProfileView() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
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
      setProfileNotice({ type: "ok", text: "Profile updated." });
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
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-slate-700" />
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      <EmbeddedTopBanner
        imageSrc="/images/banner.webp"
        imageAlt="Edit profile backdrop"
        backHref="/history"
        badge="Account settings"
        title="Manage profile"
        subtitle={user?.email || "Update details, password, and email"}
        heightClass="h-36"
      />

      <div className="relative z-10 -mt-4 flex-1 space-y-4 px-4 pb-6">
        {/* Profile Details Form */}
        <form
          onSubmit={handleSaveProfile}
          className="space-y-3.5 rounded-2xl border border-white/80 bg-white/85 p-4 shadow-[0_8px_28px_rgba(15,23,42,0.06)] backdrop-blur-xl"
        >
          <div className="flex items-center gap-3.5">
            {avatarUrl && !validateAvatarInput(avatarUrl) ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={avatarUrl}
                alt={fullName || "Avatar"}
                className="h-14 w-14 shrink-0 rounded-2xl object-cover shadow-sm"
              />
            ) : (
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-slate-700 text-lg font-semibold text-white">
                {(fullName || user?.name || "U").charAt(0).toUpperCase()}
              </span>
            )}
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3 py-1.5 text-xs font-semibold text-slate-700">
                <Camera className="h-3.5 w-3.5" strokeWidth={1.6} />
                Upload photo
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
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                  Clear
                </button>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="mp-avatar-url" className="block text-xs font-semibold text-slate-700">
              Avatar URL (optional)
            </label>
            <input
              id="mp-avatar-url"
              type="text"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://... or upload an image (max 300 KB)"
              className="mt-1 h-10 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="mp-name" className="block text-xs font-semibold text-slate-700">
              Full name
            </label>
            <div className="relative mt-1">
              <User
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
              <input
                id="mp-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] pl-9 pr-3 text-xs font-medium text-slate-900 focus:border-slate-700 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="mp-phone" className="block text-xs font-semibold text-slate-700">
              Phone (optional)
            </label>
            <div className="relative mt-1">
              <Phone
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                strokeWidth={1.6}
              />
              <input
                id="mp-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="h-10 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] pl-9 pr-3 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="mp-lang" className="block text-xs font-semibold text-slate-700">
              Preferred language
            </label>
            <div className="mt-1">
              <MobileDropdown
                id="mp-lang"
                icon={<Languages className="h-4 w-4" strokeWidth={1.6} />}
                value={preferredLanguage}
                disabled={savingLang}
                options={[
                  ...languages.map((l) => ({
                    value: l.code,
                    label:
                      l.code === "Auto"
                        ? "Auto (Match Question)"
                        : l.native_name && l.native_name !== l.label
                          ? `${l.label} · ${l.native_name}`
                          : l.label,
                  })),
                  ...(preferredLanguage &&
                  !languages.some((l) => l.code === preferredLanguage)
                    ? [{ value: preferredLanguage, label: preferredLanguage }]
                    : []),
                ]}
                onChange={(val) => void handleLanguageChange(val)}
                triggerClassName="h-10"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="mp-bio" className="block text-xs font-semibold text-slate-700">
                Bio (optional)
              </label>
              <span className="text-[11px] tabular-nums text-slate-400">
                {bio.length}/500
              </span>
            </div>
            <textarea
              id="mp-bio"
              rows={3}
              maxLength={500}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="What exams or subjects are you preparing for?"
              className="mt-1 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
            />
          </div>

          {profileNotice && (
            <div
              role="status"
              className={`rounded-xl border p-2.5 text-xs font-medium ${
                profileNotice.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-rose-200 bg-rose-50 text-rose-700"
              }`}
            >
              {profileNotice.text}
            </div>
          )}

          <button
            type="submit"
            disabled={savingProfile}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 text-sm font-semibold text-white transition-colors hover:bg-black dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 disabled:opacity-60"
          >
            {savingProfile ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving...
              </>
            ) : (
              "Save profile"
            )}
          </button>
        </form>

        {/* Change Password */}
        <form
          onSubmit={handleChangePassword}
          className="space-y-3 rounded-2xl border border-slate-900/[0.08] bg-white p-4 shadow-sm"
        >
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-slate-700" strokeWidth={1.6} />
            <h2 className="text-sm font-semibold text-slate-900">Change password</h2>
          </div>

          <input
            type="password"
            required
            value={currentPw}
            onChange={(e) => setCurrentPw(e.target.value)}
            placeholder="Current password"
            autoComplete="current-password"
            className="h-10 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
          />

          <input
            type="password"
            required
            minLength={12}
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            placeholder="New password (12+ chars, A-z, 0-9, !@#)"
            autoComplete="new-password"
            className="h-10 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
          />

          <input
            type="password"
            required
            minLength={12}
            value={confirmPw}
            onChange={(e) => setConfirmPw(e.target.value)}
            placeholder="Confirm new password"
            autoComplete="new-password"
            className="h-10 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
          />

          {pwNotice && (
            <div
              role="status"
              className={`rounded-xl border p-2.5 text-xs font-medium ${
                pwNotice.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-rose-200 bg-rose-50 text-rose-700"
              }`}
            >
              {pwNotice.text}
            </div>
          )}

          <button
            type="submit"
            disabled={savingPw}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-900/10 bg-slate-100 text-xs font-semibold text-slate-800 hover:bg-slate-200 disabled:opacity-60"
          >
            {savingPw ? <Loader2 className="h-4 w-4 animate-spin" /> : "Update password"}
          </button>
        </form>

        {/* Verified Email Change */}
        <form
          onSubmit={handleEmailChange}
          className="space-y-3 rounded-2xl border border-slate-900/[0.08] bg-white p-4 shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-slate-700" strokeWidth={1.6} />
              <h2 className="text-sm font-semibold text-slate-900">Change email</h2>
            </div>
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
              <ShieldCheck className="h-3 w-3 text-emerald-600" />
              Verified link
            </span>
          </div>

          <input
            type="email"
            required
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="New email address"
            autoComplete="email"
            className="h-10 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
          />

          <input
            type="password"
            value={emailPw}
            onChange={(e) => setEmailPw(e.target.value)}
            placeholder="Current password (if applicable)"
            autoComplete="current-password"
            className="h-10 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-700 focus:bg-white focus:outline-none"
          />

          {emailNotice && (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-xl border p-2.5 text-xs font-medium ${
                emailNotice.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-rose-200 bg-rose-50 text-rose-700"
              }`}
            >
              {emailNotice.type === "ok" && (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span>{emailNotice.text}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={savingEmail}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-900/10 bg-slate-100 text-xs font-semibold text-slate-800 hover:bg-slate-200 disabled:opacity-60"
          >
            {savingEmail ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              "Send verification email"
            )}
          </button>

          <p className="text-center text-[11px] text-slate-500">
            Have a verification token?{" "}
            <Link href="/verify-email" className="font-semibold text-slate-700 hover:underline">
              Verify email change
            </Link>
          </p>
        </form>

        <GdprPrivacySection variant="mobile" />
      </div>

      <MobileBottomNav />
    </div>
  );
}
