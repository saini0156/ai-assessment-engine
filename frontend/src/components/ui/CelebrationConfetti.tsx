"use client";

import { useEffect, useRef } from "react";

const COLORS = ["#10b981", "#f59e0b", "#6366f1", "#ec4899", "#38bdf8", "#f97316"];

export function CelebrationConfetti({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const pieces = Array.from({ length: 85 }, () => ({
      x: width * (0.2 + Math.random() * 0.6),
      y: height * (0.1 + Math.random() * 0.2),
      vx: (Math.random() - 0.5) * 11,
      vy: -Math.random() * 8 - 3,
      w: 5 + Math.random() * 6,
      h: 3 + Math.random() * 4,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.25,
    }));

    let rafId = 0;
    const start = performance.now();
    const DURATION = 2800;

    const frame = (now: number) => {
      const elapsed = now - start;
      const alpha = elapsed > DURATION - 600 ? Math.max(0, (DURATION - elapsed) / 600) : 1;

      ctx.clearRect(0, 0, width, height);
      ctx.globalAlpha = alpha;

      for (const p of pieces) {
        p.x += p.vx;
        p.vy += 0.24;
        p.vx *= 0.985;
        p.y += p.vy;
        p.rot += p.vRot;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }

      if (elapsed < DURATION) {
        rafId = requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [active]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[120] h-full w-full"
    />
  );
}
