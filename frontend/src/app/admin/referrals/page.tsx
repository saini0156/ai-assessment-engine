"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Gift,
  IndianRupee,
  Loader2,
  RefreshCw,
  Save,
  Settings,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { apiClient, invalidateApiCache } from "@/lib/api";
import type {
  AdminPayoutItem,
  AdminPayoutUpdateRequest,
  AdminReferralSettings,
  AdminReferralsOverviewResponse,
} from "@/types";

type AdminTab = "referrals" | "payouts" | "settings";
type PayoutStatus = AdminPayoutUpdateRequest["status"];

const PAYOUT_STATUSES: PayoutStatus[] = [
  "approved",
  "processing",
  "completed",
  "failed",
  "rejected",
];

function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function statusChipStyle(status?: string | null): { bg: string; color: string } {
  const s = (status || "").toLowerCase();
  if (["approved", "completed", "qualified", "purchased"].includes(s)) {
    return { bg: "var(--ob-ok-soft)", color: "var(--ob-ok)" };
  }
  if (["pending", "processing"].includes(s)) {
    return { bg: "var(--ob-warn-soft)", color: "var(--ob-warn)" };
  }
  if (["rejected", "failed"].includes(s)) {
    return { bg: "rgba(239, 68, 68, 0.14)", color: "#EF4444" };
  }
  return { bg: "var(--ob-soft)", color: "var(--ob-muted)" };
}

