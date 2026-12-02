import { useLayoutEffect, useRef } from 'react';

interface Anchor {
  /** The section's title. */
  title: string;
  /** Where its top was, from the top of the panel's view. */
  offset: number;
}

const titleOf = (section: Element) => section.querySelector('h3')?.textContent ?? '';
const offsetOf = (body: HTMLElement, section: Element) => section.getBoundingClientRect().top - body.getBoundingClientRect().top;

/** The section showing at the top of the panel: the first whose head is in view, else the one cut by the top. */
function topSection(body: HTMLElement): Anchor | null {
  const sections = [...body.querySelectorAll('.d-section')];
  const section = sections.find((s) => offsetOf(body, s) >= -1) ?? sections.findLast((s) => offsetOf(body, s) < 0);
  return section ? { title: titleOf(section), offset: offsetOf(body, section) } : null;
}

/** How long the panel is held on its section while the new element's panel fills in. */
const HOLD_MS = 1200;

/**
 * Keep the panel on the section being looked at when the selection changes. The new element's panel
 * has other sections above it, and its styles arrive a moment later, so its scroll alone would show
 * something else: the section last clicked in, or scrolled to, is kept where it was on the screen
 * while it fills in. Scrolling by hand lets go.
 */
export function useKeepSection(selection: string | null) {
  const body = useRef<HTMLDivElement>(null);
  const anchor = useRef<Anchor | null>(null);
  /** Until when the panel is held; its own scrolling then does not move the anchor. */
  const holding = useRef(0);

  useLayoutEffect(() => {
    const el = body.current, kept = anchor.current;
    if (!el || !kept || selection === null) return;
    holding.current = performance.now() + HOLD_MS;
    // Room added under a short panel last time is not needed until shown to be.
    el.style.paddingBottom = '';
    let frame = 0;
    const hold = () => {
      if (performance.now() > holding.current) return;
      const section = [...el.querySelectorAll('.d-section')].find((s) => titleOf(s) === kept.title);
      if (section) {
        const off = offsetOf(el, section) - kept.offset;
        if (Math.abs(off) > 0.5) {
          // Too little below it to scroll that far: room under the panel, so it can stay in place.
          const short = el.scrollTop + off - (el.scrollHeight - el.clientHeight);
          if (short > 0) el.style.paddingBottom = `${(parseFloat(el.style.paddingBottom) || 0) + short}px`;
          el.scrollTop += off;
        }
      }
      frame = requestAnimationFrame(hold);
    };
    hold();
    return () => cancelAnimationFrame(frame);
  }, [selection]);

  return {
    ref: body,
    onPointerDownCapture: (e: React.PointerEvent) => {
      const section = (e.target as Element).closest?.('.d-section');
      if (section && body.current) anchor.current = { title: titleOf(section), offset: offsetOf(body.current, section) };
    },
    onScroll: () => { if (body.current && performance.now() > holding.current) anchor.current = topSection(body.current); },
    onWheel: () => { holding.current = 0; },
    onTouchMove: () => { holding.current = 0; },
  };
}
