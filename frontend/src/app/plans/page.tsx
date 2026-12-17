"use client";

import Link from "next/link";
import { ResponsiveView } from "@/components/mobile/ResponsiveView";
import {
  MobileBottomNav,
  MobileStudentHeader,
} from "@/components/mobile/MobileShell";
import { StudyPlansCard } from "@/components/profile/StudyPlansCard";
import { getSession } from "@/lib/session";

function PlansContent({ isMobile }: { isMobile: boolean }) {
  const user = typeof window !== "undefined" ? getSession()?.user : null;

  if (isMobile) {
    return (
      <div className="flex flex-1 flex-col">
        <MobileStudentHeader isAdmin={user?.role === "admin"} />
        <div className="flex-1 space-y-4 p-4 pb-6">
          <div className="flex items-center justify-between">
            <Link
              href="/notes"
              aria-label="Back"
              className="tap-btn flex h-11 w-11 items-center justify-center rounded-full text-sm font-bold"
              style={{
                backgroundColor: "var(--ob-soft)",
                color: "var(--ob-text)",
              }}
            >
              ←
            </Link>
            <span className="text-xs font-bold" style={{ color: "var(--ob-muted)" }}>
              KP Nexora Pro
            </span>
          </div>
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
