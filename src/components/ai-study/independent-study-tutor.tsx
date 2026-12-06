'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Brain,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MessageCircleQuestion,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { Badge, Notice, PageHeader } from '@/components/ui';
import { apiGet, apiPost } from '@/lib/client';
import type { Actor, StudyChatMessage, StudyDifficulty } from '@/lib/types';
import { formatDateTime } from '@/lib/format';

interface IndependentStudyTutorProps {
  actor: Actor;
  sessionId: string;
}

interface SessionData {
  id: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  topic: string;
  difficulty: StudyDifficulty;
  createdAt: string;
  updatedAt: string;
}

interface WorkspaceData {
  session: SessionData;
  topics: Array<{
    id: string;
    title: string;
    description: string;
    difficulty: StudyDifficulty;
    learningObjectives: string[];
    subtopics: Array<{ title: string; description: string; sourceRefs: string[] }>;
    sourceRefs: string[];
    completed: boolean;
    lastViewedAt: string | null;
    overview: any;
  }>;
  decks: any[];
  progress: any;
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

function LoadingSkeleton() {
  return (
    <div className="space-y-4">
      <div className="cv-skeleton h-8 w-1/4" />
      <div className="cv-skeleton h-4 w-1/2" />
      <div className="cv-skeleton h-64 w-full" />
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Notice tone="danger" title="Unable to load tutor">
      <p className="mt-1">{message}</p>
      <button type="button" className="cv-btn cv-btn-secondary mt-2 px-2.5 py-1 text-xs" onClick={onRetry}>
        Try again
      </button>
    </Notice>
  );
}

function ChatMessage({ message, isUser }: { message: StudyChatMessage; isUser: boolean }) {
  return (
    <div className={`flex gap-3 ${isUser ? 'flex-row-reverse' : ''}`}>
      <div
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
          isUser ? 'bg-accent-soft text-accent' : 'bg-navy text-white'
        }`}
      >
        {isUser ? <MessageCircleQuestion size={16} /> : <Brain size={16} />}
      </div>
      <div className={`max-w-[70%] ${isUser ? 'text-right' : ''}`}>
        <p className={`text-sm leading-relaxed ${isUser ? 'text-navy' : 'text-ink'}`}>
          {message.content}
        </p>
        {message.sourceRefs.length > 0 && (
          <p className="mt-1 text-[10px] text-faint">
            Sources: {message.sourceRefs.join(' · ')}
          </p>
        )}
        <p className="mt-1 text-[11px] text-faint">
          {new Date(message.createdAt).toLocaleString(undefined, { hour: '2-digit', minute: '2-digit' })}
        </p>
      </div>
    </div>
  );
}

export function IndependentStudyTutor({ actor, sessionId }: IndependentStudyTutorProps) {
  const [session, setSession] = useState<SessionData | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<StudyChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTab, setActiveTab] = useState<'chat' | 'topics'>('chat');

  const loadSession = useCallback(async () => {
    try {
      const result = await apiGet<{ workspace: WorkspaceData }>(`/api/ai-study/session/${sessionId}`);
      if (result.ok && result.data) {
        setWorkspace(result.data.workspace);
        setSession(result.data.workspace.session);
        setError(null);
      } else {
        setError(result.error ?? 'Could not load study session.');
      }
    } catch {
      setError('Network error loading study session.');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  const loadChatHistory = useCallback(async () => {
    try {
      const result = await apiGet<{ messages: StudyChatMessage[] }>(`/api/ai-study/session/${sessionId}/chat`);
      if (result.ok && result.data) {
        setMessages(result.data.messages);
      }
    } catch {
      // Ignore chat history errors
    }
  }, [sessionId]);

  useEffect(() => {
    loadSession();
    loadChatHistory();
  }, [loadSession, loadChatHistory]);

  const handleSend = async () => {
    const question = inputValue.trim();
    if (!question || sending) return;

    setSending(true);
    const userMessage: StudyChatMessage = {
      id: `temp-${Date.now()}`,
      role: 'user',
      content: question,
      lectureContent: null,
      extraContext: null,
      sourceRefs: [],
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMessage]);
    setInputValue('');

    try {
      const result = await apiPost<{ answer: StudyChatMessage }>(`/api/ai-study/session/${sessionId}/chat`, {
        question,
      });
      if (result.ok && result.data) {
        setMessages((prev) => [...prev, result.data!.answer]);
      } else {
        setError(result.error ?? 'Could not get AI response.');
        // Remove the temp user message on error
        setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
      }
    } catch {
      setError('Network error sending message.');
      setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="AI Tutor" title="Loading…" />
        <LoadingSkeleton />
      </div>
    );
  }

  if (error || !session) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="AI Tutor" title="Session Not Found" />
        <ErrorState message={error ?? 'This study session could not be found.'} onRetry={loadSession} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="AI Tutor"
        title={session.topic}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={DIFFICULTY_TONE[session.difficulty]}>{DIFFICULTY_LABEL[session.difficulty]}</Badge>
            <span>{session.courseName} {session.courseCode ? `(${session.courseCode})` : ''}</span>
            <span>· Created {formatDateTime(session.createdAt)}</span>
          </span>
        }
        actions={
          <Link
            href="/ai-study"
            className="cv-btn cv-btn-secondary"
          >
            <ChevronLeft size={14} /> Back to AI Study
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
        <aside className="min-w-0">
          <div className="cv-card p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-navy">Study Topic</h3>
            </div>
            <p className="text-sm text-muted whitespace-pre-wrap">{session.topic}</p>

            <div className="pt-3 border-t border-line space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Course</h4>
              <Link
                href={`/courses/${session.courseId}`}
                className="text-sm font-medium text-accent hover:underline truncate block"
              >
                {session.courseName}
                {session.courseCode && <span className="text-muted ml-1">({session.courseCode})</span>}
              </Link>
            </div>

            {workspace?.topics.length && (
              <div className="pt-3 border-t border-line space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Topic Breakdown ({workspace.topics.length})
                </h4>
                <nav className="space-y-1">
                  {workspace.topics.slice(0, 8).map((topic, index) => (
                    <Link
                      key={topic.id}
                      href={`/ai-study/topic/${sessionId}?topic=${topic.id}`}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-navy transition truncate"
                    >
                      <span className="text-[10px] text-faint">{index + 1}.</span>
                      <span className="truncate">{topic.title}</span>
                      <Badge tone={DIFFICULTY_TONE[topic.difficulty]}>
                        {DIFFICULTY_LABEL[topic.difficulty]}
                      </Badge>
                    </Link>
                  ))}
                  {workspace.topics.length > 8 && (
                    <Link
                      href={`/ai-study/topic/${sessionId}`}
                      className="text-xs text-accent hover:underline py-1 block"
                    >
                      View all {workspace.topics.length} topics
                    </Link>
                  )}
                </nav>
              </div>
            )}

            <div className="pt-3 border-t border-line">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Study Tools</h4>
              <div className="mt-2 space-y-2">
                <Link
                  href={`/ai-study/flashcards/${sessionId}`}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-muted hover:bg-surface-2 hover:text-navy transition"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                    <BookOpen size={16} />
                  </span>
                  Flashcards
                </Link>
                <Link
                  href={`/ai-study/quiz/${sessionId}`}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-muted hover:bg-surface-2 hover:text-navy transition"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-navy/10 text-navy">
                    <Sparkles size={16} />
                  </span>
                  Practice Quiz
                </Link>
              </div>
            </div>
          </div>
        </aside>

        <div className="min-w-0">
          <div className="cv-card flex flex-col h-[calc(100vh-14rem)] min-h-[500px]">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <MessageCircleQuestion size={16} className="text-accent" />
                Chat with AI Tutor
              </h2>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4" id="chat-messages">
              {messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center text-muted">
                  <Brain size={48} className="text-faint" />
                  <h3 className="mt-3 text-sm font-semibold text-navy">Start a conversation</h3>
                  <p className="mt-1 text-sm">Ask a question about "{session.topic}" to begin.</p>
                </div>
              ) : (
                messages.map((message) => (
                  <ChatMessage key={message.id} message={message} isUser={message.role === 'user'} />
                ))
              )}
            </div>

            <div className="border-t border-line p-4">
              <form onSubmit={(e) => { e.preventDefault(); handleSend(); }} className="flex gap-2">
                <input
                  type="text"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask a follow-up question…"
                  className="cv-input flex-1 text-sm"
                  disabled={sending}
                  maxLength={2000}
                />
                <button
                  type="submit"
                  className="cv-btn cv-btn-primary px-4"
                  disabled={!inputValue.trim() || sending}
                >
                  {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                </button>
              </form>
              <p className="mt-2 text-[11px] text-faint">
                Press Enter to send. Your conversation is saved automatically.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}