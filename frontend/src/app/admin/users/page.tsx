
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  KeyRound,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";

import { apiClient } from "@/lib/api";
import { readAvatarFile, validateAvatarInput } from "@/lib/avatar";
import { validatePassword } from "@/lib/password";
import { getSession, saveSession } from "@/lib/session";

import type {
  AdminUserHistoryItem,
  AdminUserListItem,
  SubscriptionPlan,
} from "@/types";

/* ----------------------------- helpers ----------------------------- */

function toDate(value: string): Date {
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value);
  return new Date(hasZone ? value : `${value}Z`);
}

function formatDate(value: string | null): string {
  if (!value) return "—";

  const d = toDate(value);
  if (isNaN(d.getTime())) return "—";

  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(value: string): string {
  const d = toDate(value);
  if (isNaN(d.getTime())) return "—";

  return d.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function scoreTone(score: number): string {
  if (score >= 70) return "bg-emerald-50 text-emerald-700";
  if (score >= 40) return "bg-amber-50 text-amber-700";
  return "bg-red-50 text-red-700";
}

function formatAvg(avg: number | null): string {
  return avg === null ? "—" : `${Math.round(avg * 10) / 10}%`;
}

const LEVEL_TONE: Record<string, string> = {
  Easy: "bg-emerald-50 text-emerald-700",
  Medium: "bg-amber-50 text-amber-700",
  Hard: "bg-red-50 text-red-700",
};

function generateCompliantPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const special = "!@#$%^&*";
  const all = upper + lower + digits + special;

  const pick = (pool: string) => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return pool[buf[0] % pool.length];
  };

  for (let attempt = 0; attempt < 20; attempt++) {
    const chars = [pick(upper), pick(lower), pick(digits), pick(special)];
    while (chars.length < 16) chars.push(pick(all));
    for (let i = chars.length - 1; i > 0; i--) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      const j = buf[0] % (i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    const candidate = chars.join("");
    if (!validatePassword(candidate)) return candidate;
  }
  return "KP Nexora!9xQp#72";
}

/* ------------------------- reset password modal ------------------------- */

function ResetPasswordModal({
  user,
  onClose,
  onSuccess,
}: {
  user: AdminUserListItem;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedPassword, setSavedPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const pwError = validatePassword(password);
    if (pwError) {
      setError(pwError);
      return;
    }

    setSaving(true);
    try {
      await apiClient.adminResetPassword(user.id, password);
      setSavedPassword(password);
      onSuccess(`Password reset for ${user.name}.`);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to reset user password."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    if (!savedPassword) return;
    try {
      await navigator.clipboard.writeText(savedPassword);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked */
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reset-pw-title"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="reset-pw-title"
              className="text-lg font-extrabold text-neutral-900"
            >
              Reset password
            </h2>
            <p className="mt-0.5 truncate text-sm text-neutral-500">
              {user.name} · {user.email}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1.5 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {savedPassword ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                New password (shown once)
              </p>
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2">
                <code className="select-all truncate font-mono text-sm font-semibold text-neutral-900">
                  {savedPassword}
                </code>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-neutral-700"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <p className="mt-2 text-xs text-emerald-800">
                Share this password securely with the user. It cannot be viewed again.
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-black py-2.5 text-sm font-semibold text-white transition hover:bg-neutral-800"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="admin-new-pw"
                  className="text-sm font-semibold text-neutral-800"
                >
                  New password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPassword(generateCompliantPassword());
                    setError(null);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-700 hover:text-black"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Generate strong
                </button>
              </div>

              <input
                id="admin-new-pw"
                type="text"
                required
                minLength={12}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="12+ chars, A-Z, a-z, 0-9, !@#$%^&*"
                autoComplete="new-password"
                className="mt-1.5 w-full rounded-xl border border-neutral-300 bg-white px-3.5 py-2.5 font-mono text-sm text-neutral-900 placeholder:font-sans placeholder:text-neutral-400 focus:border-black focus:outline-none focus:ring-1 focus:ring-black"
              />
              <p className="mt-1.5 text-xs text-neutral-500">
                Must be 12+ chars with uppercase, lowercase, number, special char
                (!@#$%^&amp;*), and no repeated/sequential patterns.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
              >
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-black px-4 py-2 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-60"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Set new password"
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/* ------------------------- edit user modal ------------------------- */

function EditUserModal({
  user,
  isSelf,
  onClose,
  onSaved,
}: {
  user: AdminUserListItem;
  isSelf: boolean;
  onClose: () => void;
  onSaved: (updated: AdminUserListItem) => void;
}) {
  const [fullName, setFullName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState<"admin" | "student">(
    user.role === "admin" ? "admin" : "student"
  );
  const [isActive, setIsActive] = useState(user.is_active !== false);
  const [phone, setPhone] = useState(user.phone || "");
  const [preferredLanguage, setPreferredLanguage] = useState(
    user.preferred_language || ""
  );
  const [bio, setBio] = useState(user.bio || "");
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getAdminUser(user.id)
      .then((fresh) => {
        if (cancelled) return;
        setFullName(fresh.name || user.name);
        setEmail(fresh.email || user.email);
        setRole(fresh.role === "admin" ? "admin" : "student");
        setIsActive(fresh.is_active !== false);
        setPhone(fresh.phone || "");
        setPreferredLanguage(fresh.preferred_language || "");
        setBio(fresh.bio || "");
        setAvatarUrl(fresh.avatar_url || "");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await readAvatarFile(file);
      setAvatarUrl(dataUrl);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not load avatar.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fullName.trim() || !email.trim()) {
      setError("Name and email are required.");
      return;
    }
    if (bio.length > 500) {
      setError("Bio cannot exceed 500 characters.");
      return;
    }
    const avatarErr = validateAvatarInput(avatarUrl);
    if (avatarErr) {
      setError(avatarErr);
      return;
    }

    setSaving(true);
    try {
      const updated = await apiClient.updateAdminUser(user.id, {
        full_name: fullName.trim(),
        email: email.trim(),
        role,
        is_active: isActive,
        phone: phone.trim(),
        bio: bio.trim(),
        preferred_language: preferredLanguage.trim(),
        avatar_url: avatarUrl.trim(),
      });
      onSaved({
        ...user,
        ...updated,
        quizzes_taken: updated.quizzes_taken || user.quizzes_taken,
        avg_score:
          updated.avg_score !== null && updated.avg_score !== undefined
            ? updated.avg_score
            : user.avg_score,
        last_active: updated.last_active || user.last_active,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update user.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-user-title"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="edit-user-title" className="text-lg font-extrabold text-neutral-900">
              Edit user
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1.5 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="flex items-center gap-3">
            {avatarUrl && !validateAvatarInput(avatarUrl) ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={avatarUrl}
                alt={fullName}
                className="h-12 w-12 shrink-0 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-sm font-bold text-white">
                {(fullName || "U").charAt(0).toUpperCase()}
              </span>
            )}
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50">
                <Camera className="h-3.5 w-3.5" />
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
                  className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="eu-name" className="block text-xs font-bold text-neutral-700">
                Full name
              </label>
              <input
                id="eu-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-black focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="eu-email" className="block text-xs font-bold text-neutral-700">
                Email
              </label>
              <input
                id="eu-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-black focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="eu-role" className="block text-xs font-bold text-neutral-700">
                Role
              </label>
              <select
                id="eu-role"
                value={role}
                disabled={isSelf}
                onChange={(e) => setRole(e.target.value as "admin" | "student")}
                className="mt-1 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-900 focus:border-black focus:outline-none disabled:bg-neutral-100 disabled:text-neutral-400"
              >
                <option value="student">Student</option>
                <option value="admin">Admin</option>
              </select>
            </div>

            <div>
              <label htmlFor="eu-phone" className="block text-xs font-bold text-neutral-700">
                Phone
              </label>
              <input
                id="eu-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Optional"
                className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-black focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="eu-lang" className="block text-xs font-bold text-neutral-700">
                Preferred language
              </label>
              <input
                id="eu-lang"
                type="text"
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value)}
                placeholder="e.g. English, Hindi"
                className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-black focus:outline-none"
              />
            </div>

            <div className="flex items-end">
              <label className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2">
                <span className="text-xs font-bold text-neutral-800">
                  Account active
                </span>
                <input
                  type="checkbox"
                  checked={isActive}
                  disabled={isSelf}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 accent-black disabled:opacity-50"
                />
              </label>
            </div>
          </div>

          <div>
            <label htmlFor="eu-avatar" className="block text-xs font-bold text-neutral-700">
              Avatar URL
            </label>
            <input
              id="eu-avatar"
              type="text"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://..."
              className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-black focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="eu-bio" className="block text-xs font-bold text-neutral-700">
                Bio
              </label>
              <span className="text-[11px] tabular-nums text-neutral-400">
                {bio.length}/500
              </span>
            </div>
            <textarea
              id="eu-bio"
              rows={2}
              maxLength={500}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-black focus:outline-none"
            />
          </div>

          {isSelf && (
            <p className="text-xs text-neutral-500">
              You cannot demote or deactivate your own admin account.
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-black px-5 py-2 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-60"
            >
              {saving ? (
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
      </div>
    </div>
  );
}

/* ------------------------- delete confirm modal ------------------------- */

function DeleteUserModal({
  user,
  onClose,
  onDeleted,
}: {
  user: AdminUserListItem;
  onClose: () => void;
  onDeleted: (userId: string) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    try {
      await apiClient.deleteAdminUser(user.id);
      onDeleted(user.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to delete user.");
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-user-title"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600">
            <Trash2 className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="delete-user-title" className="text-lg font-extrabold text-neutral-900">
              Delete user
            </h2>
            <p className="mt-1 text-sm text-neutral-600">
              Permanently delete <strong>{user.name}</strong> ({user.email})? This
              action cannot be undone.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="rounded-xl border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={deleting}
            className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
          >
            {deleting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Deleting...
              </>
            ) : (
              "Delete user"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

/* --------------------------- history drawer --------------------------- */

function HistoryDrawer({
  user,
  onClose,
}: {
  user: AdminUserListItem;
  onClose: () => void;
}) {
  const [items, setItems] = useState<AdminUserHistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    setItems(null);
    setError(null);

    apiClient
      .getAdminUserHistory(user.id)
      .then((res) => {
        if (!cancelled) setItems(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load quiz history"
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };

    window.addEventListener("keydown", onKey);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const avg =
    items && items.length
      ? Math.round(
          (items.reduce((sum, item) => sum + item.score_percentage, 0) /
            items.length) *
            10
        ) / 10
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="history-title"
      className="fixed inset-0 z-[80] flex justify-end bg-black/50 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex h-dvh w-full max-w-md flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-200 px-5 py-4">
          <div className="min-w-0">
            <h2
              id="history-title"
              className="truncate text-lg font-extrabold text-neutral-900"
            >
              {user.name}
            </h2>
            <p className="truncate text-sm text-neutral-500">
              {user.email}
            </p>
          </div>

          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1.5 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-5">
          {items === null && !error && (
            <div className="space-y-4" aria-busy="true">
              <div className="grid grid-cols-2 gap-3">
                <div className="h-20 animate-pulse rounded-xl bg-[#E1E5DF]/75" />
                <div className="h-20 animate-pulse rounded-xl bg-[#E1E5DF]/75" />
              </div>
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-xl bg-[#E1E5DF]/75" />
              ))}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          {items && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-neutral-100 px-4 py-3">
                  <p className="text-2xl font-extrabold text-neutral-900">
                    {items.length}
                  </p>
                  <p className="text-xs text-neutral-500">Attempts</p>
                </div>

                <div className="rounded-xl bg-neutral-100 px-4 py-3">
                  <p className="text-2xl font-extrabold text-neutral-900">
                    {avg === null ? "—" : `${avg}%`}
                  </p>
                  <p className="text-xs text-neutral-500">
                    Average score
                  </p>
                </div>
              </div>

              {items.length === 0 ? (
                <p className="mt-8 text-center text-sm text-neutral-500">
                  This user hasn&apos;t taken any quizzes yet.
                </p>
              ) : (
                <ul className="mt-5 space-y-3">
                  {items.map((h) => (
                    <li
                      key={h.quiz_session_id}
                      className="rounded-xl border border-neutral-200 p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-[15px] font-bold text-neutral-900">
                            {h.subject}
                          </p>
                          <p className="truncate text-sm text-neutral-500">
                            {h.topic}
                          </p>
                        </div>

                        <span
                          className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold ${scoreTone(
                            h.score_percentage
                          )}`}
                        >
                          {Math.round(h.score_percentage)}%
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`rounded-full px-2.5 py-1 font-semibold ${
                            LEVEL_TONE[h.difficulty] ??
                            "bg-neutral-100 text-neutral-600"
                          }`}
                        >
                          {h.difficulty}
                        </span>

                        <span className="text-neutral-500">
                          {h.correct_count}/{h.total_questions} correct
                        </span>

                        <span className="text-neutral-300">•</span>

                        <span className="text-neutral-500">
                          {formatDateTime(h.submitted_at)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- grant plan modal ------------------------------- */

function GrantPlanModal({
  user,
  onClose,
  onGranted,
}: {
  user: AdminUserListItem;
  onClose: () => void;
  onGranted: (message: string) => void;
}) {
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [planId, setPlanId] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getSubscriptionPlans()
      .then((list) => {
        if (cancelled) return;
        setPlans(list);
        if (list[0]) setPlanId(list[0].plan_id);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load plans.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPlans(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.adminGrantSubscription({
        user_id: user.id,
        email: user.email,
        plan_id: planId,
        note: note.trim() || undefined,
      });
      const chosen = plans.find((p) => p.plan_id === planId);
      onGranted(
        `Activated ${res.plan_name || chosen?.name || planId} for ${user.name} (${user.email}).`
      );
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to grant plan.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Activate plan for ${user.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <Crown className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-neutral-900">
                Activate Subscription Plan
              </h2>
              <p className="text-xs text-neutral-500">
                {user.name} ({user.email})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={submit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="grant-plan-select"
              className="block text-xs font-semibold text-neutral-700"
            >
              Subscription Plan
            </label>
            {loadingPlans ? (
              <div className="mt-1.5 h-10 animate-pulse rounded-xl bg-neutral-100" />
            ) : (
              <select
                id="grant-plan-select"
                value={planId}
                onChange={(e) => setPlanId(e.target.value)}
                required
                className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-900 focus:border-neutral-900 focus:outline-none"
              >
                {plans.map((p) => (
                  <option key={p.plan_id} value={p.plan_id}>
                    {p.name} ({p.billing_cycle}) — ₹{p.amount_inr} · {p.pdf_limit} PDFs / {p.podcast_limit} Podcasts
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label
              htmlFor="grant-plan-note"
              className="block text-xs font-semibold text-neutral-700"
            >
              Verification Note (optional)
            </label>
            <input
              id="grant-plan-note"
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. UPI ref #123456 verified"
              className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none"
            />
          </div>

          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || loadingPlans || !planId}
              className="inline-flex items-center gap-1.5 rounded-xl bg-black px-4 py-2 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Activating...
                </>
              ) : (
                <>
                  <Crown className="h-3.5 w-3.5" />
                  Activate Plan
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ------------------------------- page ------------------------------- */

export default function UsersPage() {
  const [users, setUsers] = useState<AdminUserListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<AdminUserListItem | null>(null);
  const [editTarget, setEditTarget] = useState<AdminUserListItem | null>(null);
  const [grantPlanTarget, setGrantPlanTarget] = useState<AdminUserListItem | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminUserListItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminUserListItem | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const [notice, setNotice] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const myId = getSession()?.user?.id;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const data = await apiClient.getAdminUsers();
      setUsers(data);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to load users"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;

    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleRoleChange = async (user: AdminUserListItem, role: "admin" | "student") => {
    setSavingId(user.id);
    setNotice(null);
    try {
      const updated = await apiClient.updateUserRole(user.id, role);
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, role: updated.role ?? role } : u))
      );
      setNotice({
        type: "ok",
        text: `${user.name} is now ${role === "admin" ? "an admin" : "a student"}.`,
      });
    } catch (err: any) {
      // The list is unchanged, so the dropdown snaps back to the old role
      setNotice({ type: "error", text: err?.message || "Could not update the role." });
    } finally {
      setSavingId(null);
    }
  };

  const handleStatusToggle = async (user: AdminUserListItem) => {
    const nextActive = user.is_active === false;
    setSavingId(user.id);
    setNotice(null);
    try {
      const updated = await apiClient.updateAdminUserStatus(user.id, nextActive);
      setUsers((prev) =>
        prev.map((u) =>
          u.id === user.id
            ? {
                ...u,
                is_active:
                  typeof updated.is_active === "boolean"
                    ? updated.is_active
                    : nextActive,
              }
            : u
        )
      );
      setNotice({
        type: "ok",
        text: `${user.name} is now ${nextActive ? "active" : "suspended"}.`,
      });
    } catch (err: unknown) {
      setNotice({
        type: "error",
        text:
          err instanceof Error ? err.message : "Could not update user status.",
      });
    } finally {
      setSavingId(null);
    }
  };

  const [roleFilter, setRoleFilter] = useState<"all" | "student" | "admin">("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();

    if (!q) return users;

    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
    );
  }, [users, query]);

  const mobileFiltered = useMemo(() => {
    if (roleFilter === "all") return filtered;
    return filtered.filter((u) => u.role === roleFilter);
  }, [filtered, roleFilter]);

  const adminCount = users.filter(
    (u) => u.role === "admin"
  ).length;

  const RoleSelect = ({ user }: { user: AdminUserListItem }) => (
    <div
      className="relative inline-flex items-center"
      onClick={(e) => e.stopPropagation()}
    >
      <select
        value={user.role}
        disabled={savingId === user.id || savingId !== null}
        onChange={(e) =>
          void handleRoleChange(user, e.target.value as "admin" | "student")
        }
        aria-label={`Role for ${user.name}`}
        className={`rounded-full border py-1.5 pl-3 pr-8 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-[#2F3E46]/25 disabled:cursor-wait disabled:opacity-60 ${
          user.role === "admin"
            ? "border-[#2F3E46] bg-[#2F3E46] text-white dark:border-amber-500 dark:bg-amber-500 dark:text-slate-950"
            : "border-[#E1E5DF] bg-white text-[#1A2320] dark:border-white/15 dark:bg-[#1C1917] dark:text-white"
        }`}
      >
        <option value="student">Student</option>
        <option value="admin">Admin</option>
        {user.role === "user_manager" && (
          <option value="user_manager" disabled>
            User Manager
          </option>
        )}
      </select>

      {savingId === user.id && (
        <Loader2 className="pointer-events-none absolute right-2 h-4 w-4 animate-spin text-neutral-400" />
      )}
    </div>
  );

  return (
    <div className="mx-auto max-w-[1400px]">
      {/* Theme 08 Mobile Users Header */}
      <div
        className="anim-enter space-y-3 rounded-[22px] p-4 md:hidden"
        style={{
          backgroundColor: "var(--s8-surface)",
          border: "1px solid var(--s8-border)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-sm font-bold" style={{ color: "var(--s8-text)" }}>
              Users &amp; Roles
            </h1>
            <p className="text-xs" style={{ color: "var(--s8-muted)" }}>
              {loading ? "Loading users..." : `${users.length} accounts · ${adminCount} admins`}
            </p>
          </div>
          <span
            className="rounded-full px-2.5 py-1 text-[11px] font-bold"
            style={{
              backgroundColor: "var(--s8-sage-soft)",
              color: "var(--s8-sage)",
              border: "1px solid var(--s8-sage-border)",
            }}
          >
            Role Control
          </span>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: "var(--s8-muted)" }}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or email"
            aria-label="Search users"
            className="w-full rounded-xl py-2.5 pl-9 pr-3 text-sm focus:outline-none"
            style={{
              backgroundColor: "var(--s8-elevated)",
              border: "1px solid var(--s8-border)",
              color: "var(--s8-text)",
            }}
          />
        </div>
      </div>

      {/* Desktop Header */}
      <div className="hidden flex-wrap items-end justify-between gap-4 md:flex">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-[#1A2320] dark:text-white">
            Users
          </h1>

          <p className="mt-1 text-[#5C6B64] dark:text-stone-400">
            {loading
              ? "Loading users..."
              : `${users.length} ${
                  users.length === 1 ? "user" : "users"
                } · ${adminCount} ${
                  adminCount === 1 ? "admin" : "admins"
                }`}
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C6B64]" />

          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or email"
            aria-label="Search users"
            className="w-full rounded-xl border border-[#E1E5DF] bg-white py-2.5 pl-10 pr-4 text-sm text-[#1A2320] placeholder:text-[#5C6B64]/60 focus:border-[#2F3E46] focus:outline-none dark:border-white/15 dark:bg-[#24211F] dark:text-white"
          />
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`mt-6 flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
            notice.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {notice.type === "ok" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}

          {notice.text}
        </div>
      )}

      {error && (
        <div className="mt-8 rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-red-500" />

          <p className="mt-2 text-sm font-semibold text-red-800">
            {error}
          </p>

          <button
            onClick={() => void load()}
            className="mt-4 inline-flex items-center gap-2 rounded-md bg-black px-4 py-2 text-sm font-semibold text-white transition hover:bg-neutral-800"
          >
            <RefreshCw className="h-4 w-4" />
            Try again
          </button>
        </div>
      )}

      {loading && !error && (
        <div className="mt-8 overflow-hidden rounded-3xl border border-[#E1E5DF] bg-white p-4 dark:border-white/15 dark:bg-[#24211F]" aria-busy="true">
          <div className="mb-3 h-10 animate-pulse rounded-xl bg-[#EDF1EE] dark:bg-white/10" />
          <div className="space-y-2.5">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-2xl bg-[#E1E5DF]/75 dark:bg-white/10" />
            ))}
          </div>
        </div>
      )}

      {!loading && !error && filtered.length === 0 && (
        <div className="mt-8 flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-14 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-neutral-100 text-neutral-600">
            <Users className="h-6 w-6" />
          </span>

          <p className="mt-4 text-base font-bold text-neutral-900">
            {query ? "No users match your search" : "No users yet"}
          </p>

          <p className="mt-1 max-w-sm text-sm text-neutral-500">
            {query
              ? "Try a different name or email."
              : "People who sign up will appear here."}
          </p>
        </div>
      )}

      {!loading && !error && filtered.length > 0 && (
        <>
          <div
            className="mt-8 hidden overflow-hidden rounded-3xl border border-[#E1E5DF] bg-white dark:border-white/15 dark:bg-[#24211F] md:block"
            style={{ boxShadow: "var(--card-shadow)" }}
          >
            <table className="w-full text-left text-sm">
              <thead className="bg-[#EDF1EE] text-xs font-bold uppercase tracking-wider text-[#5C6B64] dark:bg-[#1C1917] dark:text-stone-400">
                <tr>
                  <th className="px-5 py-3.5">User</th>
                  <th className="px-5 py-3.5">Role</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5">Quizzes</th>
                  <th className="px-5 py-3.5">Avg score</th>
                  <th className="px-5 py-3.5">Last active</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-[#E1E5DF] dark:divide-white/10">
                {filtered.map((u) => {
                  const active = u.is_active !== false;
                  const isSelf = u.id === myId;
                  return (
                    <tr
                      key={u.id}
                      onClick={() => setSelected(u)}
                      className="cursor-pointer transition hover:bg-[#EDF1EE]/50 dark:hover:bg-white/5"
                    >
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          {u.avatar_url ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={u.avatar_url}
                              alt={u.name}
                              className="h-9 w-9 shrink-0 rounded-full object-cover"
                            />
                          ) : (
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#2F3E46] text-sm font-bold text-white dark:bg-amber-500 dark:text-slate-950">
                              {u.name.trim().charAt(0).toUpperCase() || "U"}
                            </span>
                          )}

                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[#1A2320] dark:text-white">
                              {u.name}
                              {isSelf && (
                                <span className="ml-2 rounded-full bg-[#EDF1EE] px-2 py-0.5 text-[11px] font-semibold text-[#5C6B64] dark:bg-white/10 dark:text-stone-300">
                                  You
                                </span>
                              )}
                            </p>

                            <p className="truncate text-[#5C6B64] dark:text-stone-400">
                              {u.email}
                            </p>
                            {u.subscription_status === "active" && u.subscription_plan ? (
                              <span className="mt-1 inline-flex max-w-full flex-wrap items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                                <Crown className="h-3 w-3 shrink-0" />
                                <span className="truncate">{u.subscription_plan}</span>
                                {u.subscription_amount_inr ? ` · ₹${u.subscription_amount_inr}` : ""}
                              </span>
                            ) : u.subscription_status === "pending" ? (
                              <span className="mt-1 inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-500/20 dark:text-sky-200">
                                Checkout Pending
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      <td className="px-5 py-4">
                        <RoleSelect user={u} />
                      </td>

                      <td
                        className="px-5 py-4"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={isSelf || savingId === u.id}
                          onClick={() => void handleStatusToggle(u)}
                          title={
                            isSelf
                              ? "Cannot suspend your own account"
                              : active
                                ? "Click to suspend user"
                                : "Click to activate user"
                          }
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                            active
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                              : "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                          }`}
                        >
                          {active ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Active
                            </>
                          ) : (
                            <>
                              <Ban className="h-3.5 w-3.5" />
                              Suspended
                            </>
                          )}
                        </button>
                      </td>

                      <td className="px-5 py-4 font-semibold text-[#1A2320] dark:text-white">
                        {u.quizzes_taken}
                      </td>

                      <td className="px-5 py-4">
                        {u.avg_score === null ? (
                          <span className="text-[#5C6B64]">—</span>
                        ) : (
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-bold ${scoreTone(
                              u.avg_score
                            )}`}
                          >
                            {formatAvg(u.avg_score)}
                          </span>
                        )}
                      </td>

                      <td className="px-5 py-4 text-[#5C6B64] dark:text-stone-400">
                        {formatDate(u.last_active)}
                      </td>

                      <td
                        className="px-5 py-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setGrantPlanTarget(u)}
                            title={`Activate plan for ${u.name}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100"
                          >
                            <Crown className="h-3.5 w-3.5" />
                            Plan
                          </button>

                          <button
                            type="button"
                            onClick={() => setEditTarget(u)}
                            title={`Edit ${u.name}`}
                            className="inline-flex items-center gap-1 rounded-full border border-[#E1E5DF] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A2320] transition hover:border-[#2F3E46] hover:bg-[#EDF1EE] dark:border-white/15 dark:bg-white/10 dark:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>

                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => setResetTarget(u)}
                            title={
                              isSelf
                                ? "You cannot reset your own password here"
                                : `Reset password for ${u.name}`
                            }
                            className="inline-flex items-center gap-1 rounded-full border border-[#E1E5DF] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A2320] transition hover:border-[#2F3E46] hover:bg-[#EDF1EE] dark:border-white/15 dark:bg-white/10 dark:text-white disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            Password
                          </button>

                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => setDeleteTarget(u)}
                            aria-label={`Delete ${u.name}`}
                            title={
                              isSelf
                                ? "You cannot delete your own account"
                                : `Delete ${u.name}`
                            }
                            className="inline-flex items-center justify-center rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Role Filter Switcher */}
          <div
            className="mt-5 grid grid-cols-3 rounded-2xl p-1 text-xs font-bold md:hidden"
            style={{
              backgroundColor: "var(--s8-elevated)",
              border: "1px solid var(--s8-border)",
            }}
          >
            {(
              [
                { id: "all", label: `All (${filtered.length})` },
                { id: "student", label: "Students" },
                { id: "admin", label: "Admins" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setRoleFilter(t.id)}
                className="tap-btn min-h-[38px] rounded-xl font-bold transition-colors"
                style={
                  roleFilter === t.id
                    ? { backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }
                    : { color: "var(--s8-muted)" }
                }
              >
                {t.label}
              </button>
            ))}
          </div>

          <ul className="mt-3 space-y-2.5 md:hidden">
            {mobileFiltered.map((u) => (
              <li key={u.id}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelected(u)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelected(u);
                    }
                  }}
                  className="rounded-2xl p-4 text-left transition"
                  style={{
                    backgroundColor: "var(--s8-surface)",
                    border: "1px solid var(--s8-border)",
                  }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold"
                        style={
                          u.role === "admin"
                            ? { backgroundColor: "var(--s8-primary)", color: "var(--s8-primary-fg)" }
                            : { backgroundColor: "var(--s8-elevated)", color: "var(--s8-text)" }
                        }
                      >
                        {u.name.trim().charAt(0).toUpperCase() || "U"}
                      </span>

                      <div className="min-w-0">
                        <p className="truncate font-bold" style={{ color: "var(--s8-text)" }}>
                          {u.name}
                          {u.id === myId && (
                            <span
                              className="ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold"
                              style={{
                                backgroundColor: "var(--s8-sage-soft)",
                                color: "var(--s8-sage)",
                              }}
                            >
                              You
                            </span>
                          )}
                        </p>

                        <p className="truncate text-xs" style={{ color: "var(--s8-muted)" }}>
                          {u.email}
                        </p>
                        {u.subscription_status === "active" && u.subscription_plan ? (
                          <span
                            className="mt-1 inline-flex max-w-full flex-wrap items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold"
                            style={{
                              backgroundColor: "var(--ob-ok-soft)",
                              color: "var(--ob-ok)",
                            }}
                          >
                            <Crown className="h-3 w-3 shrink-0" />
                            <span className="truncate">{u.subscription_plan}</span>
                            {u.subscription_amount_inr ? ` · ₹${u.subscription_amount_inr}` : ""}
                          </span>
                        ) : u.subscription_status === "pending" ? (
                          <span
                            className="mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold"
                            style={{
                              backgroundColor: "var(--ob-warn-soft)",
                              color: "var(--ob-warn)",
                            }}
                          >
                            Checkout Pending
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <RoleSelect user={u} />
                  </div>

                  <div className="mt-3.5 grid grid-cols-3 gap-2 text-center">
                    <div
                      className="rounded-xl py-2"
                      style={{ backgroundColor: "var(--s8-elevated)" }}
                    >
                      <p className="text-sm font-extrabold tabular-nums" style={{ color: "var(--s8-text)" }}>
                        {u.quizzes_taken}
                      </p>
                      <p className="text-[10px]" style={{ color: "var(--s8-muted)" }}>
                        Quizzes
                      </p>
                    </div>

                    <div
                      className="rounded-xl py-2"
                      style={{ backgroundColor: "var(--s8-elevated)" }}
                    >
                      <p className="text-sm font-extrabold tabular-nums" style={{ color: "var(--s8-sage)" }}>
                        {formatAvg(u.avg_score)}
                      </p>
                      <p className="text-[10px]" style={{ color: "var(--s8-muted)" }}>
                        Avg score
                      </p>
                    </div>

                    <div
                      className="rounded-xl py-2"
                      style={{ backgroundColor: "var(--s8-elevated)" }}
                    >
                      <p className="text-xs font-bold" style={{ color: "var(--s8-text)" }}>
                        {formatDate(u.last_active)}
                      </p>
                      <p className="text-[10px]" style={{ color: "var(--s8-muted)" }}>
                        Last active
                      </p>
                    </div>
                  </div>

                  <div
                    className="mt-3 flex flex-wrap items-center justify-between gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={u.id === myId || savingId === u.id}
                      onClick={() => void handleStatusToggle(u)}
                      className="tap-btn inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold disabled:opacity-50"
                      style={
                        u.is_active !== false
                          ? { backgroundColor: "var(--s8-sage-soft)", color: "var(--s8-sage)" }
                          : { backgroundColor: "rgba(239, 68, 68, 0.14)", color: "#EF4444" }
                      }
                    >
                      {u.is_active !== false ? "Active" : "Suspended"}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setGrantPlanTarget(u)}
                        className="tap-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                        style={{
                          backgroundColor: "var(--ob-warn-soft)",
                          color: "var(--ob-warn)",
                        }}
                      >
                        <Crown className="h-3.5 w-3.5" />
                        Plan
                      </button>

                      <button
                        type="button"
                        onClick={() => setEditTarget(u)}
                        className="tap-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                        style={{
                          backgroundColor: "var(--s8-elevated)",
                          border: "1px solid var(--s8-border)",
                          color: "var(--s8-text)",
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </button>

                      {u.id !== myId && (
                        <>
                          <button
                            type="button"
                            onClick={() => setResetTarget(u)}
                            className="tap-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                            style={{
                              backgroundColor: "var(--s8-elevated)",
                              border: "1px solid var(--s8-border)",
                              color: "var(--s8-text)",
                            }}
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            Password
                          </button>

                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            aria-label={`Delete ${u.name}`}
                            className="tap-btn inline-flex items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <p className="mt-4 flex items-center gap-1.5 text-xs text-neutral-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            Click a user to see their quiz history.
          </p>
        </>
      )}

      {selected && (
        <HistoryDrawer
          user={selected}
          onClose={() => setSelected(null)}
        />
      )}

      {editTarget && (
        <EditUserModal
          user={editTarget}
          isSelf={editTarget.id === myId}
          onClose={() => setEditTarget(null)}
          onSaved={(updated) => {
            setUsers((prev) =>
              prev.map((u) => (u.id === updated.id ? updated : u))
            );
            if (updated.id === myId) {
              const cur = getSession();
              if (cur) {
                saveSession({
                  ...cur,
                  user: {
                    ...cur.user,
                    name: updated.name,
                    email: updated.email,
                    role: updated.role,
                    is_active: updated.is_active,
                    avatar_url: updated.avatar_url,
                    phone: updated.phone,
                    bio: updated.bio,
                    preferred_language: updated.preferred_language,
                  },
                });
              }
            }
            setEditTarget(null);
            setNotice({ type: "ok", text: `Updated ${updated.name}.` });
          }}
        />
      )}

      {grantPlanTarget && (
        <GrantPlanModal
          user={grantPlanTarget}
          onClose={() => setGrantPlanTarget(null)}
          onGranted={(text) => setNotice({ type: "ok", text })}
        />
      )}

      {resetTarget && (
        <ResetPasswordModal
          user={resetTarget}
          onClose={() => setResetTarget(null)}
          onSuccess={(text) => setNotice({ type: "ok", text })}
        />
      )}

      {deleteTarget && (
        <DeleteUserModal
          user={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={(userId) => {
            setUsers((prev) => prev.filter((u) => u.id !== userId));
            setDeleteTarget(null);
            setNotice({
              type: "ok",
              text: `Deleted ${deleteTarget.name}.`,
            });
          }}
        />
      )}
    </div>
  );
}
