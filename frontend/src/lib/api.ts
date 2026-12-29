import {
  SyllabusUploadResponse,
  SyllabusDocument,
  SyllabusStorageStats,
  UploadQuotaResponse,
  QuizGenerateRequest,
  QuizGenerateResponse,
  QuizSubmitRequest,
  QuizSubmitResponse,
  TutorExplainRequest,
  TutorExplainResponse,
  TutorLanguagesResponse,
  TutorTranslateRequest,
  TutorTranslateResponse,
  LoginRequest,
  SignupRequest,
  AuthResponse,
  AuthUser,
  ProfileUpdateRequest,
  ChangePasswordRequest,
  EmailChangeRequest,
  AdminUserListItem,
  AdminUserUpdateRequest,
  AdminUserHistoryItem,
  LeaderboardPeriod,
  LeaderboardResponse,
  TopicLeaderboardResponse,
  QuizConfigResponse,
  QuizInsightsResponse,
  FixMistakesRequest,
  PodcastGenerateRequest,
  PodcastEpisodeResponse,
  PodcastEpisodeListItem,
  PodcastLibraryResponse,
  SubscriptionPlan,
  MySubscriptionResponse,
  SubscriptionCheckoutResponse,
  SubscriptionVerifyRequest,
  AdminGrantSubscriptionRequest,
  AdminPlanUpdateRequest,
  AdminPaymentItem,
  ReferralValidateResponse,
  ReferralApplyResponse,
  ReferralCheckoutPreviewResponse,
  ReferralDashboardResponse,
  WalletResponse,
  WalletPayoutRequestItem,
  WalletPayoutCreateRequest,
  AdminReferralsOverviewResponse,
  AdminReferralSettings,
  AdminPayoutItem,
  AdminPayoutUpdateRequest,
  SubscriptionCheckoutRequest,
} from "../types";

import { getSession } from "./session";

// ---------------------------------------------------------------
// API configuration
// ---------------------------------------------------------------

const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1"
).replace(/\/+$/, "");

const HEALTH_URL = `${API_BASE.replace(/\/api\/v1$/, "")}/health`;

function shouldUseLocalProxy(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  const isLocalHost = host === "localhost" || host === "127.0.0.1";
  const isRemoteApi =
    !API_BASE.startsWith("http://localhost") &&
    !API_BASE.startsWith("http://127.0.0.1") &&
    !API_BASE.startsWith("/");
  return isLocalHost && isRemoteApi;
}

function getEffectiveApiBase(): string {
  return shouldUseLocalProxy() ? "/api/backend" : API_BASE;
}

function getEffectiveHealthUrl(): string {
  return shouldUseLocalProxy() ? "/api/backend/health" : HEALTH_URL;
}

// Set NEXT_PUBLIC_USE_MOCK_LEADERBOARD=true in .env.local to use sample data
// until the backend leaderboard endpoints are live.
const USE_MOCK_LEADERBOARD =
  process.env.NEXT_PUBLIC_USE_MOCK_LEADERBOARD === "true";

// ---------------------------------------------------------------
// Auth configuration
// ---------------------------------------------------------------

const AUTH = {
  login: "/auth/login",
  signup: "/auth/signup",
  google: "/auth/google",
  me: "/auth/me",
  loginAsForm: false,
};

// ---------------------------------------------------------------
// Types local to this file
// ---------------------------------------------------------------

export interface AdminFeedbackItem {
  id?: string;
  feedback_id?: string;
  quiz_session_id?: string;
  question_id?: string;
  user_id?: string;
  review_text?: string;
  created_at?: string;
  [key: string]: unknown;
}

/** Error thrown for any non-2xx API response; carries the HTTP status. */
export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// ---------------------------------------------------------------
// Unauthorized (401) handling
//
// Register a handler once (e.g. in your AuthProvider) to clear the
// session and redirect to /login when the token expires:
//
//   setUnauthorizedHandler(() => { clearSession(); router.push("/login"); });
// ---------------------------------------------------------------

let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

// ---------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------

async function parseError(res: Response, fallback: string): Promise<string> {
  const err = await res.json().catch(() => ({}));

  if (typeof err.detail === "string") {
    return err.detail;
  }

  if (Array.isArray(err.detail)) {
    const message = err.detail
      .map((item: { msg?: string }) => item.msg)
      .filter(Boolean)
      .join(", ");

    return message || fallback;
  }

  return fallback;
}

// ---------------------------------------------------------------
// Authentication headers
// ---------------------------------------------------------------

function authHeaders(
  extra: Record<string, string> = {}
): Record<string, string> {
  const token = getSession()?.access_token;

  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

// ---------------------------------------------------------------
// Request helper
// ---------------------------------------------------------------

const CACHE_PREFIX = "kp_api_v2:";
const DEFAULT_STALE_WINDOW_MS = 15 * 60_000;
const inflightRequests = new Map<string, Promise<unknown>>();
const memCache = new Map<string, { data: unknown; expiresAt: number; staleUntil: number }>();

function getSessionCacheScope(): string {
  const s = getSession();
  return s?.user?.id || (s?.access_token ? s.access_token.slice(-12) : "anon");
}

function readStorageCache<T>(
  storageKey: string
): { data: T; expiresAt: number; staleUntil: number } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      data: T;
      expiresAt: number;
      staleUntil?: number;
    };
    const staleUntil = parsed?.staleUntil ?? parsed?.expiresAt ?? 0;
    if (typeof parsed?.expiresAt === "number" && staleUntil > Date.now()) {
      return { data: parsed.data, expiresAt: parsed.expiresAt, staleUntil };
    }
    window.sessionStorage.removeItem(storageKey);
  } catch {
    /* ignore storage errors */
  }
  return null;
}

function writeStorageCache<T>(
  storageKey: string,
  data: T,
  expiresAt: number,
  staleUntil: number
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      storageKey,
      JSON.stringify({ data, expiresAt, staleUntil })
    );
  } catch {
    /* ignore storage quota errors */
  }
}

export function clearApiCache(): void {
  memCache.clear();
  inflightRequests.clear();
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) keysToRemove.push(k);
    }
    keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    /* ignore storage errors */
  }
}

export function invalidateApiCache(pathPrefix: string): void {
  for (const key of Array.from(memCache.keys())) {
    if (key.includes(`:${pathPrefix}`)) memCache.delete(key);
  }
  for (const key of Array.from(inflightRequests.keys())) {
    if (key.includes(`:${pathPrefix}`)) inflightRequests.delete(key);
  }
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX) && k.includes(`:${pathPrefix}`)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    /* ignore storage errors */
  }
}

