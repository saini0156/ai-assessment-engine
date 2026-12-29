"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Award,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  Landmark,
  Loader2,
  LogIn,
  Percent,
  RefreshCw,
  Share2,
  Sparkles,
  Tag,
  Ticket,
  Users,
  Wallet,
} from "lucide-react";
import { apiClient, invalidateApiCache } from "@/lib/api";
import { fetchInsightsWithFallback } from "@/lib/insightsFallback";
import { getSession } from "@/lib/session";
import {
  MobileBottomNav,
  MobileStudentHeader,
} from "@/components/mobile/MobileShell";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import type {
  AuthUser,
  QuizInsightsResponse,
  ReferralDashboardResponse,
  ReferralMilestoneItem,
  WalletPayoutRequestItem,
  WalletResponse,
} from "@/types";

function formatShortDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatStatusLabel(status?: string | null): string {
  return (status || "").replace(/[_-]+/g, " ").trim();
}

function statusStyle(status?: string | null): { bg: string; color: string } {
  const s = (status || "").toLowerCase();
  if (["completed", "approved", "active", "available", "purchased", "qualified", "claimed", "credit"].includes(s)) {
    return { bg: "var(--ob-ok-soft)", color: "var(--ob-ok)" };
  }
  if (["in_progress", "in progress"].includes(s)) {
    return { bg: "var(--s8-sage-soft)", color: "var(--s8-sage)" };
  }
  if (["pending", "processing", "locked"].includes(s)) {
    return { bg: "var(--ob-warn-soft)", color: "var(--ob-warn)" };
  }
  if (["rejected", "failed", "expired", "used", "debit"].includes(s)) {
    return { bg: "rgba(239, 68, 68, 0.14)", color: "#EF4444" };
  }
  return { bg: "var(--ob-card)", color: "var(--ob-muted)" };
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `payout_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function ReferralsContent({ isMobile }: { isMobile: boolean }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [insights, setInsights] = useState<QuizInsightsResponse | null>(null);
  const [dashboard, setDashboard] = useState<ReferralDashboardResponse | null>(null);
  const [wallet, setWallet] = useState<WalletResponse | null>(null);
  const [payouts, setPayouts] = useState<WalletPayoutRequestItem[]>([]);
  const [loadingDash, setLoadingDash] = useState(true);
  const [loadingWallet, setLoadingWallet] = useState(true);
  const [loadingPayouts, setLoadingPayouts] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isGuest, setIsGuest] = useState(false);

  const loading = loadingDash || loadingWallet || loadingPayouts;

  const [copiedType, setCopiedType] = useState<"code" | "link" | null>(null);

  // Apply code box (for already logged-in new students)
  const [applyInput, setApplyInput] = useState("");
  const [applying, setApplying] = useState(false);
  const [applyNotice, setApplyNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Milestone reward modal
  const [choiceMilestone, setChoiceMilestone] = useState<ReferralMilestoneItem | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<"CASH" | "DISCOUNT">("CASH");
  const [claiming, setClaiming] = useState(false);
  const [claimNotice, setClaimNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Activity tab switcher (History | Vouchers | Payouts & Ledger)
  const [activityTab, setActivityTab] = useState<"history" | "vouchers" | "wallet">("history");

  // Payout form state
  const [payoutAmount, setPayoutAmount] = useState("");
  const [payoutMethod, setPayoutMethod] = useState<"upi" | "bank">("upi");
  const [payoutDest, setPayoutDest] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() => makeIdempotencyKey());
  const [requestingPayout, setRequestingPayout] = useState(false);
  const [payoutNotice, setPayoutNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadAll = useCallback(
    async (forceRefresh = false) => {
      const session = getSession();
      setUser(session?.user ?? null);

      if (!session?.access_token) {
        setIsGuest(true);
        setLoadingDash(false);
        setLoadingWallet(false);
        setLoadingPayouts(false);
        return;
      }

      if (forceRefresh) {
        invalidateApiCache("/referrals");
        invalidateApiCache("/wallet");
      }

      setIsGuest(false);
      setLoadingDash(true);
      setLoadingWallet(true);
      setLoadingPayouts(true);
      setError(null);

      // Progressive independent loading — each section renders the millisecond
      // its own endpoint resolves instead of blocking on the slowest API call.
      const dashTask = apiClient
        .getMyReferrals()
        .then((res) => {
          setDashboard(res);
        })
        .catch((err: any) => {
          setError(err?.message || "Could not load Refer & Earn dashboard.");
        })
        .finally(() => {
          setLoadingDash(false);
        });

      const walletTask = apiClient
        .getWallet()
        .then((res) => {
          setWallet(res);
          setPayoutAmount((prev) =>
            prev || (res.available_balance > 0 ? String(res.available_balance) : "")
          );
        })
        .catch(() => {})
        .finally(() => {
          setLoadingWallet(false);
        });

      const payoutsTask = apiClient
        .getWalletPayoutRequests()
        .then((res) => {
          setPayouts(res);
        })
        .catch(() => {})
        .finally(() => {
          setLoadingPayouts(false);
        });

      // Only needed for the mobile header pills; never fetch/block on Desktop
      if (isMobile) {
        void fetchInsightsWithFallback()
          .then((res) => {
            if (res) setInsights(res);
          })
          .catch(() => {});
      }

      await Promise.allSettled([dashTask, walletTask, payoutsTask]);
    },
    [isMobile]
  );

  useEffect(() => {
    document.title = "Refer & Earn + Wallet | KP Nexora";
    void loadAll();
  }, [loadAll]);

  const effectiveReferralLink = (() => {
    if (dashboard?.referral_link?.trim()) return dashboard.referral_link.trim();
    if (!dashboard?.referral_code) return "";
    const origin =
      typeof window !== "undefined" ? window.location.origin : "https://kpnexora.vercel.app";
    return `${origin}/signup?ref=${encodeURIComponent(dashboard.referral_code)}`;
  })();

  const copyText = async (val: string, kind: "code" | "link") => {
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 2000);
    } catch {
      /* ignore */
    }
  };

  const handleShareLink = async () => {
    if (!dashboard?.referral_code || !effectiveReferralLink) return;
    const msg = `Join me on KP Nexora and get ${dashboard.new_student_discount_percent}% off your first Study Pack! Use my referral code ${dashboard.referral_code} or sign up here: ${effectiveReferralLink}`;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "Join KP Nexora & Save!",
          text: msg,
          url: effectiveReferralLink,
        });
        return;
      } catch {
        /* fallback to WhatsApp below */
      }
    }
    const waUrl = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(waUrl, "_blank", "noopener,noreferrer");
  };

  const handleApplyReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = applyInput.trim().toUpperCase();
    if (!clean) return;
    setApplying(true);
    setApplyNotice(null);
    try {
      const res = await apiClient.applyReferralCode(clean);
      setApplyNotice({
        type: "ok",
        text:
          res.message ||
          `Referral code ${res.code || clean} applied! Your discount is ready for checkout.`,
      });
      setApplyInput("");
      void loadAll();
    } catch (err: any) {
      setApplyNotice({
        type: "err",
        text: err?.message || "Could not apply this referral code.",
      });
    } finally {
      setApplying(false);
    }
  };

  const handleConfirmMilestoneReward = async () => {
    if (!choiceMilestone) return;
    setClaiming(true);
    setClaimNotice(null);
    try {
      const res = await apiClient.chooseMilestoneReward(choiceMilestone.id, selectedChoice);
      setClaimNotice({
        type: "ok",
        text:
          res?.message ||
          (selectedChoice === "CASH"
            ? `₹${dashboard?.cash_reward_amount ?? 50} added to your KP Nexora Wallet!`
            : `${dashboard?.referrer_discount_percent ?? 20}% discount voucher unlocked for your next Study Pack!`),
      });
      setChoiceMilestone(null);
      await loadAll();
    } catch (err: any) {
      setClaimNotice({
        type: "err",
        text: err?.message || "Could not claim reward. Please try again.",
      });
    } finally {
      setClaiming(false);
    }
  };

  const handlePayoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayoutNotice(null);
    const amt = Number(payoutAmount);
    const minAmt = wallet?.minimum_withdrawal_amount ?? 0;
    const avail = wallet?.available_balance ?? 0;
    if (!Number.isFinite(amt) || amt <= 0) {
      setPayoutNotice({ type: "err", text: "Enter a valid withdrawal amount." });
      return;
    }
    if (amt < minAmt) {
      setPayoutNotice({
        type: "err",
        text: `Minimum withdrawal amount is ₹${minAmt}.`,
      });
      return;
    }
    if (amt > avail) {
      setPayoutNotice({
        type: "err",
        text: `Available balance is ₹${avail}.`,
      });
      return;
    }
    if (!payoutDest.trim()) {
      setPayoutNotice({
        type: "err",
        text:
          payoutMethod === "upi"
            ? "Please enter your UPI ID (e.g. name@oksbi)."
            : "Please enter your bank account number and IFSC code.",
      });
      return;
    }

    setRequestingPayout(true);
    try {
      await apiClient.createWalletPayoutRequest({
        amount: amt,
        payout_method: payoutMethod,
        payout_destination: payoutDest.trim(),
        idempotency_key: idempotencyKey,
      });
      setPayoutNotice({
        type: "ok",
        text: `Withdrawal request for ₹${amt} submitted! You can track its status below.`,
      });
      setPayoutDest("");
      setIdempotencyKey(makeIdempotencyKey());
      await loadAll();
    } catch (err: any) {
      setPayoutNotice({
        type: "err",
        text: err?.message || "Could not submit payout request.",
      });
    } finally {
      setRequestingPayout(false);
    }
  };

  const body = (
    <div className={isMobile ? "w-full min-w-0 space-y-4" : "mx-auto max-w-full space-y-6 px-6 py-7"}>
      {/* Header Banner */}
      <section
        className="anim-enter rounded-3xl p-5 text-white sm:p-6"
        style={{
          background: "var(--hdr-grad)",
          boxShadow: "var(--card-shadow)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-200 backdrop-blur-sm">
              <Gift className="h-3.5 w-3.5" />
              Refer &amp; Earn + Wallet
            </span>
            <h1 className="text-xl font-extrabold tracking-tight sm:text-2xl">
              Invite friends, earn Cash or Study Discounts
            </h1>
            <p className="max-w-2xl text-xs text-white/85">
              {dashboard
                ? `Friends save ${dashboard.new_student_discount_percent}% on their first Study Pack. Every ${dashboard.purchases_per_milestone} qualified purchases unlocks your choice of ₹${dashboard.cash_reward_amount} Wallet Cash or ${dashboard.referrer_discount_percent}% off (${dashboard.discount_validity_days} days)!`
                : "Share your personal referral link, unlock milestone rewards, and withdraw cash straight via UPI or Bank."}
            </p>
          </div>
          {!isGuest && (
            <div className="flex items-center gap-2">
              <Link
                href="/plans"
                className="tap-btn inline-flex min-h-[44px] items-center rounded-full bg-white px-4 text-xs font-extrabold text-[#1A2320]"
              >
                View Study Packs →
              </Link>
              <button
                type="button"
                onClick={() => void loadAll(true)}
                aria-label="Refresh referrals"
                className="tap-btn flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-sm"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          )}
        </div>
      </section>

      {isGuest ? (
        <section
          className="anim-enter rounded-3xl p-6 text-center space-y-4"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
            boxShadow: "var(--card-shadow)",
          }}
        >
          <span
            className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl"
            style={{ backgroundColor: "var(--ob-ok-soft)", color: "var(--ob-ok)" }}
          >
            <Gift className="h-7 w-7" />
          </span>
          <div className="space-y-1">
            <h2 className="text-lg font-extrabold">Sign in to view your Referral Code &amp; Wallet</h2>
            <p className="mx-auto max-w-md text-xs" style={{ color: "var(--ob-muted)" }}>
              Log in or create a free KP Nexora account to get your personal invite link, track referral milestones, and withdraw cash rewards.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Link
              href="/login?redirect=/referrals"
              className="tap-btn inline-flex min-h-[44px] items-center gap-2 rounded-full px-6 text-xs font-extrabold"
              style={{ backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }}
            >
              <LogIn className="h-4 w-4" />
              Log in
            </Link>
            <Link
              href="/signup?redirect=/referrals"
              className="tap-btn inline-flex min-h-[44px] items-center rounded-full px-6 text-xs font-bold"
              style={{
                backgroundColor: "var(--ob-soft)",
                border: "1px solid var(--ob-border)",
              }}
            >
              Create free account
            </Link>
          </div>
        </section>
      ) : loadingDash && loadingWallet && !dashboard && !wallet ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-3xl"
                style={{ backgroundColor: "var(--ob-soft)" }}
              />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="h-56 animate-pulse rounded-3xl" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="h-56 animate-pulse rounded-3xl" style={{ backgroundColor: "var(--ob-soft)" }} />
          </div>
        </div>
      ) : error && !dashboard && !wallet ? (
        <div
          className="space-y-3 rounded-3xl p-6 text-center"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <AlertCircle className="mx-auto h-7 w-7 text-rose-500" />
          <p className="text-sm font-bold">{error}</p>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="tap-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-5 text-xs font-bold"
            style={{ backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      ) : (
        <>
          {dashboard && !dashboard.programme_enabled && (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-2xl p-3.5 text-xs font-semibold"
              style={{
                backgroundColor: "var(--ob-warn-soft)",
                color: "var(--ob-warn)",
                border: "1px solid var(--ob-warn)",
              }}
            >
              <Clock className="h-4 w-4 shrink-0" />
              <span>
                The referral programme is currently paused by the Admin, but your existing wallet balance and unlocked vouchers remain active.
              </span>
            </div>
          )}

          {claimNotice && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-2xl p-3.5 text-xs font-semibold"
              style={{
                backgroundColor: claimNotice.type === "ok" ? "var(--ob-ok-soft)" : "rgba(239,68,68,0.14)",
                color: claimNotice.type === "ok" ? "var(--ob-ok)" : "#EF4444",
                border: `1px solid ${claimNotice.type === "ok" ? "var(--ob-ok)" : "#EF4444"}`,
              }}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{claimNotice.text}</span>
            </div>
          )}

          {/* Top Stats Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              {
                label: "Available Wallet",
                value: `₹${wallet?.available_balance ?? 0}`,
                sub: wallet?.pending_balance ? `₹${wallet.pending_balance} pending` : "Ready to withdraw",
                icon: Wallet,
                accent: "var(--ob-ok)",
                soft: "var(--ob-ok-soft)",
              },
              {
                label: "Total Referrals",
                value: String(dashboard?.total_referrals ?? 0),
                sub: `${dashboard?.pending_referrals ?? 0} pending purchase`,
                icon: Users,
                accent: "var(--s8-sage)",
                soft: "var(--s8-sage-soft)",
              },
              {
                label: "Paid Signups",
                value: String(dashboard?.successful_purchases ?? 0),
                sub: `${dashboard?.completed_milestones ?? 0} milestones reached`,
                icon: Award,
                accent: "var(--ob-warn)",
                soft: "var(--ob-warn-soft)",
              },
              {
                label: "Rewards Ready",
                value: String(dashboard?.available_reward_choices ?? 0),
                sub: (dashboard?.available_reward_choices ?? 0) > 0 ? "Tap to choose reward" : "Keep sharing!",
                icon: Sparkles,
                accent: "var(--ob-ok)",
                soft: "var(--ob-ok-soft)",
              },
            ].map((stat) => {
              const Icon = stat.icon;
              return (
                <div
                  key={stat.label}
                  className="min-w-0 rounded-3xl p-3.5 sm:p-4"
                  style={{
                    backgroundColor: "var(--ob-card)",
                    border: "1px solid var(--ob-border)",
                    boxShadow: "var(--card-shadow)",
                  }}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-[10px] font-bold uppercase tracking-wider sm:text-[11px]" style={{ color: "var(--ob-muted)" }}>
                      {stat.label}
                    </span>
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl sm:h-8 sm:w-8"
                      style={{ backgroundColor: stat.soft, color: stat.accent }}
                    >
                      <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </span>
                  </div>
                  <div className="mt-1.5 truncate text-xl font-black tabular-nums sm:mt-2 sm:text-2xl">{stat.value}</div>
                  <div className="mt-0.5 truncate text-[10px] sm:text-[11px]" style={{ color: "var(--ob-muted)" }}>
                    {stat.sub}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Two Column 50/50 Sticky Layout on Desktop */}
          <div className="grid min-w-0 items-start gap-4 sm:gap-5 lg:grid-cols-2">
            {/* Left Column: Invite Code/Link + Milestones + Apply Code */}
            <div className="min-w-0 space-y-4 sm:space-y-5">
              {/* Share Invite Card */}
              {dashboard && (
                <section
                  className="min-w-0 space-y-4 overflow-hidden rounded-3xl p-4 sm:p-5"
                  style={{
                    backgroundColor: "var(--ob-card)",
                    border: "1px solid var(--ob-border)",
                    boxShadow: "var(--card-shadow)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-base font-extrabold">Your Referral Invite</h2>
                      <p className="text-xs" style={{ color: "var(--ob-muted)" }}>
                        Share your link or code — friends get {dashboard.new_student_discount_percent}% off automatically.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleShareLink()}
                      className="tap-btn inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-extrabold"
                      style={{ backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }}
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      Share Invite
                    </button>
                  </div>

                  <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                    <div
                      className="flex min-w-0 items-center justify-between gap-2 overflow-hidden rounded-2xl p-3"
                      style={{ backgroundColor: "var(--ob-soft)", border: "1px solid var(--ob-border)" }}
                    >
                      <div className="min-w-0 flex-1">
                        <span className="block text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
                          Referral Code
                        </span>
                        <span className="block truncate font-mono text-sm font-black tracking-wider sm:text-base">
                          {dashboard.referral_code}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyText(dashboard.referral_code, "code")}
                        className="tap-btn inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-bold"
                        style={{
                          backgroundColor: "var(--ob-card)",
                          border: "1px solid var(--ob-border)",
                        }}
                      >
                        {copiedType === "code" ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedType === "code" ? "Copied" : "Copy"}
                      </button>
                    </div>

                    <div
                      className="flex min-w-0 items-center justify-between gap-2 overflow-hidden rounded-2xl p-3"
                      style={{ backgroundColor: "var(--ob-soft)", border: "1px solid var(--ob-border)" }}
                    >
                      <div className="min-w-0 flex-1">
                        <span className="block text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
                          Referral Link
                        </span>
                        <span className="block truncate text-xs font-semibold">
                          {effectiveReferralLink}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyText(effectiveReferralLink, "link")}
                        className="tap-btn inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-bold"
                        style={{
                          backgroundColor: "var(--ob-card)",
                          border: "1px solid var(--ob-border)",
                        }}
                      >
                        {copiedType === "link" ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedType === "link" ? "Copied" : "Copy"}
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Milestones Progress & Choice */}
              {dashboard && (
                <section
                  className="min-w-0 space-y-4 overflow-hidden rounded-3xl p-4 sm:p-5"
                  style={{
                    backgroundColor: "var(--ob-card)",
                    border: "1px solid var(--ob-border)",
                    boxShadow: "var(--card-shadow)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-extrabold">Milestone Rewards</h2>
                      <p className="text-xs" style={{ color: "var(--ob-muted)" }}>
                        Every {dashboard.purchases_per_milestone} friend purchases unlocks ₹{dashboard.cash_reward_amount} Cash OR {dashboard.referrer_discount_percent}% Off.
                      </p>
                    </div>
                    {dashboard.available_reward_choices > 0 && (
                      <span
                        className="rounded-full px-3 py-1 text-[11px] font-extrabold"
                        style={{ backgroundColor: "var(--ob-ok-soft)", color: "var(--ob-ok)" }}
                      >
                        {dashboard.available_reward_choices} Pending Choice
                      </span>
                    )}
                  </div>

                  {dashboard.milestones.length === 0 ? (
                    <div
                      className="rounded-2xl p-4 text-center text-xs"
                      style={{ backgroundColor: "var(--ob-soft)", color: "var(--ob-muted)" }}
                    >
                      Share your invite link to unlock your first milestone after{" "}
                      <strong style={{ color: "var(--ob-text)" }}>
                        {dashboard.purchases_per_milestone}
                      </strong>{" "}
                      qualified Study Pack purchases!
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {dashboard.milestones.map((m, idx) => {
                        const req = m.required_purchases ?? dashboard.purchases_per_milestone;
                        const cur = Math.min(req, m.current_purchases ?? dashboard.successful_purchases);
                        const pct = req > 0 ? Math.round((cur / req) * 100) : 0;
                        const st = statusStyle(m.status);
                        const canChoose = m.status === "completed";
                        return (
                          <div
                            key={m.id || idx}
                            className="space-y-2.5 rounded-2xl p-4"
                            style={{
                              backgroundColor: "var(--ob-soft)",
                              border: canChoose ? "1.5px solid var(--ob-ok)" : "1px solid var(--ob-border)",
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="text-sm font-bold">
                                  {m.title || `Milestone ${m.milestone_number ?? idx + 1}`}
                                </div>
                                <div className="text-xs tabular-nums" style={{ color: "var(--ob-muted)" }}>
                                  {cur} / {req} qualified purchases
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                <span
                                  className="rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize"
                                  style={{ backgroundColor: st.bg, color: st.color }}
                                >
                                  {m.status === "claimed" && m.selected_reward
                                    ? `Claimed: ${m.selected_reward === "CASH" ? `₹${m.reward_amount_inr ?? dashboard.cash_reward_amount} Cash` : `${m.discount_percent ?? dashboard.referrer_discount_percent}% Discount`}`
                                    : formatStatusLabel(m.status)}
                                </span>
                                {canChoose && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedChoice("CASH");
                                      setClaimNotice(null);
                                      setChoiceMilestone(m);
                                    }}
                                    className="tap-btn min-h-[38px] rounded-full px-3.5 text-xs font-extrabold"
                                    style={{ backgroundColor: "var(--ob-ok)", color: "#FFFFFF" }}
                                  >
                                    Choose Reward
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--ob-card)" }}>
                              <div
                                className="h-full rounded-full transition-all"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor: canChoose || m.status === "claimed" ? "var(--ob-ok)" : "var(--s8-sage)",
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* Apply Referral Code for Already Logged-In New Students */}
              <section
                className="min-w-0 space-y-3 overflow-hidden rounded-3xl p-4 sm:p-5"
                style={{
                  backgroundColor: "var(--ob-card)",
                  border: "1px solid var(--ob-border)",
                  boxShadow: "var(--card-shadow)",
                }}
              >
                <div className="flex items-center gap-2">
                  <Tag className="h-4 w-4 shrink-0" style={{ color: "var(--s8-sage)" }} />
                  <h2 className="text-sm font-extrabold">Have a friend&apos;s referral code?</h2>
                </div>
                <p className="text-xs" style={{ color: "var(--ob-muted)" }}>
                  Forgot to enter an invite code when signing up? New students can apply one here before their first purchase.
                </p>
                <form onSubmit={handleApplyReferral} className="flex min-w-0 flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={applyInput}
                    onChange={(e) => setApplyInput(e.target.value.toUpperCase())}
                    placeholder="Enter referral code (e.g. KPRAHUL)"
                    className="min-h-[44px] w-full min-w-0 flex-1 rounded-2xl px-4 text-sm uppercase tracking-wider placeholder:normal-case placeholder:tracking-normal focus:outline-none"
                    style={{
                      backgroundColor: "var(--ob-soft)",
                      border: "1px solid var(--ob-border)",
                      color: "var(--ob-text)",
                    }}
                  />
                  <button
                    type="submit"
                    disabled={applying || !applyInput.trim()}
                    className="tap-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl px-5 text-xs font-extrabold disabled:opacity-50"
                    style={{ backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }}
                  >
                    {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    Apply Code
                  </button>
                </form>
                {applyNotice && (
                  <p
                    className="text-xs font-semibold"
                    style={{ color: applyNotice.type === "ok" ? "var(--ob-ok)" : "#EF4444" }}
                  >
                    {applyNotice.text}
                  </p>
                )}
              </section>

              {/* Activity Tabs: Referral History | Discount Vouchers */}
              {dashboard && (
                <section
                  className="min-w-0 space-y-4 overflow-hidden rounded-3xl p-4 sm:p-5"
                  style={{
                    backgroundColor: "var(--ob-card)",
                    border: "1px solid var(--ob-border)",
                    boxShadow: "var(--card-shadow)",
                  }}
                >
                  <div
                    className="grid grid-cols-3 gap-1 rounded-full p-1 text-[11px] font-bold sm:text-xs"
                    style={{ backgroundColor: "var(--ob-soft)" }}
                  >
                    <button
                      type="button"
                      onClick={() => setActivityTab("history")}
                      className="tap-btn min-h-[38px] truncate rounded-full px-1.5 transition sm:px-2"
                      style={
                        activityTab === "history"
                          ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                          : { color: "var(--ob-muted)" }
                      }
                    >
                      Referrals ({dashboard.history.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivityTab("vouchers")}
                      className="tap-btn min-h-[38px] truncate rounded-full px-1.5 transition sm:px-2"
                      style={
                        activityTab === "vouchers"
                          ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                          : { color: "var(--ob-muted)" }
                      }
                    >
                      Discounts ({dashboard.discount_entitlements.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivityTab("wallet")}
                      className="tap-btn min-h-[38px] truncate rounded-full px-1.5 transition sm:px-2"
                      style={
                        activityTab === "wallet"
                          ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                          : { color: "var(--ob-muted)" }
                      }
                    >
                      Earnings ({dashboard.earnings.length})
                    </button>
                  </div>

                  {activityTab === "history" && (
                    dashboard.history.length === 0 ? (
                      <p className="py-4 text-center text-xs" style={{ color: "var(--ob-muted)" }}>
                        No referred friends yet. Share your link above to get started!
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {dashboard.history.map((item) => {
                          const st = statusStyle(item.status);
                          return (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-3 rounded-2xl p-3"
                              style={{ backgroundColor: "var(--ob-soft)" }}
                            >
                              <div className="min-w-0">
                                <p className="truncate text-xs font-bold">
                                  {item.referred_user_name || item.referred_user_email || "Invited Learner"}
                                </p>
                                <p className="truncate text-[11px]" style={{ color: "var(--ob-muted)" }}>
                                  {item.plan_name
                                    ? `${item.plan_name}${item.purchase_amount_inr ? ` · ₹${item.purchase_amount_inr}` : ""}`
                                    : formatShortDate(item.created_at) || "Joined with your code"}
                                </p>
                              </div>
                              <span
                                className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize"
                                style={{ backgroundColor: st.bg, color: st.color }}
                              >
                                {item.status}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )
                  )}

                  {activityTab === "vouchers" && (
                    dashboard.discount_entitlements.length === 0 ? (
                      <p className="py-4 text-center text-xs" style={{ color: "var(--ob-muted)" }}>
                        No discount vouchers yet. Apply a friend&apos;s code or choose a {dashboard.referrer_discount_percent}% discount milestone reward!
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {dashboard.discount_entitlements.map((ent) => {
                          const st = statusStyle(ent.status);
                          return (
                            <div
                              key={ent.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3"
                              style={{ backgroundColor: "var(--ob-soft)" }}
                            >
                              <div className="flex items-center gap-2.5">
                                <span
                                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                                  style={{ backgroundColor: "var(--ob-ok-soft)", color: "var(--ob-ok)" }}
                                >
                                  <Ticket className="h-4 w-4" />
                                </span>
                                <div>
                                  <div className="text-xs font-bold">
                                    {ent.discount_percent}% Off Study Pack
                                  </div>
                                  <div className="text-[11px]" style={{ color: "var(--ob-muted)" }}>
                                    {ent.expires_at ? `Valid until ${formatShortDate(ent.expires_at)}` : ent.source || "Referral reward"}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <span
                                  className="rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize"
                                  style={{ backgroundColor: st.bg, color: st.color }}
                                >
                                  {ent.status}
                                </span>
                                {["active", "available"].includes((ent.status || "").toLowerCase()) && (
                                  <Link
                                    href="/plans"
                                    className="text-xs font-extrabold underline"
                                    style={{ color: "var(--ob-ok)" }}
                                  >
                                    Use →
                                  </Link>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )
                  )}

                  {activityTab === "wallet" && (
                    dashboard.earnings.length === 0 ? (
                      <p className="py-4 text-center text-xs" style={{ color: "var(--ob-muted)" }}>
                        No cash earnings logged yet.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {dashboard.earnings.map((earn) => (
                          <div
                            key={earn.id}
                            className="flex items-center justify-between gap-2 rounded-2xl p-3"
                            style={{ backgroundColor: "var(--ob-soft)" }}
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-bold">
                                {earn.description || earn.type || "Referral Cash Reward"}
                              </p>
                              <p className="text-[11px]" style={{ color: "var(--ob-muted)" }}>
                                {formatShortDate(earn.created_at)}
                              </p>
                            </div>
                            <span className="shrink-0 text-sm font-black tabular-nums" style={{ color: "var(--ob-ok)" }}>
                              +₹{earn.amount_inr}
                            </span>
                          </div>
                        ))}
                      </div>
                    )
                  )}
                </section>
              )}
            </div>

            {/* Right Column: Wallet Balance, Withdrawals & Payout History */}
            <div className="min-w-0 space-y-4 sm:space-y-5 lg:sticky lg:top-20">
              {/* Wallet Summary + Withdraw Form */}
              <section
                className="min-w-0 space-y-4 overflow-hidden rounded-3xl p-4 sm:p-5"
                style={{
                  backgroundColor: "var(--ob-card)",
                  border: "1px solid var(--ob-border)",
                  boxShadow: "var(--card-shadow)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-xl"
                      style={{ backgroundColor: "var(--ob-ok-soft)", color: "var(--ob-ok)" }}
                    >
                      <Wallet className="h-4 w-4" />
                    </span>
                    <div>
                      <h2 className="text-base font-extrabold">My Wallet</h2>
                      <p className="text-[11px]" style={{ color: "var(--ob-muted)" }}>
                        Min withdrawal: ₹{wallet?.minimum_withdrawal_amount ?? 50}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-black tabular-nums" style={{ color: "var(--ob-ok)" }}>
                      ₹{wallet?.available_balance ?? 0}
                    </div>
                    <div className="text-[10px]" style={{ color: "var(--ob-muted)" }}>
                      Earned ₹{wallet?.total_earned ?? 0} · Withdrawn ₹{wallet?.total_withdrawn ?? 0}
                    </div>
                  </div>
                </div>

                <form
                  onSubmit={handlePayoutSubmit}
                  className="space-y-3 rounded-2xl p-4"
                  style={{ backgroundColor: "var(--ob-soft)", border: "1px solid var(--ob-border)" }}
                >
                  <div className="text-xs font-extrabold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
                    Request Payout
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPayoutMethod("upi")}
                      className="tap-btn flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-xs font-bold"
                      style={
                        payoutMethod === "upi"
                          ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                          : { backgroundColor: "var(--ob-card)", border: "1px solid var(--ob-border)" }
                      }
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      UPI
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayoutMethod("bank")}
                      className="tap-btn flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-xs font-bold"
                      style={
                        payoutMethod === "bank"
                          ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                          : { backgroundColor: "var(--ob-card)", border: "1px solid var(--ob-border)" }
                      }
                    >
                      <Landmark className="h-3.5 w-3.5" />
                      Bank Transfer
                    </button>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold" style={{ color: "var(--ob-muted)" }}>
                      Amount (₹)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step="1"
                      value={payoutAmount}
                      onChange={(e) => setPayoutAmount(e.target.value)}
                      placeholder={`Min ₹${wallet?.minimum_withdrawal_amount ?? 50}`}
                      className="min-h-[44px] w-full rounded-xl px-3.5 text-sm font-bold tabular-nums focus:outline-none"
                      style={{
                        backgroundColor: "var(--ob-card)",
                        border: "1px solid var(--ob-border)",
                        color: "var(--ob-text)",
                      }}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold" style={{ color: "var(--ob-muted)" }}>
                      {payoutMethod === "upi" ? "UPI ID" : "Account No. / IFSC / Holder Name"}
                    </label>
                    <input
                      type="text"
                      value={payoutDest}
                      onChange={(e) => setPayoutDest(e.target.value)}
                      placeholder={
                        payoutMethod === "upi"
                          ? "yourname@okaxis"
                          : "Ac: 1234567890 · IFSC: SBIN0001234 · Name"
                      }
                      className="min-h-[44px] w-full rounded-xl px-3.5 text-sm focus:outline-none"
                      style={{
                        backgroundColor: "var(--ob-card)",
                        border: "1px solid var(--ob-border)",
                        color: "var(--ob-text)",
                      }}
                    />
                  </div>

                  {payoutNotice && (
                    <p
                      className="text-xs font-semibold"
                      style={{ color: payoutNotice.type === "ok" ? "var(--ob-ok)" : "#EF4444" }}
                    >
                      {payoutNotice.text}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={
                      requestingPayout ||
                      (wallet?.available_balance ?? 0) < (wallet?.minimum_withdrawal_amount ?? 50)
                    }
                    className="tap-btn flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full text-xs font-extrabold disabled:opacity-50"
                    style={{ backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }}
                  >
                    {requestingPayout ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Submitting...
                      </>
                    ) : (wallet?.available_balance ?? 0) < (wallet?.minimum_withdrawal_amount ?? 50) ? (
                      `Reach ₹${wallet?.minimum_withdrawal_amount ?? 50} to Withdraw`
                    ) : (
                      "Submit Payout Request →"
                    )}
                  </button>
                </form>

                {/* Payout Requests History */}
                <div className="space-y-2 pt-1">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
                    Payout Requests ({payouts.length})
                  </h3>
                  {loadingPayouts && payouts.length === 0 ? (
                    <div className="h-14 animate-pulse rounded-2xl" style={{ backgroundColor: "var(--ob-soft)" }} />
                  ) : payouts.length === 0 ? (
                    <p className="text-xs" style={{ color: "var(--ob-muted)" }}>
                      No payout requests submitted yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {payouts.map((req) => {
                        const st = statusStyle(req.status);
                        return (
                          <div
                            key={req.id}
                            className="space-y-1 rounded-2xl p-3 text-xs"
                            style={{ backgroundColor: "var(--ob-soft)" }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-extrabold tabular-nums">
                                ₹{req.amount} · {req.payout_method.toUpperCase()}
                              </span>
                              <span
                                className="rounded-full px-2 py-0.5 text-[10px] font-bold capitalize"
                                style={{ backgroundColor: st.bg, color: st.color }}
                              >
                                {req.status}
                              </span>
                            </div>
                            <div className="break-all text-[11px]" style={{ color: "var(--ob-muted)" }}>
                              {req.payout_destination}
                            </div>
                            {req.payout_reference && (
                              <div className="font-mono text-[10px]" style={{ color: "var(--ob-ok)" }}>
                                Ref: {req.payout_reference}
                              </div>
                            )}
                            {req.failure_reason && (
                              <div className="text-[11px] text-rose-500">
                                {req.failure_reason}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Wallet Transactions */}
                {wallet && wallet.transactions.length > 0 && (
                  <div className="space-y-2 pt-2" style={{ borderTop: "1px solid var(--ob-border)" }}>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
                      Recent Wallet Transactions
                    </h3>
                    <div className="space-y-1.5">
                      {wallet.transactions.slice(0, 8).map((tx) => {
                        const isCredit = (tx.type || "").toLowerCase() === "credit";
                        return (
                          <div
                            key={tx.id}
                            className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                            style={{ backgroundColor: "var(--ob-soft)" }}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {isCredit ? (
                                <ArrowDownLeft className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                              ) : (
                                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                              )}
                              <div className="min-w-0">
                                <p className="truncate font-semibold">
                                  {tx.description || (isCredit ? "Credit" : "Payout")}
                                </p>
                                <p className="text-[10px]" style={{ color: "var(--ob-muted)" }}>
                                  {formatShortDate(tx.created_at)}
                                </p>
                              </div>
                            </div>
                            <span
                              className="shrink-0 font-extrabold tabular-nums"
                              style={{ color: isCredit ? "var(--ob-ok)" : "var(--ob-text)" }}
                            >
                              {isCredit ? `+₹${tx.amount}` : `-₹${tx.amount}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        </>
      )}

      {/* Permanent One-Time Milestone Reward Confirmation Modal */}
      {choiceMilestone && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Choose milestone reward"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => !claiming && setChoiceMilestone(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="anim-enter w-full max-w-md space-y-4 rounded-3xl p-5"
            style={{
              backgroundColor: "var(--ob-card)",
              border: "1px solid var(--ob-border)",
              boxShadow: "var(--card-shadow)",
            }}
          >
            <div className="space-y-1">
              <span
                className="inline-block rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider"
                style={{ backgroundColor: "var(--ob-warn-soft)", color: "var(--ob-warn)" }}
              >
                Permanent One-Time Choice
              </span>
              <h3 className="text-lg font-extrabold">Choose Your Milestone Reward</h3>
              <p className="text-xs" style={{ color: "var(--ob-muted)" }}>
                Once confirmed, this milestone reward cannot be changed. Pick the option that suits you best:
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setSelectedChoice("CASH")}
                className="tap-btn space-y-1.5 rounded-2xl p-4 text-left"
                style={{
                  backgroundColor: selectedChoice === "CASH" ? "var(--ob-ok-soft)" : "var(--ob-soft)",
                  border: selectedChoice === "CASH" ? "2px solid var(--ob-ok)" : "1px solid var(--ob-border)",
                }}
              >
                <div className="flex items-center justify-between">
                  <Wallet className="h-5 w-5" style={{ color: "var(--ob-ok)" }} />
                  {selectedChoice === "CASH" && <CheckCircle2 className="h-4 w-4" style={{ color: "var(--ob-ok)" }} />}
                </div>
                <div className="text-lg font-black tabular-nums">
                  ₹{dashboard?.cash_reward_amount ?? 50} CASH
                </div>
                <div className="text-[11px]" style={{ color: "var(--ob-muted)" }}>
                  Credited immediately to your KP Nexora Wallet for UPI/Bank withdrawal.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSelectedChoice("DISCOUNT")}
                className="tap-btn space-y-1.5 rounded-2xl p-4 text-left"
                style={{
                  backgroundColor: selectedChoice === "DISCOUNT" ? "var(--s8-sage-soft)" : "var(--ob-soft)",
                  border: selectedChoice === "DISCOUNT" ? "2px solid var(--s8-sage)" : "1px solid var(--ob-border)",
                }}
              >
                <div className="flex items-center justify-between">
                  <Percent className="h-5 w-5" style={{ color: "var(--s8-sage)" }} />
                  {selectedChoice === "DISCOUNT" && <CheckCircle2 className="h-4 w-4" style={{ color: "var(--s8-sage)" }} />}
                </div>
                <div className="text-lg font-black tabular-nums">
                  {dashboard?.referrer_discount_percent ?? 20}% DISCOUNT
                </div>
                <div className="text-[11px]" style={{ color: "var(--ob-muted)" }}>
                  {dashboard?.discount_validity_days ?? 30}-day validity voucher on any Study Pack checkout.
                </div>
              </button>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={claiming}
                onClick={() => setChoiceMilestone(null)}
                className="tap-btn flex min-h-[44px] flex-1 items-center justify-center rounded-full text-xs font-bold"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  border: "1px solid var(--ob-border)",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={claiming}
                onClick={() => void handleConfirmMilestoneReward()}
                className="tap-btn flex min-h-[44px] flex-[1.4] items-center justify-center gap-1.5 rounded-full text-xs font-extrabold disabled:opacity-60"
                style={{ backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }}
              >
                {claiming ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Confirm{" "}
                {selectedChoice === "CASH"
                  ? `₹${dashboard?.cash_reward_amount ?? 50} Cash`
                  : `${dashboard?.referrer_discount_percent ?? 20}% Off`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
        <MobileStudentHeader
          streakDays={insights?.current_streak_days}
          totalXp={insights?.total_xp}
          isAdmin={user?.role === "admin"}
        />
        <div className="min-w-0 flex-1 overflow-x-hidden p-4 pb-6">{body}</div>
        <MobileBottomNav />
      </div>
    );
  }

  return body;
}

export default function ReferralsPage() {
  return (
    <ResponsiveView
      desktop={<ReferralsContent isMobile={false} />}
      mobile={<ReferralsContent isMobile={true} />}
    />
  );
}
