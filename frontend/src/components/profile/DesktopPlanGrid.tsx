import Link from "next/link";
import { useState } from "react";
import {
  BarChart3, Check, Crown, FileText, Gift, HelpCircle, Loader2, Lock,
  Rocket, Scale, ShieldCheck, Star, Target, Zap,
} from "lucide-react";
import type { ReferralCheckoutPreviewResponse, SubscriptionPlan } from "@/types";

type Props = {
  plans: SubscriptionPlan[];
  cyclePlans: SubscriptionPlan[];
  activePlan: SubscriptionPlan | null;
  onSelect: (planId: string) => void;
  onPay: () => void;
  busy: boolean;
  verifying: boolean;
  error: string | null;
  pending: boolean;
  checkoutPreview?: ReferralCheckoutPreviewResponse | null;
  previewLoading?: boolean;
  applyDiscount?: boolean;
  onToggleDiscount?: (next: boolean) => void;
};

/* Saving compared with paying monthly for the same tier and PDF limit. */
function savingPercent(plan: SubscriptionPlan, plans: SubscriptionPlan[]) {
  const monthly = plans.find(
    (p) => p.tier === plan.tier && p.pdf_limit === plan.pdf_limit && /^month/i.test(p.billing_cycle)
  );
  if (!monthly || monthly.plan_id === plan.plan_id) return 0;
  const fullPrice = monthly.amount_inr * Math.round(plan.duration_days / monthly.duration_days);
  return fullPrice > 0 ? Math.floor((1 - plan.amount_inr / fullPrice) * 100) : 0;
}

const ICONS = [FileText, BarChart3, Rocket, Crown];

const FAQS = [
  ["Do I need an account to buy?", "Yes. If you are logged out, we take you to the login page first."],
  ["What does each pack include?", "Each card shows how many PDFs and AI Podcasts you get, and for how many days."],
  ["How do I pay?", "Through Razorpay. If checkout cannot open, you get an Order ID to share with an admin."],
];

const panel = {
  backgroundColor: "var(--ob-card)",
  border: "1px solid var(--ob-border)",
  boxShadow: "var(--card-shadow)",
};
const muted = { color: "var(--ob-muted)" };
const pill = { backgroundColor: "var(--ob-pill)", color: "var(--ob-pill-fg)" };
const green = { backgroundColor: "var(--ob-ok-soft)", color: "var(--ob-ok)" };

function Badge({ icon: Icon }: { icon: typeof FileText }) {
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full" style={green}>
      <Icon className="h-5 w-5" />
    </span>
  );
}

/* Add real student reviews (with their permission). The column appears once this has an entry. */
const REVIEWS: { quote: string; name: string; course: string }[] = [];

