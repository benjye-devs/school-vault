'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock,
  Eye,
  EyeOff,
  GraduationCap,
  Layers,
  Lightbulb,
  LineChart,
  ListOrdered,
  ListTree,
  Loader2,
  MessageCircleQuestion,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Target,
  Trash2,
  Wand2,
  XCircle,
} from 'lucide-react';
import { Badge, Notice } from '@/components/ui';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/client';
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
  StudyProgress,
  StudyTopic,
  StudyWorkspace,
} from '@/lib/types';

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */

type Tab = 'simplify' | 'topics' | 'flashcards' | 'chat' | 'quiz' | 'progress';

const TABS: Array<{ id: Tab; label: string; icon: typeof Sparkles }> = [
  { id: 'simplify', label: 'Simplify Slides', icon: BookOpenCheck },
  { id: 'topics', label: 'Topic Explorer', icon: ListTree },
  { id: 'flashcards', label: 'Flashcards', icon: Layers },
  { id: 'chat', label: 'Study Chat', icon: MessageCircleQuestion },
  { id: 'quiz', label: 'Practice Quiz', icon: CircleHelp },
  { id: 'progress', label: 'My Progress', icon: LineChart },
];

const DIFFICULTY_LABEL: Record<StudyDifficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

const FOLLOW_UPS: Array<{ kind: StudyExplanationKind; label: string; icon: typeof Sparkles }> = [
  { kind: 'simpler', label: 'Explain simpler', icon: Wand2 },
  { kind: 'example', label: 'Another example', icon: Lightbulb },
  { kind: 'steps', label: 'Step by step', icon: ListOrdered },
  { kind: 'define', label: 'Define terms', icon: BookOpenCheck },
  { kind: 'why', label: 'Why it matters', icon: Target },
  { kind: 'summary', label: 'Short summary', icon: Sparkles },
];

