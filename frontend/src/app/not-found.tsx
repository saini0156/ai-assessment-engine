import Link from "next/link";
import { ArrowLeft, Compass, Sparkles } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";

export default function NotFound() {
  return (
    <main className="flex min-h-[75vh] flex-col items-center justify-center bg-[#f7f8fa] px-5 py-16 text-center">
      <div className="w-full max-w-md rounded-3xl border border-slate-900/[0.08] bg-white p-8 shadow-sm">
        <div className="mb-6 flex justify-center">
          <BrandLogo size="md" tone="dark" />
        </div>

        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
          <Compass className="h-7 w-7" strokeWidth={1.7} />
        </div>

        <p className="mt-5 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
          Page not found
        </p>
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900">
          This route doesn&apos;t exist
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
          The page you&apos;re looking for may have moved or the quiz link isn&apos;t active.
        </p>

        <div className="mt-7 flex flex-col gap-2.5 sm:flex-row">
          <Link
            href="/"
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-900/15 bg-white px-4 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </Link>
          <Link
            href="/quiz/new"
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800"
          >
            <Sparkles className="h-4 w-4" />
            Quiz Builder
          </Link>
        </div>
      </div>
    </main>
  );
}
