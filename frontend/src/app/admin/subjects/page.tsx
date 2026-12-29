"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, Loader2, Search, UploadCloud } from "lucide-react";
import { apiClient } from "@/lib/api";
import { normalizeSubjects, type SubjectEntry } from "@/lib/subjects";

export default function SubjectsPage() {
  const [subjects, setSubjects] = useState<SubjectEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [openName, setOpenName] = useState<string | null>(null);

  useEffect(() => {
    apiClient
      .getSubjects()
      .then((raw) => setSubjects(normalizeSubjects(raw)))
      .catch((e) => setError(e.message || "Failed to load subjects."))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [...subjects].reverse(); // newest first
    return q
      ? list.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.displayName.toLowerCase().includes(q)
        )
      : list;
  }, [subjects, query]);

  return (
    <div className="mx-auto max-w-[1400px]">
      {/* Theme 08 Mobile View */}
      <div className="space-y-3 md:hidden">
        <div
          className="anim-enter flex items-center justify-between gap-2 rounded-[22px] p-4"
          style={{
            backgroundColor: "var(--s8-surface)",
            border: "1px solid var(--s8-border)",
          }}
        >
          <div className="min-w-0">
            <h1 className="text-sm font-bold" style={{ color: "var(--s8-text)" }}>
              Subjects &amp; Topics
            </h1>
            <p className="text-xs" style={{ color: "var(--s8-muted)" }}>
              Synced directly to Quiz Builder · {subjects.length} total
            </p>
          </div>
          <Link
            href="/admin/upload-pdf"
            className="tap-btn inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold"
            style={{
              backgroundColor: "var(--s8-primary)",
              color: "var(--s8-primary-fg)",
            }}
          >
            <UploadCloud className="h-3.5 w-3.5" />
            + New
          </Link>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: "var(--s8-muted)" }}
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search subjects"
            className="w-full rounded-xl py-2.5 pl-9 pr-3 text-sm focus:outline-none"
            style={{
              backgroundColor: "var(--s8-surface)",
              border: "1px solid var(--s8-border)",
              color: "var(--s8-text)",
            }}
          />
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
            {error}
          </div>
        )}

        {loading && (
          <div className="space-y-2.5">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-2xl"
                style={{ backgroundColor: "var(--s8-elevated)" }}
              />
            ))}
          </div>
        )}

        {!loading && !error && filtered.length === 0 && (
          <p className="py-10 text-center text-xs" style={{ color: "var(--s8-muted)" }}>
            No subjects found.
          </p>
        )}

        <div className="space-y-2.5">
          {filtered.map((s) => {
            const open = openName === s.name;
            return (
              <div
                key={s.name}
                className="overflow-hidden rounded-2xl"
                style={{
                  backgroundColor: "var(--s8-surface)",
                  border: "1px solid var(--s8-border)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setOpenName(open ? null : s.name)}
                  aria-expanded={open}
                  className="flex w-full items-center justify-between gap-2 p-4 text-left"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-extrabold" style={{ color: "var(--s8-text)" }}>
                      {s.displayName}
                    </p>
                    <p className="mt-0.5 text-[11px]" style={{ color: "var(--s8-muted)" }}>
                      Tap to inspect syllabus topics
                    </p>
                  </div>
                  <span className="flex shrink-0 items-center gap-2">
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[10px] font-bold"
                      style={{
                        backgroundColor: "var(--s8-sage-soft)",
                        color: "var(--s8-sage)",
                      }}
                    >
                      {s.topics.length} {s.topics.length === 1 ? "Topic" : "Topics"}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`}
                      style={{ color: "var(--s8-muted)" }}
                    />
                  </span>
                </button>

                {!open && s.details.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 px-4 pb-3.5">
                    {s.details.slice(0, 4).map((d) => (
                      <span
                        key={d.id + d.name}
                        className="rounded-lg px-2 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: "var(--s8-elevated)",
                          color: "var(--s8-muted)",
                        }}
                      >
                        {d.displayName}
                      </span>
                    ))}
                    {s.details.length > 4 && (
                      <span
                        className="rounded-lg px-2 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: "var(--s8-sage-soft)",
                          color: "var(--s8-sage)",
                        }}
                      >
                        +{s.details.length - 4} more
                      </span>
                    )}
                  </div>
                )}

                {open && (
                  <div
                    className="space-y-2 p-3.5"
                    style={{
                      borderTop: "1px solid var(--s8-border)",
                      backgroundColor: "var(--s8-elevated)",
                    }}
                  >
                    {s.details.length === 0 ? (
                      <p className="text-xs" style={{ color: "var(--s8-muted)" }}>
                        No topics found.
                      </p>
                    ) : (
                      s.details.map((d) => (
                        <div
                          key={d.id + d.name}
                          className="rounded-xl p-3"
                          style={{
                            backgroundColor: "var(--s8-surface)",
                            border: "1px solid var(--s8-border)",
                          }}
                        >
                          <p className="text-xs font-bold" style={{ color: "var(--s8-text)" }}>
                            {d.displayName}
                          </p>
                          {d.displaySummary && (
                            <p className="mt-1 text-[11px] leading-relaxed" style={{ color: "var(--s8-muted)" }}>
                              {d.displaySummary}
                            </p>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Desktop View */}
      <div className="hidden md:block">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-[#1A2320] dark:text-white">Subjects</h1>
          <p className="mt-1 text-[#5C6B64] dark:text-stone-400">{subjects.length} subjects uploaded</p>
        </div>
        <div className="flex w-full flex-wrap gap-3 sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C6B64]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search subjects"
              className="w-full rounded-xl border border-[#E1E5DF] bg-white py-2.5 pl-9 pr-3 text-base text-[#1A2320] focus:border-[#2F3E46] focus:outline-none dark:border-white/15 dark:bg-[#24211F] dark:text-white sm:text-sm"
            />
          </div>
          <Link
            href="/admin/upload-pdf"
            className="inline-flex items-center gap-2 rounded-full bg-[#2F3E46] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#1F2A28] dark:bg-amber-500 dark:text-slate-950"
          >
            <UploadCloud className="h-4 w-4" />
            Upload
          </Link>
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-6 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading && (
        <div className="mt-6 space-y-3" aria-busy="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-3xl bg-[#E1E5DF]/75 dark:bg-white/10" />
          ))}
        </div>
      )}

      {!loading && !error && filtered.length === 0 && (
        <p className="mt-12 text-center text-neutral-500">No subjects found.</p>
      )}

      <div className="mt-6 space-y-3">
        {filtered.map((s) => {
          const open = openName === s.name;
          return (
            <div
              key={s.name}
              className="overflow-hidden rounded-3xl border border-[#E1E5DF] bg-white dark:border-white/15 dark:bg-[#24211F]"
              style={{ boxShadow: "var(--card-shadow)" }}
            >
              <button
                onClick={() => setOpenName(open ? null : s.name)}
                aria-expanded={open}
                className="flex w-full items-center justify-between gap-3 px-6 py-4 text-left transition hover:bg-[#EDF1EE]/60 dark:hover:bg-white/5"
              >
                <span className="truncate text-base font-bold text-[#1A2320] dark:text-white">{s.displayName}</span>
                <span className="flex shrink-0 items-center gap-3">
                  <span className="rounded-full bg-[#52796F]/15 px-3 py-1 text-xs font-semibold text-[#2F3E46] dark:bg-emerald-500/15 dark:text-emerald-300">
                    {s.topics.length} {s.topics.length === 1 ? "topic" : "topics"}
                  </span>
                  <ChevronDown className={`h-4 w-4 text-[#5C6B64] transition ${open ? "rotate-180" : ""}`} />
                </span>
              </button>

              {open && (
                <div className="border-t border-[#E1E5DF] bg-[#F7F8F6] px-6 py-4 dark:border-white/10 dark:bg-[#1C1917]">
                  {s.details.length === 0 && (
                    <p className="text-sm text-[#5C6B64] dark:text-stone-400">No topics found.</p>
                  )}
                  <ul className="grid gap-3 md:grid-cols-2">
                    {s.details.map((d) => (
                      <li key={d.id + d.name} className="rounded-2xl border border-[#E1E5DF] bg-white p-4 dark:border-white/10 dark:bg-[#24211F]">
                        <p className="text-sm font-bold text-[#1A2320] dark:text-white">{d.displayName}</p>
                        {d.displaySummary && (
                          <p className="mt-1 text-xs leading-relaxed text-[#5C6B64] dark:text-stone-400">{d.displaySummary}</p>
                        )}
                        {d.subtopics.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {d.subtopics.map((sub, i) => (
                              <span
                                key={i}
                                className="rounded-full border border-[#E1E5DF] bg-[#EDF1EE] px-2.5 py-0.5 text-[11px] font-medium text-[#2F3E46] dark:border-white/10 dark:bg-white/10 dark:text-stone-200"
                              >
                                {sub}
                              </span>
                            ))}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          );
        })}
      </div>
      </div>
    </div>
  );
}