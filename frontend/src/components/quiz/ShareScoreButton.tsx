"use client";

import { useState } from "react";
import { Check, Copy, Download, MessageCircle, Share2, X } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";

interface ShareScoreButtonProps {
  subject?: string;
  topic?: string;
  correctCount: number;
  totalQuestions: number;
  scorePercentage: number;
  variant?: "desktop" | "mobile";
}

function drawAndDownloadCard({
  subject,
  topic,
  correctCount,
  totalQuestions,
  scorePercentage,
}: {
  subject: string;
  topic?: string;
  correctCount: number;
  totalQuestions: number;
  scorePercentage: number;
}) {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Deep KP Nexora slate backdrop
  const grad = ctx.createLinearGradient(0, 0, 960, 540);
  grad.addColorStop(0, "#070d17");
  grad.addColorStop(0.55, "#111c2e");
  grad.addColorStop(1, "#1e293b");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 960, 540);

  // Subtle ambient glow
  const glow = ctx.createRadialGradient(820, 90, 20, 820, 90, 260);
  glow.addColorStop(0, "rgba(245, 158, 11, 0.25)");
  glow.addColorStop(1, "rgba(245, 158, 11, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 960, 540);

  // Brand badge
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.roundRect(64, 56, 16, 36, 8);
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.font = "700 32px system-ui, -apple-system, sans-serif";
  ctx.fillText("KP Nexora", 94, 85);

  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 18px system-ui, -apple-system, sans-serif";
  ctx.fillText("ASSESSMENT SCORE CARD", 64, 134);

  // Subject & topic
  ctx.fillStyle = "#f8fafc";
  ctx.font = "800 42px system-ui, -apple-system, sans-serif";
  const subjText = subject.length > 34 ? `${subject.slice(0, 32)}…` : subject;
  ctx.fillText(subjText, 64, 206);

  if (topic) {
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "500 24px system-ui, -apple-system, sans-serif";
    const topicText = topic.length > 46 ? `${topic.slice(0, 44)}…` : topic;
    ctx.fillText(topicText, 64, 248);
  }

  // Score highlight box
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(64, 290, 832, 148, 24);
  ctx.fill();
  ctx.stroke();

  const pctRounded = Math.round(scorePercentage);
  ctx.fillStyle = pctRounded >= 80 ? "#34d399" : pctRounded >= 50 ? "#fbbf24" : "#f87171";
  ctx.font = "900 72px system-ui, -apple-system, sans-serif";
  ctx.fillText(`${pctRounded}%`, 104, 386);

  ctx.fillStyle = "#ffffff";
  ctx.font = "700 34px system-ui, -apple-system, sans-serif";
  ctx.fillText(`${correctCount} / ${totalQuestions} Correct`, 340, 368);

  ctx.fillStyle = "#94a3b8";
  ctx.font = "500 20px system-ui, -apple-system, sans-serif";
  ctx.fillText("Practiced on kpnexora.vercel.app", 340, 404);

  // Footer
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 20px system-ui, -apple-system, sans-serif";
  ctx.fillText("kpnexora.vercel.app", 64, 492);

  const link = document.createElement("a");
  link.download = "kpnexora-score-card.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
}

export function ShareScoreButton({
  subject = "Practice Quiz",
  topic,
  correctCount,
  totalQuestions,
  scorePercentage,
  variant = "desktop",
}: ShareScoreButtonProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const pctRounded = Math.round(scorePercentage);
  const cleanSubject = subject.trim() || "Practice Quiz";
  const shareUrl = "https://kpnexora.vercel.app";
  const shareText = `I scored ${correctCount}/${totalQuestions} (${pctRounded}%) in ${cleanSubject}${
    topic ? ` — ${topic}` : ""
  } on KP Nexora! Practice free at ${shareUrl}`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  const handleNativeShare = async () => {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `KP Nexora Score: ${pctRounded}%`,
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch {
        /* user cancelled or fallback to preview modal */
      }
    }
    setOpen(true);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          variant === "mobile"
            ? "flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-900/15 bg-white text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
            : "inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-stone-300 bg-white px-6 py-3 text-sm font-semibold text-stone-900 transition hover:bg-stone-50"
        }
      >
        <Share2 className="h-4 w-4" />
        Share Score
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[130] flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Share your KP Nexora Score Card"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl bg-white p-5 pb-6 shadow-2xl sm:rounded-3xl sm:p-6"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                KP Nexora Score Card
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close score card"
                className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Visual Score Card */}
            <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#070d17] via-[#132033] to-[#1e293b] p-5 text-white shadow-lg">
              <div className="flex items-center justify-between">
                <BrandLogo size="sm" tone="light" />
                <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                  Score Card
                </span>
              </div>

              <div className="mt-5">
                <p className="text-lg font-extrabold leading-snug text-white">
                  {cleanSubject}
                </p>
                {topic && (
                  <p className="mt-0.5 line-clamp-1 text-xs text-slate-300">
                    {topic}
                  </p>
                )}
              </div>

              <div className="mt-5 flex items-baseline justify-between rounded-xl border border-white/15 bg-white/10 px-4 py-3 backdrop-blur-md">
                <div>
                  <p className="text-[11px] font-medium text-slate-300">Score</p>
                  <p className="text-xl font-bold tabular-nums text-white">
                    {correctCount} / {totalQuestions}
                  </p>
                </div>
                <p
                  className={`text-3xl font-black tabular-nums ${
                    pctRounded >= 80
                      ? "text-emerald-400"
                      : pctRounded >= 50
                      ? "text-amber-400"
                      : "text-rose-400"
                  }`}
                >
                  {pctRounded}%
                </p>
              </div>

              <p className="mt-4 text-right text-[11px] font-medium text-slate-300">
                kpnexora.vercel.app
              </p>
            </div>

            {/* Actions */}
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleNativeShare}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
              >
                <Share2 className="h-4 w-4" />
                Share
              </button>

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white transition hover:bg-emerald-700"
              >
                <MessageCircle className="h-4 w-4" />
                WhatsApp
              </a>

              <button
                type="button"
                onClick={() =>
                  drawAndDownloadCard({
                    subject: cleanSubject,
                    topic,
                    correctCount,
                    totalQuestions,
                    scorePercentage,
                  })
                }
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
              >
                <Download className="h-4 w-4" />
                Save PNG
              </button>

              <button
                type="button"
                onClick={handleCopy}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-600" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    Copy Text
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
