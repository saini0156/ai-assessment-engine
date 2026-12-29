"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Upload } from "lucide-react";
import { QuizPreviewCard } from "@/components/home/QuizPreviewCard";
import { getSession } from "@/lib/session";

export function HeroSection() {
  const [uploadHref, setUploadHref] = useState("/login?redirect=/#private-notes");
  const [uploadLabel, setUploadLabel] = useState("Upload My Notes");

  useEffect(() => {
    const sync = () => {
      const session = getSession();
      if (!session?.access_token) {
        setUploadHref("/login?redirect=/#private-notes");
        setUploadLabel("Upload My Notes");
      } else if (session.user?.role === "admin") {
        setUploadHref("/admin/upload-pdf");
        setUploadLabel("Manage Syllabus");
      } else {
        setUploadHref("/#private-notes");
        setUploadLabel("Upload My Notes");
      }
    };
    sync();
    window.addEventListener("mm-session-updated", sync);
    return () => window.removeEventListener("mm-session-updated", sync);
  }, []);
  return (
    <section className="relative -mx-4 -mt-6 min-h-[calc(100dvh-3.5rem)] overflow-hidden bg-[#e6e0da] sm:-mx-8 sm:min-h-screen lg:-mx-12">
      {/* Full background image */}
      <Image
        src="/images/hero-bg.webp"
        alt=""
        fill
        priority
        sizes="100vw"
        className="object-cover object-right-top transition-transform duration-500 group-hover:scale-105"
      />

      {/* Keeps the left text readable */}
      <div className="absolute inset-0 bg-gradient-to-r from-[#1A2320]/80 via-[#2F3E46]/35 to-transparent" />

      <div className="relative z-10 mx-auto grid min-h-[calc(100dvh-3.5rem)] w-full items-center gap-7 px-4 pb-10 pt-20 sm:min-h-screen sm:gap-10 sm:px-8 sm:pb-16 sm:pt-16 lg:grid-cols-[1.3fr_1fr] lg:px-12">
        {/* Left: text */}
        <div className="space-y-5 sm:space-y-7">
          <span className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-[#1A2320] shadow-sm">
            <span className="h-2 w-2 rounded-full bg-[#52796F]" />
            Quiz practice for students and teachers
          </span>

          <h1 className="text-[2.5rem] font-black uppercase leading-[0.95] tracking-tighter text-white sm:text-6xl lg:text-7xl xl:text-8xl">
            Turn your
            <br />
            syllabus into
            <br />
            practice <span className="text-amber-500">quizzes.</span>
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-gray-50 sm:text-lg">
            Upload a syllabus PDF and get multiple-choice questions on every
            topic. When you get one wrong, you get a short, plain explanation
            of why.
          </p>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            <Link
              href="/quiz/new"
              className="inline-flex items-center justify-center gap-3 rounded-full bg-[#2F3E46] px-7 py-4 text-base font-semibold text-white transition-colors hover:bg-[#1F2A28] active:scale-[0.99] dark:bg-black dark:hover:bg-stone-800 sm:px-8 sm:py-5"
            >
              Take a practice quiz
              <ArrowRight className="h-4 w-4" />
            </Link>

            <Link
              href={uploadHref}
              className="inline-flex items-center justify-center gap-3 rounded-full bg-white px-7 py-4 text-base font-semibold text-black transition-colors hover:bg-stone-50 active:scale-[0.99] dark:bg-white dark:text-stone-900 dark:hover:bg-stone-100 sm:px-8 sm:py-5"
            >
              <Upload className="h-4 w-4" />
              {uploadLabel}
            </Link>
          </div>
        </div>

        {/* Right: quiz preview */}
        <div className="hidden lg:flex lg:justify-end">
          <QuizPreviewCard />
        </div>
      </div>
    </section>
  );
}
