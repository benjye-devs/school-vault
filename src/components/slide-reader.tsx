'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { getReadingProgress, saveReadingProgress } from '@/lib/reading-progress';

interface Slide {
  number: number;
  title: string;
  paragraphs: string[];
  images: string[];
}

type ReaderPayload =
  | { kind: 'slides'; slides: Slide[]; truncated: boolean }
  | { kind: 'document'; paragraphs: string[]; images: string[]; truncated: boolean }
  | { kind: 'unsupported'; reason: string };

/**
 * Read a presentation or document page by page.
 *
 * The server has already unpacked the file into text and pictures; this shows
 * one slide at a time with prev/next controls, a jump list and the arrow keys,
 * so a deck can be read on a phone without downloading it.
 */
export function SlideReader({ materialId, title }: { materialId: string; title: string }) {
  const [payload, setPayload] = useState<ReaderPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(1);
  const bodyRef = useRef<HTMLDivElement>(null);

  const restoredRef = useRef(false);
  useEffect(() => {
    if (payload?.kind === 'slides' && !restoredRef.current) {
      restoredRef.current = true;
      const saved = getReadingProgress(materialId);
      if (saved && saved.unit === 'Slide' && saved.page > 1) {
        setActive(Math.min(saved.page, payload.slides.length));
      }
    }
  }, [payload, materialId]);

  useEffect(() => {
    if (payload?.kind === 'slides') {
      saveReadingProgress({
        materialId,
        title,
        page: active,
        total: payload.slides.length,
        unit: 'Slide',
      });
    }
  }, [active, payload, materialId, title]);

  useEffect(() => {
    const controller = new AbortController();

    (async () => {
      try {
        const response = await fetch(`/api/materials/${materialId}/slides`, {
          signal: controller.signal,
        });
        const data = (await response.json()) as ReaderPayload & { error?: string };
        if (!response.ok) {
          setError(data.error ?? 'This material could not be opened.');
          return;
        }
        setPayload(data);
        setActive(1);
      } catch (caught) {
        if ((caught as Error).name !== 'AbortError') {
          setError('This material could not be opened. Check your connection and try again.');
        }
      }
    })();

    return () => controller.abort();
  }, [materialId]);

  const slideCount = payload?.kind === 'slides' ? payload.slides.length : 0;

  const goTo = useCallback(
    (number: number) => {
      const target = Math.min(Math.max(1, number), slideCount || 1);
      setActive(target);
      bodyRef.current
        ?.querySelector(`[data-slide="${target}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [slideCount],
  );

  // Track which slide is being read so the toolbar stays in step.
  useEffect(() => {
    if (payload?.kind !== 'slides' || !bodyRef.current) return;
    const slides = [...bodyRef.current.querySelectorAll<HTMLElement>('[data-slide]')];
    if (slides.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActive(Number((visible[0].target as HTMLElement).dataset.slide));
        }
      },
      { rootMargin: '-40% 0px -40% 0px' },
    );

    slides.forEach((slide) => observer.observe(slide));
    return () => observer.disconnect();
  }, [payload]);

  // Arrow keys move between slides, except while typing in a field.
  useEffect(() => {
    if (payload?.kind !== 'slides') return;

    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        setActive((current) => {
          const next = Math.min(current + 1, slideCount);
          bodyRef.current
            ?.querySelector(`[data-slide="${next}"]`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return next;
        });
      }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        setActive((current) => {
          const previous = Math.max(current - 1, 1);
          bodyRef.current
            ?.querySelector(`[data-slide="${previous}"]`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return previous;
        });
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [payload, slideCount]);

  if (error) {
    return (
      <div className="flex items-start gap-2 border-t border-line px-4 py-6 text-sm text-danger">
        <AlertCircle size={16} className="mt-0.5 shrink-0" />
        <p>{error}</p>
      </div>
    );
  }

  if (!payload) {
    return (
      <div className="flex items-center gap-2 px-4 py-10 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" />
        Preparing the material to read…
      </div>
    );
  }

  if (payload.kind === 'unsupported') {
    return (
      <div className="border-t border-line px-4 py-6">
        <p className="text-sm text-muted">{payload.reason}</p>
      </div>
    );
  }

  if (payload.kind === 'document') {
    return (
      <div className="border-t border-line px-4 py-5 sm:px-6">
        {payload.paragraphs.map((paragraph, index) => (
          <p key={index} className="mb-2.5 text-[15px] leading-relaxed text-navy">
            {paragraph}
          </p>
        ))}
        {payload.images.length > 0 ? (
          <div className="mt-4 flex flex-col gap-3">
            {payload.images.map((image) => (
              <img
                key={image}
                src={`/api/materials/${materialId}/slide-media?name=${encodeURIComponent(image)}`}
                alt=""
                loading="lazy"
                className="mx-auto max-h-[30rem] max-w-full rounded border border-line"
              />
            ))}
          </div>
        ) : null}
        {payload.truncated ? (
          <p className="mt-4 text-xs text-faint">
            This document is long, so only the first part is shown. Download it to read the rest.
          </p>
        ) : null}
      </div>
    );
  }

  const slides = payload.slides;

  return (
    <div>
      <div className="sticky top-16 z-20 flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/95 px-3 py-2 backdrop-blur">
        <button
          type="button"
          className="cv-btn cv-btn-secondary px-2 py-1"
          onClick={() => goTo(active - 1)}
          disabled={active <= 1}
          aria-label="Previous slide"
        >
          <ChevronLeft size={16} />
        </button>
        <label className="sr-only" htmlFor={`jump-${materialId}`}>
          Jump to slide
        </label>
        <select
          id={`jump-${materialId}`}
          className="cv-input max-w-[22rem] flex-1 py-1 text-sm"
          value={active}
          onChange={(event) => goTo(Number(event.target.value))}
        >
          {slides.map((slide) => (
            <option key={slide.number} value={slide.number}>
              {slide.number}. {slide.title || 'Untitled slide'}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="cv-btn cv-btn-secondary px-2 py-1"
          onClick={() => goTo(active + 1)}
          disabled={active >= slides.length}
          aria-label="Next slide"
        >
          <ChevronRight size={16} />
        </button>
        <span className="ml-auto text-xs text-faint">
          {active} / {slides.length}
        </span>
      </div>

      <div ref={bodyRef} className="max-h-[75vh] overflow-y-auto px-4 py-4 sm:px-6">
        {slides.map((slide) => (
          <article
            key={slide.number}
            data-slide={slide.number}
            className="scroll-mt-16 border-b border-line pb-6 last:border-b-0"
          >
            <div className="mb-2 flex items-center gap-2">
              <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-navy px-1.5 text-xs font-semibold text-white">
                {slide.number}
              </span>
              {slide.title ? (
                <h3 className="text-base font-semibold text-navy">{slide.title}</h3>
              ) : (
                <h3 className="text-base font-semibold text-faint">Untitled slide</h3>
              )}
            </div>

            {slide.paragraphs.length > 0 ? (
              <ul className="ml-1 space-y-1.5">
                {slide.paragraphs.map((paragraph, index) => (
                  <li key={index} className="text-[15px] leading-relaxed text-navy">
                    {paragraph}
                  </li>
                ))}
              </ul>
            ) : null}

            {slide.images.length > 0 ? (
              <div className="mt-3 flex flex-col gap-3">
                {slide.images.map((image) => (
                  <img
                    key={image}
                    src={`/api/materials/${materialId}/slide-media?name=${encodeURIComponent(image)}`}
                    alt={`Picture on slide ${slide.number}`}
                    loading="lazy"
                    className="mx-auto max-h-[26rem] max-w-full rounded border border-line"
                  />
                ))}
              </div>
            ) : null}

            {slide.title === '' && slide.paragraphs.length === 0 && slide.images.length === 0 ? (
              <p className="text-sm text-faint">
                This slide has no text or pictures that can be read here.
              </p>
            ) : null}
          </article>
        ))}
      </div>

      {payload.truncated ? (
        <p className="border-t border-line px-4 py-3 text-xs text-faint">
          This deck is long, so only the first slides are shown. Download it to read the rest.
        </p>
      ) : null}

      <p className="border-t border-line px-4 py-2 text-xs text-faint">
        Reading “{title}”. Text and pictures are taken from the original file; use the download
        button if the layout matters.
      </p>
    </div>
  );
}
