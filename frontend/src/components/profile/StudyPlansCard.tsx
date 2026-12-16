"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";

type BillingCycle = "Monthly" | "Quarterly" | "Yearly";

const PLANS: {
  id: string;
  name: string;
  desc: string;
  prices: Record<BillingCycle, string>;
  featured?: boolean;
}[] = [
  {
    id: "single",
    name: "1 Subject Access",
    desc: "Full quizzes + AI Tutor + Podcast",
    prices: { Monthly: "₹50", Quarterly: "₹140", Yearly: "₹500" },
  },
  {
    id: "bundle",
    name: "2 Subjects Bundle",
    desc: "Best value for exam prep",
    prices: { Monthly: "₹80", Quarterly: "₹250", Yearly: "₹850" },
    featured: true,
  },
];

export function StudyPlansCard() {
  const [cycle, setCycle] = useState<BillingCycle>("Quarterly");
  const [selectedPlan, setSelectedPlan] = useState<string | null>(null);

  return (
    <section
      className="anim-enter d-1 space-y-3 rounded-[22px] p-4"
      style={{
        backgroundColor: "var(--s8-surface)",
        border: "1px solid var(--s8-border)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold">Study Plans</h2>
        <div
          className="inline-flex rounded-xl p-0.5 text-[11px] font-semibold"
          style={{
            backgroundColor: "var(--s8-elevated)",
            border: "1px solid var(--s8-border)",
          }}
        >
          {(["Monthly", "Quarterly", "Yearly"] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCycle(c)}
              className="rounded-lg px-2.5 py-1 transition-colors"
              style={
                cycle === c
                  ? {
                      backgroundColor: "var(--s8-primary)",
                      color: "var(--s8-primary-fg)",
                    }
                  : { color: "var(--s8-muted)" }
              }
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2 text-xs">
        {PLANS.map((plan) => (
          <button
            key={plan.id}
            type="button"
            onClick={() => setSelectedPlan(plan.name)}
            className={`tap-btn ${plan.featured ? "shimmer-wrap" : ""} flex w-full items-center justify-between rounded-2xl p-3 text-left`}
            style={
              plan.featured
                ? {
                    backgroundColor: "var(--s8-sage-soft)",
                    color: "var(--s8-sage)",
                    border: "1px solid var(--s8-sage-border)",
                  }
                : {
                    backgroundColor: "var(--s8-elevated)",
                    border: "1px solid var(--s8-border)",
                  }
            }
          >
            <div className="min-w-0 pr-2">
              <div
                className="font-bold"
                style={{ color: plan.featured ? "var(--s8-sage)" : "var(--s8-text)" }}
              >
                {plan.name}
              </div>
              <div
                className="text-[11px] opacity-85"
                style={{ color: plan.featured ? undefined : "var(--s8-muted)" }}
              >
                {plan.desc}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div
                className="text-sm font-extrabold tabular-nums"
                style={{ color: plan.featured ? "var(--s8-sage)" : "var(--s8-text)" }}
              >
                {plan.prices[cycle]}
              </div>
              <div
                className="text-[10px] opacity-80"
                style={{ color: plan.featured ? undefined : "var(--s8-muted)" }}
              >
                /{cycle}
              </div>
            </div>
          </button>
        ))}
      </div>

      {selectedPlan && (
        <div
          className="flex items-start gap-2 rounded-xl p-2.5 text-[11px]"
          style={{
            backgroundColor: "var(--s8-elevated)",
            border: "1px solid var(--s8-border)",
            color: "var(--s8-muted)",
          }}
        >
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: "var(--s8-sage)" }} />
          <span>
            Selected <b>{selectedPlan}</b> ({cycle}). Online checkout coming shortly — email{" "}
            <a
              href={`mailto:support@kpnexora.com?subject=${encodeURIComponent(`Plan inquiry: ${selectedPlan} (${cycle})`)}`}
              className="font-semibold underline"
              style={{ color: "var(--s8-sage)" }}
            >
              support@kpnexora.com
            </a>{" "}
            to activate early.
          </span>
        </div>
      )}
    </section>
  );
}
