"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";

const footerLinks = [
  { href: "/", label: "Home" },
  { href: "/quiz/new", label: "Practice Quiz" },
  { href: "/admin", label: "Admin" },
  { href: "/faq", label: "FAQ" },
];

export function Footer() {
  const pathname = usePathname();

  // No footer on login, signup, forgot/reset/verify password/email, the quiz builder and the test player
  if (/^\/(login|signup|forgot-password|reset-password|verify-email)$|^\/quiz\/[^/]+$/.test(pathname)) return null;
  return (
    <footer className="border-t border-[#E1E5DF] bg-white pb-20 dark:border-slate-800 dark:bg-slate-950 sm:pb-0">
      <div className="mx-auto max-w-full px-6 py-12 sm:px-8 lg:px-12">
        {/* Main Footer */}
        <div className="flex flex-col justify-between gap-10 md:flex-row md:items-start">
          {/* Brand */}
          <div className="max-w-sm">
            <Link href="/" aria-label="KP Nexora home" className="inline-flex items-center">
              <BrandLogo size="md" tone="dark" />
            </Link>

            <p className="mt-4 text-sm leading-7 text-[#5C6B64] dark:text-slate-400">
              Make learning smarter with interactive quizzes. Test your
              knowledge, practice regularly, and track your learning journey.
            </p>
          </div>

          {/* Navigation */}
          <div>
            <h3 className="mb-5 text-sm font-semibold uppercase tracking-wider text-[#1A2320] dark:text-white">
              Quick Links
            </h3>

            <ul className="space-y-3">
              {footerLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="group inline-flex items-center gap-1 text-sm text-[#5C6B64] transition-colors hover:text-[#1A2320] dark:text-slate-400 dark:hover:text-white"
                  >
                    {link.label}
                    <ArrowUpRight className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Get Started */}
          <div>
            <h3 className="mb-5 text-sm font-semibold uppercase tracking-wider text-[#1A2320] dark:text-white">
              Get Started
            </h3>

            <p className="mb-4 max-w-xs text-sm leading-6 text-[#5C6B64] dark:text-slate-400">
              Ready to challenge yourself? Start your next quiz today.
            </p>

            <Link
              href="/quiz/new"
              className="inline-flex items-center gap-2 rounded-full bg-[#2F3E46] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              Take a Quiz
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-stone-200 pt-6 dark:border-slate-800 sm:flex-row">
          <p className="text-xs text-stone-500 dark:text-slate-400">
            © {new Date().getFullYear()} KP Nexora. All rights reserved.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-5">
            <Link
              href="/privacy-policy"
              className="text-xs text-stone-500 transition-colors hover:text-black dark:text-slate-400 dark:hover:text-white"
            >
              Privacy Policy
            </Link>

            <Link
              href="/terms"
              className="text-xs text-stone-500 transition-colors hover:text-black dark:text-slate-400 dark:hover:text-white"
            >
              Terms &amp; Conditions
            </Link>

            <Link
              href="/cookie-policy"
              className="text-xs text-stone-500 transition-colors hover:text-black dark:text-slate-400 dark:hover:text-white"
            >
              Cookie Policy
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
