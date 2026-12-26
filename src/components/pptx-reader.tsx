'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PptxViewer } from '@aiden0z/pptx-renderer';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Type,
} from 'lucide-react';
import { SlideReader } from './slide-reader';
import { getReadingProgress, saveReadingProgress } from '@/lib/reading-progress';

/**
 * Read a presentation with its real layout.
 *
 * The file is fetched from the authorised file route and drawn in the browser
 * by `@aiden0z/pptx-renderer`: shapes, text boxes, colours, pictures, tables
 * and charts are rendered where the author put them, so a deck looks the way
 * it looks in PowerPoint instead of collapsing into a list of bullets.
 *
 * The text reader stays available as a "Text" tab, and takes over
 * automatically if the deck cannot be drawn on this device.
 */
export function PptxReader({ materialId, title }: { materialId: string; title: string }) {
  const shellRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<PptxViewer | null>(null);

  const [view, setView] = useState<'slides' | 'text'>('slides');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [slide, setSlideState] = useState(1);
  const [count, setCount] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  // The viewer's own `onSlideChange` reports the slide with the largest visible
  // area. On a wide screen two short slides can both be fully visible, so that
  // report ties and it can name the slide below the one being read. Navigation
  // therefore follows the slide under the toolbar, measured from the DOM.
  const slideRef = useRef(1);
  const setSlide = useCallback((value: number) => {
    slideRef.current = value;
    setSlideState(value);
  }, []);

  // Resume on the slide the student last read (on-device progress).
  const restoredRef = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || view !== 'slides' || restoredRef.current) return;
    const saved = getReadingProgress(materialId);
    if (!saved || saved.unit !== 'Slide' || saved.page <= 1) {
      restoredRef.current = true;
      return;
    }
    restoredRef.current = true;
    const targetPage = saved.page;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      const frame = containerRef.current?.querySelector<HTMLElement>(
        `[data-slide-index="${targetPage - 1}"]`,
      );
      if (frame) {
        window.clearInterval(timer);
        setSlide(targetPage);
        frame.scrollIntoView({ block: 'start' });
      } else if (attempts > 20) {
        window.clearInterval(timer);
      }
    }, 150);
    return () => window.clearInterval(timer);
  }, [status, view, materialId, setSlide]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const controller = new AbortController();

    (async () => {
      try {
        // The signed-URL redirect is followed by the browser, so the bytes come
        // straight from storage; the function response limit never applies.
        const response = await fetch(`/api/materials/${materialId}/file?disposition=inline`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`The file could not be loaded (${response.status}).`);
        }
        const buffer = await response.arrayBuffer();

        const { PptxViewer: Viewer, RECOMMENDED_ZIP_LIMITS } = await import(
          '@aiden0z/pptx-renderer/browser'
        );
        if (cancelled) return;

        const viewer = await Viewer.open(buffer, container, {
          zipLimits: RECOMMENDED_ZIP_LIMITS,
          // A deck must never reach out to the internet on its own.
          externalMedia: 'block',
          pdfjs: false,
          fitMode: 'contain',
          lazySlides: true,
          lazyMedia: true,
          listOptions: {
            windowed: true,
            batchSize: 4,
            initialSlides: 3,
            showSlideLabels: true,
          },
        });

        if (cancelled) {
          viewer.destroy();
          return;
        }

        viewerRef.current = viewer;
        setCount(viewer.slideCount);
        setSlide(viewer.currentSlideIndex + 1);
        setStatus('ready');
      } catch (caught) {
        if (cancelled || (caught as Error | null)?.name === 'AbortError') return;
        console.error('[classvault] slide rendering failed:', caught);
        setError(
          'These slides could not be drawn on this device, so the text of the deck is shown instead.',
        );
        setStatus('error');
        setView('text');
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      viewerRef.current?.destroy();
      viewerRef.current = null;
    };
  }, [materialId]);

  useEffect(() => {
    function onChange() {
      setFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Keep the counter on the slide under the toolbar. The full-screen shell is
  // its own scroll container, so listen there as well as on the page.
  const updateActiveSlide = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const frames = container.querySelectorAll<HTMLElement>('[data-slide-index]');
    if (!frames.length) return;

    const threshold = (toolbarRef.current?.getBoundingClientRect().bottom ?? 0) + 4;
    let active = Number(frames[frames.length - 1].dataset.slideIndex ?? 0);
    for (const frame of frames) {
      if (frame.getBoundingClientRect().bottom > threshold) {
        active = Number(frame.dataset.slideIndex ?? 0);
        break;
      }
    }
    setSlide(active + 1);
    saveReadingProgress({
      materialId,
      title,
      page: active + 1,
      total: frames.length,
      unit: 'Slide',
    });
  }, [setSlide, materialId, title]);

  useEffect(() => {
    let frame = 0;
    function onScroll() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateActiveSlide);
    }

    const shell = shellRef.current;
    window.addEventListener('scroll', onScroll, { passive: true });
    shell?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      shell?.removeEventListener('scroll', onScroll);
    };
  }, [updateActiveSlide]);

  // Slides mount lazily, so measure again once drawing starts and when the
  // text view hands the slides back.
  useEffect(() => {
    if (status !== 'ready' || view !== 'slides') return;
    const frame = requestAnimationFrame(updateActiveSlide);
    return () => cancelAnimationFrame(frame);
  }, [status, view, updateActiveSlide]);

  // The page itself cannot scroll while an element is full screen, so the
  // full-screen shell becomes the scroll container. Once the slides have been
  // laid out for the larger screen, jump to the slide that was being read.
  const hadFullscreen = useRef(false);
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    if (fullscreen) {
      hadFullscreen.current = true;
      const target = slideRef.current - 1;
      const timer = window.setTimeout(() => {
        void viewer.goToSlide(target, { block: 'start' });
      }, 350);
      return () => window.clearTimeout(timer);
    }

    if (!hadFullscreen.current) return;
    hadFullscreen.current = false;
    const target = slideRef.current - 1;
    const timer = window.setTimeout(() => {
      void viewer.goToSlide(target, { block: 'start' });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [fullscreen]);

  const go = useCallback(
    (delta: number) => {
      const viewer = viewerRef.current;
      if (!viewer || viewer.slideCount === 0) return;
      const next = Math.min(Math.max(slideRef.current + delta, 1), viewer.slideCount);
      setSlide(next);
      void viewer.goToSlide(next - 1, { behavior: 'smooth', block: 'start' });
    },
    [setSlide],
  );

  // Arrow keys move through the deck, except while typing in a field.
  useEffect(() => {
    if (view !== 'slides') return;

    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        go(1);
      }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        go(-1);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, go]);

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await shellRef.current?.requestFullscreen?.();
  }

  const ready = status === 'ready';

  return (
    <div
      ref={shellRef}
      className={`flex flex-col bg-surface-2 ${fullscreen ? 'overflow-y-auto' : ''}`}
    >
      <div
        ref={toolbarRef}
        className={`sticky ${
          fullscreen ? 'top-0' : 'top-16'
        } z-20 flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/95 px-3 py-2 backdrop-blur`}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2 py-1"
            onClick={() => go(-1)}
            disabled={!ready || view !== 'slides' || slide <= 1}
            aria-label="Previous slide"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2 py-1"
            onClick={() => go(1)}
            disabled={!ready || view !== 'slides' || slide >= count}
            aria-label="Next slide"
          >
            <ChevronRight size={16} />
          </button>
          <span className="ml-1 text-xs tabular-nums text-faint">
            {ready ? `${slide} / ${count}` : '—'}
          </span>
        </div>

        <div className="ml-auto flex items-center gap-1">
          <div
            className="flex rounded-md border border-line bg-surface p-0.5"
            role="tablist"
            aria-label="Reading mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={view === 'slides'}
              className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${
                view === 'slides' ? 'bg-navy text-white' : 'text-muted hover:text-navy'
              }`}
              onClick={() => setView('slides')}
            >
              <Layers size={14} />
              Slides
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'text'}
              className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${
                view === 'text' ? 'bg-navy text-white' : 'text-muted hover:text-navy'
              }`}
              onClick={() => setView('text')}
            >
              <Type size={14} />
              Text
            </button>
          </div>

          <button
            type="button"
            className="cv-btn cv-btn-secondary px-2 py-1"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
          >
            {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </div>

      {status === 'error' ? (
        <p className="flex items-start gap-2 border-b border-line px-4 py-2 text-xs text-danger">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          {error}
        </p>
      ) : null}

      <div className={view === 'slides' ? 'relative w-full' : 'hidden'}>
        {status === 'loading' ? (
          <div className="flex items-center gap-2 px-4 py-10 text-sm text-muted">
            <Loader2 size={16} className="animate-spin" />
            Drawing the slides…
          </div>
        ) : null}
        <div ref={containerRef} className="w-full" />
      </div>

      {view === 'text' ? <SlideReader materialId={materialId} title={title} /> : null}
    </div>
  );
}
