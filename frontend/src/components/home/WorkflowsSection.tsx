"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, BookOpen, Check, UploadCloud, Zap } from "lucide-react";
import Reveal from "@/components/ui/Reveal";
import { getSession } from "@/lib/session";

function PdfIllustration() {
  return (
    <div className="relative h-44 w-40 transition-transform duration-300 group-hover:-translate-y-2">
      <div className="absolute inset-0 rotate-6 rounded-2xl bg-amber-300/45 transition-transform duration-300 group-hover:rotate-3" />
      <div className="absolute inset-0 -rotate-3 rounded-xl bg-white p-4 shadow-xl ring-1 ring-amber-200/80 transition-transform duration-300 group-hover:rotate-0">
        <div className="space-y-2">
          <div className="h-2 w-3/4 rounded bg-amber-400/80" />
          <div className="h-2 w-full rounded bg-slate-100" />
          <div className="h-2 w-5/6 rounded bg-slate-100" />
          <div className="h-2 w-2/3 rounded bg-slate-100" />
        </div>

        <span className="absolute bottom-12 right-3 rounded-md bg-slate-900 px-2 py-1 text-[11px] font-bold text-white">
          PDF
        </span>

        <span className="absolute -bottom-3 right-5 flex h-9 w-9 items-center justify-center rounded-full bg-amber-500 text-slate-950 shadow-lg">
          <UploadCloud className="h-4 w-4" />
        </span>
      </div>
    </div>
  );
}

function QuizIllustration() {
  const opts = [
    { k: "A", t: "Queue", on: false },
    { k: "B", t: "Stack", on: true },
    { k: "C", t: "Linked list", on: false },
    { k: "D", t: "Binary tree", on: false },
  ];

  return (
    <div className="w-48 -rotate-3 rounded-2xl bg-white p-3.5 shadow-xl ring-1 ring-emerald-100 transition-transform duration-300 group-hover:-translate-y-2 group-hover:rotate-0">
      <div className="flex items-center justify-between text-[10px] font-semibold text-stone-600">
        <span>Question 3 of 10</span>
        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-700">
          04:12
        </span>
      </div>

      <div className="mt-2 h-1 rounded-full bg-stone-100">
        <div className="h-1 w-1/3 rounded-full bg-emerald-600" />
      </div>

      <div className="mt-3 space-y-1.5">
        {opts.map((o) => (
          <div
            key={o.k}
            className={`flex items-center gap-2 rounded-lg px-2 py-1 text-[11px] ${
              o.on
                ? "bg-emerald-100 font-semibold text-emerald-900"
                : "text-stone-600"
            }`}
          >
            <span
              className={`flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold ${
                o.on
                  ? "bg-emerald-600 text-white"
                  : "bg-stone-100 text-stone-600"
              }`}
            >
              {o.k}
            </span>
            {o.t}
          </div>
        ))}
      </div>
    </div>
  );
}

export function WorkflowsSection() {
  const [uploadHref, setUploadHref] = useState("/login?redirect=/#private-notes");
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    const session = getSession();
    if (session?.access_token) {
      setIsAdmin(session.user?.role === "admin");
      setUploadHref(
        session.user?.role === "admin" ? "/admin/upload-pdf" : "/#private-notes"
      );
    }
  }, []);

  const workflows = [
    {
      icon: BookOpen,
      title: isAdmin ? "Curriculum & Notes Upload" : "My Private Notes",
      description: isAdmin
        ? "Upload shared syllabus PDFs in Admin or manage private study materials and topic trees."
        : "Upload your own study notes or syllabus PDF privately and get a structured topic tree back.",
      bullets: [
        "Chapter and subtopic extraction",
        "Auto-generated topic summaries",
        isAdmin ? "Shared & private PDF management" : "Private to your account (1 free PDF upload)",
      ],
      href: uploadHref,
      cta: isAdmin ? "Manage Syllabus PDFs" : "Upload My Notes",
      card: "bg-gradient-to-br from-[#EDF1EE] via-white to-[#E1E5DF]/70 ring-[#E1E5DF] hover:shadow-xl dark:from-amber-950/45 dark:via-slate-900 dark:to-slate-900 dark:ring-amber-500/30 dark:hover:shadow-none",
      blob: "bg-[#52796F]/15 dark:bg-amber-500/15",
      iconBox: "bg-[#2F3E46] text-white shadow-sm dark:bg-amber-500 dark:text-slate-950",
      check: "bg-[#2F3E46] dark:bg-amber-500",
      button: "bg-[#2F3E46] text-white hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400",
      art: <PdfIllustration />,
    },
    {
      icon: Zap,
      title: "Student Assessment",
      description:
        "Choose a topic and difficulty, then take a timed quiz with instant results.",
      bullets: [
        "Easy, Medium and Hard levels",
        "Timed quiz with zero answer leaks",
        "AI explanations for every mistake",
      ],
      href: "/quiz/new",
      cta: "Start Assessment",
      card: "bg-gradient-to-br from-[#E6F0EE] via-white to-[#D8EAE4]/80 ring-[#52796F]/30 hover:shadow-xl dark:from-emerald-950/60 dark:via-slate-900 dark:to-slate-900 dark:ring-emerald-500/30 dark:hover:shadow-none",
      blob: "bg-[#52796F]/20 dark:bg-emerald-500/15",
      iconBox: "bg-[#52796F] text-white shadow-sm",
      check: "bg-[#52796F]",
      button: "bg-[#52796F] text-white hover:bg-[#3F6258]",
      art: <QuizIllustration />,
    },
  ];
  return (
    <section className="grid gap-6 lg:grid-cols-2">
      {workflows.map((w, index) => (
        <Reveal
          key={w.title}
          direction="up"
          delay={index * 0.15}
          duration={0.8}
        >
          <div
            className={`group relative flex h-full items-center justify-between gap-4 overflow-hidden rounded-3xl p-7 ring-1 transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl ${w.card}`}
          >
            {/* Decorative corner circle */}
            <span
              className={`pointer-events-none absolute -bottom-16 -right-16 h-56 w-56 rounded-full ${w.blob}`}
            />

            {/* Content */}
            <div className="relative z-10 space-y-4">
              {/* Icon and heading */}
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-11 w-11 items-center justify-center rounded-full shadow-lg ${w.iconBox}`}
                >
                  <w.icon className="h-5 w-5" />
                </div>

                <h3 className="text-2xl font-extrabold tracking-tight text-[#1A2320] dark:text-white">
                  {w.title}
                </h3>
              </div>

              {/* Description */}
              <p className="max-w-sm text-sm leading-relaxed text-[#5C6B64] dark:text-slate-300">
                {w.description}
              </p>

              {/* Features list */}
              <ul className="space-y-2 text-sm font-medium text-[#1A2320] dark:text-slate-200">
                {w.bullets.map((b) => (
                  <li key={b} className="flex items-center gap-2.5">
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full text-white ${w.check}`}
                    >
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                    {b}
                  </li>
                ))}
              </ul>

              {/* CTA button */}
              <Link
                href={w.href}
                className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold shadow-sm transition-colors ${w.button}`}
              >
                {w.cta}
                <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
              </Link>
            </div>

            {/* Illustration */}
            <div className="relative z-10 hidden shrink-0 pr-2 sm:block">
              {w.art}
            </div>
          </div>
        </Reveal>
      ))}
    </section>
  );
}