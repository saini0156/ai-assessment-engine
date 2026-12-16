"use client";

import { useEffect, useState } from "react";

const MOBILE_QUERY = "(max-width: 639px)";

export function useIsMobile(): boolean | null {
  const [isMobile, setIsMobile] = useState<boolean | null>(null);

  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(mq.matches);
    update();

    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return isMobile;
}

export function MobileFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="min-h-[100dvh] w-full antialiased"
      style={{ backgroundColor: "var(--s8-bg)", color: "var(--s8-text)" }}
    >
      <div
        className="relative mx-auto flex min-h-[100dvh] w-full max-w-md flex-col overflow-x-clip"
        style={{ backgroundColor: "var(--s8-bg)" }}
      >
        <div className="relative flex flex-1 flex-col">{children}</div>
      </div>
    </div>
  );
}

export function ResponsiveView({
  desktop,
  mobile,
}: {
  desktop: React.ReactNode;
  mobile: React.ReactNode;
}) {
  const isMobile = useIsMobile();

  if (isMobile === null) {
    return (
      <div className="min-h-[100dvh] w-full bg-[var(--s8-bg)] sm:bg-transparent">
        <div className="mx-auto max-w-md space-y-4 p-4 sm:hidden">
          <div className="h-10 animate-pulse rounded-full" style={{ backgroundColor: "var(--ob-soft)" }} />
          <div className="h-40 animate-pulse rounded-[26px]" style={{ backgroundColor: "var(--ob-soft)" }} />
          <div className="grid grid-cols-2 gap-3">
            <div className="h-32 animate-pulse rounded-[22px]" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="h-32 animate-pulse rounded-[22px]" style={{ backgroundColor: "var(--ob-soft)" }} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="h-36 animate-pulse rounded-[22px]" style={{ backgroundColor: "var(--ob-soft)" }} />
            <div className="h-36 animate-pulse rounded-[22px]" style={{ backgroundColor: "var(--ob-soft)" }} />
          </div>
        </div>
        <div className="mx-auto hidden max-w-6xl space-y-4 px-6 py-8 sm:block">
          <div className="h-24 animate-pulse rounded-2xl bg-stone-200/70 dark:bg-slate-800/70" />
          <div className="h-48 animate-pulse rounded-2xl bg-stone-200/70 dark:bg-slate-800/70" />
        </div>
      </div>
    );
  }

  if (isMobile) {
    return <MobileFrame>{mobile}</MobileFrame>;
  }

  return <>{desktop}</>;
}
