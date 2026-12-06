'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  GraduationCap,
  Loader2,
  MessageCircleQuestion,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Target,
  TrendingUp,
  Wand2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Badge, Notice, PageHeader } from '@/components/ui';
import { apiGet, apiPost } from '@/lib/client';
import type { Actor, CourseOverview, StudyDifficulty } from '@/lib/types';
import { semesterLabel } from '@/lib/format';

interface AIStudyLandingProps {
  actor: Actor;
  courses: CourseOverview[];
  aiEnabled: boolean;
}

interface StudySessionSummary {
  id: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  materialId: string | null;
  materialTitle: string | null;
  topic: string;
  updatedAt: string;
  type: 'independent' | 'material';
}

interface IndependentTopic {
  id: string;
  sessionId: string | null;
  courseId: string;
  topic: string;
  difficulty: StudyDifficulty;
  createdAt: string;
  lastStudiedAt: string;
  explanationsCount: number;
  flashcardDecksCount: number;
  quizAttemptsCount: number;
}

const DIFFICULTY_LABEL: Record<StudyDifficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

const DIFFICULTY_TONE: Record<StudyDifficulty, 'ok' | 'warn' | 'danger'> = {
  easy: 'ok',
  medium: 'warn',
  hard: 'danger',
};

function LoadingSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className="cv-skeleton h-4 w-full" style={{ width: i === lines - 1 ? '60%' : '100%' }} />
      ))}
    </div>
  );
}

function ErrorBanner({ message, onRetry, retryLabel = 'Try again' }: { message: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <Notice tone="danger" title="Unable to load">
      <p className="mt-1">{message}</p>
      {onRetry ? <button type="button" className="cv-btn cv-btn-secondary mt-2 px-2.5 py-1 text-xs" onClick={onRetry}>{retryLabel}</button> : null}
    </Notice>
  );
}

function CourseSelect({
  courses,
  selectedCourseId,
  onChange,
  disabled,
}: {
  courses: CourseOverview[];
  selectedCourseId: string | '';
  onChange: (courseId: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="text-xs text-muted">
      <span className="block mb-1 font-medium text-navy">Select Course</span>
      <select
        className="cv-input w-full text-sm"
        value={selectedCourseId}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled || courses.length === 0}
      >
        <option value="">Choose a course…</option>
        {courses.map((course) => (
          <option key={course.id} value={course.id}>
            {course.courseName} {course.courseCode ? `(${course.courseCode})` : ''} · {semesterLabel(course.semester)} {course.academicYear}
          </option>
        ))}
      </select>
      {courses.length === 0 && <p className="mt-1 text-xs text-faint">No courses available. Enrol in a course first.</p>}
    </label>
  );
}

function TopicInput({
  value,
  onChange,
  onSubmit,
  disabled,
  placeholder = 'Enter a topic you want to study (e.g. "Big-O notation", "Photosynthesis", "French Revolution")',
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label className="text-xs text-muted">
        <span className="block mb-1 font-medium text-navy">Topic</span>
        <textarea
          className="cv-input w-full text-sm min-h-[72px] resize-y"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && onSubmit()}
          placeholder={placeholder}
          disabled={disabled}
          rows={3}
        />
      </label>
      <p className="text-[11px] text-faint">Press Enter to start, or choose an action below.</p>
    </div>
  );
}

function ActionCard({
  icon: Icon,
  title,
  description,
  onClick,
  disabled,
  busy,
  primary = false,
  children,
}: {
  icon: typeof Sparkles;
  title: string;
  description: string;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  primary?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className={`flex flex-col items-start gap-2 rounded-xl border p-4 transition ${primary ? 'border-accent/30 bg-accent-soft/20' : 'border-line bg-surface hover:border-line-strong'} ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
    >
      <div className="flex items-center gap-2">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${primary ? 'bg-accent-soft text-accent' : 'bg-navy text-white'}`}>
          <Icon size={18} />
        </span>
        <div>
          <p className="font-semibold text-navy">{title}</p>
          <p className="text-xs text-muted">{description}</p>
        </div>
      </div>
      {children}
      {busy && <Loader2 size={16} className="animate-spin text-accent ml-auto" />}
    </button>
  );
}

