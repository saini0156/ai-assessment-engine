"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  FileText,
  Loader2,
  ShieldAlert,
  UploadCloud,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { getSession, saveSession } from "@/lib/session";
import {
  EmbeddedTopBanner,
  MobileBottomNav,
} from "@/components/mobile/MobileShell";
import type { SyllabusUploadResponse } from "@/types";

const ACCEPTED = [".pdf", ".txt"];
const isAccepted = (f: File) =>
  ACCEPTED.some((ext) => f.name.toLowerCase().endsWith(ext));

export function MobileTeacherUploadView() {
  const [checking, setChecking] = useState(true);
  const [allowed, setAllowed] = useState(false);

  const [subject, setSubject] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SyllabusUploadResponse | null>(null);

  useEffect(() => {
    const session = getSession();
    if (!session?.access_token) {
      setChecking(false);
      return;
    }

    let cancelled = false;
    apiClient
      .getMe()
      .then((me) => {
        if (cancelled) return;
        saveSession({ ...session, user: me });
        setAllowed(me.role === "admin");
      })
      .catch(() => {
        if (!cancelled) setAllowed(false);
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !file) return;

    setUploading(true);
    setError(null);
    setResult(null);

    try {
      const res = await apiClient.uploadSyllabus(subject.trim(), file);
      setResult(res);
    } catch (err: any) {
      setError(err?.message || "Failed to upload syllabus");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      <EmbeddedTopBanner
        imageSrc="/images/banner.webp"
        imageAlt="Syllabus upload studio"
        backHref="/"
        badge="Syllabus studio"
        title="Upload course syllabus"
        subtitle="Extract chapters & subtopics into your quiz bank"
        heightClass="h-36"
      />

      <div className="relative z-10 -mt-4 flex-1 space-y-3.5 px-4 pb-6">

        {checking ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-500">
            <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
            <p className="mt-2 text-xs">Verifying teacher access...</p>
          </div>
        ) : !allowed ? (
          <div className="rounded-2xl border border-slate-900/[0.08] bg-white p-6 text-center">
            <ShieldAlert className="mx-auto h-8 w-8 text-amber-500" strokeWidth={1.6} />
            <h2 className="mt-3 text-base font-semibold text-slate-900">
              Admin access required
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Sign in with an admin account to upload syllabus PDFs and extract
              topic trees.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <Link
                href="/login?redirect=/admin/upload-pdf"
                className="flex h-11 items-center justify-center rounded-xl bg-orange-500 text-xs font-semibold text-white"
              >
                Log in as teacher
              </Link>
              <Link
                href="/"
                className="py-2 text-xs font-medium text-slate-500"
              >
                Back to Home
              </Link>
            </div>
          </div>
        ) : (
          <>
            <form
              onSubmit={handleUpload}
              className="space-y-3.5 rounded-2xl border border-white/80 bg-white/85 p-4 shadow-[0_8px_28px_rgba(15,23,42,0.06)] backdrop-blur-xl"
            >
              <div>
                <label
                  htmlFor="m-upload-subject"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Subject name
                </label>
                <input
                  id="m-upload-subject"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Computer Science"
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:bg-white focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-[#f7f8fa] p-6 text-center transition-colors hover:border-orange-500">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-orange-500 shadow-sm">
                  <UploadCloud className="h-5 w-5" strokeWidth={1.6} />
                </span>
                <p className="mt-2.5 text-sm font-semibold text-slate-900">
                  {file ? file.name : "Select syllabus PDF or TXT"}
                </p>
                <p className="mt-1 text-[11px] tabular-nums text-slate-500">
                  {file
                    ? `${Math.max(1, Math.round(file.size / 1024))} KB`
                    : "Supports .pdf and .txt files"}
                </p>
                <input
                  type="file"
                  accept=".pdf,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    if (picked && isAccepted(picked)) {
                      setFile(picked);
                      setError(null);
                    } else if (picked) {
                      setError("Only .pdf and .txt files are supported.");
                    }
                  }}
                />
              </label>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={uploading || !subject.trim() || !file}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-orange-500 text-sm font-semibold text-white transition-colors hover:bg-orange-600 disabled:opacity-50"
              >
                {uploading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Extracting topics...
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-4 w-4" strokeWidth={1.6} />
                    Upload &amp; extract topics
                  </>
                )}
              </button>
            </form>

            {result && (
              <section className="space-y-3 rounded-2xl border border-slate-900/[0.08] bg-white p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-orange-500" strokeWidth={1.6} />
                    <h2 className="text-sm font-semibold text-slate-900">
                      {result.subject} · Topic tree
                    </h2>
                  </div>
                  <span className="text-[11px] font-semibold tabular-nums text-emerald-700">
                    {result.extracted_topics.length} topics
                  </span>
                </div>

                <ul className="space-y-2.5">
                  {result.extracted_topics.map((t) => (
                    <li
                      key={t.topic_id}
                      className="rounded-xl border border-slate-900/[0.06] bg-[#f7f8fa] p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                          <CheckCircle2
                            className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                            strokeWidth={1.6}
                          />
                          {t.topic_name}
                        </p>
                        <Link
                          href={`/quiz/new?subject=${encodeURIComponent(result.subject)}&topic=${encodeURIComponent(t.topic_name)}`}
                          className="shrink-0 rounded-lg bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-orange-500"
                        >
                          Quiz
                        </Link>
                      </div>
                      {t.summary && (
                        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                          {t.summary}
                        </p>
                      )}
                      {t.subtopics.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {t.subtopics.map((sub) => (
                            <span
                              key={sub}
                              className="rounded-lg border border-slate-900/[0.06] bg-white px-2 py-0.5 text-[10px] text-slate-600"
                            >
                              {sub}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>

      <MobileBottomNav />
    </div>
  );
}
