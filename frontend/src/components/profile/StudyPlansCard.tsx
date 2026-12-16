"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";

type BillingCycle = "Monthly" | "Quarterly" | "Half Yearly" | "Yearly";

const CYCLE_MULTIPLIER: Record<BillingCycle, number> = {
  Monthly: 1,
  Quarterly: 2.8,
  "Half Yearly": 5,
  Yearly: 9,
};

const PLANS: {
  id: string;
  name: string;
  desc: string;
  baseMonthly: number;
}[] = [
  {
    id: "1_subject",
    name: "1 Subject",
    desc: "5 PDFs • 5 Podcasts",
    baseMonthly: 50,
  },
  {
    id: "2_subjects",
    name: "2 Subjects",
    desc: "12 PDFs • 12 Podcasts",
    baseMonthly: 80,
  },
  {
    id: "pro_unlimited",
    name: "Pro Unlimited",
    desc: "100 PDFs • All Features",
    baseMonthly: 199,
  },
];

export function StudyPlansCard() {
  const [cycle, setCycle] = useState<BillingCycle>("Quarterly");
  const [selectedPlan, setSelectedPlan] = useState<string>("1_subject");
  const [checkoutNotice, setCheckoutNotice] = useState(false);

  const mult = CYCLE_MULTIPLIER[cycle];
  const activePlanObj = PLANS.find((p) => p.id === selectedPlan) ?? PLANS[0];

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
          Upload new private PDFs, unlock multi-PDF AI Podcasts, custom focus prompts &amp; 2× rate limits.
        </p>
      </div>

      {/* 4-Cycle Rounded Switch */}
      <div
        className="grid grid-cols-4 rounded-full p-1 text-[11px] font-bold"
        style={{ backgroundColor: "var(--ob-soft)" }}
      >
        {(["Monthly", "Quarterly", "Half Yearly", "Yearly"] as const).map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => {
              setCycle(c);
              setCheckoutNotice(false);
            }}
            className="tap-btn min-h-[34px] truncate rounded-full px-1 transition-colors"
            style={
              cycle === c
                ? { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" }
                : { color: "var(--ob-muted)" }
            }
          >
            {c}
          </button>
        ))}
      </div>

      {/* 3 Selectable Plan Cards */}
      <div className="space-y-2.5">
        {PLANS.map((plan) => {
          const on = selectedPlan === plan.id;
          const amount = Math.round(plan.baseMonthly * mult);
          return (
            <button
              key={plan.id}
              type="button"
              onClick={() => {
                setSelectedPlan(plan.id);
                setCheckoutNotice(false);
              }}
              className="tap-btn w-full space-y-1.5 rounded-[22px] p-4 text-left"
              style={{
                backgroundColor: "var(--ob-card)",
                border: on
                  ? "1.5px solid var(--ob-border-hi)"
                  : "1px solid var(--ob-border)",
              }}
            >
              <div className="flex items-center justify-between">
                <div className="text-sm font-bold">{plan.name}</div>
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
                ₹{amount}{" "}
                <span className="text-xs font-normal" style={{ color: "var(--ob-muted)" }}>
                  /{cycle}
                </span>
              </div>
              <div className="text-xs" style={{ color: "var(--ob-muted)" }}>
                {plan.desc}
              </div>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => setCheckoutNotice(true)}
        className="tap-btn min-h-[48px] w-full rounded-full text-xs font-extrabold"
        style={{
          backgroundColor: "var(--ob-pill)",
          color: "var(--ob-pill-fg)",
        }}
      >
        Proceed to Pay &amp; Activate Pro →
      </button>

      {checkoutNotice && (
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
            Selected <b>{activePlanObj.name}</b> ({cycle} — ₹
            {Math.round(activePlanObj.baseMonthly * mult)}). Online payment gateway integration is coming soon — email{" "}
            <a
              href={`mailto:support@kpnexora.com?subject=${encodeURIComponent(
                `Pro Plan: ${activePlanObj.name} (${cycle})`
              )}`}
              className="font-bold underline"
              style={{ color: "var(--ob-text)" }}
            >
              support@kpnexora.com
            </a>{" "}
            for instant manual activation.
          </span>
        </div>
      )}
    </section>
  );
}
