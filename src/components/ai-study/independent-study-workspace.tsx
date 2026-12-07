'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Eye,
  GraduationCap,
  Layers,
  Lightbulb,
  ListOrdered,
  ListTree,
  Loader2,
  MessageCircleQuestion,
  Plus,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Wand2,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { Badge, Notice, PageHeader } from '@/components/ui';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/client';
import { formatDateTime } from '@/lib/format';
import type {
  Flashcard,
  FlashcardDeck,
  FlashcardDeckSummary,
  FlashcardReviewResult,
  QuizAttempt,
  QuizAttemptSummary,
  QuizQuestionKind,
  StudyChatMessage,
  StudyDifficulty,
  StudyExplanation,
  StudyExplanationKind,
  StudyTopic,
  StudyWorkspace,
} from '@/lib/types';

export type IndependentStudyTab = 'simplify' | 'chat' | 'flashcards' | 'quiz' | 'progress';

interface IndependentWorkspaceData extends StudyWorkspace {
  courseName: string;
  courseCode: string | null;
}

interface PreviewCard {
  front: string;
  back: string;
  example: string | null;
  sourceRef: string | null;
}

const TABS: Array<{ id: IndependentStudyTab; label: string; icon: typeof Sparkles }> = [
  { id: 'simplify', label: 'Simplify & Topics', icon: Wand2 },
  { id: 'chat', label: 'AI Tutor', icon: MessageCircleQuestion },
  { id: 'flashcards', label: 'Flashcards', icon: Layers },
  { id: 'quiz', label: 'Practice Quiz', icon: CircleHelp },
  { id: 'progress', label: 'Study History', icon: TrendingUp },
];

const FOLLOW_UPS: Array<{ kind: StudyExplanationKind; label: string; icon: typeof Sparkles }> = [
  { kind: 'overview', label: 'Overview', icon: Sparkles },
  { kind: 'simpler', label: 'Simpler', icon: Wand2 },
  { kind: 'example', label: 'Example', icon: Lightbulb },
  { kind: 'steps', label: 'Step by step', icon: ListOrdered },
  { kind: 'define', label: 'Key terms', icon: BookOpenCheck },
  { kind: 'why', label: 'Why it matters', icon: Target },
  { kind: 'summary', label: 'Summary', icon: GraduationCap },
];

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

