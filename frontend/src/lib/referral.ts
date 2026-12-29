"use client";

const REFERRAL_STORAGE_KEY = "kpnexora_ref_code";

function normalizeCode(raw: string | null | undefined): string {
  return (raw ?? "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
}

export function getStoredReferralCode(): string {
  if (typeof window === "undefined") return "";
  try {
    return normalizeCode(window.localStorage.getItem(REFERRAL_STORAGE_KEY));
  } catch {
    return "";
  }
}

export function setStoredReferralCode(code: string | null | undefined): string {
  const clean = normalizeCode(code);
  if (typeof window === "undefined") return clean;
  try {
    if (clean) {
      window.localStorage.setItem(REFERRAL_STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(REFERRAL_STORAGE_KEY);
    }
  } catch {
    /* ignore storage errors */
  }
  return clean;
}

export function clearStoredReferralCode(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(REFERRAL_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Reads ?ref= from window.location.search if present and persists it in
 * localStorage so redirects between /register, /signup, /login and Google
 * Sign-In preserve the referral code seamlessly. Returns the active code.
 */
export function captureReferralFromUrl(): string {
  if (typeof window === "undefined") return "";
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = normalizeCode(params.get("ref"));
    if (fromUrl) {
      setStoredReferralCode(fromUrl);
      return fromUrl;
    }
  } catch {
    /* ignore */
  }
  return getStoredReferralCode();
}
