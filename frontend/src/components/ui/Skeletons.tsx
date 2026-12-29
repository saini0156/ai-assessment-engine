import React from "react";

const bone = "animate-pulse bg-[#E1E5DF]/75 dark:bg-white/10";
const cardClass =
  "rounded-3xl border border-[#E1E5DF] bg-white p-5 dark:border-white/15 dark:bg-[#24211F]";

export function PodcastStudioPlayerSkeleton() {
  return (
    <div className={cardClass} style={{ boxShadow: "var(--card-shadow)" }} aria-busy="true">
      <div className={`h-28 w-full rounded-2xl sm:h-32 ${bone}`} />
      <div className="mt-4 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <div className={`h-4 w-2/3 rounded-full ${bone}`} />
          <div className={`h-3 w-1/3 rounded-full ${bone}`} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className={`h-11 w-16 rounded-full ${bone}`} />
          <div className={`h-11 w-11 rounded-full ${bone}`} />
        </div>
      </div>
      <div className="mt-4 space-y-2">
        <div className={`h-7 w-full rounded-xl ${bone}`} />
        <div className={`h-2 w-full rounded-full ${bone}`} />
      </div>
      <div className="mt-4 flex gap-2">
        <div className={`h-9 w-20 rounded-full ${bone}`} />
        <div className={`h-9 w-20 rounded-full ${bone}`} />
        <div className={`h-9 w-20 rounded-full ${bone}`} />
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className={`h-28 rounded-2xl ${bone}`} />
        <div className={`h-28 rounded-2xl ${bone}`} />
      </div>
    </div>
  );
}

export function NotesPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-full space-y-6 px-2 py-4 sm:px-4" aria-busy="true">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-2">
          <div className={`h-7 w-64 rounded-full ${bone}`} />
          <div className={`h-3 w-80 max-w-full rounded-full ${bone}`} />
        </div>
        <div className={`h-9 w-28 rounded-full ${bone}`} />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div className={cardClass}>
            <div className={`h-6 w-40 rounded-full ${bone}`} />
            <div className={`mt-3 h-16 w-full rounded-2xl ${bone}`} />
          </div>
          <div className={cardClass}>
            <div className={`h-10 w-full rounded-full ${bone}`} />
            <div className={`mt-3 h-14 w-full rounded-2xl ${bone}`} />
            <div className={`mt-2 h-14 w-full rounded-2xl ${bone}`} />
          </div>
        </div>
        <PodcastStudioPlayerSkeleton />
      </div>
    </div>
  );
}

export function PlansPageSkeleton({ isDesktop = true }: { isDesktop?: boolean }) {
  return (
    <div className="mx-auto w-full max-w-full space-y-5 px-2 py-4 sm:px-4" aria-busy="true">
      <div className={`h-28 w-full rounded-3xl ${bone}`} />
      <div className={isDesktop ? "grid gap-4 sm:grid-cols-2 lg:grid-cols-4" : "grid gap-3 sm:grid-cols-2"}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${cardClass} space-y-3`}>
            <div className={`h-5 w-2/3 rounded-full ${bone}`} />
            <div className={`h-8 w-1/2 rounded-full ${bone}`} />
            <div className={`h-3 w-full rounded-full ${bone}`} />
            <div className={`h-3 w-5/6 rounded-full ${bone}`} />
            <div className={`h-3 w-4/5 rounded-full ${bone}`} />
            <div className={`mt-2 h-10 w-full rounded-full ${bone}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function LeaderboardPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6" aria-busy="true">
      <div className={`h-44 w-full rounded-3xl ${bone}`} />
      <div className="flex flex-wrap justify-center gap-2">
        <div className={`h-11 w-56 rounded-full ${bone}`} />
        <div className={`h-11 w-72 rounded-full ${bone}`} />
      </div>
      <div className="mx-auto grid max-w-3xl grid-cols-3 items-end gap-4 pt-2">
        <div className={`h-32 rounded-3xl ${bone}`} />
        <div className={`h-44 rounded-3xl ${bone}`} />
        <div className={`h-28 rounded-3xl ${bone}`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1.5fr_340px]">
        <div className="space-y-2.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`h-16 rounded-2xl ${bone}`} />
          ))}
        </div>
        <div className={`h-64 rounded-3xl ${bone}`} />
      </div>
    </div>
  );
}

export function ProfilePageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-full space-y-6 px-2 py-4 sm:px-4" aria-busy="true">
      <div className={`h-44 w-full rounded-3xl ${bone}`} />
      <div className={`${cardClass} space-y-4`}>
        <div className="flex items-center gap-4">
          <div className={`h-14 w-14 rounded-2xl ${bone}`} />
          <div className="space-y-2">
            <div className={`h-5 w-44 rounded-full ${bone}`} />
            <div className={`h-3 w-56 rounded-full ${bone}`} />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className={`h-11 rounded-xl ${bone}`} />
          <div className={`h-11 rounded-xl ${bone}`} />
          <div className={`h-11 rounded-xl ${bone}`} />
          <div className={`h-11 rounded-xl ${bone}`} />
        </div>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <div className={`h-64 rounded-3xl ${bone}`} />
        <div className={`h-64 rounded-3xl ${bone}`} />
      </div>
    </div>
  );
}

export function HistoryDetailSkeleton() {
  return (
    <div className="grid items-start gap-4 px-3 pb-4 sm:px-6 sm:pb-6 lg:grid-cols-[300px_minmax(0,1fr)]" aria-busy="true">
      <div className={`h-72 rounded-3xl ${bone}`} />
      <div className="space-y-3">
        <div className="flex gap-2">
          <div className={`h-9 w-36 rounded-full ${bone}`} />
          <div className={`h-9 w-32 rounded-full ${bone}`} />
        </div>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`h-44 rounded-2xl ${bone}`} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminPortalSkeleton() {
  return (
    <div className="flex min-h-dvh flex-col bg-[#F7F8F6] dark:bg-[#11100F] md:flex-row" aria-busy="true">
      <aside
        className="hidden h-dvh w-60 shrink-0 flex-col justify-between p-5 md:flex"
        style={{ background: "var(--hdr-grad)" }}
      >
        <div className="space-y-6">
          <div className="h-9 w-32 animate-pulse rounded-xl bg-white/20" />
          <div className="space-y-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-10 w-full animate-pulse rounded-xl bg-white/15" />
            ))}
          </div>
        </div>
        <div className="h-16 w-full animate-pulse rounded-2xl bg-white/15" />
      </aside>

      <main className="min-w-0 flex-1 space-y-6 p-4 sm:p-6 md:p-8">
        <div className="space-y-2">
          <div className={`h-8 w-56 rounded-full ${bone}`} />
          <div className={`h-4 w-72 rounded-full ${bone}`} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`h-24 rounded-3xl ${bone}`} />
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className={`h-52 rounded-3xl ${bone}`} />
          <div className={`h-52 rounded-3xl ${bone}`} />
        </div>
      </main>
    </div>
  );
}

export function GenericPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-6" aria-busy="true">
      <div className={`h-36 w-full rounded-3xl ${bone}`} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`h-40 rounded-3xl ${bone}`} />
        ))}
      </div>
      <div className={`h-52 w-full rounded-3xl ${bone}`} />
    </div>
  );
}
