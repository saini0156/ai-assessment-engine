"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Crown,
  ExternalLink,
  IndianRupee,
  Loader2,
  Receipt,
  RefreshCw,
  Save,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import type { AdminPaymentItem, SubscriptionPlan } from "@/types";

type DraftMap = Record<
  string,
  {
    name: string;
    amount_inr: string;
    pdf_limit: string;
    podcast_limit: string;
    duration_days: string;
    popular: boolean;
    is_active: boolean;
  }
>;

function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function AdminPlansPage() {
  const [tab, setTab] = useState<"packages" | "payments">("packages");
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [drafts, setDrafts] = useState<DraftMap>({});
  const [payments, setPayments] = useState<AdminPaymentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [planList, payList] = await Promise.all([
        apiClient.getAdminPlans(),
        apiClient.getAdminPayments(100),
      ]);
      setPlans(planList);
      setPayments(payList);
      const nextDrafts: DraftMap = {};
      for (const p of planList) {
        nextDrafts[p.plan_id] = {
          name: p.name,
          amount_inr: String(p.amount_inr),
          pdf_limit: String(p.pdf_limit),
          podcast_limit: String(p.podcast_limit),
          duration_days: String(p.duration_days),
          popular: Boolean(p.popular),
          is_active: p.is_active !== false,
        };
      }
      setDrafts(nextDrafts);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load plans & payments.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateDraft = (
    planId: string,
    field: keyof DraftMap[string],
    value: string | boolean
  ) => {
    setDrafts((prev) => ({
      ...prev,
      [planId]: {
        ...prev[planId],
        [field]: value,
      },
    }));
  };

  const handleSavePlan = async (planId: string) => {
    const d = drafts[planId];
    if (!d) return;
    const amount = Math.max(1, Number.parseInt(d.amount_inr, 10) || 50);
    const pdfLim = Math.max(1, Number.parseInt(d.pdf_limit, 10) || 5);
    const podLim = Math.max(1, Number.parseInt(d.podcast_limit, 10) || 5);
    const durDays = Math.max(1, Number.parseInt(d.duration_days, 10) || 30);

    setSavingId(planId);
    setError(null);
    setNotice(null);
    try {
      const updated = await apiClient.updateAdminPlan(planId, {
        name: d.name.trim() || undefined,
        amount_inr: amount,
        pdf_limit: pdfLim,
        podcast_limit: podLim,
        duration_days: durDays,
        popular: d.popular,
        is_active: d.is_active,
      });
      setPlans((prev) => prev.map((p) => (p.plan_id === planId ? updated : p)));
      setSavedId(planId);
      setNotice(`Saved "${updated.name}" (₹${updated.amount_inr} · ${updated.pdf_limit} PDFs). Live immediately on /plans & Razorpay!`);
      setTimeout(() => setSavedId((cur) => (cur === planId ? null : cur)), 2500);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save plan changes.");
    } finally {
      setSavingId(null);
    }
  };

  const activePayments = payments.filter((p) => p.status === "active");
  const totalRevenue = activePayments.reduce((acc, p) => acc + (p.amount_inr || 0), 0);

  return (
    <div className="mx-auto max-w-[1300px] space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight md:text-3xl">
            <Crown className="h-6 w-6 text-amber-500" />
            Plans, Pricing &amp; Payments
          </h1>
          <p className="mt-1 text-xs md:text-sm" style={{ color: "var(--s8-muted)" }}>
            Edit package prices/PDF limits live (applies immediately to /plans &amp; Razorpay) and track student payments.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/plans"
            className="tap-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold"
            style={{
              backgroundColor: "var(--accent-soft)",
              color: "var(--accent)",
            }}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Preview Student Checkout
          </Link>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="tap-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold"
            style={{
              backgroundColor: "var(--s8-surface)",
              border: "1px solid var(--s8-border)",
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div
          className="rounded-2xl p-4"
          style={{ backgroundColor: "var(--s8-surface)", border: "1px solid var(--s8-border)" }}
        >
          <p className="text-[11px] font-semibold" style={{ color: "var(--s8-muted)" }}>
            Active Packages
          </p>
          <p className="mt-1 text-xl font-extrabold tabular-nums">
            {plans.filter((p) => p.is_active !== false).length} / {plans.length}
          </p>
        </div>
        <div
          className="rounded-2xl p-4"
          style={{ backgroundColor: "var(--s8-surface)", border: "1px solid var(--s8-border)" }}
        >
          <p className="text-[11px] font-semibold" style={{ color: "var(--s8-muted)" }}>
            Active Pro Students
          </p>
          <p className="mt-1 text-xl font-extrabold tabular-nums" style={{ color: "var(--ob-ok)" }}>
            {activePayments.length}
          </p>
        </div>
        <div
          className="rounded-2xl p-4"
          style={{ backgroundColor: "var(--s8-surface)", border: "1px solid var(--s8-border)" }}
        >
          <p className="text-[11px] font-semibold" style={{ color: "var(--s8-muted)" }}>
            Activated Volume
          </p>
          <p className="mt-1 text-xl font-extrabold tabular-nums">
            ₹{totalRevenue.toLocaleString()}
          </p>
        </div>
        <div
          className="rounded-2xl p-4"
          style={{ backgroundColor: "var(--s8-surface)", border: "1px solid var(--s8-border)" }}
        >
          <p className="text-[11px] font-semibold" style={{ color: "var(--s8-muted)" }}>
            All Checkout Logs
          </p>
          <p className="mt-1 text-xl font-extrabold tabular-nums">{payments.length}</p>
        </div>
      </div>

      {/* Tab Switch */}
      <div
        className="grid w-full grid-cols-2 rounded-full p-1 text-[11px] font-bold sm:inline-grid sm:w-auto sm:text-xs"
        style={{ backgroundColor: "var(--ob-soft)" }}
      >
        <button
          type="button"
          onClick={() => setTab("packages")}
          className="tap-btn inline-flex min-h-[44px] items-center justify-center gap-1 rounded-full px-2 transition-colors sm:gap-1.5 sm:px-4"
          style={
            tab === "packages"
              ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
              : { color: "var(--ob-muted)" }
          }
        >
          <IndianRupee className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Packages ({plans.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("payments")}
          className="tap-btn inline-flex min-h-[44px] items-center justify-center gap-1 rounded-full px-2 transition-colors sm:gap-1.5 sm:px-4"
          style={
            tab === "payments"
              ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
              : { color: "var(--ob-muted)" }
          }
        >
          <Receipt className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Payments ({payments.length})</span>
        </button>
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl p-3.5 text-xs font-semibold"
          style={{
            backgroundColor: "var(--ob-ok-soft)",
            color: "var(--ob-ok)",
            border: "1px solid var(--s8-border)",
          }}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-2xl border border-rose-300 bg-rose-50 p-3.5 text-xs font-semibold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid gap-3 md:grid-cols-2">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-44 animate-pulse rounded-3xl"
                style={{ backgroundColor: "var(--ob-soft)" }}
              />
            ))}
          </div>
        </div>
      ) : tab === "packages" ? (
        <div className="grid gap-3 md:grid-cols-2">
          {plans.map((plan) => {
            const d = drafts[plan.plan_id];
            if (!d) return null;
            const saving = savingId === plan.plan_id;
            const saved = savedId === plan.plan_id;

            return (
              <div
                key={plan.plan_id}
                className="space-y-3 rounded-[22px] p-4"
                style={{
                  backgroundColor: "var(--s8-surface)",
                  border: "1px solid var(--s8-border)",
                  opacity: d.is_active ? 1 : 0.72,
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="max-w-full truncate rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold"
                    style={{ backgroundColor: "var(--ob-soft)", color: "var(--s8-muted)" }}
                  >
                    {plan.plan_id} · {plan.billing_cycle}
                  </span>
                  <div className="flex shrink-0 items-center gap-3 text-[11px] font-semibold">
                    <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={d.popular}
                        onChange={(e) => updateDraft(plan.plan_id, "popular", e.target.checked)}
                        className="h-4 w-4 accent-emerald-600 dark:accent-amber-400"
                      />
                      Popular
                    </label>
                    <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={d.is_active}
                        onChange={(e) => updateDraft(plan.plan_id, "is_active", e.target.checked)}
                        className="h-4 w-4 accent-emerald-600 dark:accent-amber-400"
                      />
                      Active
                    </label>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--s8-muted)" }}>
                    Display Title
                  </label>
                  <input
                    type="text"
                    value={d.name}
                    onChange={(e) => updateDraft(plan.plan_id, "name", e.target.value)}
                    className="mt-1 h-9 w-full rounded-xl px-3 text-xs font-semibold focus:outline-none"
                    style={{
                      backgroundColor: "var(--ob-soft)",
                      border: "1px solid var(--s8-border)",
                      color: "var(--s8-text)",
                    }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div>
                    <label className="block text-[10px] font-bold" style={{ color: "var(--s8-muted)" }}>
                      Price (₹)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={d.amount_inr}
                      onChange={(e) => updateDraft(plan.plan_id, "amount_inr", e.target.value)}
                      className="mt-1 h-9 w-full rounded-xl px-2.5 text-xs font-bold tabular-nums focus:outline-none"
                      style={{
                        backgroundColor: "var(--ob-soft)",
                        border: "1px solid var(--s8-border)",
                        color: "var(--s8-text)",
                      }}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold" style={{ color: "var(--s8-muted)" }}>
                      PDFs
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={d.pdf_limit}
                      onChange={(e) => updateDraft(plan.plan_id, "pdf_limit", e.target.value)}
                      className="mt-1 h-9 w-full rounded-xl px-2.5 text-xs font-bold tabular-nums focus:outline-none"
                      style={{
                        backgroundColor: "var(--ob-soft)",
                        border: "1px solid var(--s8-border)",
                        color: "var(--s8-text)",
                      }}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold" style={{ color: "var(--s8-muted)" }}>
                      Podcasts
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={d.podcast_limit}
                      onChange={(e) => updateDraft(plan.plan_id, "podcast_limit", e.target.value)}
                      className="mt-1 h-9 w-full rounded-xl px-2.5 text-xs font-bold tabular-nums focus:outline-none"
                      style={{
                        backgroundColor: "var(--ob-soft)",
                        border: "1px solid var(--s8-border)",
                        color: "var(--s8-text)",
                      }}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold" style={{ color: "var(--s8-muted)" }}>
                      Days
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={d.duration_days}
                      onChange={(e) => updateDraft(plan.plan_id, "duration_days", e.target.value)}
                      className="mt-1 h-9 w-full rounded-xl px-2.5 text-xs font-bold tabular-nums focus:outline-none"
                      style={{
                        backgroundColor: "var(--ob-soft)",
                        border: "1px solid var(--s8-border)",
                        color: "var(--s8-text)",
                      }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSavePlan(plan.plan_id)}
                  className="tap-btn flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full text-xs font-extrabold disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--ob-pill)",
                    color: "var(--ob-pill-fg)",
                  }}
                >
                  {saving ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Saving...
                    </>
                  ) : saved ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Updated Live
                    </>
                  ) : (
                    <>
                      <Save className="h-3.5 w-3.5" />
                      Save Package
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      ) : payments.length === 0 ? (
        <div
          className="rounded-2xl p-8 text-center text-xs"
          style={{ backgroundColor: "var(--s8-surface)", border: "1px solid var(--s8-border)", color: "var(--s8-muted)" }}
        >
          No student checkout or payment records yet.
        </div>
      ) : (
        <div className="space-y-2.5">
          {payments.map((pay) => (
            <div
              key={pay.id}
              className="flex flex-col gap-2.5 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
              style={{
                backgroundColor: "var(--s8-surface)",
                border: "1px solid var(--s8-border)",
              }}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-bold">{pay.user_name}</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase"
                    style={
                      pay.status === "active"
                        ? { backgroundColor: "var(--ob-ok-soft)", color: "var(--ob-ok)" }
                        : { backgroundColor: "var(--ob-warn-soft)", color: "var(--ob-warn)" }
                    }
                  >
                    {pay.status}
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{ backgroundColor: "var(--ob-soft)", color: "var(--s8-muted)" }}
                  >
                    {pay.payment_provider}
                  </span>
                </div>
                <p className="break-words text-xs" style={{ color: "var(--s8-muted)" }}>
                  <span className="break-all">{pay.user_email}</span> ·{" "}
                  <b style={{ color: "var(--s8-text)" }}>{pay.plan_name}</b> ({pay.pdf_limit} PDFs /{" "}
                  {pay.podcast_limit} Podcasts)
                </p>
                <p className="break-all font-mono text-[10px]" style={{ color: "var(--s8-muted)" }}>
                  Order: {pay.provider_order_id || "—"}
                  {pay.provider_payment_id ? ` · Payment: ${pay.provider_payment_id}` : ""}
                </p>
              </div>

              <div
                className="flex items-center justify-between gap-3 border-t pt-2 sm:block sm:shrink-0 sm:border-t-0 sm:pt-0 sm:text-right"
                style={{ borderColor: "var(--s8-border)" }}
              >
                <p className="text-lg font-black tabular-nums">₹{pay.amount_inr}</p>
                <div className="text-right text-[10px]" style={{ color: "var(--s8-muted)" }}>
                  <p>Created: {formatDateTime(pay.created_at)}</p>
                  {pay.expires_at && (
                    <p style={{ color: "var(--ob-ok)" }}>
                      Expires: {formatDateTime(pay.expires_at)}
                    </p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
