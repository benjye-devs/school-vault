'use client';

import { useState } from 'react';
import {
  BookOpenCheck,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  Layers,
  MessageCircleQuestion,
  RotateCcw,
  Send,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { Badge, Notice } from '@/components/ui';
import { apiPost } from '@/lib/client';
import type { StudyFlashcard, StudyQuizQuestion } from '@/server/services/material-study';

type Tab = 'ask' | 'summary' | 'quiz' | 'flashcards';

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

type StudyApiPayload =
  | { ok: true; mode: 'summary'; text: string; interactionId: string }
  | { ok: true; mode: 'quiz'; questions: StudyQuizQuestion[]; interactionId: string }
  | { ok: true; mode: 'flashcards'; cards: StudyFlashcard[]; interactionId: string }
  | { ok: true; mode: 'ask'; answer: string; interactionId: string };

const STARTER_PROMPTS = [
  'Explain the main concepts in simple terms.',
  'What are the most likely exam topics from this file?',
  'Walk me through any key examples or formulas.',
];

export function MaterialStudyAssistant({
  materialId,
  materialTitle,
  aiEnabled,
}: {
  materialId: string;
  materialTitle: string;
  aiEnabled: boolean;
}) {
  const [activeTab, setActiveTab] = useState<Tab>('ask');
  const [busyMode, setBusyMode] = useState<Tab | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Summary state
  const [summaryText, setSummaryText] = useState<string | null>(null);

  // Quiz state
  const [quizQuestions, setQuizQuestions] = useState<StudyQuizQuestion[] | null>(null);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});

  // Flashcards state
  const [flashcards, setFlashcards] = useState<StudyFlashcard[] | null>(null);
  const [revealedCards, setRevealedCards] = useState<Record<number, boolean>>({});

  // Multi-turn Q&A state
  const [questionInput, setQuestionInput] = useState('');
  const [chatTurns, setChatTurns] = useState<ChatTurn[]>([]);
  const [interactionId, setInteractionId] = useState<string | null>(null);

  const isBusy = busyMode !== null;

  async function runSummary(force = false) {
    setActiveTab('summary');
    setError(null);
    if (!aiEnabled) return;
    if (summaryText && !force) return;

    setBusyMode('summary');
    const result = await apiPost<StudyApiPayload>(`/api/materials/${materialId}/study`, {
      mode: 'summary',
    });
    setBusyMode(null);

    if (!result.ok || !result.data || result.data.mode !== 'summary') {
      setError(result.error ?? 'Could not generate a summary.');
      return;
    }
    setSummaryText(result.data.text);
  }

  async function runQuiz(force = false) {
    setActiveTab('quiz');
    setError(null);
    if (!aiEnabled) return;
    if (quizQuestions && !force) return;

    setBusyMode('quiz');
    const result = await apiPost<StudyApiPayload>(`/api/materials/${materialId}/study`, {
      mode: 'quiz',
    });
    setBusyMode(null);

    if (!result.ok || !result.data || result.data.mode !== 'quiz') {
      setError(result.error ?? 'Could not generate a practice quiz.');
      return;
    }
    setQuizQuestions(result.data.questions);
    setSelectedAnswers({});
  }

  async function runFlashcards(force = false) {
    setActiveTab('flashcards');
    setError(null);
    if (!aiEnabled) return;
    if (flashcards && !force) return;

    setBusyMode('flashcards');
    const result = await apiPost<StudyApiPayload>(`/api/materials/${materialId}/study`, {
      mode: 'flashcards',
    });
    setBusyMode(null);

    if (!result.ok || !result.data || result.data.mode !== 'flashcards') {
      setError(result.error ?? 'Could not generate flashcards.');
      return;
    }
    setFlashcards(result.data.cards);
    setRevealedCards({});
  }

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !aiEnabled || isBusy) return;

    setActiveTab('ask');
    setError(null);
    setBusyMode('ask');
    setChatTurns((prev) => [...prev, { role: 'user', text: trimmed }]);
    setQuestionInput('');

    const result = await apiPost<StudyApiPayload>(`/api/materials/${materialId}/study`, {
      mode: 'ask',
      question: trimmed,
      ...(interactionId ? { previousInteractionId: interactionId } : {}),
    });
    setBusyMode(null);

    if (!result.ok || !result.data || result.data.mode !== 'ask') {
      setChatTurns((prev) => prev.slice(0, -1));
      setQuestionInput(trimmed);
      setError(result.error ?? 'Could not get an answer.');
      return;
    }

    setInteractionId(result.data.interactionId);
    setChatTurns((prev) => [...prev, { role: 'assistant', text: result.data!.mode === 'ask' ? result.data!.answer : '' }]);
  }

  function resetChat() {
    setChatTurns([]);
    setInteractionId(null);
    setError(null);
  }

  function toggleCard(index: number) {
    setRevealedCards((prev) => ({ ...prev, [index]: !prev[index] }));
  }

  function revealAllCards(revealed: boolean) {
    if (!flashcards) return;
    const next: Record<number, boolean> = {};
    flashcards.forEach((_, idx) => {
      next[idx] = revealed;
    });
    setRevealedCards(next);
  }

  const answeredCount = quizQuestions ? Object.keys(selectedAnswers).length : 0;
  const correctCount = quizQuestions
    ? quizQuestions.reduce(
        (total, q, idx) => (selectedAnswers[idx] === q.correctIndex ? total + 1 : total),
        0,
      )
    : 0;

  return (
    <section className="cv-card scroll-mt-20 p-5" id="study-assistant">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles size={16} className="text-accent" />
            AI Study Assistant
            <Badge tone="accent">Gemini</Badge>
          </h2>
          <p className="mt-1 text-sm text-muted">
            Study <span className="font-medium text-ink">{materialTitle}</span> with instant
            summaries, practice quizzes, flashcards, and follow-up Q&amp;A.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Study modes">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ask'}
            className={`cv-btn px-2.5 py-1.5 text-xs ${
              activeTab === 'ask' ? 'cv-btn-primary' : 'cv-btn-secondary'
            }`}
            disabled={isBusy}
            onClick={() => {
              setActiveTab('ask');
              setError(null);
            }}
          >
            <MessageCircleQuestion size={14} />
            Ask AI
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'summary'}
            className={`cv-btn px-2.5 py-1.5 text-xs ${
              activeTab === 'summary' ? 'cv-btn-primary' : 'cv-btn-secondary'
            }`}
            disabled={isBusy}
            onClick={() => void runSummary(false)}
          >
            <BookOpenCheck size={14} />
            Summary
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'quiz'}
            className={`cv-btn px-2.5 py-1.5 text-xs ${
              activeTab === 'quiz' ? 'cv-btn-primary' : 'cv-btn-secondary'
            }`}
            disabled={isBusy}
            onClick={() => void runQuiz(false)}
          >
            <HelpCircle size={14} />
            Practice Quiz
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'flashcards'}
            className={`cv-btn px-2.5 py-1.5 text-xs ${
              activeTab === 'flashcards' ? 'cv-btn-primary' : 'cv-btn-secondary'
            }`}
            disabled={isBusy}
            onClick={() => void runFlashcards(false)}
          >
            <Layers size={14} />
            Flashcards
          </button>
        </div>
      </div>

      {!aiEnabled ? (
        <div className="mt-4">
          <Notice tone="info" title="Gemini API key required">
            Set <code className="font-mono text-xs">GEMINI_API_KEY</code> in your server
            environment (<code className="font-mono text-xs">.env.local</code>) to enable AI
            summaries, practice quizzes, flashcards, and material Q&amp;A.
          </Notice>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </p>
      ) : null}

      {/* Ask AI Tab */}
      {activeTab === 'ask' ? (
        <div className="mt-4 space-y-3">
          {chatTurns.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line-strong bg-canvas/40 p-4">
              <p className="text-xs font-medium text-muted">Try asking about this material:</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={!aiEnabled || isBusy}
                    onClick={() => void submitQuestion(prompt)}
                    className="cv-btn cv-btn-secondary px-2.5 py-1 text-left text-xs"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-faint">
                  Follow-up questions stay grounded in this conversation.
                </span>
                <button
                  type="button"
                  onClick={resetChat}
                  disabled={isBusy}
                  className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
                >
                  <RotateCcw size={13} />
                  New chat
                </button>
              </div>
              <ul className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
                {chatTurns.map((turn, idx) => (
                  <li
                    key={idx}
                    className={`rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed ${
                      turn.role === 'user'
                        ? 'border-accent/20 bg-accent-soft/50 text-navy'
                        : 'border-line bg-surface text-ink'
                    }`}
                  >
                    <p className="mb-1 text-xs font-semibold text-muted">
                      {turn.role === 'user' ? 'You' : 'Gemini Study Assistant'}
                    </p>
                    <p className="whitespace-pre-wrap break-words">{turn.text}</p>
                  </li>
                ))}
                {busyMode === 'ask' ? (
                  <li className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-muted">
                    Reading material and drafting answer…
                  </li>
                ) : null}
              </ul>
            </div>
          )}

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submitQuestion(questionInput);
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <label htmlFor={`study-ask-${materialId}`} className="sr-only">
              Ask the AI Study Assistant
            </label>
            <input
              id={`study-ask-${materialId}`}
              type="text"
              className="cv-input flex-1 text-sm"
              value={questionInput}
              maxLength={2000}
              onChange={(event) => setQuestionInput(event.target.value)}
              placeholder={
                chatTurns.length > 0
                  ? 'Ask a follow-up question…'
                  : 'Ask anything about this material…'
              }
              disabled={!aiEnabled || isBusy}
            />
            <button
              type="submit"
              className="cv-btn cv-btn-primary shrink-0 px-3.5 py-2 text-sm"
              disabled={!aiEnabled || isBusy || !questionInput.trim()}
            >
              <Send size={15} />
              {busyMode === 'ask' ? 'Thinking…' : 'Ask'}
            </button>
          </form>
        </div>
      ) : null}

      {/* Summary Tab */}
      {activeTab === 'summary' ? (
        <div className="mt-4">
          {busyMode === 'summary' ? (
            <div className="space-y-2 rounded-lg border border-line bg-canvas/40 p-4">
              <div className="cv-skeleton h-4 w-2/3" />
              <div className="cv-skeleton h-4 w-full" />
              <div className="cv-skeleton h-4 w-5/6" />
              <p className="pt-1 text-xs text-muted">Summarising this material with Gemini…</p>
            </div>
          ) : summaryText ? (
            <div className="rounded-lg border border-line bg-canvas/30 p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Study Summary
                </span>
                <button
                  type="button"
                  onClick={() => void runSummary(true)}
                  disabled={!aiEnabled || isBusy}
                  className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
                >
                  <RotateCcw size={13} />
                  Regenerate
                </button>
              </div>
              <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                {summaryText}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">
              Click <span className="font-medium text-navy">Summary</span> above to generate a
              structured study guide from this file.
            </p>
          )}
        </div>
      ) : null}

      {/* Practice Quiz Tab */}
      {activeTab === 'quiz' ? (
        <div className="mt-4 space-y-4">
          {busyMode === 'quiz' ? (
            <div className="space-y-2 rounded-lg border border-line bg-canvas/40 p-4">
              <div className="cv-skeleton h-4 w-1/2" />
              <div className="cv-skeleton h-10 w-full" />
              <div className="cv-skeleton h-10 w-full" />
              <p className="pt-1 text-xs text-muted">Creating practice questions from the material…</p>
            </div>
          ) : quizQuestions ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted">
                  Answered {answeredCount} of {quizQuestions.length} · Score: {correctCount}/
                  {quizQuestions.length}
                </p>
                <button
                  type="button"
                  onClick={() => void runQuiz(true)}
                  disabled={!aiEnabled || isBusy}
                  className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
                >
                  <RotateCcw size={13} />
                  New quiz
                </button>
              </div>
              <ol className="space-y-3">
                {quizQuestions.map((item, qIdx) => {
                  const chosen = selectedAnswers[qIdx];
                  const answered = chosen !== undefined;
                  return (
                    <li key={qIdx} className="rounded-lg border border-line bg-surface p-4">
                      <p className="text-sm font-medium text-navy">
                        {qIdx + 1}. {item.question}
                      </p>
                      <div className="mt-2.5 grid gap-2">
                        {item.options.map((option, oIdx) => {
                          const isSelected = chosen === oIdx;
                          const isCorrect = oIdx === item.correctIndex;
                          let style = 'border-line bg-surface hover:bg-canvas/60 text-ink';
                          if (answered) {
                            if (isCorrect) {
                              style = 'border-ok bg-ok-soft text-ok font-medium';
                            } else if (isSelected) {
                              style = 'border-danger bg-danger-soft text-danger';
                            } else {
                              style = 'border-line bg-surface text-muted opacity-75';
                            }
                          }
                          return (
                            <button
                              key={oIdx}
                              type="button"
                              onClick={() =>
                                setSelectedAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))
                              }
                              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition ${style}`}
                            >
                              <span>{option}</span>
                              {answered && isCorrect ? (
                                <CheckCircle2 size={16} className="shrink-0" />
                              ) : null}
                              {answered && isSelected && !isCorrect ? (
                                <XCircle size={16} className="shrink-0" />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                      {answered ? (
                        <p className="mt-2.5 rounded-md bg-canvas/60 px-3 py-2 text-xs leading-relaxed text-muted">
                          <span className="font-semibold text-navy">Explanation: </span>
                          {item.explanation}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <p className="text-sm text-muted">
              Click <span className="font-medium text-navy">Practice Quiz</span> above to test your
              understanding with multiple-choice questions.
            </p>
          )}
        </div>
      ) : null}

      {/* Flashcards Tab */}
      {activeTab === 'flashcards' ? (
        <div className="mt-4 space-y-3">
          {busyMode === 'flashcards' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="cv-skeleton h-28 w-full" />
              <div className="cv-skeleton h-28 w-full" />
              <p className="text-xs text-muted sm:col-span-2">
                Extracting key terms and definitions…
              </p>
            </div>
          ) : flashcards ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted">
                  {flashcards.length} cards · Click a card to reveal or hide its definition
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => revealAllCards(true)}
                    className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
                  >
                    <Eye size={13} />
                    Reveal all
                  </button>
                  <button
                    type="button"
                    onClick={() => revealAllCards(false)}
                    className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
                  >
                    <EyeOff size={13} />
                    Hide all
                  </button>
                  <button
                    type="button"
                    onClick={() => void runFlashcards(true)}
                    disabled={!aiEnabled || isBusy}
                    className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
                  >
                    <RotateCcw size={13} />
                    Regenerate
                  </button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {flashcards.map((card, idx) => {
                  const revealed = Boolean(revealedCards[idx]);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleCard(idx)}
                      aria-expanded={revealed}
                      className={`flex flex-col justify-between rounded-lg border p-4 text-left transition ${
                        revealed
                          ? 'border-accent/30 bg-accent-soft/30'
                          : 'border-line bg-surface hover:border-line-strong hover:bg-canvas/40'
                      }`}
                    >
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-faint">
                          Card {idx + 1}
                        </p>
                        <p className="mt-1 text-sm font-semibold text-navy">{card.term}</p>
                        {revealed ? (
                          <div className="mt-2 space-y-1.5 border-t border-line pt-2 text-sm text-ink">
                            <p className="leading-relaxed">{card.definition}</p>
                            {card.example ? (
                              <p className="text-xs text-muted">
                                <span className="font-medium text-navy">Example: </span>
                                {card.example}
                              </p>
                            ) : null}
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-accent">Click to reveal definition</p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">
              Click <span className="font-medium text-navy">Flashcards</span> above to extract key
              terms and definitions from this material.
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}