function RecentActivityItem({ session }: { session: StudySessionSummary }) {
  const isMaterial = session.type === 'material';
  return (
    <Link
      href={isMaterial ? `/materials/${session.materialId}` : `/ai-study/tutor/${session.id}`}
      className="flex items-center gap-3 rounded-lg border border-line bg-surface p-3 hover:border-line-strong transition"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft/50 text-accent">
        {isMaterial ? <BookOpen size={18} /> : <Brain size={18} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-navy truncate">{session.topic}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-faint">
          <span>{session.courseName} {session.courseCode ? `(${session.courseCode})` : ''}</span>
          {session.materialTitle && <span>· {session.materialTitle}</span>}
          <span>· {new Date(session.updatedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
        </p>
      </div>
      <ArrowRight size={16} className="text-faint shrink-0" />
    </Link>
  );
}

function ContinueLearningItem({ session }: { session: IndependentTopic }) {
  const href = session.sessionId
    ? `/ai-study/topic/${session.sessionId}`
    : `/ai-study?course=${session.courseId}&topic=${encodeURIComponent(session.topic)}`;
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-lg border border-line bg-surface p-3 hover:border-line-strong transition"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-navy/10 text-navy">
        <Target size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-navy truncate">{session.topic}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-faint">
          <Badge tone={DIFFICULTY_TONE[session.difficulty]}>{DIFFICULTY_LABEL[session.difficulty]}</Badge>
          <span>{session.explanationsCount} explanations</span>
          <span>· {session.flashcardDecksCount} decks</span>
          <span>· {session.quizAttemptsCount} quizzes</span>
          <span>· Last: {new Date(session.lastStudiedAt).toLocaleString(undefined, { day: 'numeric', month: 'short' })}</span>
        </p>
      </div>
      <ArrowRight size={16} className="text-faint shrink-0" />
    </Link>
  );
}

export function AIStudyLanding({ actor, courses, aiEnabled }: AIStudyLandingProps) {
  const router = useRouter();
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [topicInput, setTopicInput] = useState('');
  const [difficulty, setDifficulty] = useState<StudyDifficulty>('medium');
  const [recentSessions, setRecentSessions] = useState<StudySessionSummary[]>([]);
  const [continueLearning, setContinueLearning] = useState<IndependentTopic[]>([]);
  const [loading, setLoading] = useState({ recent: true, continue: true });
  const [error, setError] = useState<{ recent?: string; continue?: string; action?: string }>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const c = params.get('course');
    const t = params.get('topic');
    if (c) setSelectedCourseId(c);
    if (t) setTopicInput(t);
  }, []);

  const loadRecentSessions = useCallback(async () => {
    try {
      const result = await apiGet<{ sessions: StudySessionSummary[] }>('/api/ai-study/recent');
      if (result.ok && result.data) {
        setRecentSessions(result.data.sessions);
      } else {
        setError((prev) => ({ ...prev, recent: result.error ?? 'Could not load recent activity.' }));
      }
    } catch {
      setError((prev) => ({ ...prev, recent: 'Network error loading recent activity.' }));
    } finally {
      setLoading((prev) => ({ ...prev, recent: false }));
    }
  }, []);

  const loadContinueLearning = useCallback(async () => {
    try {
      const result = await apiGet<{ topics: IndependentTopic[] }>('/api/ai-study/continue');
      if (result.ok && result.data) {
        setContinueLearning(result.data.topics);
      } else {
        setError((prev) => ({ ...prev, continue: result.error ?? 'Could not load your study topics.' }));
      }
    } catch {
      setError((prev) => ({ ...prev, continue: 'Network error loading study topics.' }));
    } finally {
      setLoading((prev) => ({ ...prev, continue: false }));
    }
  }, []);

  useEffect(() => {
    loadRecentSessions();
    loadContinueLearning();
  }, [loadRecentSessions, loadContinueLearning]);

  const launchAction = async (
    action: 'tutor' | 'simplify' | 'flashcards' | 'quiz',
    endpoint: string,
    destinationPrefix: string,
    fallbackError: string,
  ) => {
    if (!selectedCourseId || !topicInput.trim()) return;
    setBusyAction(action);
    setError((prev) => ({ ...prev, action: undefined }));
    try {
      const result = await apiPost<{ sessionId: string }>(endpoint, {
        courseId: selectedCourseId,
        topic: topicInput.trim(),
        difficulty,
      });
      if (result.ok && result.data) {
        router.push(`${destinationPrefix}/${result.data.sessionId}`);
      } else {
        setError((prev) => ({ ...prev, action: result.error ?? fallbackError }));
      }
    } catch {
      setError((prev) => ({ ...prev, action: 'Network error. Please try again.' }));
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartTutor = () =>
    launchAction('tutor', '/api/ai-study/tutor/start', '/ai-study/tutor', 'Could not start AI tutor.');

  const handleSimplify = () =>
    launchAction('simplify', '/api/ai-study/simplify', '/ai-study/topic', 'Could not simplify topic.');

  const handleFlashcards = () =>
    launchAction('flashcards', '/api/ai-study/flashcards', '/ai-study/flashcards', 'Could not create flashcards.');

  const handleQuiz = () =>
    launchAction('quiz', '/api/ai-study/quiz', '/ai-study/quiz', 'Could not create quiz.');

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="AI Study"
        title="Your Personal Study Space"
        description="Learn independently with AI-powered explanations, flashcards, and practice quizzes — with or without uploaded lecture materials."
        actions={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-accent-soft/50 px-2.5 py-1 text-xs text-accent">
            <Sparkles size={12} />
            Powered by Gemini
          </span>
        }
      />

      {!aiEnabled ? (
        <Notice tone="info" title="Gemini API key required">
          Set <code className="font-mono text-xs">GEMINI_API_KEY</code> on the server to enable AI-powered study tools.
          You can still browse your existing study sessions below.
        </Notice>
      ) : null}

      <section aria-labelledby="independent-learning-heading" className="space-y-4">
        <h2 id="independent-learning-heading" className="flex items-center gap-2 text-lg font-semibold text-navy">
          <Brain size={20} className="text-accent" />
          Independent Learning
        </h2>
        <p className="text-sm text-muted">
          Enter any topic and let AI explain it, create flashcards, or generate practice quizzes — no lecture upload required.
        </p>

        <div className="grid gap-4 md:grid-cols-[1fr_320px]">
          <div className="cv-card p-5 space-y-4">
            <div className="flex flex-col gap-4">
              <CourseSelect
                courses={courses}
                selectedCourseId={selectedCourseId}
                onChange={setSelectedCourseId}
              />
              <TopicInput
                value={topicInput}
                onChange={setTopicInput}
                onSubmit={handleStartTutor}
                disabled={!aiEnabled}
              />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-navy">Difficulty:</span>
                {(['easy', 'medium', 'hard'] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setDifficulty(level)}
                    className={`cv-btn px-2.5 py-1 text-xs ${
                      difficulty === level ? 'cv-btn-primary' : 'cv-btn-secondary'
                    }`}
                  >
                    {DIFFICULTY_LABEL[level]}
                  </button>
                ))}
              </div>
              {error.action ? (
                <Notice tone="danger" title="Could not start study session">
                  <p className="mt-1">{error.action}</p>
                </Notice>
              ) : null}
            </div>

            <div className="pt-2 border-t border-line">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted mb-3">Choose how to study this topic</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <ActionCard
                  icon={MessageCircleQuestion}
                  title="AI Tutor"
                  description="Chat with an AI tutor about this topic. Ask follow-up questions and get step-by-step explanations."
                  onClick={handleStartTutor}
                  disabled={!selectedCourseId || !topicInput.trim() || !aiEnabled}
                  busy={busyAction === 'tutor'}
                  primary
                />
                <ActionCard
                  icon={Wand2}
                  title="Simplify Topic"
                  description="Get a beginner-friendly explanation with key terms, examples, and exam points."
                  onClick={handleSimplify}
                  disabled={!selectedCourseId || !topicInput.trim() || !aiEnabled}
                  busy={busyAction === 'simplify'}
                />
                <ActionCard
                  icon={BookOpen}
                  title="Generate Flashcards"
                  description="Create a deck of key terms and concepts for spaced-repetition revision."
                  onClick={handleFlashcards}
                  disabled={!selectedCourseId || !topicInput.trim() || !aiEnabled}
                  busy={busyAction === 'flashcards'}
                />
                <ActionCard
                  icon={Target}
                  title="Practice Quiz"
                  description="Generate a multiple-choice quiz to test your understanding."
                  onClick={handleQuiz}
                  disabled={!selectedCourseId || !topicInput.trim() || !aiEnabled}
                  busy={busyAction === 'quiz'}
                />
              </div>
            </div>
          </div>

          <aside className="cv-card p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-navy">Your Courses</h3>
              <p className="mt-1 text-xs text-muted">
                {courses.length === 0
                  ? 'Enrol in courses to enable independent study.'
                  : `${courses.length} course${courses.length === 1 ? '' : 's'} available for study.`}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-canvas/30 p-3">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-navy">
                <GraduationCap size={13} /> How it works
              </h4>
              <ol className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
                <li className="flex gap-2"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-semibold text-accent">1</span> Select a course you&apos;re enrolled in.</li>
                <li className="flex gap-2"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-semibold text-accent">2</span> Type any topic you want to learn.</li>
                <li className="flex gap-2"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-semibold text-accent">3</span> Choose how to study: chat, simplify, flashcards, or quiz.</li>
                <li className="flex gap-2"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-semibold text-accent">4</span> Your session is saved automatically for later review.</li>
              </ol>
            </div>
            {courses.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Quick start</h4>
                {courses.slice(0, 3).map((course) => (
                  <button
                    key={course.id}
                    type="button"
                    onClick={() => setSelectedCourseId(course.id)}
                    className="w-full text-left rounded-lg border border-line bg-surface p-2 hover:border-line-strong transition"
                  >
                    <p className="text-sm font-medium text-navy truncate">{course.courseName}</p>
                    <p className="text-[11px] text-faint">{course.courseCode ? `${course.courseCode} · ` : ''}{semesterLabel(course.semester)} {course.academicYear}</p>
                  </button>
                ))}
                {courses.length > 3 && (
                  <Link href="/courses" className="block text-center text-xs text-accent hover:underline py-1">
                    View all {courses.length} courses
                  </Link>
                )}
              </div>
            )}
          </aside>
        </div>
      </section>

      <section aria-labelledby="recent-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="recent-heading" className="flex items-center gap-2 text-lg font-semibold text-navy">
            <Clock size={20} className="text-accent" />
            Recent Study Activity
          </h2>
          <button
            type="button"
            className="cv-btn cv-btn-ghost px-2.5 py-1 text-xs"
            onClick={loadRecentSessions}
            disabled={loading.recent}
          >
            <RotateCcw size={12} className={loading.recent ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>

        {loading.recent ? (
          <div className="cv-card p-5">
            <LoadingSkeleton lines={5} />
          </div>
        ) : error.recent ? (
          <ErrorBanner message={error.recent} onRetry={loadRecentSessions} />
        ) : recentSessions.length === 0 ? (
          <div className="cv-card p-6 text-center">
            <Brain size={32} className="mx-auto text-faint" />
            <h3 className="mt-3 text-sm font-semibold text-navy">No recent activity</h3>
            <p className="mt-1 text-sm text-muted">Start a study session above to see your history here.</p>
          </div>
        ) : (
          <div className="cv-card overflow-hidden">
            <div className="space-y-1 p-4">
              {recentSessions.slice(0, 10).map((session) => (
                <RecentActivityItem key={session.id} session={session} />
              ))}
            </div>
            {recentSessions.length > 10 && (
              <div className="border-t border-line px-4 py-3 text-center">
                <span className="text-xs text-faint">Showing 10 of {recentSessions.length} sessions</span>
              </div>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="continue-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="continue-heading" className="flex items-center gap-2 text-lg font-semibold text-navy">
            <TrendingUp size={20} className="text-accent" />
            Continue Learning
          </h2>
          <button
            type="button"
            className="cv-btn cv-btn-ghost px-2.5 py-1 text-xs"
            onClick={loadContinueLearning}
            disabled={loading.continue}
          >
            <RotateCcw size={12} className={loading.continue ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>

        {loading.continue ? (
          <div className="cv-card p-5">
            <LoadingSkeleton lines={5} />
          </div>
        ) : error.continue ? (
          <ErrorBanner message={error.continue} onRetry={loadContinueLearning} />
        ) : continueLearning.length === 0 ? (
          <div className="cv-card p-6 text-center">
            <Target size={32} className="mx-auto text-faint" />
            <h3 className="mt-3 text-sm font-semibold text-navy">No saved topics yet</h3>
            <p className="mt-1 text-sm text-muted">Your independent study topics will appear here for quick access.</p>
          </div>
        ) : (
          <div className="cv-card overflow-hidden">
            <div className="space-y-1 p-4">
              {continueLearning.slice(0, 10).map((topic) => (
                <ContinueLearningItem key={topic.id} session={topic} />
              ))}
            </div>
            {continueLearning.length > 10 && (
              <div className="border-t border-line px-4 py-3 text-center">
                <span className="text-xs text-faint">Showing 10 of {continueLearning.length} topics</span>
              </div>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="material-heading" className="space-y-4">
        <h2 id="material-heading" className="flex items-center gap-2 text-lg font-semibold text-navy">
          <BookOpen size={20} className="text-accent" />
          Material-Based Study
        </h2>
        <p className="text-sm text-muted">
          Continue studying from your uploaded lecture materials with full AI assistance.
        </p>
        <div className="cv-card p-5">
          <Link
            href="/materials"
            className="flex items-center gap-3 rounded-lg border border-line bg-canvas/30 p-4 hover:border-line-strong transition"
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <BookOpen size={24} />
            </span>
            <div>
              <p className="font-semibold text-navy">Browse Course Materials</p>
              <p className="mt-0.5 text-sm text-muted">Open any approved material to simplify slides, explore topics, create flashcards, take quizzes, and chat with the AI tutor.</p>
            </div>
            <ArrowRight size={20} className="ml-auto text-faint shrink-0" />
          </Link>
        </div>
      </section>
    </div>
  );
}