function formatWhen(value: string | null): string {
  if (!value) return 'Not yet';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Not yet'
    : date.toLocaleString(undefined, {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
}

function difficultyTone(value: StudyDifficulty): 'neutral' | 'ok' | 'warn' | 'danger' {
  return value === 'easy' ? 'ok' : value === 'hard' ? 'danger' : 'warn';
}

function ErrorLine({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger"
    >
      {message}
    </p>
  );
}

function LoadingBlock({ label }: { label: string }) {
  return (
    <div className="rounded-lg border border-line bg-canvas/40 p-4">
      <div className="space-y-2">
        <div className="cv-skeleton h-3.5 w-2/3" />
        <div className="cv-skeleton h-3.5 w-full" />
        <div className="cv-skeleton h-3.5 w-5/6" />
      </div>
      <p className="mt-3 flex items-center gap-2 text-xs text-muted">
        <Loader2 size={14} className="animate-spin" />
        {label}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Root                                                                        */
/* -------------------------------------------------------------------------- */

export function StudyWorkspace({
  materialId,
  materialTitle,
  aiEnabled,
}: {
  materialId: string;
  materialTitle: string;
  aiEnabled: boolean;
}) {
  const [workspace, setWorkspace] = useState<StudyWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('simplify');
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [explanations, setExplanations] = useState<Record<string, StudyExplanation>>({});
  const [denied, setDenied] = useState(aiEnabled ? false : true);
  const [focusedSection, setFocusedSection] = useState<number | null>(null);
  const [initialDifficulty, setInitialDifficulty] = useState<StudyDifficulty>('medium');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get('tab');
    if (t === 'simplify' || t === 'topics' || t === 'flashcards' || t === 'chat' || t === 'quiz' || t === 'progress') {
      setTab(t);
    }
    const sec = params.get('section');
    if (sec) {
      const parsed = Number.parseInt(sec, 10);
      if (Number.isInteger(parsed) && parsed > 0) setFocusedSection(parsed);
    }
    const diff = params.get('difficulty');
    if (diff === 'easy' || diff === 'medium' || diff === 'hard') {
      setInitialDifficulty(diff);
    }
  }, []);

  const base = `/api/materials/${materialId}/study`;

  const refresh = useCallback(async () => {
    const result = await apiGet<{ workspace: StudyWorkspace }>(`${base}/workspace`);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not load the study workspace.');
      setLoading(false);
      return;
    }
    setWorkspace(result.data.workspace);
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
      <section className="cv-card p-5" id="study-assistant">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles size={16} className="text-accent" />
          AI Learning System
        </h2>
        <div className="mt-4">
          <LoadingBlock label="Opening your study workspace…" />
        </div>
      </section>
    );
  }

  return (
    <section className="cv-card scroll-mt-20 p-4 sm:p-5" id="study-assistant">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles size={16} className="text-accent" />
            AI Learning System
            <Badge tone="accent">Gemini</Badge>
          </h2>
          <p className="mt-1 text-sm text-muted">
            Build a study set from <span className="font-medium text-ink">{materialTitle}</span>:
            simplify the slides, explore topics, revise with flashcards, chat, and test yourself.
          </p>
        </div>
        {workspace ? (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-faint">
            <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-1">
              <ListTree size={12} /> {workspace.topics.length} topics
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-1">
              <Layers size={12} /> {workspace.decks.length} decks
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-1">
              <CircleHelp size={12} /> {workspace.progress.quizzesTaken} quizzes
            </span>
          </div>
        ) : null}
      </div>

      {denied || !aiEnabled ? (
        <div className="mt-4">
          <Notice tone="info" title="Gemini API key required">
            Set <code className="font-mono text-xs">GEMINI_API_KEY</code> on the server to enable
            slide simplification, topic exploration, flashcards, quizzes and study chat. You can
            still open the material itself.
          </Notice>
        </div>
      ) : null}

      <div className="mt-4">
        <ErrorLine message={error} />
      </div>

      {!denied ? (
        <>
          {focusedSection !== null ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/30 bg-accent-soft/30 px-3 py-2 text-xs text-navy">
              <span>
                Focusing on <strong>Page / Slide {focusedSection}</strong> as primary AI context.
              </span>
              <button
                type="button"
                className="cv-btn cv-btn-secondary px-2 py-1 text-[11px]"
                onClick={() => setFocusedSection(null)}
              >
                Use full document
              </button>
            </div>
          ) : null}

          <div
            className="mt-4 flex gap-1.5 overflow-x-auto pb-1"
            role="tablist"
            aria-label="AI Learning System sections"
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
                  className={`cv-btn shrink-0 px-2.5 py-1.5 text-xs ${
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

          <div className="mt-4">
            {tab === 'simplify' ? (
              <SimplifyPanel
                base={base}
                workspace={workspace}
                selectedTopic={selectedTopic}
                selectedTopicId={selectedTopicId}
                onSelectTopic={setSelectedTopicId}
                explanations={explanations}
                setExplanations={setExplanations}
                setError={setError}
                refresh={refresh}
                onStudyTopic={() => setTab('topics')}
                focusedSection={focusedSection}
                difficulty={initialDifficulty}
              />
            ) : null}

            {tab === 'topics' ? (
              <TopicExplorerPanel
                workspace={workspace}
                selectedTopicId={selectedTopicId}
                onOpenTopic={(topicId) => {
                  setSelectedTopicId(topicId);
                  setTab('simplify');
                }}
                onMarkTopic={markTopic}
                refresh={refresh}
                setError={setError}
                base={base}
                focusedSection={focusedSection}
                difficulty={initialDifficulty}
              />
            ) : null}

            {tab === 'flashcards' ? (
              <FlashcardsPanel
                base={base}
                workspace={workspace}
                refresh={refresh}
                setError={setError}
                focusedSection={focusedSection}
                initialDifficulty={initialDifficulty}
              />
            ) : null}

            {tab === 'chat' ? <ChatPanel base={base} setError={setError} focusedSection={focusedSection} /> : null}

            {tab === 'quiz' ? (
              <QuizPanel
                base={base}
                workspace={workspace}
                refresh={refresh}
                setError={setError}
                focusedSection={focusedSection}
                initialDifficulty={initialDifficulty}
              />
            ) : null}

            {tab === 'progress' ? <ProgressPanel base={base} setError={setError} /> : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Simplify Slides                                                             */
/* -------------------------------------------------------------------------- */

function SimplifyPanel({
  base,
  workspace,
  selectedTopic,
  selectedTopicId,
  onSelectTopic,
  explanations,
  setExplanations,
  setError,
  refresh,
  onStudyTopic,
  focusedSection,
  difficulty,
}: {
  base: string;
  workspace: StudyWorkspace | null;
  selectedTopic: StudyTopic | null;
  selectedTopicId: string | null;
  onSelectTopic: (id: string) => void;
  explanations: Record<string, StudyExplanation>;
  setExplanations: React.Dispatch<React.SetStateAction<Record<string, StudyExplanation>>>;
  setError: (message: string | null) => void;
  refresh: () => Promise<void>;
  onStudyTopic: () => void;
  focusedSection: number | null;
  difficulty: StudyDifficulty;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [activeKind, setActiveKind] = useState<StudyExplanationKind>('overview');

  const key = selectedTopic ? `${selectedTopic.id}:${activeKind}` : null;
  const explanation = key ? explanations[key] ?? null : null;

  const load = useCallback(
    async (topicId: string, kind: StudyExplanationKind, force = false) => {
      const cacheKey = `${topicId}:${kind}`;
      if (!force && explanations[cacheKey]) return;
      setBusy(cacheKey);
      setError(null);
      const result = await apiPost<{ explanation: StudyExplanation }>(
        `${base}/topics/${topicId}/explanations`,
        { kind, refresh: force, section: focusedSection, difficulty },
      );
      setBusy(null);
      if (!result.ok || !result.data) {
        setError(result.error ?? 'Could not simplify this topic.');
        return;
      }
      setExplanations((current) => ({ ...current, [cacheKey]: result.data!.explanation }));
    },
    [base, difficulty, explanations, focusedSection, setError, setExplanations],
  );

  useEffect(() => {
    if (selectedTopic) void load(selectedTopic.id, 'overview');
  }, [selectedTopic, load]);

  async function generateTopics(force: boolean) {
    setBusy('topics');
    setError(null);
    const result = await apiPost<{ topics: StudyTopic[] }>(`${base}/topics`, {
      refresh: force,
      section: focusedSection,
      difficulty,
    });
    setBusy(null);
    if (!result.ok) {
      setError(result.error ?? 'Could not analyse this lecture.');
      return;
    }
    await refresh();
  }

  if (!workspace) return null;

  if (workspace.topics.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong bg-canvas/40 p-5">
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-accent-soft p-2 text-accent">
            <Sparkles size={18} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-navy">Simplify this lecture</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              The assistant will read the lecture, split it into topics and subtopics, then explain
              each part in beginner-friendly English with terminology, real-world examples, exam
              points and slide or page references.
            </p>
            <button
              type="button"
              className="cv-btn cv-btn-primary mt-3 px-3 py-1.5 text-xs"
              disabled={busy !== null}
              onClick={() => void generateTopics(false)}
            >
              {busy === 'topics' ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
              {busy === 'topics' ? 'Analysing the lecture…' : 'Analyse lecture'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
      <aside className="min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Topics</h3>
          <button
            type="button"
            className="cv-btn cv-btn-ghost px-1.5 py-1 text-[11px]"
            disabled={busy !== null}
            onClick={() => void generateTopics(true)}
          >
            <RotateCcw size={12} />
            Refresh
          </button>
        </div>
        <nav className="mt-2 flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
          {workspace.topics.map((topic) => {
            const active = topic.id === selectedTopicId;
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
                <span className="min-w-0">
                  <span className="block truncate font-medium">{topic.title}</span>
                  <span className="mt-0.5 flex items-center gap-1 text-[10px] text-faint">
                    <Badge tone={difficultyTone(topic.difficulty)}>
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
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-faint">
                  <Badge tone={difficultyTone(selectedTopic.difficulty)}>
                    {DIFFICULTY_LABEL[selectedTopic.difficulty]}
                  </Badge>
                  {selectedTopic.sourceRefs.length > 0 ? (
                    <span>{selectedTopic.sourceRefs.join(' · ')}</span>
                  ) : null}
                  <button
                    type="button"
                    className="cv-btn cv-btn-ghost px-1.5 py-0.5 text-[11px]"
                    onClick={() => setActiveKind('overview')}
                  >
                    <RotateCcw size={11} /> Overview
                  </button>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  className="cv-btn cv-btn-secondary px-2 py-1 text-[11px]"
                  onClick={() => void onStudyTopic()}
                >
                  <ListTree size={12} />
                  All topics
                </button>
                <button
                  type="button"
                  className="cv-btn cv-btn-secondary px-2 py-1 text-[11px] disabled:opacity-50"
                  disabled={busy !== null}
                  onClick={() => void load(selectedTopic.id, activeKind, true)}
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
                      className={`cv-btn px-2 py-1 text-[11px] ${active ? 'cv-btn-primary' : 'cv-btn-secondary'}`}
                      disabled={busy !== null}
                      onClick={() => {
                        setActiveKind(item.kind);
                        void load(selectedTopic.id, item.kind);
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
                  <LoadingBlock
                    label={
                      activeKind === 'overview'
                        ? 'Reading the lecture and simplifying this topic…'
                        : 'Preparing the follow-up explanation…'
                    }
                  />
                ) : explanation ? (
                  <ExplanationView explanation={explanation} />
                ) : (
                  <div className="rounded-lg border border-dashed border-line-strong bg-canvas/30 p-4 text-sm text-muted">
                    Choose a follow-up above to see a simpler explanation, another example, a
                    step-by-step walkthrough, definitions, exam relevance or a short summary.
                  </div>
                )}
              </div>
            </div>

            {selectedTopic.subtopics.length > 0 ? (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Subtopics
                </h4>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {selectedTopic.subtopics.map((subtopic) => (
                    <div
                      key={`${subtopic.title}-${subtopic.description}`}
                      className="rounded-lg border border-line bg-surface p-3"
                    >
                      <p className="text-xs font-semibold text-navy">{subtopic.title}</p>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        {subtopic.description}
                      </p>
                      {subtopic.sourceRefs.length > 0 ? (
                        <p className="mt-1.5 text-[10px] text-faint">
                          {subtopic.sourceRefs.join(' · ')}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted">Select a topic to start studying.</p>
        )}
      </div>
    </div>
  );
}

function ExplanationView({ explanation }: { explanation: StudyExplanation }) {
  return (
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
                {example.sourceRef ? (
                  <p className="mt-0.5 text-[10px] text-faint">{example.sourceRef}</p>
                ) : null}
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

      {explanation.sourceRefs.length > 0 ? (
        <p className="text-[10px] text-faint">Sources: {explanation.sourceRefs.join(' · ')}</p>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Topic Explorer                                                              */
/* -------------------------------------------------------------------------- */

function TopicExplorerPanel({
  workspace,
  selectedTopicId,
  onOpenTopic,
  onMarkTopic,
  refresh,
  setError,
  base,
  focusedSection,
  difficulty,
}: {
  workspace: StudyWorkspace | null;
  selectedTopicId: string | null;
  onOpenTopic: (id: string) => void;
  onMarkTopic: (id: string, completed: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  setError: (message: string | null) => void;
  base: string;
  focusedSection: number | null;
  difficulty: StudyDifficulty;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  async function generate() {
    setBusy('generate');
    setError(null);
    const result = await apiPost(`${base}/topics`, {
      refresh: false,
      section: focusedSection,
      difficulty,
    });
    setBusy(null);
    if (!result.ok) {
      setError(result.error ?? 'Could not build the topic map.');
      return;
    }
    await refresh();
  }

  if (!workspace) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Each topic can be studied on its own. Open one to simplify it, or mark it complete when
          you are confident.
        </p>
        <button
          type="button"
          className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
          disabled={busy !== null}
          onClick={() => void generate()}
        >
          {busy === 'generate' ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
          {workspace.topics.length > 0 ? 'Refresh topic map' : 'Build topic map'}
        </button>
      </div>

      {workspace.topics.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-canvas/30 p-4 text-sm text-muted">
          No topics yet. Analyse the lecture in the Simplify Slides section first.
        </div>
      ) : (
        <div className="space-y-2.5">
          {workspace.topics.map((topic) => (
            <article
              key={topic.id}
              className={`rounded-lg border p-3.5 transition ${
                topic.id === selectedTopicId
                  ? 'border-accent/30 bg-accent-soft/20'
                  : 'border-line bg-surface'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-navy">
                    <span className="mr-1.5 text-faint">{topic.position + 1}.</span>
                    {topic.title}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{topic.description}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-faint">
                    <Badge tone={difficultyTone(topic.difficulty)}>
                      {DIFFICULTY_LABEL[topic.difficulty]}
                    </Badge>
                    {topic.sourceRefs.length > 0 ? (
                      <span>{topic.sourceRefs.join(' · ')}</span>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    className="cv-btn cv-btn-primary px-2 py-1 text-[11px]"
                    onClick={() => onOpenTopic(topic.id)}
                  >
                    <ArrowRight size={12} /> Study
                  </button>
                  <button
                    type="button"
                    className={`cv-btn px-2 py-1 text-[11px] ${
                      topic.completed ? 'cv-btn-secondary text-ok' : 'cv-btn-ghost'
                    }`}
                    onClick={() => void onMarkTopic(topic.id, !topic.completed)}
                  >
                    <CheckCircle2 size={12} />
                    {topic.completed ? 'Done' : 'Mark done'}
                  </button>
                </div>
              </div>

              {topic.learningObjectives.length > 0 ? (
                <ul className="mt-2 grid gap-1 text-xs leading-relaxed text-muted sm:grid-cols-2">
                  {topic.learningObjectives.map((objective) => (
                    <li key={objective} className="flex gap-1.5">
                      <Target size={11} className="mt-0.5 shrink-0 text-accent" />
                      <span>{objective}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {topic.subtopics.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {topic.subtopics.map((subtopic) => (
                    <span
                      key={subtopic.title}
                      title={subtopic.description}
                      className="rounded-full border border-line bg-canvas/40 px-2 py-0.5 text-[10px] text-muted"
                    >
                      {subtopic.title}
                    </span>
                  ))}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Flashcards                                                                  */
/* -------------------------------------------------------------------------- */

interface PreviewCard {
  front: string;
  back: string;
  example: string | null;
  sourceRef: string | null;
}

function FlashcardsPanel({
  base,
  workspace,
  refresh,
  setError,
  focusedSection,
  initialDifficulty,
}: {
  base: string;
  workspace: StudyWorkspace | null;
  refresh: () => Promise<void>;
  setError: (message: string | null) => void;
  focusedSection: number | null;
  initialDifficulty: StudyDifficulty;
}) {
  const [config, setConfig] = useState<{
    topicId: string;
    count: number;
    difficulty: StudyDifficulty;
    name: string;
  }>({ topicId: '', count: 10, difficulty: initialDifficulty, name: '' });
  const [preview, setPreview] = useState<PreviewCard[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [activeDeck, setActiveDeck] = useState<FlashcardDeck | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [cardIndex, setCardIndex] = useState(0);
  const [editing, setEditing] = useState<Flashcard | null>(null);

  async function generatePreview() {
    setBusy('preview');
    setError(null);
    setPreview(null);
    const result = await apiPost<{ cards: PreviewCard[] }>(`${base}/decks/preview`, {
      difficulty: config.difficulty,
      topicId: config.topicId || null,
      count: config.count,
      section: focusedSection,
    });
    setBusy(null);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not generate flashcards.');
      return;
    }
    setPreview(result.data.cards);
    if (!config.name) {
      const topic = workspace?.topics.find((item) => item.id === config.topicId);
      setConfig((current) => ({
        ...current,
        name: topic ? `${topic.title} cards` : 'Lecture flashcards',
      }));
    }
  }

  async function saveDeck() {
    if (!preview) return;
    setBusy('save');
    setError(null);
    const result = await apiPost<{ deck: FlashcardDeck }>(`${base}/decks`, {
      name: config.name.trim() || 'Lecture flashcards',
      difficulty: config.difficulty,
      topicId: config.topicId || null,
      count: preview.length,
      cards: preview.map((card) => ({
        front: card.front,
        back: card.back,
        example: card.example,
        sourceRef: card.sourceRef,
      })),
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
      setError(response.error ?? 'Could not record the answer.');
      return;
    }

    setActiveDeck((current) => {
      if (!current) return current;
      return {
        ...current,
        cards: current.cards.map((item) =>
          item.id === response.data!.card.id ? response.data!.card : item,
        ),
      };
    });
    setRevealed(false);
    setCardIndex((current) =>
      activeDeck.cards.length > 0 ? (current + 1) % activeDeck.cards.length : 0,
    );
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

  async function renameDeck(deck: FlashcardDeckSummary, name: string) {
    setBusy(`rename:${deck.id}`);
    const result = await apiPatch(`${base}/decks/${deck.id}`, { name });
    setBusy(null);
    if (!result.ok) {
      setError(result.error ?? 'Could not rename the deck.');
      return;
    }
    await refresh();
  }

  async function saveCard() {
    if (!activeDeck || !editing) return;
    setBusy(`edit:${editing.id}`);
    setError(null);
    const result = await apiPatch<{ card: Flashcard }>(
      `${base}/decks/${activeDeck.id}/cards/${editing.id}`,
      { front: editing.front, back: editing.back, example: editing.example },
    );
    setBusy(null);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not update the card.');
      return;
    }
    setActiveDeck((current) =>
      current
        ? {
            ...current,
            cards: current.cards.map((card) =>
              card.id === result.data!.card.id ? result.data!.card : card,
            ),
          }
        : current,
    );
    setEditing(null);
  }

  async function deleteCard(card: Flashcard) {
    if (!activeDeck) return;
    setBusy(`card-delete:${card.id}`);
    setError(null);
    const result = await apiDelete(`${base}/decks/${activeDeck.id}/cards/${card.id}`);
    setBusy(null);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete the card.');
      return;
    }
    setActiveDeck((current) =>
      current
        ? { ...current, cards: current.cards.filter((item) => item.id !== card.id) }
        : current,
    );
    setCardIndex(0);
    await refresh();
  }

  if (!workspace) return null;

  const currentCard = activeDeck?.cards[cardIndex] ?? null;

  return (
    <div className="space-y-4">
      {activeDeck ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
              onClick={() => setActiveDeck(null)}
            >
              <ChevronLeft size={13} /> All decks
            </button>
            <div className="flex items-center gap-1.5 text-[11px] text-faint">
              <span>
                {activeDeck.cards.length === 0
                  ? 'No cards'
                  : `Card ${cardIndex + 1} of ${activeDeck.cards.length}`}
              </span>
              <span>·</span>
              <span>{activeDeck.dueCount} due</span>
            </div>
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
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">
                    Front
                  </p>
                  <p className="mt-1.5 text-base font-semibold leading-snug text-navy">
                    {currentCard.front}
                  </p>
                </div>
                {revealed ? (
                  <div className="mt-3 w-full border-t border-line pt-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">
                      Back
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink">
                      {currentCard.back}
                    </p>
                    {currentCard.example ? (
                      <p className="mt-2 text-xs leading-relaxed text-muted">
                        <span className="font-medium text-navy">Example: </span>
                        {currentCard.example}
                      </p>
                    ) : null}
                    {currentCard.sourceRef ? (
                      <p className="mt-2 text-[10px] text-faint">{currentCard.sourceRef}</p>
                    ) : null}
                  </div>
                ) : (
                  <p className="mt-4 flex items-center gap-1.5 text-xs text-accent">
                    <Eye size={13} /> Tap to reveal the answer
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

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
                    onClick={() => {
                      setRevealed(false);
                      setCardIndex((current) =>
                        (current - 1 + activeDeck.cards.length) % activeDeck.cards.length,
                      );
                    }}
                  >
                    <ChevronLeft size={13} /> Previous
                  </button>
                  <button
                    type="button"
                    className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
                    onClick={() => {
                      setRevealed(false);
                      setCardIndex((current) => (current + 1) % activeDeck.cards.length);
                    }}
                  >
                    Next <ChevronRight size={13} />
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
                    onClick={() => setEditing(currentCard)}
                  >
                    <Pencil size={12} /> Edit card
                  </button>
                  <button
                    type="button"
                    className="cv-btn cv-btn-ghost px-2 py-1 text-xs text-danger"
                    disabled={busy !== null}
                    onClick={() => void deleteCard(currentCard)}
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-faint">
                Seen {currentCard.timesSeen} times · {currentCard.timesCorrect} knew it · next
                review {formatWhen(currentCard.dueAt)} · last answer{' '}
                {currentCard.lastResult
                  ? currentCard.lastResult.replace('_', ' ')
                  : 'not answered yet'}
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-line-strong bg-canvas/30 p-4 text-sm text-muted">
              This deck has no cards left. Delete it or generate a new one.
            </div>
          )}

          {activeDeck.history.length > 0 ? (
            <details className="rounded-lg border border-line bg-surface p-3">
              <summary className="cursor-pointer text-xs font-semibold text-navy">
                Revision history ({activeDeck.history.length})
              </summary>
              <ul className="mt-2 space-y-1 text-[11px] text-muted">
                {activeDeck.history.slice(0, 20).map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-2">
                    <span>
                      {entry.result.replace('_', ' ')} · {entry.newIntervalDays} day
                      {entry.newIntervalDays === 1 ? '' : 's'}
                    </span>
                    <span className="text-faint">{formatWhen(entry.reviewedAt)}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : (
        <>
          <div className="rounded-lg border border-line bg-canvas/30 p-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Generate a new deck
            </h3>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="text-xs text-muted">
                Topic
                <select
                  className="cv-input mt-1 w-full text-sm"
                  value={config.topicId}
                  onChange={(event) =>
                    setConfig((current) => ({ ...current, topicId: event.target.value }))
                  }
                >
                  <option value="">Whole lecture</option>
                  {workspace.topics.map((topic) => (
                    <option key={topic.id} value={topic.id}>
                      {topic.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-muted">
                Difficulty
                <select
                  className="cv-input mt-1 w-full text-sm"
                  value={config.difficulty}
                  onChange={(event) =>
                    setConfig((current) => ({
                      ...current,
                      difficulty: event.target.value as StudyDifficulty,
                    }))
                  }
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </label>
              <label className="text-xs text-muted">
                Number of cards
                <input
                  type="number"
                  min={4}
                  max={30}
                  className="cv-input mt-1 w-full text-sm"
                  value={config.count}
                  onChange={(event) =>
                    setConfig((current) => ({
                      ...current,
                      count: Math.min(30, Math.max(4, Number(event.target.value) || 4)),
                    }))
                  }
                />
              </label>
              <label className="text-xs text-muted">
                Deck name
                <input
                  type="text"
                  maxLength={120}
                  className="cv-input mt-1 w-full text-sm"
                  value={config.name}
                  placeholder="e.g. Week 3 key terms"
                  onChange={(event) =>
                    setConfig((current) => ({ ...current, name: event.target.value }))
                  }
                />
              </label>
            </div>
            <button
              type="button"
              className="cv-btn cv-btn-primary mt-3 px-3 py-1.5 text-xs"
              disabled={busy !== null}
              onClick={() => void generatePreview()}
            >
              {busy === 'preview' ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              {busy === 'preview' ? 'Creating cards…' : 'Preview cards'}
            </button>
          </div>

          {busy === 'preview' ? (
            <LoadingBlock label="Choosing the highest-value ideas and writing flashcards…" />
          ) : null}

          {preview ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted">
                  Preview · {preview.length} cards. Nothing is saved until you confirm.
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
                    onClick={() => setPreview(null)}
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    className="cv-btn cv-btn-primary px-3 py-1.5 text-xs"
                    disabled={busy !== null}
                    onClick={() => void saveDeck()}
                  >
                    <Save size={13} />
                    {busy === 'save' ? 'Saving…' : 'Save deck'}
                  </button>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {preview.map((card, index) => (
                  <div key={`${card.front}-${index}`} className="rounded-lg border border-line bg-surface p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">
                      Card {index + 1}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-navy">{card.front}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{card.back}</p>
                    {card.example ? (
                      <p className="mt-1.5 text-[11px] text-faint">Example: {card.example}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Your decks
            </h3>
            {workspace.decks.length === 0 ? (
              <p className="mt-2 rounded-lg border border-dashed border-line-strong bg-canvas/30 p-4 text-sm text-muted">
                No saved decks yet. Generate a preview above, then save it.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {workspace.decks.map((deck) => (
                  <li
                    key={deck.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-navy">{deck.name}</p>
                      <p className="mt-0.5 text-[11px] text-faint">
                        {deck.cardCount} cards · {deck.dueCount} due · {deck.reviewedCount} seen
                        {deck.topicTitle ? ` · ${deck.topicTitle}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
                        disabled={busy !== null}
                        onClick={() => void openDeck(deck.id)}
                      >
                        Revise
                      </button>
                      <button
                        type="button"
                        className="cv-btn cv-btn-ghost px-1.5 py-1 text-xs"
                        title="Rename deck"
                        onClick={() => {
                          const next = window.prompt('Deck name', deck.name);
                          if (next && next.trim()) void renameDeck(deck, next);
                        }}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        className="cv-btn cv-btn-ghost px-1.5 py-1 text-xs text-danger"
                        title="Delete deck"
                        disabled={busy !== null}
                        onClick={() => {
                          if (window.confirm(`Delete “${deck.name}”? This cannot be undone.`)) {
                            void deleteDeck(deck.id);
                          }
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {editing ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-navy/40 p-3 sm:items-center"
        >
          <div className="w-full max-w-lg rounded-xl border border-line bg-surface p-4 shadow-xl">
            <h3 className="text-sm font-semibold text-navy">Edit flashcard</h3>
            <label className="mt-3 block text-xs text-muted">
              Front
              <textarea
                className="cv-input mt-1 min-h-[70px] w-full text-sm"
                value={editing.front}
                maxLength={500}
                onChange={(event) => setEditing({ ...editing, front: event.target.value })}
              />
            </label>
            <label className="mt-2 block text-xs text-muted">
              Back
              <textarea
                className="cv-input mt-1 min-h-[90px] w-full text-sm"
                value={editing.back}
                maxLength={2000}
                onChange={(event) => setEditing({ ...editing, back: event.target.value })}
              />
            </label>
            <label className="mt-2 block text-xs text-muted">
              Example (optional)
              <textarea
                className="cv-input mt-1 min-h-[60px] w-full text-sm"
                value={editing.example ?? ''}
                maxLength={1000}
                onChange={(event) =>
                  setEditing({ ...editing, example: event.target.value || null })
                }
              />
            </label>
            <div className="mt-3 flex justify-end gap-1.5">
              <button
                type="button"
                className="cv-btn cv-btn-secondary px-3 py-1.5 text-xs"
                onClick={() => setEditing(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="cv-btn cv-btn-primary px-3 py-1.5 text-xs"
                disabled={busy !== null}
                onClick={() => void saveCard()}
              >
                <Save size={13} /> Save card
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Study chat                                                                  */
/* -------------------------------------------------------------------------- */

function ChatPanel({
  base,
  setError,
  focusedSection,
}: {
  base: string;
  setError: (message: string | null) => void;
  focusedSection: number | null;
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
        setError(result.error ?? 'Could not load the chat.');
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
    if (!trimmed || busy) return;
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
      { question: trimmed, section: focusedSection },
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
      <div className="rounded-lg border border-accent/20 bg-accent-soft/30 px-3 py-2 text-xs text-muted">
        Answers are grounded in this lecture. Anything outside the lecture is clearly labelled so
        you always know which part is exam material.
      </div>

      {loading ? (
        <LoadingBlock label="Loading your study conversation…" />
      ) : messages.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-canvas/30 p-4">
          <p className="text-xs font-medium text-muted">Try asking:</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[
              'Explain the main concepts in simple terms.',
              'What are the most likely exam topics?',
              'Walk me through the key examples.',
              'Where does this lecture define the important terms?',
            ].map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="cv-btn cv-btn-secondary px-2 py-1 text-left text-[11px]"
                disabled={busy}
                onClick={() => void send(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ul className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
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
                {message.role === 'user' ? 'You' : 'Study assistant'}
              </p>
              <p className="whitespace-pre-wrap break-words">
                {message.role === 'assistant'
                  ? message.lectureContent ?? message.content
                  : message.content}
              </p>
              {message.extraContext ? (
                <div className="mt-2 rounded-md border border-line bg-canvas/50 px-2.5 py-2 text-xs text-muted">
                  <span className="font-semibold text-navy">Extra context, not from the lecture:</span>{' '}
                  {message.extraContext}
                </div>
              ) : null}
              {message.sourceRefs.length > 0 ? (
                <p className="mt-1.5 text-[10px] text-faint">
                  Sources: {message.sourceRefs.join(' · ')}
                </p>
              ) : null}
            </li>
          ))}
          {busy ? (
            <li className="mr-2 flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-muted">
              <Loader2 size={14} className="animate-spin" /> Reading the lecture and drafting an
              answer…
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
        <label htmlFor={`study-chat-${base}`} className="sr-only">
          Ask a question about this lecture
        </label>
        <input
          id={`study-chat-${base}`}
          type="text"
          className="cv-input flex-1 text-sm"
          value={question}
          maxLength={2000}
          placeholder="Ask anything about this lecture…"
          disabled={busy}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button
          type="submit"
          className="cv-btn cv-btn-primary shrink-0 px-3.5 py-2 text-sm"
          disabled={busy || !question.trim()}
        >
          <Send size={15} /> Ask
        </button>
      </form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Practice quizzes                                                            */
/* -------------------------------------------------------------------------- */

function QuizPanel({
  base,
  workspace,
  refresh,
  setError,
  focusedSection,
  initialDifficulty,
}: {
  base: string;
  workspace: StudyWorkspace | null;
  refresh: () => Promise<void>;
  setError: (message: string | null) => void;
  focusedSection: number | null;
  initialDifficulty: StudyDifficulty;
}) {
  const [config, setConfig] = useState<{
    topicId: string;
    count: number;
    difficulty: StudyDifficulty;
    types: QuizQuestionKind[];
  }>({ topicId: '', count: 5, difficulty: initialDifficulty, types: ['mcq'] });
  const [attempts, setAttempts] = useState<QuizAttemptSummary[]>([]);
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, { index?: number; text?: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const loadAttempts = useCallback(async () => {
    const result = await apiGet<{ attempts: QuizAttemptSummary[] }>(`${base}/quizzes`);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not load quiz history.');
      return;
    }
    setAttempts(result.data.attempts);
  }, [base, setError]);

  useEffect(() => {
    void loadAttempts();
  }, [loadAttempts]);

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
      setError(result.error ?? 'Could not open the quiz.');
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
      section: focusedSection,
    });
    if (!result.ok || !result.data) {
      setBusy(null);
      setError(result.error ?? 'Could not create a quiz.');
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
    const result = await apiPost<{ attempt: QuizAttempt }>(
      `${base}/quizzes/${attempt.id}`,
      { answers: payload },
    );
    setBusy(null);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not submit the quiz.');
      return;
    }
    setAttempt(result.data.attempt);
    await loadAttempts();
    await refresh();
  }

  if (!workspace) return null;

  if (attempt) {
    const submitted = attempt.status === 'submitted';
    const answeredCount = attempt.questions.filter((question) => {
      const answer = answers[question.id];
      return answer && (typeof answer.index === 'number' || (answer.text ?? '').trim().length > 0);
    }).length;

    return (
      <div className="space-y-3">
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
              Score {attempt.score ?? 0} / {attempt.maxScore}
            </p>
          ) : (
            <p className="text-xs text-faint">
              Answered {answeredCount} of {attempt.questions.length}
            </p>
          )}
        </div>

        <ol className="space-y-3">
          {attempt.questions.map((question, index) => {
            const answer = answers[question.id];
            return (
              <li key={question.id} className="rounded-lg border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-sm font-medium text-navy">
                    {index + 1}. {question.question}
                  </p>
                  <Badge tone="neutral">
                    {question.kind === 'true_false'
                      ? 'True / False'
                      : question.kind === 'short_answer'
                        ? 'Short answer'
                        : 'Multiple choice'}
                  </Badge>
                </div>

                {question.kind === 'short_answer' ? (
                  <input
                    type="text"
                    className="cv-input mt-2 w-full text-sm"
                    value={answer?.text ?? ''}
                    disabled={submitted}
                    placeholder="Type your answer"
                    onChange={(event) =>
                      setAnswers((current) => ({
                        ...current,
                        [question.id]: { text: event.target.value },
                      }))
                    }
                  />
                ) : (
                  <div className="mt-2.5 grid gap-2">
                    {question.options.map((option, optionIndex) => {
                      const selected = answer?.index === optionIndex;
                      const correct = question.correctAnswer.index === optionIndex;
                      let style = selected
                        ? 'border-accent bg-accent-soft/50 text-navy'
                        : 'border-line bg-surface text-ink hover:bg-canvas/60';
                      if (submitted) {
                        if (correct) style = 'border-ok bg-ok-soft text-ok';
                        else if (selected) style = 'border-danger bg-danger-soft text-danger';
                        else style = 'border-line bg-surface text-muted opacity-75';
                      }
                      return (
                        <button
                          key={`${question.id}-${optionIndex}`}
                          type="button"
                          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition ${style}`}
                          disabled={submitted}
                          onClick={() =>
                            setAnswers((current) => ({
                              ...current,
                              [question.id]: { index: optionIndex },
                            }))
                          }
                        >
                          <span>{option}</span>
                          {submitted && correct ? <CheckCircle2 size={15} /> : null}
                          {submitted && selected && !correct ? <XCircle size={15} /> : null}
                        </button>
                      );
                    })}
                  </div>
                )}

                {submitted ? (
                  <div
                    className={`mt-2.5 rounded-md px-3 py-2 text-xs leading-relaxed ${
                      question.isCorrect
                        ? 'bg-ok-soft/60 text-ok'
                        : 'bg-danger-soft/50 text-danger'
                    }`}
                  >
                    <p className="font-semibold">
                      {question.isCorrect ? 'Correct' : 'Not quite'}
                      {question.kind === 'short_answer' &&
                      question.correctAnswer.accepted?.length
                        ? ` · Accepted: ${question.correctAnswer.accepted.join(' / ')}`
                        : ''}
                    </p>
                    {question.explanation ? <p className="mt-1">{question.explanation}</p> : null}
                    {question.sourceRef ? (
                      <p className="mt-1 text-[10px] opacity-80">{question.sourceRef}</p>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>

        {submitted ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas/30 p-3">
            <p className="text-xs text-muted">
              {attempt.score} of {attempt.maxScore} correct ·{' '}
              {attempt.maxScore > 0
                ? Math.round(((attempt.score ?? 0) / attempt.maxScore) * 100)
                : 0}
              %
            </p>
            <button
              type="button"
              className="cv-btn cv-btn-primary px-3 py-1.5 text-xs"
              onClick={() => {
                setAttempt(null);
                setAnswers({});
              }}
            >
              <Plus size={13} /> New quiz
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="cv-btn cv-btn-primary w-full px-3 py-2 text-sm"
            disabled={busy !== null}
            onClick={() => void submit()}
          >
            {busy === 'submit' ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            {busy === 'submit' ? 'Marking…' : 'Submit answers'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-line bg-canvas/30 p-3.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">New quiz</h3>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <label className="text-xs text-muted">
            Topic
            <select
              className="cv-input mt-1 w-full text-sm"
              value={config.topicId}
              onChange={(event) =>
                setConfig((current) => ({ ...current, topicId: event.target.value }))
              }
            >
              <option value="">Whole lecture</option>
              {workspace.topics.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {topic.title}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Difficulty
            <select
              className="cv-input mt-1 w-full text-sm"
              value={config.difficulty}
              onChange={(event) =>
                setConfig((current) => ({
                  ...current,
                  difficulty: event.target.value as StudyDifficulty,
                }))
              }
            >
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </label>
          <label className="text-xs text-muted">
            Questions
            <input
              type="number"
              min={3}
              max={20}
              className="cv-input mt-1 w-full text-sm"
              value={config.count}
              onChange={(event) =>
                setConfig((current) => ({
                  ...current,
                  count: Math.min(20, Math.max(3, Number(event.target.value) || 3)),
                }))
              }
            />
          </label>
        </div>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {(
            [
              ['mcq', 'Multiple choice'],
              ['true_false', 'True / False'],
              ['short_answer', 'Short answer'],
            ] as Array<[QuizQuestionKind, string]>
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              className={`cv-btn px-2 py-1 text-[11px] ${
                config.types.includes(kind) ? 'cv-btn-primary' : 'cv-btn-secondary'
              }`}
              onClick={() => toggleType(kind)}
            >
              {config.types.includes(kind) ? <Check size={11} /> : <Plus size={11} />}
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="cv-btn cv-btn-primary mt-3 px-3 py-1.5 text-xs"
          disabled={busy !== null}
          onClick={() => void generate()}
        >
          {busy === 'generate' ? <Loader2 size={13} className="animate-spin" /> : <CircleHelp size={13} />}
          {busy === 'generate' ? 'Building the quiz…' : 'Generate quiz'}
        </button>
      </div>

      {busy === 'generate' ? (
        <LoadingBlock label="Writing questions and answer explanations from the lecture…" />
      ) : null}

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Quiz history
        </h3>
        {attempts.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-line-strong bg-canvas/30 p-4 text-sm text-muted">
            No quizzes yet. Generate one above to start tracking your scores.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {attempts.map((item) => {
              const percentage =
                item.maxScore > 0 && item.score !== null
                  ? Math.round((item.score / item.maxScore) * 100)
                  : null;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-navy">
                      {item.topicTitle ?? 'Whole lecture'}
                      <span className="ml-2 text-[11px] font-normal text-faint">
                        {item.questionCount} questions ·{' '}
                        {item.questionTypes
                          .map((type) =>
                            type === 'mcq'
                              ? 'MCQ'
                              : type === 'true_false'
                                ? 'T/F'
                                : 'Short answer',
                          )
                          .join(', ')}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-faint">
                      {formatWhen(item.startedAt)} · {DIFFICULTY_LABEL[item.difficulty]}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.status === 'submitted' ? (
                      <span className="text-xs font-semibold text-navy">
                        {item.score}/{item.maxScore}
                        {percentage !== null ? ` · ${percentage}%` : ''}
                      </span>
                    ) : (
                      <span className="text-[11px] text-faint">In progress</span>
                    )}
                    <button
                      type="button"
                      className="cv-btn cv-btn-secondary px-2 py-1 text-[11px]"
                      disabled={busy !== null}
                      onClick={() => void openAttempt(item.id)}
                    >
                      Open
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Progress                                                                    */
/* -------------------------------------------------------------------------- */

function ProgressPanel({
  base,
  setError,
}: {
  base: string;
  setError: (message: string | null) => void;
}) {
  const [progress, setProgress] = useState<StudyProgress | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const result = await apiGet<{ progress: StudyProgress }>(`${base}/progress`);
    setLoading(false);
    if (!result.ok || !result.data) {
      setError(result.error ?? 'Could not load your progress.');
      return;
    }
    setProgress(result.data.progress);
  }, [base, setError]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingBlock label="Adding up your study progress…" />;
  if (!progress) return null;

  const topicPercentage =
    progress.topicsTotal > 0
      ? Math.round((progress.topicsStudied / progress.topicsTotal) * 100)
      : 0;

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            label: 'Topics studied',
            value: `${progress.topicsStudied}/${progress.topicsTotal}`,
            detail: `${topicPercentage}% complete`,
            icon: ListTree,
          },
          {
            label: 'Cards reviewed',
            value: String(progress.cardsReviewed),
            detail: `${progress.cardsDue} due now`,
            icon: Layers,
          },
          {
            label: 'Quizzes taken',
            value: String(progress.quizzesTaken),
            detail: 'Saved attempts',
            icon: CircleHelp,
          },
          {
            label: 'Quiz average',
            value: `${progress.quizAverage}%`,
            detail: 'Across submitted quizzes',
            icon: LineChart,
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.label} className="rounded-lg border border-line bg-canvas/30 p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                <Icon size={13} className="text-accent" />
                {item.label}
              </p>
              <p className="mt-1 text-xl font-semibold text-navy">{item.value}</p>
              <p className="text-[11px] text-faint">{item.detail}</p>
            </div>
          );
        })}
      </div>

      <div className="rounded-lg border border-line bg-surface p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Topic completion
          </h3>
          <span className="text-[11px] text-faint">
            Last studied {formatWhen(progress.lastStudiedAt)}
          </span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-canvas">
          <div
            className="h-full rounded-full bg-accent transition-all"
            style={{ width: `${topicPercentage}%` }}
          />
        </div>
        <ul className="mt-3 space-y-1.5">
          {progress.topics.map((topic) => (
            <li
              key={topic.topicId}
              className="flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {topic.completed ? (
                  <CheckCircle2 size={13} className="shrink-0 text-ok" />
                ) : (
                  <Clock size={13} className="shrink-0 text-faint" />
                )}
                <span className="truncate text-ink">{topic.title}</span>
                <Badge tone={difficultyTone(topic.difficulty)}>
                  {DIFFICULTY_LABEL[topic.difficulty]}
                </Badge>
              </span>
              <span className="text-[11px] text-faint">
                {topic.completed
                  ? 'Completed'
                  : topic.hasExplanation
                    ? 'Studied'
                    : 'Not started'}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {progress.decks.length > 0 ? (
        <div className="rounded-lg border border-line bg-surface p-3.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Deck schedule</h3>
          <ul className="mt-2 space-y-1.5">
            {progress.decks.map((deck) => (
              <li key={deck.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="truncate text-ink">{deck.name}</span>
                <span className="text-[11px] text-faint">
                  {deck.dueCount} due · {deck.reviewedCount}/{deck.cardCount} reviewed
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {progress.recentQuizzes.length > 0 ? (
        <div className="rounded-lg border border-line bg-surface p-3.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Recent quiz results
          </h3>
          <ul className="mt-2 space-y-1.5">
            {progress.recentQuizzes.map((quiz) => (
              <li key={quiz.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="truncate text-ink">{quiz.topicTitle ?? 'Whole lecture'}</span>
                <span className="text-[11px] text-faint">
                  {quiz.status === 'submitted'
                    ? `${quiz.score}/${quiz.maxScore} · ${formatWhen(quiz.completedAt)}`
                    : 'In progress'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