export function IndependentStudyWorkspace({
  sessionId,
  aiEnabled,
  initialTab = 'simplify',
}: {
  sessionId: string;
  aiEnabled: boolean;
  initialTab?: IndependentStudyTab;
}) {
  const [workspace, setWorkspace] = useState<IndependentWorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<IndependentStudyTab>(initialTab);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [explanations, setExplanations] = useState<Record<string, StudyExplanation>>({});

  const base = `/api/ai-study/session/${sessionId}`;

  const refresh = useCallback(async () => {
    const result = await apiGet<{ workspace: IndependentWorkspaceData }>(base);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not load this study session.');
      setLoading(false);
      return;
    }
    setWorkspace(result.data.workspace);
    setError(null);
    setLoading(false);
  }, [base]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!workspace) return;
    const known: Record<string, StudyExplanation> = {};
    for (const topic of workspace.topics) {
      if (topic.overview) known[`${topic.id}:overview`] = topic.overview;
    }
    setExplanations((current) => ({ ...known, ...current }));
    setSelectedTopicId((current) => current ?? workspace.topics[0]?.id ?? null);
  }, [workspace]);

  const selectedTopic = useMemo(
    () => workspace?.topics.find((topic) => topic.id === selectedTopicId) ?? workspace?.topics[0] ?? null,
    [workspace, selectedTopicId],
  );

  async function markTopic(topicId: string, completed: boolean) {
    const result = await apiPatch(`${base}/topics/${topicId}`, { completed });
    if (!result.ok) {
      setError(result.error ?? 'Could not update the topic.');
      return;
    }
    await refresh();
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="AI Study" title="Opening your study session…" />
        <div className="cv-card space-y-3 p-5">
          <div className="cv-skeleton h-6 w-1/3" />
          <div className="cv-skeleton h-4 w-2/3" />
          <div className="cv-skeleton h-48 w-full" />
        </div>
      </div>
    );
  }

  if (!workspace) {
    return (
      <div className="space-y-4">
        <PageHeader
          eyebrow="AI Study"
          title="Study Session Unavailable"
          actions={
            <Link href="/ai-study" className="cv-btn cv-btn-secondary px-3 py-1.5 text-xs">
              <ChevronLeft size={14} /> Back to AI Study
            </Link>
          }
        />
        <Notice tone="danger" title="Unable to load study session">
          <p className="mt-1">{error ?? 'This study session could not be found.'}</p>
          <button
            type="button"
            className="cv-btn cv-btn-secondary mt-2 px-2.5 py-1 text-xs"
            onClick={() => void refresh()}
          >
            Try again
          </button>
        </Notice>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="AI Study · Independent Session"
        title={workspace.session.topic ?? 'Study Session'}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Link href={`/courses/${workspace.session.courseId}`} className="text-accent hover:underline">
              {workspace.courseName} {workspace.courseCode ? `(${workspace.courseCode})` : ''}
            </Link>
            {workspace.session.difficulty ? (
              <Badge tone={DIFFICULTY_TONE[workspace.session.difficulty]}>
                {DIFFICULTY_LABEL[workspace.session.difficulty]}
              </Badge>
            ) : null}
            <span>· {workspace.topics.length} subtopics</span>
            <span>· {workspace.decks.length} decks</span>
            <span>· {workspace.progress.quizzesTaken} quizzes</span>
          </span>
        }
        actions={
          <Link href="/ai-study" className="cv-btn cv-btn-secondary px-3 py-1.5 text-xs">
            <ChevronLeft size={14} /> Back to AI Study
          </Link>
        }
      />

      {!aiEnabled ? (
        <Notice tone="info" title="Gemini API key required">
          Set <code className="font-mono text-xs">GEMINI_API_KEY</code> on the server to generate new
          explanations, tutor answers, flashcards, or quizzes. You can still review saved content.
        </Notice>
      ) : null}

      {error ? (
        <Notice tone="danger" title="Something went wrong">
          <p className="mt-1">{error}</p>
        </Notice>
      ) : null}

      <section className="cv-card p-4 sm:p-5">
        <div
          className="flex gap-1.5 overflow-x-auto pb-1"
          role="tablist"
          aria-label="Independent study sections"
        >
          {TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`cv-btn shrink-0 px-3 py-1.5 text-xs ${
                  active ? 'cv-btn-primary' : 'cv-btn-secondary'
                }`}
                onClick={() => {
                  setTab(item.id);
                  setError(null);
                }}
              >
                <Icon size={14} />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="mt-5">
          {tab === 'simplify' ? (
            <SimplifyTopicsPanel
              base={base}
              topics={workspace.topics}
              selectedTopic={selectedTopic}
              selectedTopicId={selectedTopicId}
              onSelectTopic={setSelectedTopicId}
              explanations={explanations}
              setExplanations={setExplanations}
              onMarkTopic={markTopic}
              setError={setError}
              aiEnabled={aiEnabled}
            />
          ) : null}

          {tab === 'chat' ? (
            <IndependentChatPanel
              base={base}
              studyTopic={workspace.session.topic ?? 'this topic'}
              setError={setError}
              aiEnabled={aiEnabled}
            />
          ) : null}

          {tab === 'flashcards' ? (
            <IndependentFlashcardsPanel
              base={base}
              workspace={workspace}
              refresh={refresh}
              setError={setError}
              aiEnabled={aiEnabled}
            />
          ) : null}

          {tab === 'quiz' ? (
            <IndependentQuizPanel
              base={base}
              workspace={workspace}
              refresh={refresh}
              setError={setError}
              aiEnabled={aiEnabled}
            />
          ) : null}

          {tab === 'progress' ? (
            <IndependentProgressPanel workspace={workspace} onOpenTopic={(id) => {
              setSelectedTopicId(id);
              setTab('simplify');
            }} />
          ) : null}
        </div>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Simplify & Topics                                                           */
/* -------------------------------------------------------------------------- */

function SimplifyTopicsPanel({
  base,
  topics,
  selectedTopic,
  selectedTopicId,
  onSelectTopic,
  explanations,
  setExplanations,
  onMarkTopic,
  setError,
  aiEnabled,
}: {
  base: string;
  topics: StudyTopic[];
  selectedTopic: StudyTopic | null;
  selectedTopicId: string | null;
  onSelectTopic: (id: string) => void;
  explanations: Record<string, StudyExplanation>;
  setExplanations: React.Dispatch<React.SetStateAction<Record<string, StudyExplanation>>>;
  onMarkTopic: (topicId: string, completed: boolean) => Promise<void>;
  setError: (message: string | null) => void;
  aiEnabled: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [activeKind, setActiveKind] = useState<StudyExplanationKind>('overview');

  const key = selectedTopic ? `${selectedTopic.id}:${activeKind}` : null;
  const explanation = key ? explanations[key] ?? null : null;

  const loadExplanation = useCallback(
    async (topicId: string, kind: StudyExplanationKind, force = false) => {
      const cacheKey = `${topicId}:${kind}`;
      if (!force && explanations[cacheKey]) return;
      if (!aiEnabled) return;
      setBusy(cacheKey);
      setError(null);
      const result = await apiPost<{ explanation: StudyExplanation }>(
        `${base}/topics/${topicId}/explanations`,
        { kind, refresh: force },
      );
      setBusy(null);
      if (!result.ok || !result.data) {
        setError(result.error ?? 'Could not explain this topic.');
        return;
      }
      setExplanations((current) => ({ ...current, [cacheKey]: result.data!.explanation }));
    },
    [aiEnabled, base, explanations, setError, setExplanations],
  );

  useEffect(() => {
    if (selectedTopic) void loadExplanation(selectedTopic.id, 'overview');
  }, [selectedTopic, loadExplanation]);

  if (topics.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong bg-canvas/30 p-6 text-center text-sm text-muted">
        <ListTree size={28} className="mx-auto text-faint" />
        <p className="mt-2">No subtopics were generated for this session yet.</p>
      </div>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,250px)_minmax(0,1fr)]">
      <aside className="min-w-0">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Subtopics</h3>
        <nav className="mt-2 flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
          {topics.map((topic) => {
            const active = topic.id === selectedTopic?.id;
            return (
              <button
                key={topic.id}
                type="button"
                onClick={() => {
                  setActiveKind('overview');
                  onSelectTopic(topic.id);
                }}
                className={`flex min-w-[180px] items-start gap-2 rounded-lg border px-3 py-2 text-left text-xs transition lg:min-w-0 ${
                  active
                    ? 'border-accent/30 bg-accent-soft/50 text-navy'
                    : 'border-line bg-surface text-muted hover:border-line-strong'
                }`}
              >
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface text-[10px] font-semibold text-faint">
                  {topic.position + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{topic.title}</span>
                  <span className="mt-0.5 flex items-center gap-1 text-[10px] text-faint">
                    <Badge tone={DIFFICULTY_TONE[topic.difficulty]}>
                      {DIFFICULTY_LABEL[topic.difficulty]}
                    </Badge>
                    {topic.completed ? <Check size={11} className="text-ok" /> : null}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
      </aside>

      <div className="min-w-0">
        {selectedTopic ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-navy">{selectedTopic.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted">{selectedTopic.description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  className={`cv-btn px-2.5 py-1 text-xs ${
                    selectedTopic.completed ? 'cv-btn-secondary text-ok' : 'cv-btn-ghost'
                  }`}
                  onClick={() => void onMarkTopic(selectedTopic.id, !selectedTopic.completed)}
                >
                  <CheckCircle2 size={13} />
                  {selectedTopic.completed ? 'Studied' : 'Mark studied'}
                </button>
                <button
                  type="button"
                  className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs disabled:opacity-50"
                  disabled={busy !== null || !aiEnabled}
                  onClick={() => void loadExplanation(selectedTopic.id, activeKind, true)}
                >
                  <RotateCcw size={12} /> Regenerate
                </button>
              </div>
            </div>

            {selectedTopic.learningObjectives.length > 0 ? (
              <div className="rounded-lg border border-line bg-canvas/30 p-3">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold text-navy">
                  <Target size={13} /> Learning objectives
                </h4>
                <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-muted">
                  {selectedTopic.learningObjectives.map((objective) => (
                    <li key={objective} className="flex gap-1.5">
                      <Check size={12} className="mt-0.5 shrink-0 text-ok" />
                      <span>{objective}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div>
              <div className="flex flex-wrap gap-1.5">
                {FOLLOW_UPS.map((item) => {
                  const Icon = item.icon;
                  const cacheKey = `${selectedTopic.id}:${item.kind}`;
                  const active = activeKind === item.kind;
                  return (
                    <button
                      key={item.kind}
                      type="button"
                      className={`cv-btn px-2.5 py-1 text-xs ${
                        active ? 'cv-btn-primary' : 'cv-btn-secondary'
                      }`}
                      disabled={busy !== null}
                      onClick={() => {
                        setActiveKind(item.kind);
                        void loadExplanation(selectedTopic.id, item.kind);
                      }}
                    >
                      <Icon size={12} />
                      {item.label}
                      {explanations[cacheKey] ? <Check size={10} className="text-ok" /> : null}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3">
                {busy === `${selectedTopic.id}:${activeKind}` ? (
                  <div className="rounded-lg border border-line bg-canvas/30 p-4">
                    <p className="flex items-center gap-2 text-xs text-muted">
                      <Loader2 size={14} className="animate-spin" />
                      Generating explanation…
                    </p>
                  </div>
                ) : explanation ? (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-line bg-surface p-4">
                      <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                        {explanation.content}
                      </div>
                    </div>

                    {explanation.terminology.length > 0 ? (
                      <div className="rounded-lg border border-line bg-canvas/30 p-3">
                        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-navy">
                          <BookOpenCheck size={13} /> Key terminology
                        </h4>
                        <dl className="mt-2 space-y-2">
                          {explanation.terminology.map((item) => (
                            <div key={item.term} className="text-xs leading-relaxed">
                              <dt className="font-semibold text-navy">{item.term}</dt>
                              <dd className="text-muted">{item.definition}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    ) : null}

                    {explanation.realWorldExamples.length > 0 ? (
                      <div className="rounded-lg border border-line bg-canvas/30 p-3">
                        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-navy">
                          <Lightbulb size={13} /> Real-world examples
                        </h4>
                        <ul className="mt-2 space-y-2">
                          {explanation.realWorldExamples.map((example) => (
                            <li key={`${example.title}-${example.explanation.slice(0, 16)}`} className="text-xs leading-relaxed">
                              <p className="font-semibold text-navy">{example.title}</p>
                              <p className="text-muted">{example.explanation}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {explanation.examPoints.length > 0 ? (
                      <div className="rounded-lg border border-warn/30 bg-warn-soft/40 p-3">
                        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-navy">
                          <GraduationCap size={13} /> Likely exam points
                        </h4>
                        <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-muted">
                          {explanation.examPoints.map((point) => (
                            <li key={point} className="flex gap-1.5">
                              <ArrowRight size={11} className="mt-0.5 shrink-0" />
                              <span>{point}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {explanation.summary ? (
                      <div className="rounded-lg border border-accent/20 bg-accent-soft/40 p-3">
                        <h4 className="text-xs font-semibold text-navy">Remember this</h4>
                        <p className="mt-1 text-xs leading-relaxed text-muted">{explanation.summary}</p>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-line-strong bg-canvas/30 p-4 text-sm text-muted">
                    Choose an explanation style above to simplify this subtopic, see examples, or walk through it step by step.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* AI Tutor Chat                                                               */
/* -------------------------------------------------------------------------- */

function IndependentChatPanel({
  base,
  studyTopic,
  setError,
  aiEnabled,
}: {
  base: string;
  studyTopic: string;
  setError: (message: string | null) => void;
  aiEnabled: boolean;
}) {
  const [messages, setMessages] = useState<StudyChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await apiGet<{ messages: StudyChatMessage[] }>(`${base}/chat`);
      if (cancelled) return;
      setLoading(false);
      if (!result.ok || !result.data) {
        setError(result.error ?? 'Could not load chat history.');
        return;
      }
      setMessages(result.data.messages);
    })();
    return () => {
      cancelled = true;
    };
  }, [base, setError]);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy || !aiEnabled) return;
    setBusy(true);
    setError(null);
    setQuestion('');
    const optimistic: StudyChatMessage = {
      id: `temp-${Date.now()}`,
      role: 'user',
      content: trimmed,
      lectureContent: null,
      extraContext: null,
      sourceRefs: [],
      createdAt: new Date().toISOString(),
    };
    setMessages((current) => [...current, optimistic]);

    const result = await apiPost<{ messages: StudyChatMessage[]; answer: StudyChatMessage }>(
      `${base}/chat`,
      { question: trimmed },
    );
    setBusy(false);
    if (!result.ok || !result.data) {
      setMessages((current) => current.filter((item) => item.id !== optimistic.id));
      setQuestion(trimmed);
      setError(result.error ?? 'Could not get an answer.');
      return;
    }
    setMessages((current) => [
      ...current.filter((item) => item.id !== optimistic.id),
      ...result.data!.messages,
    ]);
  }

  return (
    <div className="space-y-3">
      {loading ? (
        <p className="flex items-center gap-2 text-xs text-muted">
          <Loader2 size={14} className="animate-spin" /> Loading conversation…
        </p>
      ) : messages.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-canvas/30 p-4">
          <p className="text-xs font-medium text-muted">Try asking about {studyTopic}:</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[
              `Explain ${studyTopic} in simple terms.`,
              'Give me a concrete real-world example.',
              'Walk me through this step by step.',
              'What are the most likely exam questions on this topic?',
            ].map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="cv-btn cv-btn-secondary px-2.5 py-1 text-left text-xs"
                disabled={busy || !aiEnabled}
                onClick={() => void send(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ul className="max-h-[440px] space-y-2.5 overflow-y-auto pr-1">
          {messages.map((message) => (
            <li
              key={message.id}
              className={`rounded-lg border px-3 py-2.5 text-sm leading-relaxed ${
                message.role === 'user'
                  ? 'ml-6 border-accent/20 bg-accent-soft/40 text-navy'
                  : 'mr-2 border-line bg-surface text-ink'
              }`}
            >
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-faint">
                {message.role === 'user' ? 'You' : 'AI Tutor'}
              </p>
              <p className="whitespace-pre-wrap break-words">
                {message.role === 'assistant'
                  ? message.lectureContent ?? message.content
                  : message.content}
              </p>
              {message.extraContext ? (
                <div className="mt-2 rounded-md border border-line bg-canvas/50 px-2.5 py-2 text-xs text-muted">
                  <span className="font-semibold text-navy">Additional context:</span>{' '}
                  {message.extraContext}
                </div>
              ) : null}
            </li>
          ))}
          {busy ? (
            <li className="mr-2 flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-muted">
              <Loader2 size={14} className="animate-spin" /> Thinking…
            </li>
          ) : null}
        </ul>
      )}

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          void send(question);
        }}
      >
        <input
          type="text"
          className="cv-input flex-1 text-sm"
          value={question}
          maxLength={2000}
          placeholder={`Ask a follow-up question about ${studyTopic}…`}
          disabled={busy || !aiEnabled}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button
          type="submit"
          className="cv-btn cv-btn-primary shrink-0 px-3.5 py-2 text-sm"
          disabled={busy || !question.trim() || !aiEnabled}
        >
          <Send size={15} /> Ask
        </button>
      </form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Flashcards                                                                  */
/* -------------------------------------------------------------------------- */

function IndependentFlashcardsPanel({
  base,
  workspace,
  refresh,
  setError,
  aiEnabled,
}: {
  base: string;
  workspace: IndependentWorkspaceData;
  refresh: () => Promise<void>;
  setError: (message: string | null) => void;
  aiEnabled: boolean;
}) {
  const [config, setConfig] = useState<{
    topicId: string;
    count: number;
    difficulty: StudyDifficulty;
    name: string;
  }>({ topicId: '', count: 8, difficulty: 'medium', name: '' });
  const [preview, setPreview] = useState<PreviewCard[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [activeDeck, setActiveDeck] = useState<FlashcardDeck | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [cardIndex, setCardIndex] = useState(0);

  async function generatePreview() {
    setBusy('preview');
    setError(null);
    setPreview(null);
    const result = await apiPost<{ cards: PreviewCard[] }>(`${base}/decks/preview`, {
      difficulty: config.difficulty,
      topicId: config.topicId || null,
      count: config.count,
    });
    setBusy(null);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not generate flashcards.');
      return;
    }
    setPreview(result.data.cards);
    if (!config.name) {
      const subtopic = workspace.topics.find((item) => item.id === config.topicId);
      setConfig((current) => ({
        ...current,
        name: subtopic
          ? `${subtopic.title} cards`
          : `${workspace.session.topic ?? 'Study'} flashcards`,
      }));
    }
  }

  async function saveDeck() {
    if (!preview) return;
    setBusy('save');
    setError(null);
    const result = await apiPost<{ deck: FlashcardDeck }>(`${base}/decks`, {
      name: config.name.trim() || `${workspace.session.topic ?? 'Study'} flashcards`,
      difficulty: config.difficulty,
      topicId: config.topicId || null,
      count: preview.length,
      cards: preview,
    });
    setBusy(null);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not save the deck.');
      return;
    }
    setPreview(null);
    await refresh();
    await openDeck(result.data.deck.id);
  }

  async function openDeck(deckId: string) {
    setBusy('deck');
    setError(null);
    const result = await apiGet<{ deck: FlashcardDeck }>(`${base}/decks/${deckId}`);
    setBusy(null);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not open the deck.');
      return;
    }
    setActiveDeck(result.data.deck);
    setCardIndex(0);
    setRevealed(false);
  }

  async function review(card: Flashcard, result: FlashcardReviewResult) {
    if (!activeDeck) return;
    setBusy(`review:${card.id}`);
    setError(null);
    const response = await apiPost<{ card: Flashcard }>(
      `${base}/decks/${activeDeck.id}/cards/${card.id}/review`,
      { result },
    );
    setBusy(null);
    if (!response.ok || !response.data) {
      setError(response.error ?? 'Could not record the review.');
      return;
    }
    setActiveDeck((current) =>
      current
        ? {
            ...current,
            cards: current.cards.map((item) =>
              item.id === response.data!.card.id ? response.data!.card : item,
            ),
          }
        : current,
    );
    setRevealed(false);
    setCardIndex((current) =>
      activeDeck.cards.length > 0 ? (current + 1) % activeDeck.cards.length : 0,
    );
    await refresh();
  }

  async function deleteDeck(deckId: string) {
    setBusy(`delete:${deckId}`);
    setError(null);
    const result = await apiDelete(`${base}/decks/${deckId}`);
    setBusy(null);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete the deck.');
      return;
    }
    if (activeDeck?.id === deckId) setActiveDeck(null);
    await refresh();
  }

  const currentCard = activeDeck?.cards[cardIndex] ?? null;

  if (activeDeck) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
            onClick={() => setActiveDeck(null)}
          >
            <ChevronLeft size={13} /> All decks
          </button>
          <span className="text-xs text-faint">
            {activeDeck.cards.length === 0
              ? 'No cards'
              : `Card ${cardIndex + 1} of ${activeDeck.cards.length}`}
          </span>
        </div>

        <h3 className="text-sm font-semibold text-navy">{activeDeck.name}</h3>

        {currentCard ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setRevealed((current) => !current)}
              aria-expanded={revealed}
              className="flex min-h-[170px] w-full flex-col justify-between rounded-xl border border-line bg-canvas/30 p-5 text-left transition hover:border-line-strong"
            >
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Front</p>
                <p className="mt-1.5 text-base font-semibold text-navy">{currentCard.front}</p>
              </div>
              {revealed ? (
                <div className="mt-3 w-full border-t border-line pt-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Back</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{currentCard.back}</p>
                  {currentCard.example ? (
                    <p className="mt-2 text-xs text-muted">
                      <span className="font-medium text-navy">Example: </span>
                      {currentCard.example}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="mt-4 flex items-center gap-1.5 text-xs text-accent">
                  <Eye size={13} /> Tap to reveal answer
                </p>
              )}
            </button>

            {revealed ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="cv-btn flex-1 border-danger/30 bg-danger-soft px-2 py-1.5 text-xs text-danger"
                  disabled={busy !== null}
                  onClick={() => void review(currentCard, 'didnt_know')}
                >
                  <XCircle size={13} /> Didn&apos;t know
                </button>
                <button
                  type="button"
                  className="cv-btn flex-1 border-warn/30 bg-warn-soft px-2 py-1.5 text-xs text-navy"
                  disabled={busy !== null}
                  onClick={() => void review(currentCard, 'almost')}
                >
                  <Target size={13} /> Almost knew
                </button>
                <button
                  type="button"
                  className="cv-btn flex-1 border-ok/30 bg-ok-soft px-2 py-1.5 text-xs text-ok"
                  disabled={busy !== null}
                  onClick={() => void review(currentCard, 'knew')}
                >
                  <CheckCircle2 size={13} /> Knew it
                </button>
              </div>
            ) : null}

            <div className="flex items-center gap-2">
              <button
                type="button"
                className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
                onClick={() => {
                  setRevealed(false);
                  setCardIndex((current) => (current - 1 + activeDeck.cards.length) % activeDeck.cards.length);
                }}
              >
                <ChevronLeft size={13} /> Previous
              </button>
              <button
                type="button"
                className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
                onClick={() => {
                  setRevealed(false);
                  setCardIndex((current) => (current + 1) % activeDeck.cards.length);
                }}
              >
                Next <ChevronRight size={13} />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-line bg-canvas/30 p-4 space-y-3">
        <h3 className="text-sm font-semibold text-navy">Generate Flashcards</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs text-muted">
            <span className="mb-1 block font-medium text-navy">Focus subtopic</span>
            <select
              className="cv-input w-full text-xs"
              value={config.topicId}
              onChange={(e) => setConfig((c) => ({ ...c, topicId: e.target.value }))}
            >
              <option value="">All subtopics</option>
              {workspace.topics.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {topic.title}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            <span className="mb-1 block font-medium text-navy">Difficulty</span>
            <select
              className="cv-input w-full text-xs"
              value={config.difficulty}
              onChange={(e) => setConfig((c) => ({ ...c, difficulty: e.target.value as StudyDifficulty }))}
            >
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </label>
          <label className="text-xs text-muted">
            <span className="mb-1 block font-medium text-navy">Cards</span>
            <input
              type="number"
              min={4}
              max={20}
              className="cv-input w-full text-xs"
              value={config.count}
              onChange={(e) => setConfig((c) => ({ ...c, count: Number(e.target.value) || 8 }))}
            />
          </label>
        </div>
        <button
          type="button"
          className="cv-btn cv-btn-primary px-3 py-1.5 text-xs"
          disabled={busy !== null || !aiEnabled}
          onClick={() => void generatePreview()}
        >
          {busy === 'preview' ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
          {busy === 'preview' ? 'Generating flashcards…' : 'Preview flashcards'}
        </button>

        {preview ? (
          <div className="mt-4 space-y-3 border-t border-line pt-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="flex-1 text-xs text-muted">
                <span className="mb-1 block font-medium text-navy">Deck name</span>
                <input
                  type="text"
                  className="cv-input w-full text-xs"
                  value={config.name}
                  onChange={(e) => setConfig((c) => ({ ...c, name: e.target.value }))}
                />
              </label>
              <button
                type="button"
                className="cv-btn cv-btn-primary px-3 py-1.5 text-xs"
                disabled={busy !== null}
                onClick={() => void saveDeck()}
              >
                <Save size={13} /> Save {preview.length} cards
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {preview.map((card, i) => (
                <div key={i} className="rounded-lg border border-line bg-surface p-3 text-xs">
                  <p className="font-semibold text-navy">{card.front}</p>
                  <p className="mt-1 text-muted">{card.back}</p>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Saved Decks ({workspace.decks.length})
        </h3>
        {workspace.decks.length === 0 ? (
          <p className="text-sm text-muted">No saved flashcard decks yet.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {workspace.decks.map((deck: FlashcardDeckSummary) => (
              <div key={deck.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3">
                <button
                  type="button"
                  onClick={() => void openDeck(deck.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-sm font-medium text-navy">{deck.name}</p>
                  <p className="mt-0.5 text-[11px] text-faint">
                    {deck.cardCount} cards · {deck.dueCount} due · {DIFFICULTY_LABEL[deck.difficulty]}
                  </p>
                </button>
                <button
                  type="button"
                  className="cv-btn cv-btn-ghost p-1.5 text-danger"
                  aria-label={`Delete ${deck.name}`}
                  onClick={() => void deleteDeck(deck.id)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Practice Quiz                                                               */
/* -------------------------------------------------------------------------- */

function IndependentQuizPanel({
  base,
  workspace,
  refresh,
  setError,
  aiEnabled,
}: {
  base: string;
  workspace: IndependentWorkspaceData;
  refresh: () => Promise<void>;
  setError: (message: string | null) => void;
  aiEnabled: boolean;
}) {
  const [config, setConfig] = useState<{
    topicId: string;
    count: number;
    difficulty: StudyDifficulty;
    types: QuizQuestionKind[];
  }>({ topicId: '', count: 5, difficulty: 'medium', types: ['mcq'] });
  const [attempts, setAttempts] = useState<QuizAttemptSummary[]>(workspace.progress.recentQuizzes);
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, { index?: number; text?: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const loadAttempts = useCallback(async () => {
    const result = await apiGet<{ attempts: QuizAttemptSummary[] }>(`${base}/quizzes`);
    if (result.ok && result.data) setAttempts(result.data.attempts);
  }, [base]);

  function toggleType(type: QuizQuestionKind) {
    setConfig((current) => {
      const active = current.types.includes(type);
      const next = active ? current.types.filter((item) => item !== type) : [...current.types, type];
      return { ...current, types: next.length === 0 ? [type] : next };
    });
  }

  async function openAttempt(attemptId: string) {
    setBusy('open');
    setError(null);
    const result = await apiGet<{ attempt: QuizAttempt }>(`${base}/quizzes/${attemptId}`);
    setBusy(null);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not open quiz.');
      return;
    }
    setAttempt(result.data.attempt);
    setAnswers({});
  }

  async function generate() {
    setBusy('generate');
    setError(null);
    const result = await apiPost<{ attempt: QuizAttemptSummary }>(`${base}/quizzes`, {
      difficulty: config.difficulty,
      count: config.count,
      types: config.types,
      topicId: config.topicId || null,
    });
    if (!result.ok || !result.data) {
      setBusy(null);
      setError(result.error ?? 'Could not create quiz.');
      return;
    }
    await loadAttempts();
    await openAttempt(result.data.attempt.id);
    await refresh();
  }

  async function submit() {
    if (!attempt) return;
    setBusy('submit');
    setError(null);
    const payload = attempt.questions
      .filter((question) => answers[question.id])
      .map((question) => ({ questionId: question.id, answer: answers[question.id] }));
    const result = await apiPost<{ attempt: QuizAttempt }>(`${base}/quizzes/${attempt.id}`, {
      answers: payload,
    });
    setBusy(null);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not submit quiz.');
      return;
    }
    setAttempt(result.data.attempt);
    await loadAttempts();
    await refresh();
  }

  if (attempt) {
    const submitted = attempt.status === 'submitted';
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
            onClick={() => setAttempt(null)}
          >
            <ChevronLeft size={13} /> All quizzes
          </button>
          {submitted ? (
            <p className="text-xs font-semibold text-navy">
              Score: {attempt.score ?? 0} / {attempt.maxScore}
            </p>
          ) : null}
        </div>

        <ol className="space-y-3">
          {attempt.questions.map((question, index) => {
            const answer = answers[question.id];
            return (
              <li key={question.id} className="rounded-lg border border-line bg-surface p-4 space-y-2">
                <p className="text-sm font-medium text-navy">
                  {index + 1}. {question.question}
                </p>

                {question.kind === 'short_answer' ? (
                  <input
                    type="text"
                    className="cv-input w-full text-sm"
                    value={submitted ? question.studentAnswer?.text ?? '' : answer?.text ?? ''}
                    disabled={submitted}
                    placeholder="Type your answer"
                    onChange={(e) =>
                      setAnswers((c) => ({ ...c, [question.id]: { text: e.target.value } }))
                    }
                  />
                ) : (
                  <div className="grid gap-2">
                    {question.options.map((option, optionIndex) => {
                      const selected = submitted
                        ? question.studentAnswer?.index === optionIndex
                        : answer?.index === optionIndex;
                      const isCorrect = submitted && question.correctAnswer.index === optionIndex;
                      return (
                        <button
                          key={optionIndex}
                          type="button"
                          disabled={submitted}
                          onClick={() =>
                            setAnswers((c) => ({ ...c, [question.id]: { index: optionIndex } }))
                          }
                          className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                            isCorrect
                              ? 'border-ok bg-ok-soft text-navy'
                              : selected
                                ? 'border-accent bg-accent-soft/50 text-navy'
                                : 'border-line bg-canvas/30 text-ink hover:border-line-strong'
                          }`}
                        >
                          {option}
                        </button>
                      );
                    })}
                  </div>
                )}

                {submitted ? (
                  <div className="rounded-md border border-line bg-canvas/30 p-2.5 text-xs">
                    <p className={question.isCorrect ? 'font-semibold text-ok' : 'font-semibold text-danger'}>
                      {question.isCorrect ? 'Correct' : 'Incorrect'}
                    </p>
                    {question.explanation ? (
                      <p className="mt-1 text-muted">{question.explanation}</p>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>

        {!submitted ? (
          <button
            type="button"
            className="cv-btn cv-btn-primary px-4 py-2 text-xs"
            disabled={busy !== null}
            onClick={() => void submit()}
          >
            {busy === 'submit' ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
            Submit quiz
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-line bg-canvas/30 p-4 space-y-3">
        <h3 className="text-sm font-semibold text-navy">Create Practice Quiz</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs text-muted">
            <span className="mb-1 block font-medium text-navy">Focus subtopic</span>
            <select
              className="cv-input w-full text-xs"
              value={config.topicId}
              onChange={(e) => setConfig((c) => ({ ...c, topicId: e.target.value }))}
            >
              <option value="">All subtopics</option>
              {workspace.topics.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {topic.title}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            <span className="mb-1 block font-medium text-navy">Difficulty</span>
            <select
              className="cv-input w-full text-xs"
              value={config.difficulty}
              onChange={(e) => setConfig((c) => ({ ...c, difficulty: e.target.value as StudyDifficulty }))}
            >
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </label>
          <label className="text-xs text-muted">
            <span className="mb-1 block font-medium text-navy">Questions</span>
            <input
              type="number"
              min={3}
              max={15}
              className="cv-input w-full text-xs"
              value={config.count}
              onChange={(e) => setConfig((c) => ({ ...c, count: Number(e.target.value) || 5 }))}
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {([
            ['mcq', 'Multiple choice'],
            ['true_false', 'True / False'],
            ['short_answer', 'Short answer'],
          ] as const).map(([kind, label]) => {
            const active = config.types.includes(kind);
            return (
              <button
                key={kind}
                type="button"
                className={`cv-btn px-2.5 py-1 text-xs ${active ? 'cv-btn-primary' : 'cv-btn-secondary'}`}
                onClick={() => toggleType(kind)}
              >
                {label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="cv-btn cv-btn-primary px-3 py-1.5 text-xs"
          disabled={busy !== null || !aiEnabled}
          onClick={() => void generate()}
        >
          {busy === 'generate' ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
          {busy === 'generate' ? 'Creating quiz…' : 'Generate quiz'}
        </button>
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Previous Quizzes ({attempts.length})
        </h3>
        {attempts.length === 0 ? (
          <p className="text-sm text-muted">No quizzes taken for this topic yet.</p>
        ) : (
          <div className="space-y-2">
            {attempts.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void openAttempt(item.id)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3 text-left hover:border-line-strong"
              >
                <div>
                  <p className="text-sm font-medium text-navy">
                    {item.topicTitle ?? workspace.session.topic ?? 'Practice Quiz'} · {item.questionCount} questions
                  </p>
                  <p className="mt-0.5 text-[11px] text-faint">
                    {DIFFICULTY_LABEL[item.difficulty]} · {formatDateTime(item.startedAt)}
                  </p>
                </div>
                <Badge tone={item.status === 'submitted' ? 'ok' : 'warn'}>
                  {item.status === 'submitted' ? `${item.score ?? 0}/${item.maxScore}` : 'In progress'}
                </Badge>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Progress                                                                    */
/* -------------------------------------------------------------------------- */

function IndependentProgressPanel({
  workspace,
  onOpenTopic,
}: {
  workspace: IndependentWorkspaceData;
  onOpenTopic: (topicId: string) => void;
}) {
  const { progress } = workspace;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-line bg-canvas/30 p-3">
          <p className="text-[11px] text-faint">Subtopics studied</p>
          <p className="mt-1 text-lg font-semibold text-navy">
            {progress.topicsStudied} / {progress.topicsTotal}
          </p>
        </div>
        <div className="rounded-lg border border-line bg-canvas/30 p-3">
          <p className="text-[11px] text-faint">Flashcards reviewed</p>
          <p className="mt-1 text-lg font-semibold text-navy">
            {progress.cardsReviewed} / {progress.cardsTotal}
          </p>
        </div>
        <div className="rounded-lg border border-line bg-canvas/30 p-3">
          <p className="text-[11px] text-faint">Quizzes taken</p>
          <p className="mt-1 text-lg font-semibold text-navy">{progress.quizzesTaken}</p>
        </div>
        <div className="rounded-lg border border-line bg-canvas/30 p-3">
          <p className="text-[11px] text-faint">Quiz average</p>
          <p className="mt-1 text-lg font-semibold text-navy">{progress.quizAverage}%</p>
        </div>
      </div>

      {progress.topics.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Subtopics</h3>
          {progress.topics.map((topic) => (
            <button
              key={topic.topicId}
              type="button"
              onClick={() => onOpenTopic(topic.topicId)}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3 text-left hover:border-line-strong"
            >
              <span className="text-sm font-medium text-navy">{topic.title}</span>
              <Badge tone={topic.completed ? 'ok' : 'neutral'}>
                {topic.completed ? 'Studied' : 'In progress'}
              </Badge>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
