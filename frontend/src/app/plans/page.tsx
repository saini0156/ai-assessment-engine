"use client";

import Link from "next/link";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import { MobileBottomNav } from "@/components/mobile/MobileShell";
import { StudyPlansCard } from "@/components/profile/StudyPlansCard";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

function PlansContent({ isMobile }: { isMobile: boolean }) {
  if (isMobile) {
    return (
      <div className="flex flex-1 flex-col">
        <div
          className="rounded-b-[28px] px-5 pb-9 pt-3 text-white"
          style={{ background: "var(--hdr-grad)" }}
        >
          <div className="flex items-center justify-between gap-2">
            <Link
              href="/"
              aria-label="Back"
              className="tap-btn flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-sm font-bold text-white backdrop-blur-sm"
            >
              ←
            </Link>
            <span className="text-sm font-bold">Study Packs</span>
            <div className="flex items-center gap-1.5">
              <span className="rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold">
                Razorpay
              </span>
              <ThemeToggle variant="hero" />
            </div>
          </div>
        </div>
        <div className="-mt-5 flex-1 space-y-4 px-4 pb-6">
          <StudyPlansCard />
        </div>
        <MobileBottomNav />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl py-8">
      <StudyPlansCard />
    </div>
  );
}

export default function PlansPage() {
  return (
    <ResponsiveView
      desktop={<PlansContent isMobile={false} />}
      mobile={<PlansContent isMobile={true} />}
    />
  );
}
