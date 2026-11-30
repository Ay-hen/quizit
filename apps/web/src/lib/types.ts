/**
 * Response types, written from the backend services (apps/api/src/modules/*) and docs/api.md.
 */
export type Locale = "fr" | "en";
export type Difficulty = "easy" | "medium" | "hard";
export type Mode = "PRACTICE" | "EXAM";
export type CorrectionMode = "IMMEDIATE" | "AFTER_SUBMISSION";
export type ThemePref = "LIGHT" | "DARK" | "SYSTEM";
export type PerformanceLevel =
  | "excellent"
  | "very_good"
  | "good"
  | "needs_improvement"
  | "keep_practicing";

export type User = {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: string;
  isDemo: boolean;
  emailVerified?: boolean;
  preferredLocale: Locale;
  theme: ThemePref;
  dailyGoal: number;
  createdAt: string;
};

export type Session = { accessToken: string; user: User };

/** Answer of register / resend / forgot-password: what the code screen needs. Same for every email. */
export type OtpChallenge = { email: string; expiresInSeconds: number; resendAfterSeconds: number };

export type Page<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type Named = { slug: string; name: string };
export type DifficultyCounts = { easy: number; medium: number; hard: number };
export type Progress = { answered: number; total: number; percent: number };

export type PublicStats = {
  questions: number;
  categories: number;
  subcategories: number;
  exams: number;
};

export type CategorySummary = {
  id: string;
  slug: string;
  icon: string;
  name: string;
  description: string;
  subcategoryCount: number;
  questionCount: number;
  difficulty: DifficultyCounts;
  progress?: Progress;
};

export type ExamTemplate = {
  id: string;
  slug: string;
  title: string;
  questionCount: number;
  availableQuestions: number;
  difficulty: Difficulty | null;
};

export type CategoryDetail = Omit<CategorySummary, "subcategoryCount"> & {
  subcategories: {
    id: string;
    slug: string;
    name: string;
    questionCount: number;
    difficulty: DifficultyCounts;
    progress?: Progress;
  }[];
  exams: ExamTemplate[];
};

export type PublicQuestion = {
  id: string;
  code: string;
  difficulty: Difficulty;
  tags: string[];
  text: string;
  category: Named;
  subcategory: Named;
  options: { id: string; position: number; text: string }[];
};

// ---------------------------------------------------------------- exams

export type RecommendationReason = {
  code: string;
  text: string;
  params: Record<string, string | number>;
};

export type Bucket = "weak" | "spaced" | "unseen" | "explore";

export type QuestionRecommendation = {
  bucket: Bucket;
  reason: RecommendationReason;
  source: "original" | "past_exam";
  examYear: number | null;
};

export type AttemptQuestion = {
  number: number;
  id: string;
  code: string;
  difficulty: Difficulty;
  tags: string[];
  category: Named;
  subcategory: Named;
  text: string;
  options: { id: string; text: string }[];
  selectedOptionId: string | null;
  recommendation?: QuestionRecommendation;
  reveal?: { correct: boolean; correctOptionId: string | null; explanation: string };
};

export type SessionMix = {
  requested: Record<Bucket, number>;
  actual: Record<Bucket, number>;
};

export type AttemptView = {
  attempt: {
    id: string;
    status: "IN_PROGRESS";
    mode: Mode;
    correctionMode: CorrectionMode;
    locale: Locale;
    difficulty: Difficulty | null;
    randomOrder: boolean;
    timeLimitSeconds: number | null;
    startedAt: string;
    deadline: string | null;
    requestedQuestions: number;
    totalQuestions: number;
    answeredCount: number;
  };
  questions: AttemptQuestion[];
  warnings?: { code: string; requested: number; available: number }[];
  adaptive?: { strategy: "adaptive"; mix: SessionMix };
};

export type SaveAnswerResult = {
  saved: true;
  selectedOptionId: string | null;
  correct?: boolean;
  correctOptionId?: string;
  explanation?: string;
};

export type ScoreSummary = {
  outOf20: number;
  correct: number;
  incorrect: number;
  unanswered: number;
  total: number;
  percent: number;
  level: PerformanceLevel;
};

export type ResultQuestion = {
  number: number;
  id: string;
  code: string;
  difficulty: Difficulty;
  category: Named;
  subcategory: Named;
  text: string;
  options: { id: string; text: string; isCorrect: boolean }[];
  selectedOptionId: string | null;
  correctOptionId: string | null;
  isCorrect: boolean | null;
  explanation: string;
};

export type NewAchievement = { code: string; icon: string; name: string; description: string };

export type RetryPlan = {
  kind: "standard" | "adaptive" | "mistakes";
  examSlug?: string;
  category?: string;
  subcategory?: string;
  difficulty?: Difficulty;
  questionCount: number;
  mode: Mode;
  correctionMode: CorrectionMode;
  timeLimitMinutes?: number;
  randomOrder: true;
};

export type ExamResults = {
  attempt: {
    id: string;
    mode: Mode;
    correctionMode: CorrectionMode;
    locale: Locale;
    difficulty: Difficulty | null;
    startedAt: string;
    submittedAt: string | null;
    durationSeconds: number | null;
    timeLimitSeconds: number | null;
    requestedQuestions?: number;
    /** How to start a fresh attempt like this one (new draw, new shuffle). */
    retry?: RetryPlan;
  };
  score: ScoreSummary;
  byCategory: { slug: string; name: string; correct: number; total: number; percent: number }[];
  questions: ResultQuestion[];
  newAchievements?: NewAchievement[];
};

