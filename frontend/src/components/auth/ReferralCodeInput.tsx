"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Gift, Loader2, XCircle } from "lucide-react";
import { apiClient } from "@/lib/api";
import { setStoredReferralCode } from "@/lib/referral";
import type { ReferralValidateResponse } from "@/types";

interface ReferralCodeInputProps {
  value: string;
  onChange: (code: string) => void;
  variant?: "desktop" | "mobile";
  disabled?: boolean;
}

export function ReferralCodeInput({
  value,
  onChange,
  variant = "desktop",
  disabled = false,
}: ReferralCodeInputProps) {
  const [checking, setChecking] = useState(false);
  const [validation, setValidation] = useState<{
    checkedCode: string;
    res?: ReferralValidateResponse;
    error?: string;
  } | null>(null);

  const runValidate = async (rawCode: string) => {
    const clean = setStoredReferralCode(rawCode);
    onChange(clean);
    if (!clean) {
      setValidation(null);
      return;
    }
    setChecking(true);
    try {
      const res = await apiClient.validateReferralCode(clean);
      setValidation({ checkedCode: clean, res });
    } catch (err: any) {
      setValidation({
        checkedCode: clean,
        error: err?.message || "Invalid referral code",
      });
    } finally {
      setChecking(false);
    }
  };

  // Auto-validate when pre-populated from ?ref= or localStorage
  useEffect(() => {
    const clean = value.trim().toUpperCase();
    if (!clean) {
      setValidation(null);
      return;
    }
    if (validation?.checkedCode === clean) return;
    let cancelled = false;
    setChecking(true);
    apiClient
      .validateReferralCode(clean)
      .then((res) => {
        if (!cancelled) setValidation({ checkedCode: clean, res });
      })
      .catch((err: any) => {
        if (!cancelled) {
          setValidation({
            checkedCode: clean,
            error: err?.message || "Could not verify referral code",
          });
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const isValid = validation?.res?.valid === true;
  const discountPct = validation?.res?.new_student_discount_percent;
  const validDays = validation?.res?.discount_validity_days;
  const invalidMsg =
    validation?.error ||
    (validation?.res && !validation.res.valid
      ? validation.res.message || "Referral code not found"
      : null);

  if (variant === "mobile") {
    return (
      <div className="space-y-1.5">
        <div className="relative flex items-center gap-2">
          <div className="relative flex-1">
            <Gift
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: "var(--ob-muted)" }}
              strokeWidth={1.6}
            />
            <input
              type="text"
              value={value}
              disabled={disabled}
              onChange={(e) => {
                const next = setStoredReferralCode(e.target.value);
                onChange(next);
                if (!next) setValidation(null);
              }}
              placeholder="Referral code (optional)"
              aria-label="Referral code (optional)"
              className="h-11 w-full rounded-full pl-10 pr-9 text-sm uppercase tracking-wide focus:outline-none"
              style={{
                backgroundColor: "var(--ob-soft)",
                border: "1px solid var(--ob-border)",
                color: "var(--ob-text)",
              }}
            />
            {checking && (
              <Loader2
                className="absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin"
                style={{ color: "var(--ob-muted)" }}
              />
            )}
          </div>
          {value.trim() && !isValid && (
            <button
              type="button"
              disabled={checking || disabled}
              onClick={() => void runValidate(value)}
              className="tap-btn min-h-[44px] shrink-0 rounded-full px-3.5 text-xs font-bold"
              style={{
                backgroundColor: "var(--s8-sage-soft)",
                color: "var(--s8-sage)",
              }}
            >
              Verify
            </button>
          )}
        </div>

        {isValid && (
          <p
            className="flex items-center gap-1.5 px-2 text-[11px] font-semibold"
            style={{ color: "var(--ob-ok)" }}
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>
              Code applied!
              {typeof discountPct === "number"
                ? ` Get ${discountPct}% off your first plan${
                    typeof validDays === "number" ? ` (${validDays} days validity)` : ""
                  }.`
                : " Welcome discount unlocked."}
            </span>
          </p>
        )}

        {!checking && invalidMsg && (
          <p className="flex items-center gap-1.5 px-2 text-[11px] font-medium text-rose-500">
            <XCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{invalidMsg}</span>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label
          htmlFor="referral_code"
          className="text-sm font-medium text-stone-700"
        >
          Referral code <span className="font-normal text-stone-400">(optional)</span>
        </label>
        {checking && (
          <span className="inline-flex items-center gap-1 text-xs text-stone-500">
            <Loader2 className="h-3 w-3 animate-spin" />
            Checking...
          </span>
        )}
      </div>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Gift className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            id="referral_code"
            type="text"
            value={value}
            disabled={disabled}
            onChange={(e) => {
              const next = setStoredReferralCode(e.target.value);
              onChange(next);
              if (!next) setValidation(null);
            }}
            placeholder="e.g. KPRAHUL20"
            className="w-full rounded-lg border border-stone-300 bg-white py-3 pl-10 pr-4 text-sm uppercase tracking-wider text-stone-900 placeholder:normal-case placeholder:tracking-normal placeholder:text-stone-400 focus:border-[#2F3E46] focus:outline-none"
          />
        </div>
        {value.trim() && !isValid && (
          <button
            type="button"
            disabled={checking || disabled}
            onClick={() => void runValidate(value)}
            className="shrink-0 rounded-lg border border-stone-300 bg-stone-50 px-3.5 text-xs font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-50"
          >
            Verify
          </button>
        )}
      </div>

      {isValid && (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>
            Code verified!
            {typeof discountPct === "number"
              ? ` ${discountPct}% new-student discount${
                  typeof validDays === "number" ? ` valid for ${validDays} days` : ""
                }.`
              : " New-student discount unlocked."}
          </span>
        </p>
      )}

      {!checking && invalidMsg && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-rose-600">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{invalidMsg}</span>
        </p>
      )}
    </div>
  );
}
