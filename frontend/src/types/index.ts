// =========================================================================
// TypeScript Interfaces Mirroring Nitish's FastAPI Pydantic Models
// =========================================================================

// 1. Syllabus & Topic Extraction
export interface TopicItem {
  topic_id: string;
  topic_name: string;
  subtopics: string[];
  summary: string;
}

export interface SyllabusUploadResponse {
  status: string;
  subject: string;
  total_pages_or_chunks: number;
  extracted_topics: TopicItem[];
  document_id?: string | null;
  storage_path?: string | null;
}

export interface SyllabusDocument {
  id: string;
  subject: string;
  filename: string;
  storage_path?: string | null;
  file_size_bytes?: number | null;
  page_count?: number | null;
  chunk_count?: number | null;
  text_kb?: number | null;
  created_at?: string | null;
  is_private?: boolean;
  topics?: string[];
}

export interface UploadQuotaResponse {
  can_upload_free: boolean;
  free_upload_used: boolean;
  has_phone: boolean;
  is_admin: boolean;
  private_documents_count: number;
  reason?: string | null;
  is_pro?: boolean;
  can_upload?: boolean;
  plan_name?: string | null;
  pdf_limit?: number | null;
  pdfs_remaining?: number | null;
}

export interface SyllabusStorageStats {
  total_documents: number;
  total_chunks: number;
  total_text_kb: number;
}

// 2. Quiz Generation (Zero-Leak)
export interface PublicQuestion {
  id: string;
  question: string;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
    [key: string]: string;
  };
  /** Optional: topic name this question belongs to (for Full Syllabus exams) */
  topic?: string;
}

export interface QuizGenerateRequest {
  subject: string;
  topic: string;
  count: number;
  difficulty: "Easy" | "Medium" | "Hard" | string;
  mode: "notes" | "hybrid" | "ai";
  /** true = skip the unseen-question bank and generate brand-new AI questions. Omit for default. */
  fresh?: boolean;
  /** Optional. Backend defaults to "Auto". */
  language?: string;
  /** Optional. When true, distributes questions across all topics in the subject. */
  is_full_syllabus?: boolean;
  /** Optional (AI mode only). Number of questions to generate fresh from AI (0 to count, max 60). Remaining filled from Question Bank. */
  ai_question_count?: number;
}

export interface QuizConfigResponse {
  max_questions: number;
  presets: number[];
}

export interface QuizGenerateResponse {
  quiz_session_id: string;
  subject: string;
  topic: string;
  total_questions: number;
  language?: string;
  questions: PublicQuestion[];
}

export interface TopicMasteryItem {
  subject: string;
  topic: string;
  attempts: number;
  correct_count: number;
  wrong_count: number;
  accuracy_pct: number;
}

export interface BackendLearnerBadgeItem {
  id: string;
  name: string;
  description: string;
  icon: string;
  unlocked: boolean;
  progress_current: number;
  progress_target: number;
}

export interface QuizInsightsResponse {
  current_streak_days: number;
  longest_streak_days: number;
  total_xp: number;
  tier: string;
  total_quizzes: number;
  total_questions_answered: number;
  overall_accuracy_pct: number;
  mistake_bank_count: number;
  unlocked_badges_count?: number;
  total_badges_count?: number;
  badges?: BackendLearnerBadgeItem[];
  weak_topics: TopicMasteryItem[];
  strong_topics: TopicMasteryItem[];
}

export interface FixMistakesRequest {
  subject?: string | null;
  topic?: string | null;
  count?: number;
  language?: string;
}

// 3. Quiz Submission & Scoring
export interface QuizSubmitRequest {
  quiz_session_id: string;
  answers: Record<string, string>; // e.g., { "q_1": "B", "q_2": "A" }
}

export interface TopicBreakdownItem {
  topic: string;
  correct_count: number;
  total_questions: number;
  score_percentage: number;
}

export interface QuestionReview {
  question_id: string;
  question: string;
  options?: Record<string, string>; // All 4 options: { A: "...", B: "...", ... }
  selected_option: string | null; // e.g. "B"
  selected_option_text?: string | null; // Text of the selected option
  correct_option: string; // e.g. "A"
  correct_option_text?: string | null; // Text of the correct option
  is_correct: boolean;
  explanation: string;
  /** Optional: topic this question belongs to (for Full Syllabus exams) */
  topic?: string;
}