interface RequestOptions {
  method?: string;
  /** Sent as a JSON body with Content-Type: application/json */
  json?: unknown;
  /** Raw body (FormData, URLSearchParams, ...). Ignored if `json` is set. */
  body?: BodyInit;
  headers?: Record<string, string>;
  /** Attach the bearer token and run the 401 handler. Default: true */
  auth?: boolean;
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
  fallback = "Request failed"
): Promise<T> {
  const { method = "GET", json, body, headers = {}, auth = true } = options;

  const baseHeaders =
    json !== undefined
      ? { "Content-Type": "application/json", ...headers }
      : headers;

  const res = await fetch(`${getEffectiveApiBase()}${path}`, {
    method,
    headers: auth ? authHeaders(baseHeaders) : baseHeaders,
    body: json !== undefined ? JSON.stringify(json) : body,
  });

  if (!res.ok) {
    if (res.status === 401 && auth) {
      clearApiCache();
      onUnauthorized?.();
    }
    if (res.status === 429) {
      throw new ApiError("Too many requests. Please try again later.", 429);
    }
    throw new ApiError(await parseError(res, fallback), res.status);
  }

  if (res.status === 204 || res.headers.get("content-length") === "0") {
    return undefined as T;
  }

  return res.json();
}

async function cachedRequest<T>(
  path: string,
  options: RequestOptions = {},
  fallback = "Request failed",
  ttlMs = 60_000,
  scopeByUser = true
): Promise<T> {
  const scope = scopeByUser ? getSessionCacheScope() : "global";
  const cacheKey = `${scope}:${path}`;
  const storageKey = `${CACHE_PREFIX}${cacheKey}`;
  const now = Date.now();

  const revalidate = (): Promise<T> => {
    const active = inflightRequests.get(cacheKey);
    if (active) return active as Promise<T>;

    const p = request<T>(path, options, fallback)
      .then((data) => {
        const ts = Date.now();
        const expiresAt = ts + ttlMs;
        const staleUntil = expiresAt + DEFAULT_STALE_WINDOW_MS;
        memCache.set(cacheKey, { data, expiresAt, staleUntil });
        writeStorageCache(storageKey, data, expiresAt, staleUntil);
        return data;
      })
      .finally(() => {
        inflightRequests.delete(cacheKey);
      });

    inflightRequests.set(cacheKey, p);
    return p;
  };

  const mem = memCache.get(cacheKey);
  if (mem && mem.staleUntil > now) {
    if (mem.expiresAt <= now) {
      void revalidate().catch(() => {});
    }
    return mem.data as T;
  }

  const stored = readStorageCache<T>(storageKey);
  if (stored) {
    memCache.set(cacheKey, stored);
    if (stored.expiresAt <= now) {
      void revalidate().catch(() => {});
    }
    return stored.data;
  }

  return revalidate();
}

let lastWarmAt = 0;

// ---------------------------------------------------------------
// Normalize authentication response
// ---------------------------------------------------------------

function normalizeUser(
  user: any,
  fallbackUser: Partial<AuthUser> = {},
  fallbackRole?: string
): AuthUser {
  return {
    id: String(user?.id ?? fallbackUser.id ?? ""),
    name:
      user?.full_name ??
      user?.name ??
      fallbackUser.name ??
      fallbackUser.email?.split("@")[0] ??
      "",
    email: user?.email ?? fallbackUser.email ?? "",
    role: String(
      user?.role ?? fallbackRole ?? fallbackUser.role ?? "student"
    ).toLowerCase() as AuthUser["role"],
    is_active:
      typeof user?.is_active === "boolean" ? user.is_active : true,
    avatar_url: user?.avatar_url ?? null,
    phone: user?.phone ?? null,
    bio: user?.bio ?? null,
    preferred_language: user?.preferred_language ?? null,
    created_at: user?.created_at ?? null,
    updated_at: user?.updated_at ?? null,
  };
}

function normalizeAdminUser(raw: any): AdminUserListItem {
  const u = raw?.user ?? raw;
  return {
    id: String(u?.id ?? ""),
    name: u?.full_name ?? u?.name ?? "",
    email: u?.email ?? "",
    role: String(u?.role ?? "student").toLowerCase() as AdminUserListItem["role"],
    is_active: typeof u?.is_active === "boolean" ? u.is_active : true,
    avatar_url: u?.avatar_url ?? null,
    phone: u?.phone ?? null,
    bio: u?.bio ?? null,
    preferred_language: u?.preferred_language ?? null,
    created_at: String(u?.created_at ?? ""),
    updated_at: u?.updated_at ?? null,
    quizzes_taken: Number(u?.quizzes_taken ?? 0),
    avg_score:
      u?.avg_score === null || u?.avg_score === undefined
        ? null
        : Number(u.avg_score),
    last_active: u?.last_active ?? null,
  };
}