export default function AdminReferralsPage() {
  const [tab, setTab] = useState<AdminTab>("referrals");
  const [overview, setOverview] = useState<AdminReferralsOverviewResponse | null>(null);
  const [settings, setSettings] = useState<AdminReferralSettings | null>(null);
  const [payouts, setPayouts] = useState<AdminPayoutItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Filters
  const [refFilter, setRefFilter] = useState<string>("all");
  const [payoutFilter, setPayoutFilter] = useState<string>("all");

  // Referral review state
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // Payout update draft per payout_id
  const [payoutEdits, setPayoutEdits] = useState<
    Record<string, { status: PayoutStatus; payout_reference: string; failure_reason: string }>
  >({});
  const [updatingPayoutId, setUpdatingPayoutId] = useState<string | null>(null);

  // Settings draft state
  const [settingsDraft, setSettingsDraft] = useState<AdminReferralSettings>({
    programme_enabled: true,
    new_student_discount_percent: 20,
    purchases_per_milestone: 5,
    cash_reward_amount: 50,
    referrer_discount_percent: 20,
    discount_validity_days: 30,
    minimum_withdrawal_amount: 50,
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const loadAll = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    if (forceRefresh) {
      invalidateApiCache("/admin/referrals");
      invalidateApiCache("/admin/wallet/payouts");
    }

    const ovTask = apiClient
      .getAdminReferrals()
      .then((res) => {
        setOverview(res);
      })
      .catch((err: any) => {
        setError(err?.message || "Failed to load referral overview.");
      })
      .finally(() => {
        setLoading(false);
      });

    const setTask = apiClient
      .getAdminReferralSettings()
      .then((res) => {
        setSettings(res);
        setSettingsDraft(res);
      })
      .catch(() => {});

    const payTask = apiClient
      .getAdminWalletPayouts()
      .then((res) => {
        setPayouts(res);
        const edits: Record<
          string,
          { status: PayoutStatus; payout_reference: string; failure_reason: string }
        > = {};
        for (const p of res) {
          const initialStatus: PayoutStatus = PAYOUT_STATUSES.includes(p.status as PayoutStatus)
            ? (p.status as PayoutStatus)
            : "approved";
          edits[p.id] = {
            status: initialStatus,
            payout_reference: p.payout_reference || "",
            failure_reason: p.failure_reason || "",
          };
        }
        setPayoutEdits(edits);
      })
      .catch(() => {});

    await Promise.allSettled([ovTask, setTask, payTask]);
  }, []);

  useEffect(() => {
    document.title = "Refer & Earn Admin | KP Nexora";
    void loadAll();
  }, [loadAll]);

  const handleReviewReferral = async (
    referralId: string,
    action: "approve" | "reject",
    reason?: string
  ) => {
    setReviewingId(referralId);
    setNotice(null);
    try {
      const res = await apiClient.reviewAdminReferral(referralId, {
        action,
        ...(reason?.trim() ? { reason: reason.trim() } : {}),
      });
      setNotice({
        type: "ok",
        text: res?.message || `Referral ${action === "approve" ? "approved" : "rejected"}.`,
      });
      setRejectTargetId(null);
      setRejectReason("");
      await loadAll();
    } catch (err: any) {
      setNotice({
        type: "err",
        text: err?.message || "Could not review referral.",
      });
    } finally {
      setReviewingId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setNotice(null);
    try {
      const updated = await apiClient.updateAdminReferralSettings({
        programme_enabled: settingsDraft.programme_enabled,
        new_student_discount_percent: Number(settingsDraft.new_student_discount_percent),
        purchases_per_milestone: Number(settingsDraft.purchases_per_milestone),
        cash_reward_amount: Number(settingsDraft.cash_reward_amount),
        referrer_discount_percent: Number(settingsDraft.referrer_discount_percent),
        discount_validity_days: Number(settingsDraft.discount_validity_days),
        minimum_withdrawal_amount: Number(settingsDraft.minimum_withdrawal_amount),
      });
      setSettings(updated);
      setSettingsDraft(updated);
      setNotice({
        type: "ok",
        text: "Referral programme settings saved live.",
      });
    } catch (err: any) {
      setNotice({
        type: "err",
        text: err?.message || "Failed to save referral settings.",
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleUpdatePayout = async (payoutId: string) => {
    const draft = payoutEdits[payoutId];
    if (!draft) return;
    setUpdatingPayoutId(payoutId);
    setNotice(null);
    try {
      await apiClient.updateAdminWalletPayout(payoutId, {
        status: draft.status,
        ...(draft.payout_reference.trim()
          ? { payout_reference: draft.payout_reference.trim() }
          : {}),
        ...(draft.failure_reason.trim()
          ? { failure_reason: draft.failure_reason.trim() }
          : {}),
      });
      setNotice({
        type: "ok",
        text: `Payout updated to ${draft.status}.`,
      });
      await loadAll();
    } catch (err: any) {
      setNotice({
        type: "err",
        text: err?.message || "Failed to update payout status.",
      });
    } finally {
      setUpdatingPayoutId(null);
    }
  };

  const referralsList = overview?.referrals ?? [];
  const filteredReferrals =
    refFilter === "all"
      ? referralsList
      : referralsList.filter((r) => (r.status || "").toLowerCase() === refFilter);

  const filteredPayouts =
    payoutFilter === "all"
      ? payouts
      : payouts.filter((p) => (p.status || "").toLowerCase() === payoutFilter);

  const pendingPayoutsCount = payouts.filter((p) =>
    ["pending", "approved", "processing"].includes((p.status || "").toLowerCase())
  ).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight">
            <Gift className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
            Refer &amp; Earn + Wallet Payouts
          </h1>
          <p className="mt-0.5 text-xs" style={{ color: "var(--ob-muted)" }}>
            Review referrals, process UPI/Bank withdrawals, and tune milestone rewards live.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll(true)}
          className="tap-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs font-bold"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            label: "Total Referrals",
            value: overview?.total_referrals ?? referralsList.length,
            icon: Users,
          },
          {
            label: "Successful Purchases",
            value: overview?.successful_purchases ?? 0,
            icon: CheckCircle2,
          },
          {
            label: "Open Payouts",
            value: pendingPayoutsCount,
            icon: Wallet,
          },
          {
            label: "Programme Status",
            value:
              (settings?.programme_enabled ?? overview?.programme_enabled ?? true)
                ? "Active"
                : "Paused",
            icon: IndianRupee,
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl p-4"
              style={{
                backgroundColor: "var(--ob-card)",
                border: "1px solid var(--ob-border)",
                boxShadow: "var(--card-shadow)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--ob-muted)" }}>
                  {card.label}
                </span>
                <Icon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 text-2xl font-black tabular-nums">{card.value}</div>
            </div>
          );
        })}
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-2xl p-3.5 text-xs font-semibold"
          style={{
            backgroundColor: notice.type === "ok" ? "var(--ob-ok-soft)" : "rgba(239,68,68,0.14)",
            color: notice.type === "ok" ? "var(--ob-ok)" : "#EF4444",
            border: `1px solid ${notice.type === "ok" ? "var(--ob-ok)" : "#EF4444"}`,
          }}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Tab Switcher */}
      <div
        className="grid grid-cols-3 gap-1 rounded-full p-1 text-xs font-bold sm:inline-grid"
        style={{ backgroundColor: "var(--ob-soft)" }}
      >
        <button
          type="button"
          onClick={() => setTab("referrals")}
          className="tap-btn min-h-[40px] rounded-full px-4 transition"
          style={
            tab === "referrals"
              ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
              : { color: "var(--ob-muted)" }
          }
        >
          Referrals ({referralsList.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("payouts")}
          className="tap-btn min-h-[40px] rounded-full px-4 transition"
          style={
            tab === "payouts"
              ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
              : { color: "var(--ob-muted)" }
          }
        >
          Payouts ({payouts.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("settings")}
          className="tap-btn flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-4 transition"
          style={
            tab === "settings"
              ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
              : { color: "var(--ob-muted)" }
          }
        >
          <Settings className="h-3.5 w-3.5" />
          Settings
        </button>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-2xl"
              style={{ backgroundColor: "var(--ob-soft)" }}
            />
          ))}
        </div>
      ) : error && !overview ? (
        <div
          className="space-y-3 rounded-2xl p-6 text-center"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <AlertCircle className="mx-auto h-6 w-6 text-rose-500" />
          <p className="text-sm font-bold">{error}</p>
        </div>
      ) : tab === "referrals" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {["all", "pending", "approved", "purchased", "rejected"].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setRefFilter(f)}
                className="tap-btn min-h-[36px] rounded-full px-3.5 text-xs font-bold capitalize"
                style={
                  refFilter === f
                    ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                    : {
                        backgroundColor: "var(--ob-card)",
                        border: "1px solid var(--ob-border)",
                        color: "var(--ob-muted)",
                      }
                }
              >
                {f}
              </button>
            ))}
          </div>

          {filteredReferrals.length === 0 ? (
            <div
              className="rounded-2xl p-6 text-center text-xs"
              style={{
                backgroundColor: "var(--ob-card)",
                border: "1px solid var(--ob-border)",
                color: "var(--ob-muted)",
              }}
            >
              No referrals match this filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredReferrals.map((r) => {
                const st = statusChipStyle(r.status);
                const busy = reviewingId === r.id;
                return (
                  <div
                    key={r.id}
                    className="space-y-3 rounded-2xl p-4"
                    style={{
                      backgroundColor: "var(--ob-card)",
                      border: "1px solid var(--ob-border)",
                    }}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold">
                            {r.referrer_name || r.referrer_email || "Referrer"}
                          </span>
                          <span className="text-xs" style={{ color: "var(--ob-muted)" }}>
                            → invited{" "}
                            <strong style={{ color: "var(--ob-text)" }}>
                              {r.referred_name || r.referred_email || "Student"}
                            </strong>
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: "var(--ob-muted)" }}>
                          {r.referral_code && (
                            <span className="font-mono font-bold">Code: {r.referral_code}</span>
                          )}
                          {r.plan_name && <span>· {r.plan_name}</span>}
                          {typeof r.purchase_amount_inr === "number" && (
                            <span>· ₹{r.purchase_amount_inr}</span>
                          )}
                          <span>· {formatDateTime(r.created_at)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize"
                          style={{ backgroundColor: st.bg, color: st.color }}
                        >
                          {r.status}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReviewReferral(r.id, "approve")}
                          className="tap-btn inline-flex min-h-[38px] items-center gap-1 rounded-full px-3.5 text-xs font-bold disabled:opacity-50"
                          style={{ backgroundColor: "var(--ob-ok-soft)", color: "var(--ob-ok)" }}
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setRejectTargetId(rejectTargetId === r.id ? null : r.id);
                            setRejectReason("");
                          }}
                          className="tap-btn inline-flex min-h-[38px] items-center gap-1 rounded-full px-3.5 text-xs font-bold text-rose-500 disabled:opacity-50"
                          style={{ backgroundColor: "rgba(239, 68, 68, 0.14)" }}
                        >
                          <X className="h-3.5 w-3.5" />
                          Reject
                        </button>
                      </div>
                    </div>

                    {rejectTargetId === r.id && (
                      <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                        <input
                          type="text"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Optional rejection reason (e.g. duplicate account)"
                          className="min-h-[40px] flex-1 rounded-xl px-3 text-xs focus:outline-none"
                          style={{
                            backgroundColor: "var(--ob-soft)",
                            border: "1px solid var(--ob-border)",
                            color: "var(--ob-text)",
                          }}
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReviewReferral(r.id, "reject", rejectReason)}
                          className="tap-btn min-h-[40px] rounded-xl bg-rose-600 px-4 text-xs font-bold text-white disabled:opacity-50"
                        >
                          Confirm Reject
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : tab === "payouts" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {["all", "pending", ...PAYOUT_STATUSES].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setPayoutFilter(f)}
                className="tap-btn min-h-[36px] rounded-full px-3.5 text-xs font-bold capitalize"
                style={
                  payoutFilter === f
                    ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                    : {
                        backgroundColor: "var(--ob-card)",
                        border: "1px solid var(--ob-border)",
                        color: "var(--ob-muted)",
                      }
                }
              >
                {f}
              </button>
            ))}
          </div>

          {filteredPayouts.length === 0 ? (
            <div
              className="rounded-2xl p-6 text-center text-xs"
              style={{
                backgroundColor: "var(--ob-card)",
                border: "1px solid var(--ob-border)",
                color: "var(--ob-muted)",
              }}
            >
              No payout requests match this filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredPayouts.map((p) => {
                const st = statusChipStyle(p.status);
                const draft = payoutEdits[p.id] ?? {
                  status: "approved" as PayoutStatus,
                  payout_reference: p.payout_reference || "",
                  failure_reason: p.failure_reason || "",
                };
                const busy = updatingPayoutId === p.id;
                return (
                  <div
                    key={p.id}
                    className="space-y-3 rounded-2xl p-4"
                    style={{
                      backgroundColor: "var(--ob-card)",
                      border: "1px solid var(--ob-border)",
                    }}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-black tabular-nums">₹{p.amount}</span>
                          <span className="rounded-md bg-black/5 px-2 py-0.5 text-[10px] font-bold uppercase dark:bg-white/10">
                            {p.payout_method}
                          </span>
                          <span className="text-xs font-bold">
                            {p.user_name || p.user_email || p.user_id || "Student"}
                          </span>
                        </div>
                        <div className="break-all text-xs" style={{ color: "var(--ob-muted)" }}>
                          Destination: <strong style={{ color: "var(--ob-text)" }}>{p.payout_destination}</strong>
                        </div>
                        <div className="text-[11px]" style={{ color: "var(--ob-muted)" }}>
                          Requested {formatDateTime(p.created_at)}
                        </div>
                      </div>
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize"
                        style={{ backgroundColor: st.bg, color: st.color }}
                      >
                        {p.status}
                      </span>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-[160px_1fr_1fr_auto]">
                      <select
                        aria-label={`Payout status for ${p.id}`}
                        value={draft.status}
                        onChange={(e) =>
                          setPayoutEdits((prev) => ({
                            ...prev,
                            [p.id]: { ...draft, status: e.target.value as PayoutStatus },
                          }))
                        }
                        className="min-h-[42px] rounded-xl px-3 text-xs font-bold capitalize focus:outline-none"
                        style={{
                          backgroundColor: "var(--ob-soft)",
                          border: "1px solid var(--ob-border)",
                          color: "var(--ob-text)",
                        }}
                      >
                        {PAYOUT_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>

                      <input
                        type="text"
                        value={draft.payout_reference}
                        onChange={(e) =>
                          setPayoutEdits((prev) => ({
                            ...prev,
                            [p.id]: { ...draft, payout_reference: e.target.value },
                          }))
                        }
                        placeholder="UTR / Payout reference"
                        className="min-h-[42px] rounded-xl px-3 text-xs focus:outline-none"
                        style={{
                          backgroundColor: "var(--ob-soft)",
                          border: "1px solid var(--ob-border)",
                          color: "var(--ob-text)",
                        }}
                      />

                      <input
                        type="text"
                        value={draft.failure_reason}
                        onChange={(e) =>
                          setPayoutEdits((prev) => ({
                            ...prev,
                            [p.id]: { ...draft, failure_reason: e.target.value },
                          }))
                        }
                        placeholder="Failure / rejection reason"
                        className="min-h-[42px] rounded-xl px-3 text-xs focus:outline-none"
                        style={{
                          backgroundColor: "var(--ob-soft)",
                          border: "1px solid var(--ob-border)",
                          color: "var(--ob-text)",
                        }}
                      />

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUpdatePayout(p.id)}
                        className="tap-btn inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-extrabold disabled:opacity-50"
                        style={{ backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }}
                      >
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                        Update
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Programme Settings Tab */
        <form
          onSubmit={handleSaveSettings}
          className="space-y-5 rounded-3xl p-5 sm:p-6"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
            boxShadow: "var(--card-shadow)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold">Referral &amp; Wallet Rules</h2>
              <p className="text-xs" style={{ color: "var(--ob-muted)" }}>
                Changes take effect immediately across signup validation, checkout previews, and wallet withdrawals.
              </p>
            </div>
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full px-4 text-xs font-bold" style={{ backgroundColor: "var(--ob-soft)" }}>
              <input
                type="checkbox"
                checked={settingsDraft.programme_enabled}
                onChange={(e) =>
                  setSettingsDraft((prev) => ({ ...prev, programme_enabled: e.target.checked }))
                }
                className="h-4 w-4 accent-[#16A34A]"
              />
              Programme Enabled
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                key: "new_student_discount_percent",
                label: "New Student Discount (%)",
              },
              {
                key: "purchases_per_milestone",
                label: "Purchases per Milestone",
              },
              {
                key: "cash_reward_amount",
                label: "Milestone Cash Reward (₹)",
              },
              {
                key: "referrer_discount_percent",
                label: "Referrer Discount Option (%)",
              },
              {
                key: "discount_validity_days",
                label: "Discount Validity (Days)",
              },
              {
                key: "minimum_withdrawal_amount",
                label: "Minimum Withdrawal (₹)",
              },
            ].map((field) => {
              const k = field.key as keyof Omit<AdminReferralSettings, "programme_enabled">;
              return (
                <div key={field.key} className="space-y-1.5">
                  <label className="block text-xs font-bold" style={{ color: "var(--ob-muted)" }}>
                    {field.label}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={settingsDraft[k]}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        [k]: Number(e.target.value),
                      }))
                    }
                    className="min-h-[44px] w-full rounded-xl px-3.5 text-sm font-bold tabular-nums focus:outline-none"
                    style={{
                      backgroundColor: "var(--ob-soft)",
                      border: "1px solid var(--ob-border)",
                      color: "var(--ob-text)",
                    }}
                  />
                </div>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="tap-btn inline-flex min-h-[44px] items-center gap-2 rounded-full px-6 text-xs font-extrabold disabled:opacity-50"
              style={{ backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }}
            >
              {savingSettings ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Programme Settings
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