export interface QuizSubmitResponse {
  quiz_session_id: string;
  score_percentage: number;
  correct_count: number;
  total_questions: number;
  reviews: QuestionReview[];
  ai_feedback: string;
  /** Optional: per-topic score breakdown (present for Full Syllabus exams) */
  topic_breakdown?: TopicBreakdownItem[];
}

// 4. AI Tutor: Explain My Mistake, Languages, Translate
export interface TutorExplainRequest {
  question: string;
  selected_option: string | null;
  correct_option: string;
  explanation: string;
  /** Optional. Backend defaults to "Auto". */
  language?: string;
}

export interface TutorExplainResponse {
  simplified_explanation: string;
  memory_tip: string;
  real_world_example: string;
}

export interface TutorLanguage {
  code: string; // value sent as `language` / `target_language`
  label: string;
  native_name: string;
  script_group: string; // "auto" | "latin" | "indic" | ...
}

export interface TutorLanguagesResponse {
  supports_custom_language: boolean;
  languages: TutorLanguage[];
}

export interface TutorTranslateRequest {
  /** Cannot be "Auto". Custom names (2-40 chars) like "Dutch" are allowed. */
  target_language: string;
  // At least one of the fields below must be non-empty
  simplified_explanation?: string;
  memory_tip?: string;
  real_world_example?: string;
  question?: string;
  explanation?: string;
  text?: string;
}

export interface TutorTranslateResponse {
  target_language: string;
  simplified_explanation: string | null;
  memory_tip: string | null;
  real_world_example: string | null;
  question: string | null;
  explanation: string | null;
  translated_text: string | null;
}

// 5. Authentication

export type UserRole = "admin" | "student" | "user_manager";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role?: UserRole;
  is_active?: boolean;
  avatar_url?: string | null;
  phone?: string | null;
  bio?: string | null;
  preferred_language?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ProfileUpdateRequest {
  full_name?: string;
  phone?: string;
  bio?: string;
  preferred_language?: string;
  avatar_url?: string;
}

export interface ChangePasswordRequest {
  current_password: string;
  new_password: string;
  confirm_password: string;
}