async function normalizeAuth(
  data: any,
  fallbackUser: Partial<AuthUser>
): Promise<AuthResponse> {
  const token: string = data.access_token ?? data.token;

  if (!token) {
    throw new Error("Server did not return a token");
  }

  let user: any = data.user;

  if (!user) {
    const me = await fetch(`${getEffectiveApiBase()}${AUTH.me}`, {
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => null);

    if (!me?.ok) {
      // Don't silently fall back to role "student": an admin would be downgraded.
      throw new Error("Signed in, but could not load your profile");
    }

    const raw = await me.json().catch(() => undefined);
    user = raw?.user ?? raw;
  }

  return {
    access_token: token,
    user: normalizeUser(user, fallbackUser, data.role),
  };
}

// ---------------------------------------------------------------
// Leaderboard: sample data until the backend endpoints are live.
// ---------------------------------------------------------------

const MOCK_NAMES = [
  "Aarav S.",
  "Priya M.",
  "Rohan K.",
  "Ananya R.",
  "Vikram P.",
  "Sneha D.",
  "Karan T.",
  "Isha N.",
  "Arjun B.",
  "Meera J.",
];

const shortName = (full: string) => {
  const [first, last] = full.trim().split(/\s+/);
  return last ? `${first} ${last.charAt(0)}.` : first || "You";
};

function mockPoints(period: LeaderboardPeriod): LeaderboardResponse {
  const k = period === "week" ? 1 : period === "month" ? 3 : 8;
  const session = getSession();

  return {
    period,
    total_participants: 42,
    entries: MOCK_NAMES.map((name, i) => ({
      rank: i + 1,
      user_id: `mock-${i}`,
      display_name: name,
      points: (300 - i * 24) * k,
      quizzes_taken: (12 - i) * k,
      avg_score: 92 - i * 3,
    })),
    me: session
      ? {
          rank: 12,
          user_id: session.user.id,
          display_name: shortName(session.user.name),
          points: 60 * k,
          quizzes_taken: 3 * k,
          avg_score: 61,
        }
      : null,
  };
}

function mockTopic(
  subject: string,
  topic: string,
  period: LeaderboardPeriod
): TopicLeaderboardResponse {
  const levels = [
    "Hard",
    "Hard",
    "Medium",
    "Hard",
    "Medium",
    "Easy",
    "Medium",
    "Easy",
    "Easy",
    "Medium",
  ];
  const session = getSession();

  return {
    subject,
    topic,
    period,
    total_participants: 18,
    entries: MOCK_NAMES.map((name, i) => ({
      rank: i + 1,
      user_id: `mock-${i}`,
      display_name: name,
      points: 60 - i * 5,
      score_percentage: 100 - i * 4,
      difficulty: levels[i],
      correct_count: 10 - Math.floor(i / 2),
      total_questions: 10,
      achieved_at: new Date(Date.now() - i * 86400000).toISOString(),
    })),
    me: session
      ? {
          rank: 11,
          user_id: session.user.id,
          display_name: shortName(session.user.name),
          points: 12,
          score_percentage: 60,
          difficulty: "Medium",
          correct_count: 6,
          total_questions: 10,
          achieved_at: new Date().toISOString(),
        }
      : null,
  };
}

// ---------------------------------------------------------------
// API CLIENT
// ---------------------------------------------------------------

function mapSyllabusDocument(d: any): SyllabusDocument {
  return {
    id: String(d?.id ?? d?.document_id ?? ""),
    subject: String(d?.subject ?? d?.subject_name ?? ""),
    filename: String(
      d?.filename ?? d?.file_name ?? d?.original_filename ?? d?.title ?? "Untitled PDF"
    ),
    storage_path: d?.storage_path ?? null,
    file_size_bytes:
      typeof d?.file_size_bytes === "number"
        ? d.file_size_bytes
        : typeof d?.size_bytes === "number"
          ? d.size_bytes
          : typeof d?.file_size === "number"
            ? d.file_size
            : null,
    page_count:
      typeof d?.page_count === "number"
        ? d.page_count
        : typeof d?.total_pages === "number"
          ? d.total_pages
          : null,
    chunk_count:
      typeof d?.chunk_count === "number"
        ? d.chunk_count
        : typeof d?.chunks_count === "number"
          ? d.chunks_count
          : typeof d?.total_chunks === "number"
            ? d.total_chunks
            : null,
    text_kb:
      typeof d?.text_kb === "number"
        ? d.text_kb
        : typeof d?.total_text_kb === "number"
          ? d.total_text_kb
          : null,
    created_at: d?.created_at ?? d?.uploaded_at ?? null,
    is_private: Boolean(d?.is_private ?? d?.private),
    topics: Array.isArray(d?.topics) ? d.topics.map(String) : undefined,
  };
}

export const apiClient = {
  /** Health Check */
  checkHealth: async () => {
    const res = await fetch(getEffectiveHealthUrl());

    if (!res.ok) {
      throw new Error("Backend server is unreachable");
    }

    return res.json();
  },

  clearCache: clearApiCache,
  invalidateCache: invalidateApiCache,

  /** Background-warm core endpoints on idle so tab transitions feel instant */
  warmCoreCache: () => {
    if (typeof window === "undefined") return;
    const now = Date.now();
    if (now - lastWarmAt < 45_000) return;
    lastWarmAt = now;

    const run = () => {
      const tasks: Promise<unknown>[] = [
        apiClient.getSubjects().catch(() => {}),
        apiClient.getQuizLanguages().catch(() => {}),
        apiClient.getQuizConfig().catch(() => {}),
        apiClient.getSubscriptionPlans().catch(() => {}),
      ];
      if (getSession()?.access_token) {
        tasks.push(
          apiClient.getQuizInsights().catch(() => {}),
          apiClient.getMyQuizHistory().catch(() => {}),
          apiClient.getUploadQuota().catch(() => {}),
          apiClient.getMyDocuments().catch(() => {}),
          apiClient.getPodcastLibrary().catch(() => {}),
          apiClient.getMySubscription().catch(() => {}),
          apiClient.getLeaderboard("week").catch(() => {})
        );
      }
      void Promise.allSettled(tasks);
    };

    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => void })
      .requestIdleCallback;
    if (typeof ric === "function") {
      ric(run);
    } else {
      window.setTimeout(run, 200);
    }
  },

  /** Screen 1: Upload Syllabus PDF */
  uploadSyllabus: async (
    subject: string,
    file: File
  ): Promise<SyllabusUploadResponse> => {
    const formData = new FormData();
    formData.append("subject", subject);
    formData.append("file", file);

    const res = await request<SyllabusUploadResponse>(
      "/syllabus/upload-pdf",
      { method: "POST", body: formData },
      "Failed to upload syllabus PDF"
    );
    invalidateApiCache("/syllabus/");
    return res;
  },

  /** Admin: List uploaded syllabus PDFs (optional subject filter) */
  getSyllabusDocuments: async (subject?: string): Promise<SyllabusDocument[]> => {
    const query =
      subject && subject.trim()
        ? `?subject=${encodeURIComponent(subject.trim())}`
        : "";
    const raw = await cachedRequest<any>(
      `/syllabus/documents${query}`,
      {},
      "Failed to load uploaded documents",
      30_000
    );
    const list = Array.isArray(raw) ? raw : raw?.documents ?? raw?.items ?? [];
    return (Array.isArray(list) ? list : []).map(mapSyllabusDocument);
  },

  /** Student: Check private PDF free upload quota */
  getUploadQuota: (): Promise<UploadQuotaResponse> =>
    cachedRequest<UploadQuotaResponse>(
      "/syllabus/upload-quota",
      { auth: true },
      "Failed to check upload quota",
      30_000
    ),

  /** Student: Upload private study notes PDF (optional phone if not yet saved) */
  uploadMyPdf: async (
    subject: string,
    file: File,
    phone?: string
  ): Promise<SyllabusUploadResponse> => {
    const formData = new FormData();
    formData.append("subject", subject);
    formData.append("file", file);
    if (phone && phone.trim()) {
      formData.append("phone", phone.trim());
    }

    const res = await request<SyllabusUploadResponse>(
      "/syllabus/upload-my-pdf",
      { method: "POST", body: formData },
      "Failed to upload private notes"
    );
    invalidateApiCache("/syllabus/");
    invalidateApiCache("/subscriptions/me");
    if (phone && phone.trim()) invalidateApiCache(AUTH.me);
    return res;
  },

  /** Student: List own uploaded private PDFs */
  getMyDocuments: async (): Promise<SyllabusDocument[]> => {
    const raw = await cachedRequest<any>(
      "/syllabus/my-documents",
      {},
      "Failed to load your uploaded notes",
      30_000
    );
    const list = Array.isArray(raw) ? raw : raw?.documents ?? raw?.items ?? [];
    return (Array.isArray(list) ? list : []).map(mapSyllabusDocument);
  },

  /** Admin: Get signed download URL for an uploaded syllabus PDF */
  getSyllabusDocumentDownloadUrl: async (
    documentId: string
  ): Promise<string> => {
    const raw = await request<any>(
      `/syllabus/documents/${encodeURIComponent(documentId)}/download-url`,
      {},
      "Failed to generate download link"
    );
    const url = raw?.download_url ?? raw?.signed_url ?? raw?.url;
    if (!url || typeof url !== "string") {
      throw new Error("Download link was not returned by the server.");
    }
    return url;
  },

  /** Admin: Delete a syllabus document from DB and Supabase Storage */
  deleteSyllabusDocument: async (documentId: string): Promise<void> => {
    await request<void>(
      `/syllabus/documents/${encodeURIComponent(documentId)}`,
      { method: "DELETE" },
      "Failed to delete document"
    );
    invalidateApiCache("/syllabus/");
    invalidateApiCache("/subscriptions/me");
  },

  /** Generate or fetch a cached 2-host Audio Podcast episode for a PDF document or subject/topic */
  generatePodcast: async (
    params: PodcastGenerateRequest
  ): Promise<PodcastEpisodeResponse> => {
    const res = await request<PodcastEpisodeResponse>(
      "/podcast/generate",
      {
        method: "POST",
        auth: true,
        json: {
          document_id: params.document_id ?? null,
          subject: params.subject ?? null,
          topic: params.topic ?? null,
          language: params.language && params.language !== "Auto" ? params.language : "Hinglish",
          focus_prompt: params.focus_prompt ?? null,
          regenerate: Boolean(params.regenerate),
        },
      },
      "Failed to generate audio podcast"
    );
    invalidateApiCache("/podcast/episodes");
    invalidateApiCache("/podcast/library");
    invalidateApiCache("/subscriptions/me");
    return res;
  },

  /** Structured Podcast Library (admin_podcasts + my_private_podcast + quota) */
  getPodcastLibrary: (subject?: string): Promise<PodcastLibraryResponse> => {
    const query = subject?.trim()
      ? `?subject=${encodeURIComponent(subject.trim())}`
      : "";
    return cachedRequest<PodcastLibraryResponse>(
      `/podcast/library${query}`,
      { auth: true },
      "Failed to load podcast library",
      20_000
    );
  },

  /** List cached podcast episodes accessible to the logged-in user */
  listPodcastEpisodes: (params?: {
    subject?: string;
    document_id?: string;
    scope?: "admin" | "mine" | "all";
  }): Promise<PodcastEpisodeListItem[]> => {
    const qs = new URLSearchParams();
    if (params?.subject) qs.set("subject", params.subject);
    if (params?.document_id) qs.set("document_id", params.document_id);
    if (params?.scope) qs.set("scope", params.scope);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return cachedRequest<PodcastEpisodeListItem[]>(
      `/podcast/episodes${suffix}`,
      { auth: true },
      "Failed to load podcast episodes",
      30_000
    );
  },

  /** Fetch extracted topics for a specific PDF document */
  getPodcastDocumentTopics: (documentId: string): Promise<string[]> =>
    cachedRequest<string[]>(
      `/podcast/document-topics/${encodeURIComponent(documentId)}`,
      { auth: true },
      "Failed to load document topics",
      60_000
    ),

  /** Fetch full podcast script + fresh signed MP3 URL for an episode */
  getPodcastEpisode: (episodeId: string): Promise<PodcastEpisodeResponse> =>
    request<PodcastEpisodeResponse>(
      `/podcast/episodes/${encodeURIComponent(episodeId)}`,
      { auth: true },
      "Failed to load podcast episode"
    ),

  /** Delete a cached podcast episode and its stored MP3 */
  deletePodcastEpisode: async (
    episodeId: string
  ): Promise<{ status: string; episode_id: string; audio_deleted: boolean }> => {
    const res = await request<{
      status: string;
      episode_id: string;
      audio_deleted: boolean;
    }>(
      `/podcast/episodes/${encodeURIComponent(episodeId)}`,
      { method: "DELETE", auth: true },
      "Failed to delete podcast episode"
    );
    invalidateApiCache("/podcast/episodes");
    invalidateApiCache("/podcast/library");
    invalidateApiCache("/subscriptions/me");
    return res;
  },

  /** Backward-compatible helper delegating to POST /podcast/generate */
  generateDocumentAudioPodcast: async (
    documentId: string,
    language = "Hinglish"
  ): Promise<{ audio_url?: string | null; script?: string; duration_seconds?: number }> => {
    const ep = await request<PodcastEpisodeResponse>(
      "/podcast/generate",
      {
        method: "POST",
        auth: true,
        json: {
          document_id: documentId,
          language: language && language !== "Auto" ? language : "Hinglish",
        },
      },
      "Audio podcast unavailable"
    );
    return {
      audio_url: ep.audio_url ?? null,
      script: ep.dialogue?.map((d) => `${d.speaker}: ${d.text}`).join(" ") || ep.summary,
      duration_seconds: ep.audio_duration_seconds,
    };
  },

  /** Admin: Fetch storage stats (docs, chunks, text KB) */
  getSyllabusStorageStats: async (): Promise<SyllabusStorageStats> => {
    const raw = await cachedRequest<any>(
      "/syllabus/storage-stats",
      {},
      "Failed to load storage stats",
      30_000
    );
    const s = raw?.stats ?? raw ?? {};
    return {
      total_documents: Number(
        s.total_documents ?? s.total_docs ?? s.documents_count ?? s.count ?? 0
      ),
      total_chunks: Number(
        s.total_chunks ?? s.chunks_count ?? s.chunk_count ?? 0
      ),
      total_text_kb: Number(
        s.total_text_kb ?? s.text_kb ?? s.total_kb ?? 0
      ),
    };
  },

  /** Screen 2: Fetch uploaded subjects and topics (optionally in target language) */
  getSubjects: (language?: string) => {
    const query =
      language && language.trim()
        ? `?language=${encodeURIComponent(language.trim())}`
        : "";
    return cachedRequest(
      `/syllabus/subjects${query}`,
      {},
      "Failed to fetch subjects from database",
      300_000
    );
  },

  /** Screen 3: Supported quiz languages (no auth required) */
  getQuizLanguages: (): Promise<TutorLanguagesResponse> =>
    cachedRequest<TutorLanguagesResponse>(
      "/quiz/languages",
      { auth: false },
      "Failed to load quiz languages",
      1_800_000,
      false
    ),

  /** Screen 3: Get quiz configuration (presets, max questions) */
  getQuizConfig: (): Promise<QuizConfigResponse> =>
    cachedRequest<QuizConfigResponse>(
      "/quiz/config",
      { auth: false },
      "Failed to load quiz configuration",
      1_800_000,
      false
    ),

  /** Screen 3: Generate Quiz */
  generateQuiz: (params: QuizGenerateRequest): Promise<QuizGenerateResponse> =>
    request<QuizGenerateResponse>(
      "/quiz/generate",
      { method: "POST", json: params },
      "Failed to generate quiz"
    ),

  /** Student Streak, XP & Topic Mastery insights */
  getQuizInsights: (): Promise<QuizInsightsResponse> =>
    cachedRequest<QuizInsightsResponse>(
      "/quiz/insights",
      { auth: true },
      "Failed to load learning insights",
      90_000
    ),

  /** 1-Click Fix My Mistakes (0-AI instant quiz from wrong answers) */
  fixMistakes: (params: FixMistakesRequest = {}): Promise<QuizGenerateResponse> =>
    request<QuizGenerateResponse>(
      "/quiz/fix-mistakes",
      {
        method: "POST",
        auth: true,
        json: {
          subject: params.subject ?? null,
          topic: params.topic ?? null,
          count: params.count ?? 10,
          language: params.language ?? "Auto",
        },
      },
      "Failed to load mistake revision quiz"
    ),

  /** Screen 4: Submit Quiz Answers */
  submitQuiz: async (payload: QuizSubmitRequest): Promise<QuizSubmitResponse> => {
    const res = await request<QuizSubmitResponse>(
      "/quiz/submit",
      { method: "POST", json: payload },
      "Failed to submit quiz answers"
    );
    invalidateApiCache("/quiz/my-history");
    invalidateApiCache("/quiz/insights");
    invalidateApiCache("/leaderboard");
    return res;
  },

  /**
   * Screen 4.1: Submit Individual Question Feedback
   * POST /quiz/{quiz_session_id}/feedback
   * Body: { question_id, review_text } -> { feedback_id }
   */
  submitQuestionFeedback: (
    quizSessionId: string,
    questionId: string,
    reviewText: string
  ): Promise<{ feedback_id: string }> => {
    if (!quizSessionId || !questionId || !reviewText.trim()) {
      return Promise.reject(new Error("Please provide valid feedback details."));
    }

    return request<{ feedback_id: string }>(
      `/quiz/${encodeURIComponent(quizSessionId)}/feedback`,
      {
        method: "POST",
        json: {
          question_id: questionId,
          review_text: reviewText.trim(),
        },
      },
      "Failed to submit question feedback"
    );
  },

  /** Screen 5: AI Tutor - Explain My Mistake (optional `language`, defaults to "Auto") */
  explainMistake: (data: TutorExplainRequest): Promise<TutorExplainResponse> =>
    request<TutorExplainResponse>(
      "/tutor/explain",
      { method: "POST", json: data },
      "Failed to retrieve AI tutor explanation"
    ),

  /** AI Tutor: language list for the dropdown */
  getTutorLanguages: (): Promise<TutorLanguagesResponse> =>
    request<TutorLanguagesResponse>(
      "/tutor/languages",
      {},
      "Failed to load tutor languages"
    ),

  /** AI Tutor: translate already-loaded tutor fields in one call */
  translateTutor: (
    payload: TutorTranslateRequest
  ): Promise<TutorTranslateResponse> =>
    request<TutorTranslateResponse>(
      "/tutor/translate",
      { method: "POST", json: payload },
      "Failed to translate tutor explanation"
    ),

  /** Auth: Login */
  login: async (payload: LoginRequest): Promise<AuthResponse> => {
    const data = AUTH.loginAsForm
      ? await request<any>(
          AUTH.login,
          {
            method: "POST",
            auth: false,
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              username: payload.email,
              password: payload.password,
            }),
          },
          "Invalid email or password"
        )
      : await request<any>(
          AUTH.login,
          { method: "POST", auth: false, json: payload },
          "Invalid email or password"
        );

    clearApiCache();
    return normalizeAuth(data, { email: payload.email });
  },

  /** Auth: Signup */
  signup: async (payload: SignupRequest): Promise<AuthResponse> => {
    const cleanRef = payload.referral_code?.trim();
    const data = await request<any>(
      AUTH.signup,
      {
        method: "POST",
        auth: false,
        json: {
          full_name: payload.name,
          email: payload.email,
          password: payload.password,
          ...(cleanRef ? { referral_code: cleanRef } : {}),
        },
      },
      "Could not create your account"
    ).catch((err) => {
      throw err;
    });

    if (!data?.access_token && !data?.token) {
      return apiClient.login({
        email: payload.email,
        password: payload.password,
      });
    }

    clearApiCache();
    return normalizeAuth(data, {
      name: payload.name,
      email: payload.email,
    });
  },

  /** Auth: Google Login */
  googleLogin: async (
    credential: string,
    referralCode?: string
  ): Promise<AuthResponse> => {
    const cleanRef = referralCode?.trim();
    const data = await request<any>(
      AUTH.google,
      {
        method: "POST",
        auth: false,
        json: {
          credential,
          ...(cleanRef ? { referral_code: cleanRef } : {}),
        },
      },
      "Google sign-in failed"
    );

    clearApiCache();
    return normalizeAuth(data, {});
  },

  /** Auth: Get Current User */
  getMe: async (): Promise<AuthUser> => {
    const raw = await cachedRequest<any>(
      AUTH.me,
      {},
      "Could not load your profile",
      60_000
    );
    return normalizeUser(raw.user ?? raw);
  },

  /** Auth: Update Current User Profile */
  updateProfile: async (payload: ProfileUpdateRequest): Promise<AuthUser> => {
    const raw = await request<any>(
      AUTH.me,
      { method: "PATCH", json: payload },
      "Failed to update profile"
    );
    invalidateApiCache(AUTH.me);
    invalidateApiCache("/syllabus/subjects");
    invalidateApiCache("/leaderboard");
    return normalizeUser(raw?.user ?? raw);
  },

  /** Auth: Change Password */
  changePassword: (
    payload: ChangePasswordRequest
  ): Promise<{ status: string; message?: string }> =>
    request<{ status: string; message?: string }>(
      "/auth/change-password",
      { method: "POST", json: payload },
      "Failed to change password"
    ),

  /** Auth: Request Verified Email Change */
  requestEmailChange: (
    payload: EmailChangeRequest
  ): Promise<{ status: string; message?: string }> =>
    request<{ status: string; message?: string }>(
      "/auth/me/email-change",
      { method: "POST", json: payload },
      "Failed to request email change"
    ),

  /** Auth: Confirm Verified Email Change */
  confirmEmailChange: async (token: string): Promise<AuthUser> => {
    const raw = await request<any>(
      "/auth/me/confirm-email-change",
      { method: "POST", json: { token } },
      "Failed to verify email change"
    );
    invalidateApiCache(AUTH.me);
    return normalizeUser(raw?.user ?? raw);
  },

  /** GDPR: Export all personal data as JSON */
  exportMyData: async (): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetch(`${getEffectiveApiBase()}/auth/me/export?download=true`, {
      method: "GET",
      headers: authHeaders(),
    });
    if (!res.ok) {
      if (res.status === 401) {
        clearApiCache();
        onUnauthorized?.();
      }
      throw new ApiError(await parseError(res, "Failed to export your data"), res.status);
    }
    const cd = res.headers.get("content-disposition") || "";
    const match = cd.match(/filename="?([^";\n]+)"?/i);
    const filename = match?.[1]?.trim() || "kpnexora-my-data.json";
    const blob = await res.blob();
    return { blob, filename };
  },

  /** GDPR: Permanently delete current user account */
  deleteMyAccount: async (payload: {
    password?: string;
    confirm_text: "DELETE";
  }): Promise<void> => {
    await request<void>(
      "/auth/me",
      {
        method: "DELETE",
        json: {
          ...(payload.password ? { password: payload.password } : {}),
          confirm_text: payload.confirm_text,
        },
      },
      "Failed to delete account"
    );
    clearApiCache();
  },

  /** Auth: Logout */
  logout: async (): Promise<void> => {
    const token = getSession()?.access_token;
    clearApiCache();
    if (token) {
      await request<void>(
        "/auth/logout",
        { method: "POST", auth: true }, // sends Bearer token
        "Logout failed"
      );
    }
  },

  /** Auth: Request password reset email */
  forgotPassword: (email: string): Promise<{ status: string; message: string }> =>
    request<{ status: string; message: string }>(
      "/auth/forgot-password",
      { method: "POST", auth: false, json: { email } },
      "Failed to request password reset"
    ),

  /** Auth: Reset password with token */
  resetPassword: (payload: {
    token: string;
    password: string;
    confirm_password: string;
  }): Promise<{ status: string; message: string }> =>
    request<{ status: string; message: string }>(
      "/auth/reset-password",
      { method: "POST", auth: false, json: payload },
      "Failed to reset password"
    ),

  /** Student: My Quiz History */
  getMyQuizHistory: (): Promise<AdminUserHistoryItem[]> =>
    cachedRequest<AdminUserHistoryItem[]>(
      "/quiz/my-history",
      {},
      "Failed to load quiz history",
      90_000
    ),

  /**
   * Student: full review of one past attempt (per-question answers + explanations).
   * GET /quiz/{quiz_session_id}/results -> same shape as POST /quiz/submit.
   * 401 bad token, 403 not your session, 404 not found, 409 not submitted yet.
   */
  getQuizResult: (quizSessionId: string): Promise<QuizSubmitResponse> =>
    cachedRequest<QuizSubmitResponse>(
      `/quiz/${encodeURIComponent(quizSessionId)}/results`,
      {},
      "Failed to load quiz review",
      600_000
    ),

  /** Leaderboard: total points */
  getLeaderboard: async (
    period: LeaderboardPeriod
  ): Promise<LeaderboardResponse> => {
    if (USE_MOCK_LEADERBOARD) return mockPoints(period);

    return cachedRequest<LeaderboardResponse>(
      `/leaderboard?period=${encodeURIComponent(period)}`,
      {},
      "Failed to load the leaderboard",
      60_000
    );
  },

  /** Leaderboard: best attempts for one subject and topic */
  getTopicLeaderboard: async (
    subject: string,
    topic: string,
    period: LeaderboardPeriod
  ): Promise<TopicLeaderboardResponse> => {
    if (USE_MOCK_LEADERBOARD) return mockTopic(subject, topic, period);

    const params = new URLSearchParams({ subject, topic, period });

    return cachedRequest<TopicLeaderboardResponse>(
      `/leaderboard/topic?${params}`,
      {},
      "Failed to load the topic leaderboard",
      60_000
    );
  },

  /** Admin: List All Users */
  getAdminUsers: async (): Promise<AdminUserListItem[]> => {
    const list = await cachedRequest<any[]>(
      "/admin/users",
      {},
      "Failed to load users",
      30_000
    );
    return Array.isArray(list) ? list.map(normalizeAdminUser) : [];
  },

  /** Admin: Get Single User Details */
  getAdminUser: async (userId: string): Promise<AdminUserListItem> => {
    const raw = await request<any>(
      `/admin/users/${encodeURIComponent(userId)}`,
      {},
      "Failed to load user details"
    );
    return normalizeAdminUser(raw);
  },

  /** Admin: Quiz History for One User */
  getAdminUserHistory: (userId: string): Promise<AdminUserHistoryItem[]> =>
    request<AdminUserHistoryItem[]>(
      `/admin/users/${encodeURIComponent(userId)}/history`,
      {},
      "Failed to load user history"
    ),

  /** Admin: All question feedback */
  getAdminFeedback: (): Promise<AdminFeedbackItem[]> =>
    cachedRequest<AdminFeedbackItem[]>(
      "/admin/feedback",
      {},
      "Failed to load feedback",
      30_000
    ),

  /** Admin: Mark a feedback item resolved */
  resolveAdminFeedback: async (feedbackId: string): Promise<void> => {
    await request<void>(
      `/admin/feedback/${encodeURIComponent(feedbackId)}`,
      { method: "PATCH", json: { status: "resolved" } },
      "Failed to update feedback status"
    );
    invalidateApiCache("/admin/feedback");
  },

  /** Admin: Change User Role */
  updateUserRole: async (
    userId: string,
    role: "admin" | "student"
  ): Promise<AdminUserListItem> => {
    const raw = await request<AdminUserListItem>(
      `/admin/users/${encodeURIComponent(userId)}/role`,
      { method: "PATCH", json: { role } },
      "Failed to update role"
    );
    invalidateApiCache("/admin/users");
    return raw;
  },

  /** Admin: Edit User Details */
  updateAdminUser: async (
    userId: string,
    payload: AdminUserUpdateRequest
  ): Promise<AdminUserListItem> => {
    const raw = await request<any>(
      `/admin/users/${encodeURIComponent(userId)}`,
      { method: "PATCH", json: payload },
      "Failed to update user"
    );
    invalidateApiCache("/admin/users");
    return normalizeAdminUser(raw);
  },

  /** Admin: Suspend / Activate User */
  updateAdminUserStatus: async (
    userId: string,
    is_active: boolean
  ): Promise<AdminUserListItem> => {
    const raw = await request<any>(
      `/admin/users/${encodeURIComponent(userId)}/status`,
      { method: "PATCH", json: { is_active } },
      "Failed to update user status"
    );
    invalidateApiCache("/admin/users");
    return normalizeAdminUser(raw);
  },

  /** Admin: Delete User */
  deleteAdminUser: async (userId: string): Promise<void> => {
    await request<void>(
      `/admin/users/${encodeURIComponent(userId)}`,
      { method: "DELETE" },
      "Failed to delete user"
    );
    invalidateApiCache("/admin/users");
  },

  /** Admin: Reset any user's password */
  adminResetPassword: (
    userId: string,
    password: string
  ): Promise<{ status: string; message: string }> =>
    request<{ status: string; message: string }>(
      `/auth/admin/users/${encodeURIComponent(userId)}/reset-password`,
      { method: "POST", json: { password } },
      "Failed to reset user password"
    ),

  /** User Manager: Set a student's password */
  managerSetPassword: (
    userId: string,
    password: string
  ): Promise<{ status: string; message: string }> =>
    request<{ status: string; message: string }>(
      `/auth/admin/users/${encodeURIComponent(userId)}/set-password`,
      { method: "POST", json: { password } },
      "Failed to set student password"
    ),

  /** Subscriptions: List available plans */
  getSubscriptionPlans: async (): Promise<SubscriptionPlan[]> => {
    const raw = await cachedRequest<any>(
      "/subscriptions/plans",
      { auth: false },
      "Failed to load subscription plans",
      300_000,
      false
    );
    const list = Array.isArray(raw) ? raw : raw?.plans ?? raw?.items ?? [];
    return Array.isArray(list) ? list : [];
  },

  /** Subscriptions: Logged-in user's active plan & quotas */
  getMySubscription: (): Promise<MySubscriptionResponse> =>
    cachedRequest<MySubscriptionResponse>(
      "/subscriptions/me",
      { auth: true },
      "Failed to load your subscription status",
      60_000
    ),

  /** Subscriptions: Start checkout for a plan */
  checkoutSubscription: (
    payloadOrPlanId: string | SubscriptionCheckoutRequest
  ): Promise<SubscriptionCheckoutResponse> => {
    const body: SubscriptionCheckoutRequest =
      typeof payloadOrPlanId === "string"
        ? { plan_id: payloadOrPlanId }
        : payloadOrPlanId;
    return request<SubscriptionCheckoutResponse>(
      "/subscriptions/checkout",
      { method: "POST", auth: true, json: body },
      "Failed to initiate subscription checkout"
    );
  },

  /** Subscriptions: Verify Razorpay payment & activate plan */
  verifySubscriptionPayment: async (
    payload: SubscriptionVerifyRequest
  ): Promise<MySubscriptionResponse> => {
    const res = await request<MySubscriptionResponse>(
      "/subscriptions/verify",
      { method: "POST", auth: true, json: payload },
      "Payment verification failed"
    );
    invalidateApiCache("/subscriptions/me");
    invalidateApiCache("/syllabus/upload-quota");
    invalidateApiCache("/podcast/library");
    invalidateApiCache("/referrals");
    return res;
  },

  /** Admin: Manually grant/activate a student's subscription plan */
  adminGrantSubscription: async (
    payload: AdminGrantSubscriptionRequest
  ): Promise<MySubscriptionResponse> => {
    const res = await request<MySubscriptionResponse>(
      "/subscriptions/admin/grant",
      { method: "POST", auth: true, json: payload },
      "Failed to activate student plan"
    );
    invalidateApiCache("/subscriptions/");
    invalidateApiCache("/admin/users");
    return res;
  },

  /** Admin: List all plans (including disabled) for editing prices/quotas */
  getAdminPlans: (): Promise<SubscriptionPlan[]> =>
    request<SubscriptionPlan[]>(
      "/subscriptions/admin/plans",
      { auth: true },
      "Failed to load admin plans"
    ),

  /** Admin: Update a package's price, limits, title, or active status */
  updateAdminPlan: async (
    planId: string,
    payload: AdminPlanUpdateRequest
  ): Promise<SubscriptionPlan> => {
    const res = await request<SubscriptionPlan>(
      `/subscriptions/admin/plans/${encodeURIComponent(planId)}`,
      { method: "PATCH", auth: true, json: payload },
      "Failed to update plan"
    );
    invalidateApiCache("/subscriptions/");
    return res;
  },

  /** Admin: View student payment & active subscription ledger */
  getAdminPayments: (limit = 100): Promise<AdminPaymentItem[]> =>
    request<AdminPaymentItem[]>(
      `/subscriptions/admin/payments?limit=${limit}`,
      { auth: true },
      "Failed to load payments"
    ),

  // =========================================================================
  // Refer & Earn + Wallet
  // =========================================================================

  /** Validate a referral code before signup */
  validateReferralCode: (code: string): Promise<ReferralValidateResponse> =>
    request<ReferralValidateResponse>(
      "/referrals/validate",
      { method: "POST", auth: false, json: { code } },
      "Could not verify referral code"
    ),

  /** Apply a referral code for a logged-in new student */
  applyReferralCode: async (code: string): Promise<ReferralApplyResponse> => {
    const res = await request<ReferralApplyResponse>(
      "/referrals/apply",
      { method: "POST", auth: true, json: { code } },
      "Could not apply referral code"
    );
    invalidateApiCache("/referrals");
    return res;
  },

  /** Preview backend-calculated discount & final price for checkout */
  getReferralCheckoutPreview: (
    planId: string
  ): Promise<ReferralCheckoutPreviewResponse> =>
    cachedRequest<ReferralCheckoutPreviewResponse>(
      `/referrals/checkout-preview?plan_id=${encodeURIComponent(planId)}`,
      { auth: true },
      "Failed to preview checkout price",
      30_000
    ),

  /** Student: Refer & Earn dashboard (cached + stale-while-revalidate) */
  getMyReferrals: (): Promise<ReferralDashboardResponse> =>
    cachedRequest<ReferralDashboardResponse>(
      "/referrals/me",
      { auth: true },
      "Failed to load your referral dashboard",
      60_000
    ),

  /** Student: Choose CASH or DISCOUNT for a completed milestone (permanent) */
  chooseMilestoneReward: async (
    milestoneId: string,
    selectedReward: "CASH" | "DISCOUNT"
  ): Promise<{ message?: string; status?: string }> => {
    const res = await request<{ message?: string; status?: string }>(
      `/referrals/milestones/${encodeURIComponent(milestoneId)}/choose`,
      { method: "POST", auth: true, json: { selected_reward: selectedReward } },
      "Failed to claim milestone reward"
    );
    invalidateApiCache("/referrals");
    invalidateApiCache("/wallet");
    return res;
  },

  /** Student: Get Wallet balance & transactions (cached + stale-while-revalidate) */
  getWallet: (): Promise<WalletResponse> =>
    cachedRequest<WalletResponse>(
      "/wallet",
      { auth: true },
      "Failed to load your wallet",
      60_000
    ),

  /** Student: List payout requests (cached + stale-while-revalidate) */
  getWalletPayoutRequests: async (): Promise<WalletPayoutRequestItem[]> => {
    const res = await cachedRequest<
      { payout_requests?: WalletPayoutRequestItem[] } | WalletPayoutRequestItem[]
    >(
      "/wallet/payout-requests",
      { auth: true },
      "Failed to load payout requests",
      60_000
    );
    if (Array.isArray(res)) return res;
    return Array.isArray(res?.payout_requests) ? res.payout_requests : [];
  },

  /** Student: Submit a withdrawal payout request */
  createWalletPayoutRequest: async (
    payload: WalletPayoutCreateRequest
  ): Promise<WalletPayoutRequestItem> => {
    const res = await request<WalletPayoutRequestItem>(
      "/wallet/payout-requests",
      { method: "POST", auth: true, json: payload },
      "Failed to submit payout request"
    );
    invalidateApiCache("/wallet");
    invalidateApiCache("/referrals");
    return res;
  },

  /** Admin: Refer & Earn metrics and referrals list */
  getAdminReferrals: (): Promise<AdminReferralsOverviewResponse> =>
    cachedRequest<AdminReferralsOverviewResponse>(
      "/admin/referrals",
      { auth: true },
      "Failed to load admin referral metrics",
      30_000
    ),

  /** Admin: Fetch referral programme settings */
  getAdminReferralSettings: (): Promise<AdminReferralSettings> =>
    cachedRequest<AdminReferralSettings>(
      "/admin/referrals/settings",
      { auth: true },
      "Failed to load referral settings",
      60_000
    ),

  /** Admin: Update referral programme settings */
  updateAdminReferralSettings: async (
    payload: Partial<AdminReferralSettings>
  ): Promise<AdminReferralSettings> => {
    const res = await request<AdminReferralSettings>(
      "/admin/referrals/settings",
      { method: "PATCH", auth: true, json: payload },
      "Failed to save referral settings"
    );
    invalidateApiCache("/admin/referrals");
    invalidateApiCache("/referrals");
    return res;
  },

  /** Admin: Approve or reject a referral */
  reviewAdminReferral: async (
    referralId: string,
    payload: { action: "approve" | "reject"; reason?: string }
  ): Promise<{ message?: string; status?: string }> => {
    const res = await request<{ message?: string; status?: string }>(
      `/admin/referrals/${encodeURIComponent(referralId)}/review`,
      { method: "POST", auth: true, json: payload },
      "Failed to review referral"
    );
    invalidateApiCache("/admin/referrals");
    return res;
  },

  /** Admin: List all student payout requests */
  getAdminWalletPayouts: async (): Promise<AdminPayoutItem[]> => {
    const res = await cachedRequest<
      { payouts?: AdminPayoutItem[]; payout_requests?: AdminPayoutItem[] } | AdminPayoutItem[]
    >(
      "/admin/wallet/payouts",
      { auth: true },
      "Failed to load payout requests",
      30_000
    );
    if (Array.isArray(res)) return res;
    if (Array.isArray(res?.payouts)) return res.payouts;
    return Array.isArray(res?.payout_requests) ? res.payout_requests : [];
  },

  /** Admin: Update payout request status */
  updateAdminWalletPayout: async (
    payoutId: string,
    payload: AdminPayoutUpdateRequest
  ): Promise<AdminPayoutItem> => {
    const res = await request<AdminPayoutItem>(
      `/admin/wallet/payouts/${encodeURIComponent(payoutId)}`,
      { method: "PATCH", auth: true, json: payload },
      "Failed to update payout status"
    );
    invalidateApiCache("/admin/wallet/payouts");
    return res;
  },
};