"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Crown, Loader2, Sparkles } from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession } from "@/lib/session";
import type {
  SubscriptionCheckoutResponse,
  SubscriptionPlanItem,
  UserEntitlementsResponse,
} from "@/types";

type BillingCycle = "monthly" | "quarterly" | "half_yearly" | "yearly";

const CYCLES: { id: BillingCycle; label: string }[] = [
  { id: "monthly", label: "Monthly" },
  { id: "quarterly", label: "Quarterly" },
  { id: "half_yearly", label: "Half Yearly" },
  { id: "yearly", label: "Yearly" },
];

const TIER_ORDER = ["1_subject", "2_subjects", "3_subjects", "pro_unlimited"];

const CYCLE_LABEL: Record<string, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  half_yearly: "Half Yearly",
  yearly: "Yearly",
};

const FALLBACK_PLANS: SubscriptionPlanItem[] = [
  {
    plan_id: "1_subject_quarterly",
    tier: "1_subject",
    name: "1 Subject — Quarterly",
    billing_cycle: "quarterly",
    duration_days: 90,
    amount_inr: 140,
    currency: "INR",
    subject_limit: 1,
    pdf_limit: 5,
    podcast_limit: 5,
    popular: false,
    features: [],
  },
  {
    plan_id: "2_subjects_quarterly",
    tier: "2_subjects",
    name: "2 Subjects — Quarterly",
    billing_cycle: "quarterly",
    duration_days: 90,
    amount_inr: 250,
    currency: "INR",
    subject_limit: 2,
    pdf_limit: 12,
    podcast_limit: 12,
    popular: true,
    features: [],
  },
  {
    plan_id: "3_subjects_quarterly",
    tier: "3_subjects",
    name: "3 Subjects — Quarterly",
    billing_cycle: "quarterly",
    duration_days: 90,
    amount_inr: 340,
    currency: "INR",
    subject_limit: 3,
    pdf_limit: 25,
    podcast_limit: 25,
    popular: false,
    features: [],
  },
  {
    plan_id: "pro_unlimited_yearly",
    tier: "pro_unlimited",
    name: "Pro Unlimited — Yearly",
    billing_cycle: "yearly",
    duration_days: 365,
    amount_inr: 1599,
    currency: "INR",
    subject_limit: 999,
    pdf_limit: 100,
    podcast_limit: 100,
    popular: true,
    features: [],
  },
];

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if ((window as unknown as { Razorpay?: unknown }).Razorpay) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function StudyPlansCard() {
  const router = useRouter();
  const [plans, setPlans] = useState<SubscriptionPlanItem[]>(FALLBACK_PLANS);
  const [entitlements, setEntitlements] = useState<UserEntitlementsResponse | null>(null);
  const [cycle, setCycle] = useState<BillingCycle>("quarterly");
  const [selectedPlanId, setSelectedPlanId] = useState<string>("2_subjects_quarterly");
  const [loadingCheckout, setLoadingCheckout] = useState(false);
  const [pendingOrder, setPendingOrder] = useState<SubscriptionCheckoutResponse | null>(null);
  const [activatedMsg, setActivatedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSubscriptionData = useCallback(async () => {
    const tasks: Promise<unknown>[] = [
      apiClient
        .getSubscriptionPlans()
        .then((res) => {
          if (Array.isArray(res) && res.length > 0) {
            setPlans(res);
          }
        })
        .catch(() => {}),
    ];

    if (getSession()?.access_token) {
      tasks.push(
        apiClient
          .getMySubscription()
          .then((me) => setEntitlements(me))
          .catch(() => {})
      );
    }

    await Promise.allSettled(tasks);
  }, []);

  useEffect(() => {
    void loadSubscriptionData();
  }, [loadSubscriptionData]);

  const visiblePlans = useMemo(() => {
    const out: SubscriptionPlanItem[] = [];
    for (const tier of TIER_ORDER) {
      const tierPlans = plans.filter((p) => p.tier === tier);
      if (tierPlans.length === 0) continue;
      const exact = tierPlans.find((p) => p.billing_cycle === cycle);
      const fallback =
        exact ||
        tierPlans.find((p) => p.billing_cycle === "yearly") ||
        tierPlans.find((p) => p.billing_cycle === "monthly") ||
        tierPlans[0];
      if (fallback) out.push(fallback);
    }
    return out;
  }, [plans, cycle]);

  const activePlan =
    visiblePlans.find((p) => p.plan_id === selectedPlanId) ??
    visiblePlans[1] ??
    visiblePlans[0];

  const handleCheckout = async () => {
    if (!activePlan) return;
    setErrorMsg(null);
    setActivatedMsg(null);
    setPendingOrder(null);

    const session = getSession();
    if (!session?.access_token) {
      router.push("/login?redirect=/plans");
      return;
    }

    setLoadingCheckout(true);
    try {
      const order = await apiClient.createSubscriptionCheckout(activePlan.plan_id);
      if (order.checkout_mode === "razorpay" && order.razorpay_key_id) {
        const loaded = await loadRazorpayScript();
        const Rzp = (window as unknown as { Razorpay?: new (opts: Record<string, unknown>) => { open: () => void } }).Razorpay;
        if (!loaded || !Rzp) {
          setPendingOrder(order);
          setErrorMsg("Could not load Razorpay checkout script. Use the Order ID below for UPI activation.");
          return;
        }
        const rzp = new Rzp({
          key: order.razorpay_key_id,
          amount: order.amount_paise,
          currency: order.currency || "INR",
          name: "KP Nexora",
          description: order.plan_name,
          order_id: order.order_id,
          prefill: {
            name: session.user?.name,
            email: session.user?.email,
          },
          handler: async (resp: {
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            try {
              const updated = await apiClient.verifySubscriptionPayment({
                order_id: order.order_id,
                payment_id: resp.razorpay_payment_id,
                signature: resp.razorpay_signature,
              });
              setEntitlements(updated);
              setActivatedMsg(`${updated.plan_name} is now active! All Pro PDF & Podcast features unlocked.`);
            } catch (verifyErr: unknown) {
              setErrorMsg(
                verifyErr instanceof Error
                  ? verifyErr.message
                  : "Payment received, but verification failed. Contact support."
              );
            }
          },
        });
        rzp.open();
      } else {
        setPendingOrder(order);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to start checkout.");
    } finally {
      setLoadingCheckout(false);
    }
  };

  return (
    <section className="anim-enter space-y-4">
      <div className="space-y-1">
        <span
          className="inline-block rounded-full px-2.5 py-0.5 text-xs font-bold"
          style={{
            backgroundColor: "var(--ob-warn-soft)",
            color: "var(--ob-warn)",
          }}
        >
          Unlock All Pro Features
        </span>
        <h2 className="text-xl font-bold">Choose your Study Subscription Plan</h2>
        <p className="text-xs leading-relaxed" style={{ color: "var(--ob-muted)" }}>
          Upload additional private PDFs, generate multi-PDF AI Podcasts, custom focus prompts &amp; 2× rate limits.
        </p>
      </div>

      {entitlements?.is_pro && (
        <div
          className="flex items-start gap-2.5 rounded-2xl p-3.5 text-xs"
          style={{
            backgroundColor: "var(--ob-ok-soft)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <Crown className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--ob-ok)" }} />
          <div>
            <p className="font-bold" style={{ color: "var(--ob-text)" }}>
              Active Plan: {entitlements.plan_name}
            </p>
            <p className="mt-0.5" style={{ color: "var(--ob-muted)" }}>
              {entitlements.pdfs_remaining} PDF uploads left · {entitlements.podcasts_remaining} podcasts left ·{" "}
              {entitlements.days_remaining} days remaining
            </p>
          </div>
        </div>
      )}

      {/* 4-Cycle Rounded Switch */}
      <div
        className="grid grid-cols-4 rounded-full p-1 text-[11px] font-bold"
        style={{ backgroundColor: "var(--ob-soft)" }}
      >
        {CYCLES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => {
              setCycle(c.id);
              setPendingOrder(null);
              setErrorMsg(null);
            }}
            className="tap-btn min-h-[34px] truncate rounded-full px-1 transition-colors"
            style={
              cycle === c.id
                ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                : { color: "var(--ob-muted)" }
            }
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Plan Cards */}
      <div className="space-y-2.5">
        {visiblePlans.map((plan) => {
          const on = activePlan?.plan_id === plan.plan_id;
          const title = plan.name.split("—")[0].trim();
          const subjLabel = plan.subject_limit >= 999 ? "All Subjects" : `${plan.subject_limit} Subject${plan.subject_limit > 1 ? "s" : ""}`;
          return (
            <button
              key={plan.plan_id}
              type="button"
              onClick={() => {
                setSelectedPlanId(plan.plan_id);
                setPendingOrder(null);
                setErrorMsg(null);
              }}
              className="tap-btn w-full space-y-1.5 rounded-[22px] p-4 text-left"
              style={{
                backgroundColor: "var(--ob-card)",
                border: on
                  ? "1.5px solid var(--ob-border-hi)"
                  : "1px solid var(--ob-border)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold">{title}</span>
                  {plan.popular && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                      style={{
                        backgroundColor: "var(--ob-ok-soft)",
                        color: "var(--ob-ok)",
                      }}
                    >
                      Popular
                    </span>
                  )}
                </div>
                {on && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-extrabold"
                    style={{
                      backgroundColor: "var(--ob-pill)",
                      color: "var(--ob-pill-fg)",
                    }}
                  >
                    Selected
                  </span>
                )}
              </div>
              <div className="text-xl font-black tabular-nums">
                ₹{plan.amount_inr}{" "}
                <span className="text-xs font-normal" style={{ color: "var(--ob-muted)" }}>
                  /{CYCLE_LABEL[plan.billing_cycle] || plan.billing_cycle}
                </span>
              </div>
              <div className="text-xs" style={{ color: "var(--ob-muted)" }}>
                {subjLabel} · {plan.pdf_limit} PDFs · {plan.podcast_limit} AI Podcasts
              </div>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        disabled={loadingCheckout || !activePlan}
        onClick={() => void handleCheckout()}
        className="tap-btn flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full text-xs font-extrabold disabled:opacity-60"
        style={{
          backgroundColor: "var(--ob-pill)",
          color: "var(--ob-pill-fg)",
        }}
      >
        {loadingCheckout ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Starting checkout...
          </>
        ) : (
          "Proceed to Pay & Activate Pro →"
        )}
      </button>

      {activatedMsg && (
        <div
          className="flex items-start gap-2 rounded-2xl p-3 text-xs font-medium"
          style={{
            backgroundColor: "var(--ob-ok-soft)",
            border: "1px solid var(--ob-border)",
            color: "var(--ob-ok)",
          }}
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{activatedMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div
          className="rounded-2xl p-3 text-xs font-medium"
          style={{
            backgroundColor: "var(--ob-danger-soft)",
            border: "1px solid var(--ob-border)",
            color: "var(--ob-danger)",
          }}
        >
          {errorMsg}
        </div>
      )}

      {pendingOrder && (
        <div
          className="flex items-start gap-2 rounded-2xl p-3 text-xs"
          style={{
            backgroundColor: "var(--ob-soft)",
            border: "1px solid var(--ob-border)",
            color: "var(--ob-muted)",
          }}
        >
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--ob-ok)" }} />
          <span>
            Order created for <b>{pendingOrder.plan_name}</b> (<b>₹{pendingOrder.amount_inr}</b>, Ref:{" "}
            <code className="font-mono font-semibold" style={{ color: "var(--ob-text)" }}>
              {pendingOrder.order_id}
            </code>
            ). Pay via UPI and email{" "}
            <a
              href={`mailto:support@kpnexora.com?subject=${encodeURIComponent(
                `Pro Activation: ${pendingOrder.plan_name} (${pendingOrder.order_id})`
              )}`}
              className="font-bold underline"
              style={{ color: "var(--ob-text)" }}
            >
              support@kpnexora.com
            </a>{" "}
            with this reference for instant Admin activation.
          </span>
        </div>
      )}
    </section>
  );
}