export interface EmailChangeRequest {
  new_email: string;
  current_password?: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface SignupRequest {
  name: string;
  email: string;
  password: string;
}

export interface AuthResponse {
  access_token: string;
  user: AuthUser;
}

// 6. Admin: users and quiz history

export interface AdminUserListItem {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  is_active?: boolean;
  avatar_url?: string | null;
  phone?: string | null;
  bio?: string | null;
  preferred_language?: string | null;
  created_at: string;
  updated_at?: string | null;
  quizzes_taken: number;
  avg_score: number | null;
  last_active: string | null;
  subscription_plan?: string | null;
  subscription_status?: string;
  subscription_amount_inr?: number | null;
  subscription_expires_at?: string | null;
  last_payment_id?: string | null;
}

export interface AdminUserUpdateRequest {
  full_name?: string;
  email?: string;
  role?: "admin" | "student";
  is_active?: boolean;
  phone?: string;
  bio?: string;
  preferred_language?: string;
  avatar_url?: string;
}

export interface AdminUserHistoryItem {
  quiz_session_id: string;
  subject: string;
  topic: string;
  difficulty: string;
  score_percentage: number;
  correct_count: number;
  total_questions: number;
  submitted_at: string;
}

export interface UserRoleUpdateRequest {
  role: UserRole;
}

// 7. Leaderboard
export type LeaderboardPeriod = "week" | "month" | "all";

export interface LeaderboardEntry {
  rank: number;
  user_id: string;
  display_name: string;
  points: number;
  quizzes_taken: number;
  avg_score: number | null;
}

export interface LeaderboardResponse {
  period: LeaderboardPeriod;
  total_participants: number;
  entries: LeaderboardEntry[];
  me: LeaderboardEntry | null;
}

export interface TopicLeaderboardEntry {
  rank: number;
  user_id: string;
  display_name: string;
  points: number;
  score_percentage: number;
  difficulty: string;
  correct_count: number;
  total_questions: number;
  achieved_at: string;
}

export interface TopicLeaderboardResponse {
  subject: string;
  topic: string;
  period: LeaderboardPeriod;
  total_participants: number;
  entries: TopicLeaderboardEntry[];
  me: TopicLeaderboardEntry | null;
}

// 8. Audio Podcast Studio
export interface PodcastDialogueLine {
  speaker: string;
  text: string;
  voice_hint: string;
}

export interface PodcastStudyCard {
  heading: string;
  analogy: string;
  simple_explanation: string;
  example: string;
  exam_tip: string;
}

export interface PodcastGenerateRequest {
  document_id?: string | null;
  subject?: string | null;
  topic?: string | null;
  language?: string;
  focus_prompt?: string | null;
  regenerate?: boolean;
}

export interface PodcastEpisodeResponse {
  id: string;
  title: string;
  subject: string;
  topic?: string | null;
  document_id?: string | null;
  is_private: boolean;
  language: string;
  status: string;
  summary: string;
  key_takeaways: string[];
  keywords?: string[];
  main_sections?: string[];
  study_cards?: PodcastStudyCard[];
  dialogue: PodcastDialogueLine[];
  audio_url?: string | null;
  audio_available: boolean;
  tts_fallback: "mp3_stream" | "browser_speech" | string;
  audio_duration_seconds: number;
  cached: boolean;
  created_at?: string | null;
}

export interface PodcastEpisodeListItem {
  id: string;
  title: string;
  subject: string;
  topic?: string | null;
  document_id?: string | null;
  is_private: boolean;
  source_type?: "admin" | "student_private" | string;
  language: string;
  status: string;
  summary: string;
  keywords?: string[];
  main_sections?: string[];
  audio_available: boolean;
  audio_duration_seconds: number;
  created_at?: string | null;
}

export interface PodcastLibraryResponse {
  admin_podcasts: PodcastEpisodeListItem[];
  my_private_podcast: PodcastEpisodeListItem | null;
  my_private_podcasts?: PodcastEpisodeListItem[];
  is_pro?: boolean;
  plan_name?: string | null;
  private_podcast_limit: number;
  private_podcasts_used: number;
  can_create_private_podcast: boolean;
}

// 9. Subscriptions & Pro Plans
export interface SubscriptionPlan {
  plan_id: string;
  tier: string;
  name: string;
  billing_cycle: string;
  duration_days: number;
  amount_inr: number;
  subject_limit: number | null;
  pdf_limit: number;
  podcast_limit: number;
  popular?: boolean;
  is_active?: boolean;
  sort_order?: number;
  features: string[];
}

export interface MySubscriptionResponse {
  is_pro: boolean;
  is_admin?: boolean;
  plan_id: string | null;
  plan_name: string | null;
  billing_cycle?: string | null;
  status: string;
  subject_limit?: number;
  pdf_limit: number;
  private_documents_count?: number;
  pdfs_remaining: number;
  podcast_limit: number;
  private_podcasts_used?: number;
  podcasts_remaining: number;
  expires_at?: string | null;
  days_remaining?: number | null;
  features: Record<string, boolean>;
}

export interface SubscriptionCheckoutResponse {
  subscription_id: string;
  order_id: string;
  plan_id: string;
  plan_name: string;
  amount_inr: number;
  amount_paise: number;
  currency: string;
  checkout_mode: "razorpay" | "manual_upi_or_admin" | string;
  razorpay_key_id?: string | null;
}

export interface SubscriptionVerifyRequest {
  order_id: string;
  payment_id: string;
  signature: string;
}

export interface AdminGrantSubscriptionRequest {
  user_id?: string;
  email?: string;
  plan_id: string;
  note?: string;
}

export interface AdminPlanUpdateRequest {
  name?: string;
  amount_inr?: number;
  duration_days?: number;
  pdf_limit?: number;
  podcast_limit?: number;
  popular?: boolean;
  is_active?: boolean;
}

export interface AdminPaymentItem {
  id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  plan_id: string;
  plan_name: string;
  amount_inr: number;
  currency: string;
  pdf_limit: number;
  podcast_limit: number;
  billing_cycle: string;
  status: string;
  payment_provider: string;
  provider_order_id?: string | null;
  provider_payment_id?: string | null;
  starts_at?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
}