export function DesktopPlanGrid({
  plans, cyclePlans, activePlan, onSelect, onPay, busy, verifying, error, pending,
  checkoutPreview, previewLoading = false, applyDiscount = true, onToggleDiscount,
}: Props) {
  const [need, setNeed] = useState("");
  const [advice, setAdvice] = useState("");
  const [showFaqs, setShowFaqs] = useState(false);

  const sorted = [...cyclePlans].sort((a, b) => a.pdf_limit - b.pdf_limit);
  const yearly = plans
    .filter((p) => /year|annual/i.test(p.billing_cycle) && !/half|semi/i.test(p.billing_cycle))
    .sort((a, b) => a.pdf_limit - b.pdf_limit);
  const table = yearly.length ? yearly : sorted;

  const recommend = () => {
    const match = sorted.find((p) => p.pdf_limit >= Number(need));
    if (!match) return;
    onSelect(match.plan_id);
    setAdvice(`${match.name} covers it, so we selected it for you.`);
  };

  const hasActiveDiscount = Boolean(
    checkoutPreview &&
      activePlan &&
      checkoutPreview.plan_id === activePlan.plan_id &&
      checkoutPreview.has_discount &&
      checkoutPreview.discount_amount_inr > 0
  );

  return (
    <div className="space-y-5">
      {hasActiveDiscount && checkoutPreview && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs"
          style={{
            backgroundColor: "var(--ob-ok-soft)",
            border: "1px solid var(--ob-ok)",
          }}
        >
          <div className="flex items-center gap-2.5">
            <Gift className="h-4 w-4 shrink-0" style={{ color: "var(--ob-ok)" }} />
            <div>
              <span className="font-extrabold" style={{ color: "var(--ob-ok)" }}>
                Referral Reward Ready: Save ₹{checkoutPreview.discount_amount_inr}
                {checkoutPreview.entitlement?.discount_percent
                  ? ` (${checkoutPreview.entitlement.discount_percent}% off)`
                  : ""}
              </span>
              <span className="ml-2" style={muted}>
                Original ₹{checkoutPreview.original_amount_inr} → Final{" "}
                <strong style={{ color: "var(--ob-text)" }}>
                  ₹{checkoutPreview.final_amount_inr}
                </strong>
              </span>
            </div>
          </div>
          {onToggleDiscount && (
            <label className="inline-flex cursor-pointer items-center gap-2 font-bold">
              <input
                type="checkbox"
                checked={applyDiscount}
                onChange={(e) => onToggleDiscount(e.target.checked)}
                className="h-4 w-4 accent-[#16A34A]"
              />
              Apply referral discount
            </label>
          )}
        </div>
      )}

      <div role="radiogroup" aria-label="Study packs" className="grid gap-4 pt-2 sm:grid-cols-2 lg:grid-cols-4">
        {sorted.map((plan, i) => {
          const on = activePlan?.plan_id === plan.plan_id;
          const saving = savingPercent(plan, plans);
          const showDiscounted = Boolean(on && applyDiscount && hasActiveDiscount && checkoutPreview);
          const displayPrice = showDiscounted && checkoutPreview
            ? checkoutPreview.final_amount_inr
            : plan.amount_inr;
          return (
            <div
              key={plan.plan_id}
              onClick={() => !busy && onSelect(plan.plan_id)}
              className="relative flex h-full cursor-pointer flex-col items-start gap-3 rounded-3xl p-5 text-left"
              style={{
                ...panel,
                border: plan.popular ? "2px solid var(--ob-warn)" : "1px solid var(--ob-border)",
                outline: on ? "2px solid var(--ob-ok)" : undefined,
                background: plan.popular
                  ? "linear-gradient(180deg, var(--ob-warn-soft), var(--ob-card))"
                  : "var(--ob-card)",
              }}
            >
              {plan.popular && (
                <span
                  className="absolute -top-3 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-extrabold text-white"
                  style={{ backgroundColor: "#B7791F" }}
                >
                  <Star className="h-3 w-3 fill-current" /> Most Popular
                </span>
              )}
              <span className="flex items-center gap-3">
                <Badge icon={ICONS[i % ICONS.length]} />
                <span className="text-base font-bold leading-snug">{plan.name}</span>
              </span>
              <span className="text-3xl font-black tabular-nums">
                {showDiscounted && checkoutPreview && (
                  <span className="mr-1.5 text-base font-semibold line-through opacity-55">
                    ₹{checkoutPreview.original_amount_inr}
                  </span>
                )}
                ₹{displayPrice}{" "}
                <span className="text-xs font-normal" style={muted}>/ {plan.billing_cycle.replace(/[_-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase())} ({plan.duration_days}d)</span>
              </span>
              {showDiscounted && checkoutPreview && (
                <span className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={green}>
                  Referral saved ₹{checkoutPreview.discount_amount_inr}
                </span>
              )}
              {saving > 0 && (
                <span className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={green}>
                  Save {saving}% vs monthly
                </span>
              )}
              <span className="text-xs font-bold" style={{ color: "var(--ob-ok)" }}>
                {plan.pdf_limit} PDFs (Any Subject) • {plan.podcast_limit} AI Podcasts
              </span>
              <span className="flex w-full flex-col gap-2 border-t border-gray-500/20 pt-3">
                {(plan.features ?? []).map((feat, j) => (
                  <span key={j} className="flex items-start gap-2 text-xs" style={muted}>
                    <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-white" style={{ backgroundColor: "#16A34A" }}>
                      <Check className="h-2.5 w-2.5" strokeWidth={4} />
                    </span>
                    {feat}
                  </span>
                ))}
              </span>
              <button
                type="button"
                aria-pressed={on}
                disabled={busy || (on && previewLoading)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (on) onPay();
                  else onSelect(plan.plan_id);
                }}
                className="mt-auto flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-xs font-bold disabled:opacity-60"
                style={on ? pill : green}
              >
                {on && (busy || previewLoading) && <Loader2 className="h-4 w-4 animate-spin" />}
                {!on
                  ? "Select"
                  : verifying
                    ? "Verifying payment..."
                    : busy
                      ? "Starting checkout..."
                      : previewLoading
                        ? "Checking price..."
                        : `Pay ₹${displayPrice}`}
              </button>
            </div>
          );
        })}
      </div>

      {error && <p role="alert" className="text-sm font-semibold text-rose-500">{error}</p>}
      {pending && <p className="text-sm font-semibold">Order created. See the payment details below.</p>}

      <section className="flex flex-wrap items-center gap-4 rounded-3xl p-4" style={{ backgroundColor: "var(--ob-ok-soft)" }}>
        <Badge icon={Target} />
        <div className="mr-auto">
          <h2 className="text-base font-bold">Find your perfect plan</h2>
          <p className="text-xs" style={muted} aria-live="polite">
            {advice || "Tell us how many PDFs you need."}
          </p>
        </div>
        <select
          aria-label="How many PDFs do you need?"
          value={need}
          onChange={(e) => { setNeed(e.target.value); setAdvice(""); }}
          className="min-h-[44px] rounded-full px-4 text-sm"
          style={{ ...panel, color: "var(--ob-text)" }}
        >
          <option value="">How many PDFs do you need?</option>
          {sorted.map((p) => (
            <option key={p.plan_id} value={p.pdf_limit}>Up to {p.pdf_limit} PDFs</option>
          ))}
        </select>
        <button type="button" disabled={!need || busy} onClick={recommend} className="min-h-[44px] rounded-full px-5 text-sm font-bold disabled:opacity-60" style={pill}>
          Get recommendation
        </button>
        <span className="flex items-center gap-2 text-xs font-semibold">
          <ShieldCheck className="h-6 w-6" style={{ color: "var(--ob-ok)" }} />
          Payments by Razorpay
        </span>
      </section>

      <div className={`grid gap-4 ${REVIEWS.length ? "lg:grid-cols-[1.4fr_1fr_1fr]" : "lg:grid-cols-[1.5fr_1fr]"}`}>
        <section className="rounded-3xl p-5" style={panel}>
          <div className="flex items-center gap-3">
            <Badge icon={Scale} />
            <div>
              <h2 className="text-base font-bold">Which pack should I buy?</h2>
              <p className="text-xs" style={muted}>{yearly.length ? "Based on yearly prices." : "Based on the prices above."}</p>
            </div>
          </div>
          <table className="mt-3 w-full text-left text-xs">
            <thead>
              <tr style={muted}>
                <th className="py-2">Pack size</th><th>Pack</th><th>Price</th><th>Per PDF, if all used</th>
              </tr>
            </thead>
            <tbody>
              {table.map((p) => (
                <tr key={p.plan_id} className="border-t border-gray-500/20">
                  <td className="py-2.5">Up to {p.pdf_limit} PDFs</td>
                  <td className="font-semibold">{p.name.split(/ \(| —/)[0]}</td>
                  <td>₹{p.amount_inr}</td>
                  <td className="font-bold">₹{Math.round(p.amount_inr / Math.max(p.pdf_limit, 1))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="rounded-3xl p-5" style={panel}>
          <div className="flex items-center gap-3">
            <Badge icon={Zap} />
            <h2 className="text-base font-bold">How buying works</h2>
          </div>
          <ol className="mt-4 space-y-4 text-sm">
            {["Choose how long you want the plan.", "Select the pack that covers your PDFs.", "Pay securely through Razorpay."].map((step, i) => (
              <li key={step} className="flex items-center gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold" style={{ backgroundColor: "var(--ob-warn-soft)", color: "var(--ob-warn)" }}>
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="mt-4 flex items-center justify-center gap-2 rounded-full py-2 text-xs" style={{ backgroundColor: "var(--ob-soft)" }}>
            <Lock className="h-3.5 w-3.5" /> Payments are processed by Razorpay
          </p>
          <Link
            href="/referrals"
            className="mt-3 flex items-center justify-center gap-2 rounded-full py-2.5 text-xs font-bold transition hover:opacity-90"
            style={green}
          >
            <Gift className="h-3.5 w-3.5" /> Refer Friends &amp; Earn Rewards →
          </Link>
        </section>

        {REVIEWS.length > 0 && (
          <section className="rounded-3xl p-5" style={panel}>
            <h2 className="text-base font-bold">What our students say</h2>
            {REVIEWS.slice(0, 2).map((r) => (
              <figure key={r.name} className="mt-4 text-sm">
                <blockquote className="italic">“{r.quote}”</blockquote>
                <figcaption className="mt-2 text-xs" style={muted}>{r.name}, {r.course}</figcaption>
              </figure>
            ))}
          </section>
        )}
      </div>

      <section className="rounded-3xl p-5" style={panel}>
        <div className="flex items-center gap-3">
          <Badge icon={HelpCircle} />
          <div className="mr-auto">
            <h2 className="text-base font-bold">Frequently Asked Questions</h2>
            <p className="text-xs" style={muted}>Common questions about plans, credits and billing.</p>
          </div>
          <button type="button" aria-expanded={showFaqs} onClick={() => setShowFaqs(!showFaqs)} className="rounded-full border border-gray-500/30 px-4 py-2 text-xs font-bold">
            {showFaqs ? "Hide FAQs" : "View All FAQs"}
          </button>
        </div>
        {showFaqs && FAQS.map(([q, a]) => (
          <div key={q} className="mt-3 border-t border-gray-500/20 pt-3">
            <h3 className="text-sm font-semibold">{q}</h3>
            <p className="mt-1 text-xs" style={muted}>{a}</p>
          </div>
        ))}
      </section>
    </div>
  );
}