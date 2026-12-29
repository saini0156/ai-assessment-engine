"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Crown,
  Gift,
  Library,
  ListChecks,
  MessageSquare,
  UploadCloud,
  Users,
  Server,
  Layers,
  type LucideIcon,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession } from "@/lib/session";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";
import type { SyllabusStorageStats } from "@/types";

function StatCard({
  icon: Icon,
  value,
  label,
  tint,
}: {
  icon: LucideIcon;
  value: string | number;
  label: string;
  tint: string;
}) {
  return (
    <div
      className="flex items-center gap-4 rounded-3xl border border-[#E1E5DF] bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
      style={{ boxShadow: "var(--card-shadow)" }}
    >
      <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${tint}`}>
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="text-2xl font-extrabold leading-tight tabular-nums text-[#1A2320] dark:text-white">{value}</p>
        <p className="truncate text-sm text-[#5C6B64] dark:text-slate-400">{label}</p>
      </div>
    </div>
  );
}

function HealthRow({
  icon: Icon,
  label,
  value,
  tint,
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
  tint: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <span className="flex items-center gap-3 text-[15px] text-neutral-700">
        <Icon className={`h-4 w-4 ${tint}`} />
        {label}
      </span>
      <span className="truncate text-base font-bold text-neutral-900">{value}</span>
    </div>
  );
}

export default function AdminDashboard() {
  const [name, setName] = useState("Admin");
  const [subjects, setSubjects] = useState<SubjectEntry[]>([]);
  const [userCount, setUserCount] = useState<number | null>(null);
  const [storageStats, setStorageStats] = useState<SyllabusStorageStats | null>(null);
  const [feedbackCount, setFeedbackCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);

  useEffect(() => {
    const n = getSession()?.user?.name;
    if (n) setName(n);

    apiClient
      .getSubjects()
      .then((raw) => setSubjects(normalizeSubjects(raw)))
      .catch(() => {})
      .finally(() => setLoading(false));

    apiClient
      .getAdminUsers()
      .then((users) => setUserCount(users.length))
      .catch(() => {});

    apiClient
      .getSyllabusStorageStats()
      .then((st) => setStorageStats(st))
      .catch(() => {});

    apiClient
      .getAdminFeedback()
      .then((fb) => setFeedbackCount(Array.isArray(fb) ? fb.length : 0))
      .catch(() => {});

    apiClient
      .checkHealth()
      .then(() => setBackendOnline(true))
      .catch(() => setBackendOnline(false));
  }, []);

  const totalTopics = useMemo(
    () => subjects.reduce((sum, s) => sum + s.topics.length, 0),
    [subjects]
  );
  // Server list is oldest-first, so reverse for newest-first
  const recent = useMemo(() => [...subjects].reverse().slice(0, 4), [subjects]);
  const avg = subjects.length ? Math.round(totalTopics / subjects.length) : 0;
  const show = (n: number) => (loading ? "…" : n);

  const storageLabel = storageStats
    ? `${storageStats.total_documents} docs`
    : loading
      ? "…"
      : "Ready";

  return (
    <div className="mx-auto max-w-[1400px]">
      {/* Mobile Theme 08 Overview */}
      <div className="space-y-4 md:hidden">
        {/* Curved Theme 08 Admin Hero + Overlapping 3-Col Summary Strip */}
        <div className="-mx-4 -mt-4">
          <div
            className="rounded-b-[28px] px-5 pb-11 pt-4 text-white"
            style={{ background: "var(--hdr-grad)" }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs opacity-80">KP Nexora Admin</div>
                <div className="truncate text-sm font-extrabold">{name}</div>
              </div>
              <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold">
                {feedbackCount !== null ? `${feedbackCount} Reports` : "Rate-Limit Exempt"}
              </span>
            </div>
            <div className="mt-3 text-center">
              <div className="text-xs opacity-80">Platform Accounts &amp; Storage</div>
              <div className="text-2xl font-extrabold tabular-nums">
                {userCount ?? "—"}{" "}
                <span className="text-sm font-semibold opacity-85">
                  Learners • {storageLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="-mt-7 px-4">
            <div
              className="grid grid-cols-3 gap-2 rounded-2xl p-3 text-center text-xs"
              style={{
                backgroundColor: "var(--surface)",
                border: "1px solid var(--border)",
                boxShadow: "var(--card-shadow)",
              }}
            >
              <div>
                <div style={{ color: "var(--muted)" }}>Subjects</div>
                <div className="text-base font-extrabold tabular-nums">{show(subjects.length)}</div>
              </div>
              <div>
                <div style={{ color: "var(--muted)" }}>Official PDFs</div>
                <div className="text-base font-extrabold tabular-nums">
                  {storageStats?.total_documents ?? 0}
                </div>
              </div>
              <div>
                <div style={{ color: "var(--muted)" }}>API Health</div>
                <div
                  className="text-base font-extrabold"
                  style={{ color: backendOnline === false ? "var(--warn)" : "var(--ok)" }}
                >
                  {backendOnline === false ? "Check" : "Healthy"}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 4-Col Quick Management Icon Grid */}
        <div
          className="grid grid-cols-4 gap-2 rounded-3xl p-4"
          style={{
            backgroundColor: "var(--surface)",
            border: "1px solid var(--border)",
            boxShadow: "var(--card-shadow)",
          }}
        >
          {[
            {
              href: "/admin/upload-pdf",
              lbl: "Upload PDF",
              cls: "bg-[#EDF1EE] text-[#2F3E46] dark:bg-[#1C1917] dark:text-[#4ADE80]",
              icon: UploadCloud,
            },
            {
              href: "/admin/plans",
              lbl: "Pricing",
              cls: "bg-[#16A34A]/12 text-[#16A34A] dark:bg-[#4ADE80]/15 dark:text-[#4ADE80]",
              icon: Crown,
            },
            {
              href: "/admin/subjects",
              lbl: "Subjects",
              cls: "bg-[#52796F]/15 text-[#52796F] dark:bg-[#1C1917] dark:text-white",
              icon: Library,
            },
            {
              href: "/admin/users",
              lbl: "Users",
              cls: "bg-[#D97706]/12 text-[#D97706] dark:bg-[#FBBF24]/15 dark:text-[#FBBF24]",
              icon: Users,
            },
          ].map((tile) => {
            const Icon = tile.icon;
            return (
              <Link
                key={tile.href}
                href={tile.href}
                className="tap-btn flex flex-col items-center gap-1.5"
              >
                <span
                  className={`flex h-12 w-12 items-center justify-center rounded-2xl ring-1 ring-black/5 dark:ring-white/10 ${tile.cls}`}
                >
                  <Icon className="h-5 w-5" strokeWidth={2} />
                </span>
                <span className="text-center text-[11px] font-medium" style={{ color: "var(--muted)" }}>
                  {tile.lbl}
                </span>
              </Link>
            );
          })}
        </div>

        {/* 2x2 KPI Grid */}
        <div className="anim-enter d-1 grid grid-cols-2 gap-2.5">
          {[
            { icon: Library, val: show(subjects.length), lbl: "Subjects" },
            { icon: ListChecks, val: show(totalTopics), lbl: "Topics" },
            { icon: Users, val: userCount ?? "—", lbl: "Learners" },
            { icon: Server, val: storageLabel, lbl: "PDF Bucket" },
          ].map((k) => (
            <div
              key={k.lbl}
              className="flex items-center gap-3 rounded-[20px] p-3.5"
              style={{
                backgroundColor: "var(--s8-surface)",
                border: "1px solid var(--s8-border)",
              }}
            >
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: "var(--s8-sage-soft)",
                  color: "var(--s8-sage)",
                  border: "1px solid var(--s8-sage-border)",
                }}
              >
                <k.icon className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0">
                <div className="text-base font-extrabold leading-tight tabular-nums">
                  {k.val}
                </div>
                <div className="truncate text-xs" style={{ color: "var(--s8-muted)" }}>
                  {k.lbl}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Quick Management 2x2 Action Cards */}
        <div className="space-y-2">
          <div
            className="px-0.5 text-xs font-bold uppercase tracking-wider"
            style={{ color: "var(--s8-muted)" }}
          >
            Quick Management
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {[
              {
                href: "/admin/upload-pdf",
                title: "PDF Manager",
                sub: `${storageStats?.total_documents ?? 0} files · 10 MB max`,
              },
              {
                href: "/admin/subjects",
                title: "Subjects",
                sub: `${show(subjects.length)} active subjects`,
              },
              {
                href: "/admin/users",
                title: "Users & Roles",
                sub: `${userCount ?? "—"} accounts`,
              },
              {
                href: "/admin/plans",
                title: "Plans & Payments",
                sub: "Edit prices & view orders",
              },
              {
                href: "/admin/referrals",
                title: "Refer & Earn",
                sub: "Payouts, reviews & rules",
              },
              {
                href: "/admin/feedback",
                title: "Feedback",
                sub: `${feedbackCount ?? 0} total reports`,
              },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="tap-btn space-y-1 rounded-[20px] p-3.5 text-left"
                style={{
                  backgroundColor: "var(--s8-surface)",
                  border: "1px solid var(--s8-border)",
                }}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <span>{item.title}</span>
                  <span style={{ color: "var(--s8-sage)" }}>→</span>
                </div>
                <div className="truncate text-xs" style={{ color: "var(--s8-muted)" }}>
                  {item.sub}
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* System & Storage Health */}
        <div
          className="space-y-3 rounded-[22px] p-4"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
          }}
        >
          <div className="flex items-center justify-between">
            <h2
              className="text-xs font-bold uppercase tracking-wider"
              style={{ color: "var(--s8-muted)" }}
            >
              System &amp; Storage
            </h2>
            <span
              className="rounded-full px-2.5 py-0.5 text-xs font-bold"
              style={{
                backgroundColor:
                  backendOnline === false
                    ? "var(--s8-danger-soft)"
                    : "var(--s8-ok-soft)",
                color:
                  backendOnline === false ? "var(--s8-danger)" : "var(--s8-ok)",
              }}
            >
              {backendOnline === false ? "Offline" : "Healthy"}
            </span>
          </div>
          <div className="space-y-2 text-xs">
            <div
              className="flex justify-between py-1"
              style={{ borderBottom: "1px solid var(--s8-border)" }}
            >
              <span style={{ color: "var(--s8-muted)" }}>Supabase Bucket</span>
              <span className="font-bold">
                markmind-pdfs ({storageStats ? `${Math.round(storageStats.total_text_kb)} KB` : "Live"})
              </span>
            </div>
            <div
              className="flex justify-between py-1"
              style={{ borderBottom: "1px solid var(--s8-border)" }}
            >
              <span style={{ color: "var(--s8-muted)" }}>Upload Protection</span>
              <span className="font-bold">10 MB / 150 Pages Max</span>
            </div>
            <div
              className="flex justify-between py-1"
              style={{ borderBottom: "1px solid var(--s8-border)" }}
            >
              <span style={{ color: "var(--s8-muted)" }}>Duplicate Guard</span>
              <span className="font-bold" style={{ color: "var(--s8-sage)" }}>
                SHA-256 Active
              </span>
            </div>
            <div className="flex justify-between pt-1">
              <span style={{ color: "var(--s8-muted)" }}>Latest Subject</span>
              <span className="max-w-[170px] truncate font-bold" style={{ color: "var(--s8-sage)" }}>
                {recent[0]?.displayName ?? "—"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Desktop Admin Overview */}
      <div className="hidden md:block">
      <h1 className="text-3xl font-extrabold tracking-tight text-[#1A2320] dark:text-white">
        Welcome, {name}
      </h1>
      <p className="mt-1 text-[#5C6B64] dark:text-slate-400">Here&apos;s an overview of the platform.</p>

      {/* Stat cards */}
      <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={Library} value={show(subjects.length)} label="Total Subjects" tint="bg-[#EDF1EE] text-[#2F3E46] dark:bg-indigo-500/20 dark:text-indigo-300" />
        <StatCard icon={ListChecks} value={show(totalTopics)} label="Total Topics" tint="bg-[#52796F]/15 text-[#52796F] dark:bg-emerald-500/20 dark:text-emerald-300" />
        <StatCard icon={Layers} value={show(avg)} label="Avg Topics / Subject" tint="bg-amber-50 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300" />
        <StatCard icon={Users} value={userCount ?? "—"} label="Total Users" tint="bg-sky-50 text-sky-600 dark:bg-sky-500/20 dark:text-sky-300" />
      </div>

      {/* Quick Actions (makes all Admin tools one-tap on mobile & desktop) */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { href: "/admin/users", label: "Manage Users", icon: Users, sub: "Roles, passwords & activity" },
          { href: "/admin/plans", label: "Plans & Payments", icon: Crown, sub: "Edit pricing & paid students" },
          { href: "/admin/referrals", label: "Refer & Earn", icon: Gift, sub: "Payouts, reviews & settings" },
          { href: "/admin/upload-pdf", label: "Upload PDF", icon: UploadCloud, sub: "Syllabi & PDF Manager" },
          { href: "/admin/subjects", label: "Browse Subjects", icon: Library, sub: "Topics & summaries" },
          { href: "/admin/feedback", label: "View Feedback", icon: MessageSquare, sub: "Student reports" },
        ].map((q) => {
          const QIcon = q.icon;
          return (
            <Link
              key={q.href}
              href={q.href}
              className="flex items-center gap-3 rounded-2xl border border-[#E1E5DF] bg-white p-4 transition hover:border-[#52796F] hover:bg-[#EDF1EE]/60 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-600 dark:hover:bg-slate-800"
              style={{ boxShadow: "var(--card-shadow)" }}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDF1EE] text-[#2F3E46] dark:bg-slate-800 dark:text-white">
                <QIcon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[#1A2320] dark:text-white">{q.label}</p>
                <p className="truncate text-xs text-[#5C6B64] dark:text-slate-400">{q.sub}</p>
              </div>
            </Link>
          );
        })}
      </div>

      {/* Two panels */}
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section
          className="rounded-3xl border border-[#E1E5DF] bg-white p-6 dark:border-white/15 dark:bg-[#24211F]"
          style={{ boxShadow: "var(--card-shadow)" }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-extrabold text-[#1A2320] dark:text-white">Recent Subjects</h2>
            <Link
              href="/admin/subjects"
              className="inline-flex items-center gap-1 text-sm font-semibold text-[#52796F] hover:text-[#1A2320] dark:text-emerald-400"
            >
              View all <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {loading ? (
            <div className="mt-4 space-y-3" aria-busy="true">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-11 animate-pulse rounded-xl bg-[#E1E5DF]/75 dark:bg-white/10" />
              ))}
            </div>
          ) : recent.length === 0 ? (
            <p className="mt-6 text-sm text-[#5C6B64] dark:text-stone-400">No subjects uploaded yet.</p>
          ) : null}

          <ul className="mt-4 divide-y divide-[#E1E5DF] dark:divide-white/10">
            {recent.map((s) => (
              <li key={s.name} className="flex items-center justify-between gap-3 py-3.5">
                <span className="truncate text-[15px] text-[#1A2320] dark:text-white">{s.name}</span>
                <span className="shrink-0 rounded-full bg-[#52796F]/15 px-3 py-1 text-xs font-semibold text-[#2F3E46] dark:bg-emerald-500/15 dark:text-emerald-300">
                  {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section
          className="rounded-3xl border border-[#E1E5DF] bg-white p-6 dark:border-white/15 dark:bg-[#24211F]"
          style={{ boxShadow: "var(--card-shadow)" }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-extrabold text-[#1A2320] dark:text-white">Platform Health</h2>
            <span className="text-xs text-[#5C6B64] dark:text-stone-400">Live overview</span>
          </div>
          <div className="mt-3 divide-y divide-[#E1E5DF] dark:divide-white/10">
            <HealthRow
              icon={Server}
              label="Backend server"
              value={backendOnline === null ? "…" : backendOnline ? "Online" : "Offline"}
              tint={backendOnline === false ? "text-red-500" : "text-emerald-500"}
            />
            <HealthRow icon={Library} label="Subjects" value={show(subjects.length)} tint="text-indigo-500" />
            <HealthRow icon={ListChecks} label="Topics" value={show(totalTopics)} tint="text-emerald-500" />
            <HealthRow icon={Layers} label="Latest subject" value={recent[0]?.name ?? "—"} tint="text-amber-500" />
          </div>
        </section>
      </div>
      </div>
    </div>
  );
}