export type HistoryItem = {
  id: string;
  status: "SUBMITTED" | "IN_PROGRESS";
  mode: Mode;
  correctionMode: CorrectionMode;
  difficulty: Difficulty | null;
  locale: Locale;
  startedAt: string;
  submittedAt: string | null;
  durationSeconds: number | null;
  totalQuestions: number;
  examSlug: string | null;
  title: string | null;
  score: Omit<ScoreSummary, "total"> | null;
};

// ------------------------------------------------------------- progress

export type Overview = {
  totals: {
    questionsAnswered: number;
    answers: number;
    correct: number;
    incorrect: number;
    successRate: number;
    examsCompleted: number;
    averageScore: number | null;
  };
  studyTimeSeconds: number;
  streak: { current: number; longest: number };
  dailyGoal: { target: number; answeredToday: number; percent: number; reached: boolean };
  recentExams: HistoryItem[];
  continueLearning: {
    attemptId: string;
    mode: Mode;
    correctionMode: CorrectionMode;
    startedAt: string;
    timeLimitSeconds: number | null;
    totalQuestions: number;
    answeredCount: number;
  } | null;
  mistakesCount: number;
  bookmarksCount: number;
};

export type DayPoint = { date: string; answered: number; correct: number; successRate: number };

export type Statistics = {
  days: number;
  timezone: string;
  correctVsIncorrect: { correct: number; incorrect: number };
  series: DayPoint[];
  byCategory: { slug: string; name: string; answered: number; correct: number; successRate: number }[];
  exams: { date: string; scoreOutOf20: number }[];
};

export type MasteryStatus = "insufficient_data" | "weak" | "developing" | "strong" | "mastered";

export type MasteryItem = {
  level: "category" | "subcategory" | "topic";
  category: Named | null;
  subcategory: Named | null;
  topic: { key: string; name: string } | null;
  mastery: number;
  confidence: number;
  status: MasteryStatus;
  attempts: number;
  correct: number;
  incorrect: number;
  accuracy: number | null;
  recentAccuracy: number | null;
  consecutiveCorrect: number;
  avgResponseSeconds: number | null;
  lastPracticedAt: string | null;
  nextReviewAt: string | null;
  due: boolean;
  difficulty: {
    target: string;
    handled: Difficulty | null;
    pattern: string;
    byDifficulty: Record<Difficulty, { attempts: number; accuracy: number | null }>;
  };
};

export type WeaknessReport = {
  priorityAreas: MasteryItem[];
  weakCategories: MasteryItem[];
  weakSubcategories: MasteryItem[];
  weakTopics: MasteryItem[];
  frequentlyMisunderstood: MasteryItem[];
  declining: MasteryItem[];
  needsRevision: MasteryItem[];
  difficultyGaps: MasteryItem[];
  strongest: MasteryItem[];
};

export type WeakTopicRow = {
  category: Named;
  subcategory: Named;
  answers: number;
  correct: number;
  successRate: number;
  mistakes: number;
  weak: boolean;
};

export type WeakTopics = {
  thresholdPercent: number;
  minAnswers: number;
  items: WeakTopicRow[];
  mastery: WeaknessReport;
};

export type Revision = {
  mistakes: number;
  unseen: number;
  notReviewedRecently: number;
  staleAfterDays: number;
  weakTopics: WeakTopicRow[];
  dueTopics: MasteryItem[];
  dueTopicsCount: number;
  adaptiveSession: { endpoint: string; sizes: number[] };
};

export type MasteryView = {
  categories?: MasteryItem[];
  subcategories?: MasteryItem[];
  topics?: MasteryItem[];
};

export type LearningProfile = {
  overall: {
    mastery: number | null;
    gradedAnswers: number;
    practicedSubjects: number;
    practicedTopics: number;
    insufficientData: boolean;
  };
  weaknessReport: WeaknessReport;
  settings: { weights: Record<string, number>; minAttemptsForWeakness: number };
};

export type Recommendation = QuestionRecommendation & {
  question: PublicQuestion;
  score: {
    priority: number;
    factors: { weakness: number; revision: number; novelty: number; relevance: number };
    difficultyFit: number;
  };
};

export type Recommendations = {
  items: Recommendation[];
  mix: SessionMix;
  weights: Record<string, number>;
  personalized: boolean;
};

export type Insight = {
  code: string;
  severity: "info" | "warning" | "positive";
  text: string;
  params: Record<string, string | number>;
  action?: { type: "adaptive_session"; questionCount: number; category?: string; subcategory?: string };
};

export type LearningAnalytics = {
  days: number;
  overall: LearningProfile["overall"];
  masteryByCategory: MasteryItem[];
  masteryBySubcategory: MasteryItem[];
  weakestTopics: MasteryItem[];
  strongestTopics: MasteryItem[];
  improvementOverTime: { date: string; overall: number | null; byCategory: Record<string, number> }[];
  accuracyByDifficulty: Record<Difficulty, { attempts: number; correct: number; accuracy: number | null }>;
  questionsOverTime: DayPoint[];
  topicsRequiringRevision: MasteryItem[];
  consistency: {
    activeDays: number;
    totalDays: number;
    activeRatio: number;
    currentStreak: number;
    longestStreakInWindow: number;
  };
  recommendations: Insight[];
};

export type MistakeItem = PublicQuestion & {
  history: {
    timesSeen: number;
    timesCorrect: number;
    lastAnsweredAt: string | null;
    lastWasCorrect: boolean | null;
  };
  reveal?: { correctOptionId: string | null; explanation: string } | null;
};

export type BookmarkItem = PublicQuestion & { bookmarkedAt: string };

export type Achievement = {
  code: string;
  icon: string;
  name: string;
  description: string;
  threshold: number;
  progress: number;
  unlocked: boolean;
  unlockedAt: string | null;
};
