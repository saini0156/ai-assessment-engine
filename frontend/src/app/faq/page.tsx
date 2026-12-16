
"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, Search, ChevronDown } from "lucide-react";
import { faqs } from "@/data/faqs";
import { MobileTopBar } from "@/components/mobile/MobileShell";

export default function FAQPage() {
  const [activeCategory, setActiveCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const categories = [
    "All",
    ...Array.from(new Set(faqs.map((faq) => faq.category))),
  ];

  const filteredFAQs = useMemo(() => {
    return faqs.filter((faq) => {
      const matchesCategory =
        activeCategory === "All" || faq.category === activeCategory;

      const matchesSearch =
        faq.question.toLowerCase().includes(search.toLowerCase()) ||
        faq.answer.toLowerCase().includes(search.toLowerCase());

      return matchesCategory && matchesSearch;
    });
  }, [activeCategory, search]);

  return (
    <div className="min-h-screen bg-white text-stone-900 dark:bg-[#0b111e] dark:text-white">
      <div className="sm:hidden">
        <MobileTopBar title="FAQ" backHref="/" />
      </div>
      <section className="mx-auto max-w-6xl px-5 py-6 sm:px-8 sm:py-12">
        <Link
          href="/"
          className="mb-10 hidden text-sm font-medium text-stone-500 transition hover:text-black dark:text-slate-400 dark:hover:text-white sm:inline-flex"
        >
          ← Back to home
        </Link>

        <div className="border-b border-stone-200 pb-8 dark:border-slate-800 sm:pb-10">
          <p className="mb-3 text-sm font-semibold uppercase tracking-[0.18em] text-stone-500 dark:text-slate-400">
            Help Center
          </p>

          <h1 className="text-3xl font-bold tracking-tight text-stone-900 dark:text-white sm:text-5xl">
            Frequently Asked Questions
          </h1>

          <p className="mt-4 max-w-2xl text-base leading-7 text-stone-600 dark:text-slate-300 sm:mt-5">
            Find answers to common questions about KP Nexora, quizzes,
            your account, and how to get started.
          </p>

          <div className="relative mt-6 max-w-xl sm:mt-8">
            <Search
              size={19}
              className="absolute left-4 top-1/2 -translate-y-1/2 text-stone-400 dark:text-slate-400"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOpenIndex(null);
              }}
              placeholder="Search your question..."
              className="h-12 w-full rounded-xl border border-stone-200 bg-stone-50 pl-11 pr-4 text-sm text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-stone-400 focus:bg-white dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-400 dark:focus:border-amber-400 dark:focus:bg-slate-900"
            />
          </div>
        </div>

        <div className="py-7 sm:py-8">
          {/* Category Filters */}
          <div className="mb-7 flex flex-wrap gap-2">
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => {
                  setActiveCategory(category);
                  setOpenIndex(null);
                }}
                className={`min-h-[40px] rounded-full px-4 py-2 text-sm font-medium transition ${
                  activeCategory === category
                    ? "bg-stone-900 text-white dark:bg-amber-500 dark:text-slate-950"
                    : "bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                {category}
              </button>
            ))}
          </div>

          {/* FAQ List */}
          {filteredFAQs.length > 0 ? (
            <div className="space-y-3">
              {filteredFAQs.map((faq, index) => {
                const isOpen = openIndex === index;

                return (
                  <div
                    key={`${faq.category}-${faq.question}`}
                    className={`overflow-hidden rounded-xl border transition-colors ${
                      isOpen
                        ? "border-stone-300 bg-stone-50 dark:border-slate-700 dark:bg-slate-900"
                        : "border-stone-200 bg-white dark:border-slate-800 dark:bg-slate-900/70"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setOpenIndex(isOpen ? null : index)
                      }
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between gap-5 px-5 py-5 text-left sm:px-6"
                    >
                      <span className="text-base font-semibold leading-6 text-stone-900 dark:text-white">
                        {faq.question}
                      </span>

                      <ChevronDown
                        size={19}
                        className={`shrink-0 text-stone-500 transition-transform duration-300 dark:text-slate-400 ${
                          isOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    <div
                      className={`grid transition-all duration-300 ease-in-out ${
                        isOpen
                          ? "grid-rows-[1fr] opacity-100"
                          : "grid-rows-[0fr] opacity-0"
                      }`}
                    >
                      <div className="overflow-hidden">
                        <div className="border-t border-stone-200 px-5 py-5 text-sm leading-7 text-stone-600 dark:border-slate-800 dark:text-slate-300 sm:px-6">
                          {faq.answer}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-stone-200 px-6 py-12 text-center dark:border-slate-800">
              <h2 className="font-semibold text-stone-900 dark:text-white">
                No questions found
              </h2>

              <p className="mt-2 text-sm text-stone-500 dark:text-slate-400">
                Try another search term or select a different category.
              </p>

              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setActiveCategory("All");
                  setOpenIndex(0);
                }}
                className="mt-5 text-sm font-semibold text-stone-900 underline underline-offset-4 dark:text-amber-400"
              >
                Clear filters
              </button>
            </div>
          )}
        </div>

        {/* Contact Support */}
        <div className="mt-10 rounded-2xl border border-stone-200 bg-stone-50 p-7 dark:border-slate-800 dark:bg-slate-900 sm:p-9">
          <h2 className="text-xl font-semibold tracking-tight text-stone-900 dark:text-white">
            Still have questions?
          </h2>

          <p className="mt-2 text-sm leading-6 text-stone-600 dark:text-slate-300">
            Can&apos;t find the answer you&apos;re looking for? Get in touch
            with our support team.
          </p>

          <a
            href="mailto:support@kpnexora.com"
            className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-stone-900 transition hover:text-stone-600 dark:text-amber-400 dark:hover:text-amber-300"
          >
            Contact support (support@kpnexora.com) <ArrowRight size={16} />
          </a>
        </div>

        {/* Footer Links */}
        <div className="mt-12 border-t border-stone-200 pt-7 dark:border-slate-800">
          <div className="flex flex-wrap gap-x-6 gap-y-3 text-sm text-stone-500 dark:text-slate-400">
            <Link href="/privacy-policy" className="hover:text-black dark:hover:text-white">
              Privacy Policy
            </Link>

            <Link href="/terms" className="hover:text-black dark:hover:text-white">
              Terms &amp; Conditions
            </Link>

            <Link href="/cookie-policy" className="hover:text-black dark:hover:text-white">
              Cookie Policy
            </Link>

            <Link href="/" className="hover:text-black dark:hover:text-white">
              Home
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
