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
    <div className="min-h-[100dvh] w-full bg-[#f7f8fa] text-slate-900 antialiased selection:bg-slate-700/15 dark:bg-[#0b111e] dark:text-white">
      <div className="relative mx-auto flex min-h-[100dvh] w-full max-w-md flex-col overflow-x-clip bg-[#f7f8fa] dark:bg-[#0b111e]">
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
      <div className="min-h-[100dvh] w-full bg-[#f7f8fa] dark:bg-[#0b111e] sm:bg-transparent sm:dark:bg-transparent" />
    );
  }

  if (isMobile) {
    return <MobileFrame>{mobile}</MobileFrame>;
  }

  return <>{desktop}</>;
}
