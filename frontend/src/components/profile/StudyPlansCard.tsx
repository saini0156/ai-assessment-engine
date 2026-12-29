"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  FileText,
  Gift,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { DesktopPlanGrid } from "@/components/profile/DesktopPlanGrid";
import { apiClient } from "@/lib/api";
import { getSession } from "@/lib/session";
import { PlansPageSkeleton } from "@/components/ui/Skeletons";
import type {
  MySubscriptionResponse,
  ReferralCheckoutPreviewResponse,
  SubscriptionCheckoutResponse,
  SubscriptionPlan,
} from "@/types";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on?: (event: string, cb: (res: any) => void) => void;
    };
  }
}

function formatCycleLabel(raw: string): string {
  const clean = raw.trim().toLowerCase().replace(/[_-]+/g, " ");
  if (clean === "monthly" || clean === "month") return "Monthly";
  if (clean === "quarterly" || clean === "quarter") return "Quarterly";
  if (clean === "half yearly" || clean === "semi annual" || clean === "6 months") {
    return "Half Yearly";
  }
  if (clean === "yearly" || clean === "annual") return "Yearly";
  return raw
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)));
      existing.addEventListener("error", () => resolve(false));
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function StudyPlansCard({ isDesktop = false }: { isDesktop?: boolean }) {
  const router = useRouter();
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [mySub, setMySub] = useState<MySubscriptionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedCycle, setSelectedCycle] = useState<string>("");
  const [selectedPlanId, setSelectedPlanId] = useState<string>("");
  const [checkoutPreview, setCheckoutPreview] = useState<ReferralCheckoutPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [applyDiscount, setApplyDiscount] = useState(true);

  const [checkingOut, setCheckingOut] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [pendingManual, setPendingManual] = useState<SubscriptionCheckoutResponse | null>(null);
  const [activatedMessage, setActivatedMessage] = useState<string | null>(null);
  const [receiptData, setReceiptData] = useState<{
    planName: string;
    amountInr: number;
    originalAmountInr?: number;
    discountAmountInr?: number;
    pdfsAdded: number;
    podcastsAdded: number;
    totalPdfs: number;
    paymentRef: string;
    userName: string;
    userAvatar?: string | null;
    timestamp: string;
  } | null>(null);
  const [copiedOrderId, setCopiedOrderId] = useState(false);

  const loadSubscriptionData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const session = getSession();

    const [plansRes, subRes] = await Promise.allSettled([
      apiClient.getSubscriptionPlans(),
      session?.access_token ? apiClient.getMySubscription() : Promise.resolve(null),
    ]);

    if (plansRes.status === "fulfilled") {
      const list = Array.isArray(plansRes.value) ? plansRes.value : [];
      setPlans(list);
      if (list.length > 0) {
        const popularOrFirst = list.find((p) => p.popular) ?? list[0];
        setSelectedCycle((prev) => prev || popularOrFirst.billing_cycle);
        setSelectedPlanId((prev) => prev || popularOrFirst.plan_id);
      }
    } else {
      setLoadError(plansRes.reason?.message || "Could not load subscription plans.");
    }

    if (subRes.status === "fulfilled" && subRes.value) {
      setMySub(subRes.value);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void loadSubscriptionData();
  }, [loadSubscriptionData]);

  const cycles = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const p of plans) {
      const c = p.billing_cycle?.trim();
      if (c && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    return out;
  }, [plans]);

  const cyclePlans = useMemo(() => {
    if (!selectedCycle || cycles.length <= 1) return plans;
    const filtered = plans.filter((p) => p.billing_cycle === selectedCycle);
    return filtered.length > 0 ? filtered : plans;
  }, [plans, selectedCycle, cycles.length]);

  const activePlan = useMemo(
    () => cyclePlans.find((p) => p.plan_id === selectedPlanId) ?? cyclePlans[0] ?? null,
    [cyclePlans, selectedPlanId]
  );

  // Fetch backend-calculated checkout price & referral discount preview
  useEffect(() => {
    const planId = activePlan?.plan_id;
    const session = getSession();
    if (!planId || !session?.access_token) {
      setCheckoutPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    apiClient
      .getReferralCheckoutPreview(planId)
      .then((res) => {
        if (!cancelled) setCheckoutPreview(res);
      })
      .catch(() => {
        if (!cancelled) setCheckoutPreview(null);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activePlan?.plan_id]);

  const handleCycleSelect = (cycle: string) => {
    setSelectedCycle(cycle);
    setCheckoutError(null);
    setPendingManual(null);
    setActivatedMessage(null);
    const nextGroup = plans.filter((p) => p.billing_cycle === cycle);
    if (nextGroup.length > 0) {
      const currentTier = activePlan?.tier;
      const sameTier = nextGroup.find((p) => p.tier === currentTier);
      setSelectedPlanId((sameTier ?? nextGroup.find((p) => p.popular) ?? nextGroup[0]).plan_id);
    }
  };

  const handleCheckout = async () => {
    if (!activePlan) return;
    const session = getSession();
    if (!session?.access_token) {
      router.push("/login?redirect=/plans");
      return;
    }

    setCheckingOut(true);
    setCheckoutError(null);
    setPendingManual(null);
    setActivatedMessage(null);

    try {
      const hasDiscountPreview = Boolean(
        checkoutPreview &&
          checkoutPreview.plan_id === activePlan.plan_id &&
          checkoutPreview.has_discount
      );
      const shouldApplyDiscount = Boolean(applyDiscount && hasDiscountPreview);
      const checkout = await apiClient.checkoutSubscription({
        plan_id: activePlan.plan_id,
        apply_referral_discount: shouldApplyDiscount,
        ...(shouldApplyDiscount && checkoutPreview?.entitlement?.id
          ? { discount_entitlement_id: checkoutPreview.entitlement.id }
          : {}),
      });

      if (checkout.checkout_mode === "razorpay" && checkout.razorpay_key_id) {
        const loaded = await loadRazorpayScript();
        if (!loaded || !window.Razorpay) {
          setPendingManual(checkout);
          setCheckingOut(false);
          return;
        }

        const rzp = new window.Razorpay({
          key: checkout.razorpay_key_id,
          amount: checkout.amount_paise,
          currency: checkout.currency || "INR",
          name: "KP Nexora",
          description: checkout.plan_name,
          order_id: checkout.order_id,
          prefill: {
            name: session.user?.name || "",
            email: session.user?.email || "",
            contact: session.user?.phone || "",
          },
          theme: {
            color: "#2F3E46",
          },
          handler: async (resp: {
            razorpay_payment_id: string;
            razorpay_order_id?: string;
            razorpay_signature: string;
          }) => {
            setVerifying(true);
            try {
              const updated = await apiClient.verifySubscriptionPayment({
                order_id: resp.razorpay_order_id || checkout.order_id,
                payment_id: resp.razorpay_payment_id,
                signature: resp.razorpay_signature,
              });
              setMySub(updated);
              setActivatedMessage(
                `${checkout.plan_name} is now active! Enjoy multi-PDF uploads & AI Podcasts.`
              );
              setReceiptData({
                planName: checkout.plan_name,
                amountInr: checkout.amount_inr,
                originalAmountInr: checkout.original_amount_inr,
                discountAmountInr: checkout.discount_amount_inr,
                pdfsAdded: activePlan.pdf_limit,
                podcastsAdded: activePlan.podcast_limit,
                totalPdfs: updated.pdf_limit,
                paymentRef: resp.razorpay_payment_id || checkout.order_id,
                userName: session.user?.name || "Learner",
                userAvatar: session.user?.avatar_url,
                timestamp: new Date().toLocaleString(undefined, {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                }),
              });
            } catch (err: any) {
              setCheckoutError(
                err?.message ||
                  "Payment completed, but verification failed. Contact support with Order ID " +
                    checkout.order_id
              );
            } finally {
              setVerifying(false);
            }
          },
          modal: {
            ondismiss: () => {
              setCheckingOut(false);
            },
          },
        });
        rzp.open();
        setCheckingOut(false);
        return;
      }

      // manual_upi_or_admin fallback mode
      setPendingManual(checkout);
    } catch (err: any) {
      setCheckoutError(err?.message || "Could not start subscription checkout.");
    } finally {
      setCheckingOut(false);
    }
  };

  const copyOrderId = async (orderId: string) => {
    try {
      await navigator.clipboard.writeText(orderId);
      setCopiedOrderId(true);
      window.setTimeout(() => setCopiedOrderId(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <section className="anim-enter space-y-5">
      {isDesktop ? (
        <div
          className="flex flex-wrap items-center justify-between gap-4 rounded-3xl p-6 text-white"
          style={{
            background: "var(--hdr-grad)",
            boxShadow: "var(--card-shadow)",
          }}
        >
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white/10">
            <FileText className="h-8 w-8" />
          </div>
          <div className="mr-auto space-y-1">
            <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
              {mySub?.is_pro
                ? `${mySub.plan_name || "KP Nexora Pro"} (${mySub.status})${
                    typeof mySub.days_remaining === "number" ? ` · ${mySub.days_remaining}d left` : ""
                  }`
                : "Stackable PDF & Podcast Credits"}
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight">
              {mySub?.is_pro
                ? `Active Allowance: ${mySub.pdfs_remaining} / ${mySub.pdf_limit} PDFs · ${mySub.podcasts_remaining} / ${mySub.podcast_limit} Podcasts`
                : "Choose your Study Subscription Plan"}
            </h1>
            <p className="text-xs text-white/85">
              Upload multiple private PDFs across any subject, unlock multi-PDF AI Podcasts &amp; custom focus prompts.
            </p>
          </div>

          {cycles.length > 1 && (
            <div className="inline-flex flex-wrap rounded-full bg-white/15 p-1 text-xs font-bold backdrop-blur-sm">
              {cycles.map((c) => {
                const on = selectedCycle === c;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => handleCycleSelect(c)}
                    className="tap-btn min-h-[38px] whitespace-nowrap rounded-full px-4 transition-colors"
                    style={
                      on
                        ? { backgroundColor: "#FFFFFF", color: "#1A2320" }
                        : { color: "#FFFFFF" }
                    }
                  >
                    {formatCycleLabel(c)}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="space-y-1">
            <span
              className="inline-block rounded-full px-2.5 py-0.5 text-xs font-bold"
              style={{
                backgroundColor: "var(--ob-warn-soft)",
                color: "var(--ob-warn)",
              }}
            >
              {mySub?.is_pro ? "Active Study Subscription" : "Unlock All Pro Features"}
            </span>
            <h2 className="text-xl font-bold">Choose your Study Subscription Plan</h2>
            <p className="text-xs leading-relaxed" style={{ color: "var(--ob-muted)" }}>
              Upload multiple private PDFs, unlock multi-PDF AI Podcasts &amp; custom focus prompts.
            </p>
          </div>

          {/* Active Subscription Banner */}
          {mySub?.is_pro && (
            <div
              className="space-y-2.5 rounded-[22px] p-4"
              style={{
                backgroundColor: "var(--ob-ok-soft)",
                border: "1px solid var(--ob-ok)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold" style={{ color: "var(--ob-ok)" }}>
                  <Crown className="h-4 w-4" />
                  {mySub.plan_name || "KP Nexora Pro"} ({mySub.status})
                </span>
                {typeof mySub.days_remaining === "number" && (
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums"
                    style={{ backgroundColor: "var(--ob-card)", color: "var(--ob-text)" }}
                  >
                    {mySub.days_remaining}d left
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl px-3 py-2" style={{ backgroundColor: "var(--ob-card)" }}>
                  <span className="block text-[10px]" style={{ color: "var(--ob-muted)" }}>
                    Private PDFs left
                  </span>
                  <span className="font-bold tabular-nums">
                    {mySub.pdfs_remaining} / {mySub.pdf_limit}
                  </span>
                </div>
                <div className="rounded-xl px-3 py-2" style={{ backgroundColor: "var(--ob-card)" }}>
                  <span className="block text-[10px]" style={{ color: "var(--ob-muted)" }}>
                    Private Podcasts left
                  </span>
                  <span className="font-bold tabular-nums">
                    {mySub.podcasts_remaining} / {mySub.podcast_limit}
                  </span>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {activatedMessage && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl p-3 text-xs font-semibold"
          style={{
            backgroundColor: "var(--ob-ok-soft)",
            color: "var(--ob-ok)",
            border: "1px solid var(--ob-ok)",
          }}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{activatedMessage}</span>
        </div>
      )}

      {loading ? (
        <PlansPageSkeleton isDesktop={isDesktop} />
      ) : loadError ? (
        <div
          className="space-y-3 rounded-[22px] p-5 text-center"
          style={{
            backgroundColor: "var(--ob-card)",
            border: "1px solid var(--ob-border)",
          }}
        >
          <AlertCircle className="mx-auto h-6 w-6 text-rose-500" />
          <p className="text-xs font-semibold">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadSubscriptionData()}
            className="tap-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold"
            style={{
              backgroundColor: "var(--ob-pill)",
              color: "var(--ob-pill-fg)",
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      ) : (
        <>
          {/* Dynamic Billing Cycle Switch (Mobile only when Desktop uses Hero inline toggle) */}
          {!isDesktop && cycles.length > 1 && (
            <div
              className="grid gap-1 rounded-full p-1 text-[10px] font-bold sm:text-xs"
              style={{
                backgroundColor: "var(--ob-soft)",
                gridTemplateColumns: `repeat(${Math.min(4, cycles.length)}, minmax(0, 1fr))`,
              }}
            >
              {cycles.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => handleCycleSelect(c)}
                  className="tap-btn min-h-[44px] whitespace-nowrap rounded-full px-1 transition-colors"
                  style={
                    selectedCycle === c
                      ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                      : { color: "var(--ob-muted)" }
                  }
                >
                  {formatCycleLabel(c)}
                </button>
              ))}
            </div>
          )}

          {isDesktop ? (
            <DesktopPlanGrid
              plans={plans}
              cyclePlans={cyclePlans}
              activePlan={activePlan}
              onSelect={(id) => {
                setSelectedPlanId(id);
                setCheckoutError(null);
                setPendingManual(null);
              }}
              onPay={() => void handleCheckout()}
              busy={checkingOut || verifying}
              verifying={verifying}
              error={checkoutError}
              pending={Boolean(pendingManual)}
              checkoutPreview={checkoutPreview}
              previewLoading={previewLoading}
              applyDiscount={applyDiscount}
              onToggleDiscount={setApplyDiscount}
            />
          ) : (
            <>
              {/* Live Plan Cards */}
              <div className="grid gap-3 sm:grid-cols-2">
                {cyclePlans.map((plan) => {
                  const on = activePlan?.plan_id === plan.plan_id;
                  const showDiscounted = Boolean(
                    on &&
                      applyDiscount &&
                      checkoutPreview &&
                      checkoutPreview.plan_id === plan.plan_id &&
                      checkoutPreview.has_discount &&
                      checkoutPreview.discount_amount_inr > 0
                  );
                  const displayPrice =
                    showDiscounted && checkoutPreview
                      ? checkoutPreview.final_amount_inr
                      : plan.amount_inr;
                  return (
                    <button
                      key={plan.plan_id}
                      type="button"
                      onClick={() => {
                        setSelectedPlanId(plan.plan_id);
                        setCheckoutError(null);
                        setPendingManual(null);
                      }}
                      className="tap-btn flex h-full w-full flex-col justify-between space-y-2 rounded-3xl p-4 text-left"
                      style={{
                        backgroundColor: "var(--ob-card)",
                        boxShadow: "var(--card-shadow)",
                        border: on
                          ? "1.5px solid var(--ob-border-hi)"
                          : "1px solid var(--ob-border)",
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold">{plan.name}</span>
                          {plan.popular && (
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px] font-extrabold"
                              style={{
                                backgroundColor: "var(--ob-warn-soft)",
                                color: "var(--ob-warn)",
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
                        {showDiscounted && checkoutPreview && (
                          <span className="mr-1.5 text-sm font-semibold line-through opacity-55">
                            ₹{checkoutPreview.original_amount_inr}
                          </span>
                        )}
                        ₹{displayPrice}{" "}
                        <span className="text-xs font-normal" style={{ color: "var(--ob-muted)" }}>
                          / {formatCycleLabel(plan.billing_cycle)} ({plan.duration_days}d)
                        </span>
                      </div>

                      <div className="text-xs font-semibold" style={{ color: "var(--ob-ok)" }}>
                        {plan.pdf_limit} PDFs (Any Subject) · {plan.podcast_limit} AI Podcasts
                      </div>

                      {Array.isArray(plan.features) && plan.features.length > 0 && (
                        <ul className="space-y-1 pt-0.5">
                          {plan.features.slice(0, 4).map((feat, idx) => (
                            <li
                              key={idx}
                              className="flex items-start gap-1.5 text-[11px]"
                              style={{ color: "var(--ob-muted)" }}
                            >
                              <Check className="mt-0.5 h-3 w-3 shrink-0" style={{ color: "var(--ob-ok)" }} />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </button>
                  );
                })}
              </div>

              {checkoutPreview &&
                activePlan &&
                checkoutPreview.plan_id === activePlan.plan_id &&
                checkoutPreview.has_discount &&
                checkoutPreview.discount_amount_inr > 0 && (
                  <div
                    className="space-y-2 rounded-2xl p-3.5 text-xs"
                    style={{
                      backgroundColor: "var(--ob-ok-soft)",
                      border: "1px solid var(--ob-ok)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-extrabold" style={{ color: "var(--ob-ok)" }}>
                        <Gift className="h-4 w-4" />
                        Referral Discount (-₹{checkoutPreview.discount_amount_inr})
                      </span>
                      <label className="inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 font-bold">
                        <input
                          type="checkbox"
                          checked={applyDiscount}
                          onChange={(e) => setApplyDiscount(e.target.checked)}
                          className="h-4 w-4 accent-[#16A34A]"
                        />
                        Apply
                      </label>
                    </div>
                    {applyDiscount && (
                      <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--ob-muted)" }}>
                        <span>Original Price: ₹{checkoutPreview.original_amount_inr}</span>
                        <span className="font-extrabold" style={{ color: "var(--ob-text)" }}>
                          Payable: ₹{checkoutPreview.final_amount_inr}
                        </span>
                      </div>
                    )}
                  </div>
                )}

              <button
                type="button"
                disabled={!activePlan || checkingOut || verifying || previewLoading}
                onClick={() => void handleCheckout()}
                className="tap-btn flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full text-xs font-extrabold disabled:opacity-60"
                style={{
                  backgroundColor: "var(--ob-pill)",
                  color: "var(--ob-pill-fg)",
                }}
              >
                {checkingOut || verifying || previewLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {verifying
                      ? "Verifying payment..."
                      : previewLoading
                        ? "Checking discount..."
                        : "Starting checkout..."}
                  </>
                ) : activePlan ? (
                  `Proceed to Pay ₹${
                    applyDiscount &&
                    checkoutPreview &&
                    checkoutPreview.plan_id === activePlan.plan_id &&
                    checkoutPreview.has_discount
                      ? checkoutPreview.final_amount_inr
                      : activePlan.amount_inr
                  } →`
                ) : (
                  "Select a plan"
                )}
              </button>

              <Link
                href="/referrals"
                className="tap-btn flex min-h-[44px] items-center justify-center gap-1.5 rounded-full text-xs font-bold"
                style={{
                  backgroundColor: "var(--ob-soft)",
                  color: "var(--ob-text)",
                  border: "1px solid var(--ob-border)",
                }}
              >
                <Gift className="h-3.5 w-3.5" style={{ color: "var(--ob-ok)" }} />
                Refer &amp; Earn ₹50 Cash or 20% Off →
              </Link>
            </>
          )}

          {!isDesktop && checkoutError && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
            >
              {checkoutError}
            </div>
          )}

          {pendingManual && (
            <div
              className="space-y-2.5 rounded-[22px] p-4 text-xs"
              style={{
                backgroundColor: "var(--ob-soft)",
                border: "1px solid var(--ob-border-hi)",
              }}
            >
              <div className="flex items-center gap-2 font-bold">
                <Sparkles className="h-4 w-4 shrink-0" style={{ color: "var(--ob-warn)" }} />
                <span>Pending UPI / Admin Activation</span>
              </div>
              <p style={{ color: "var(--ob-muted)" }}>
                Order created for <b style={{ color: "var(--ob-text)" }}>{pendingManual.plan_name}</b> (
                <b style={{ color: "var(--ob-text)" }}>₹{pendingManual.amount_inr}</b>). Pay via UPI and share this Order ID with an Admin to activate instantly:
              </p>
              <div
                className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                style={{
                  backgroundColor: "var(--ob-card)",
                  border: "1px solid var(--ob-border)",
                }}
              >
                <span className="truncate font-mono text-[11px] font-bold">
                  {pendingManual.order_id}
                </span>
                <button
                  type="button"
                  onClick={() => void copyOrderId(pendingManual.order_id)}
                  className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-bold"
                  style={{
                    backgroundColor: "var(--ob-pill)",
                    color: "var(--ob-pill-fg)",
                  }}
                >
                  {copiedOrderId ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedOrderId ? "Copied" : "Copy ID"}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Razorpay Payment Success / Receipt Modal */}
      {receiptData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Payment receipt"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => setReceiptData(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="anim-enter w-full max-w-sm space-y-4 rounded-3xl p-5"
            style={{
              backgroundColor: "var(--surface)",
              border: "1px solid var(--border)",
              boxShadow: "var(--card-shadow)",
            }}
          >
            <div className="space-y-2 pt-1 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/kp-receipt-badge.jpg"
                alt="Payment Verified"
                className="mx-auto h-16 w-16 rounded-full object-cover shadow-sm"
                style={{ border: "2px solid var(--ok-soft)" }}
              />
              <h3 className="text-base font-extrabold">Payment Successful!</h3>
              <p className="text-xs" style={{ color: "var(--muted)" }}>
                +{receiptData.pdfsAdded} PDF Uploads &amp; +{receiptData.podcastsAdded} Podcasts stacked cleanly ({receiptData.totalPdfs} total).
              </p>
            </div>

            <div className="space-y-2.5 pt-3 text-xs" style={{ borderTop: "1px solid var(--border)" }}>
              <div className="flex justify-between">
                <span style={{ color: "var(--muted)" }}>Amount Paid</span>
                <strong className="text-sm tabular-nums">₹{receiptData.amountInr}.00</strong>
              </div>
              {typeof receiptData.discountAmountInr === "number" &&
                receiptData.discountAmountInr > 0 && (
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                    <span>Referral Discount Saved</span>
                    <strong className="tabular-nums">-₹{receiptData.discountAmountInr}.00</strong>
                  </div>
                )}
              <div
                className="flex items-center gap-2.5 rounded-2xl p-2.5"
                style={{ backgroundColor: "var(--elevated)" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={receiptData.userAvatar || "/images/kp-avatar-student.jpg"}
                  alt={receiptData.userName}
                  className="h-9 w-9 shrink-0 rounded-full object-cover"
                />
                <div className="min-w-0">
                  <div className="truncate font-bold">{receiptData.userName}</div>
                  <div className="truncate" style={{ color: "var(--muted)" }}>
                    {receiptData.planName} • Razorpay
                  </div>
                </div>
              </div>
              <div className="flex justify-between gap-2">
                <span style={{ color: "var(--muted)" }}>Date &amp; time</span>
                <strong className="text-right">{receiptData.timestamp}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span style={{ color: "var(--muted)" }}>Order Ref</span>
                <strong className="break-all text-right font-mono">{receiptData.paymentRef}</strong>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setReceiptData(null)}
              className="tap-btn flex min-h-[44px] w-full items-center justify-center rounded-2xl text-sm font-bold"
              style={{
                backgroundColor: "var(--primary)",
                color: "var(--primary-fg)",
              }}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </section>
  );
}