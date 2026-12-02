import { useCallback, useEffect, useRef, useState } from 'react';
import type { Breakpoints, ComputedStyles, CssRuleRef, ElementId, HostToSdk, LiveInfo, PlacedMove, PlayingOn, PullView, Rect, ResponsiveInfo, SdkToHost, ShapeChange, TextSpot } from '@omnihtml/shared';

export interface FormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  link: string | null;
}

export interface SdkState {
  ready: boolean;
  hoverId: ElementId | null;
  hoverRect: Rect | null;
  selectedRect: Rect | null;
  dynamic: ReadonlySet<ElementId>;
  editingId: ElementId | null;
  /** The current in-place edit is script-drawn text (plain, traced to its data). */
  editingTraced: boolean;
  format: FormatState | null;
  styles: { id: ElementId; computed: ComputedStyles; palette: string[]; fonts: string[]; responsive: ResponsiveInfo; others: Record<ElementId, ResponsiveInfo> } | null;
  /** The page's own breakpoints. */
  breakpoints: Breakpoints | null;
  /** Outlines of the extra elements in a multi-selection. */
  multiRects: Record<ElementId, Rect>;
  /** The selection is being dragged around the page, with the lines it snapped to. */
  moving: { x: number[]; y: number[] } | null;
  /** The selection pulled at its box's edge, or out of it. */
  pull: PullView | null;
  /** A box being swept over the page, and outlines of what it would take. */
  sweep: { box: Rect; hits: Rect[] } | null;
  shapeTip: string;
  /** The next click takes the copied style. */
  painting: boolean;
  scroll: { x: number; y: number };
  /** The CSS rules last asked for, for one element. */
  cssRules: { id: ElementId; rules: CssRuleRef[] } | null;
  /** Outlines of the elements followed besides the selection (those with notes). */
  watchedRects: Record<ElementId, Rect>;
  /** What plays on the page, and on the selection. */
  animations: { count: number; scrolling: number; selected: PlayingOn | null };
}

const INITIAL: SdkState = {
  ready: false, hoverId: null, hoverRect: null, selectedRect: null, dynamic: new Set(),
  editingId: null, editingTraced: false, format: null, styles: null, breakpoints: null, scroll: { x: 0, y: 0 }, multiRects: {}, moving: null, pull: null, sweep: null, shapeTip: '', painting: false,
  cssRules: null, watchedRects: {}, animations: { count: 0, scrolling: 0, selected: null },
};

export interface SdkHandlers {
  /** at: the character the click landed on, in the element's own text. */
  onSelect(id: ElementId, live?: LiveInfo, add?: boolean, at?: TextSpot): void;
  onPaste(html: string, text: string): void;
  onPatchFailed(): void;
  onTracedEdit(e: { id: ElementId; anchor: ElementId | null; selector: string; old: string; new: string }): void;
  onKey(combo: string): void;
  onDrag(kinds: string[]): void;
  onPasteImage(file: File): void;
  onBlocked(href: string): void;
  onEditEnd(id: ElementId, html: string | null): void;
  onEditRequest(id: ElementId): void;
  onLinkRequest(href: string | null): void;
  onSiblings(id: ElementId, items: { id: ElementId; rect: Rect }[]): void;
  onShapeDone(changes: ShapeChange[]): void;
  onArrangeMove(moves: { id: ElementId; target: ElementId; position: 'before' | 'after' }[]): void;
  onNotice(text: string): void;
  onNestingLook(changes: ShapeChange[]): void;
  /** The selection was pulled out of its box, or put into another: these moves put it where it was shown, and these styles are the ones it had there. */
  onPullOut(moves: PlacedMove[], changes: ShapeChange[]): void;
  onGroupStyle(style: string | null): void;
  onContext(x: number, y: number): void;
  onSweepDone(ids: ElementId[], add: boolean): void;
  onReady(): void;
}

/** Talks to the SDK inside the sandboxed iframe. Messages from anything else are ignored. */
export function useSdk(frame: React.RefObject<HTMLIFrameElement | null>, docKey: string | null, handlers: SdkHandlers) {
  const [state, setState] = useState<SdkState>(INITIAL);
  const h = useRef(handlers);
  h.current = handlers;
  const scroll = useRef(INITIAL.scroll);

  useEffect(() => {
    setState((s) => ({ ...INITIAL, scroll: s.scroll }));
    const onMessage = (e: MessageEvent<SdkToHost>) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const msg = e.data;
      switch (msg?.type) {
        case 'omni:ready':
          // A page redrawn mid-sweep never reports the end of it.
          setState((s) => ({ ...s, ready: true, sweep: null }));
          h.current.onReady();
          break;
        case 'omni:hover':
          setState((s) => ({ ...s, hoverId: msg.id, hoverRect: msg.rect }));
          break;
        case 'omni:select':
          if (!msg.add) setState((s) => ({ ...s, selectedRect: msg.rect }));
          h.current.onSelect(msg.id, msg.live, msg.add, msg.at);
          break;
        case 'omni:rects':
          setState((s) => ({ ...s, hoverRect: msg.hover, selectedRect: msg.selected }));
          break;
        case 'omni:dynamic':
          setState((s) => ({ ...s, dynamic: new Set([...s.dynamic, ...msg.ids]) }));
          break;
        case 'omni:blocked':
          h.current.onBlocked(msg.href);
          break;
        case 'omni:key':
          h.current.onKey(msg.combo);
          break;
        case 'omni:drag':
          h.current.onDrag(msg.kinds ?? []);
          break;
        case 'omni:paste-image':
          h.current.onPasteImage(msg.file);
          break;
        case 'omni:scroll':
          scroll.current = { x: msg.x, y: msg.y };
          break;
        case 'omni:edit-request':
          h.current.onEditRequest(msg.id);
          break;
        case 'omni:edit-start':
          setState((s) => ({ ...s, editingId: msg.id, editingTraced: msg.traced, format: null }));
          break;
        case 'omni:edit-end':
          setState((s) => ({ ...s, editingId: null, editingTraced: false, format: null }));
          h.current.onEditEnd(msg.id, msg.html);
          break;
        case 'omni:format-state': {
          const { type: _, ...format } = msg;
          setState((s) => ({ ...s, format }));
          break;
        }
        case 'omni:traced-edit':
          h.current.onTracedEdit(msg);
          break;
        case 'omni:link-request':
          h.current.onLinkRequest(msg.href);
          break;
        case 'omni:styles':
          setState((s) => ({ ...s, styles: { id: msg.id, computed: msg.computed, palette: msg.palette, fonts: msg.fonts, responsive: msg.responsive, others: msg.others } }));
          break;
        case 'omni:breakpoints':
          setState((s) => ({ ...s, breakpoints: msg.bp }));
          break;
        case 'omni:multi-rects':
          setState((s) => ({ ...s, multiRects: msg.rects }));
          break;
        case 'omni:paste':
          h.current.onPaste(msg.html, msg.text);
          break;
        case 'omni:patch-failed':
          h.current.onPatchFailed();
          break;
        case 'omni:siblings':
          h.current.onSiblings(msg.id, msg.items);
          break;
        case 'omni:shape-done':
          h.current.onShapeDone(msg.changes);
          break;
        case 'omni:arrange-move':
          h.current.onArrangeMove(msg.moves);
          break;
        case 'omni:notice':
          h.current.onNotice(msg.text);
          break;
        case 'omni:nesting-look':
          h.current.onNestingLook(msg.changes);
          break;
        case 'omni:group-style':
          h.current.onGroupStyle(msg.style);
          break;
        case 'omni:context':
          h.current.onContext(msg.x, msg.y);
          break;
        case 'omni:painter':
          setState((s) => ({ ...s, painting: msg.active }));
          break;
        case 'omni:shape-tip':
          setState((s) => ({ ...s, shapeTip: msg.text }));
          break;
        case 'omni:moving':
          setState((s) => ({ ...s, moving: msg.active ? msg.guides : null, pull: msg.active ? msg.pull ?? null : null }));
          break;
        case 'omni:pull-out':
          h.current.onPullOut(msg.moves, msg.changes);
          break;
        case 'omni:sweep':
          setState((s) => ({ ...s, sweep: msg.box ? { box: msg.box, hits: msg.hits } : null }));
          break;
        case 'omni:sweep-done':
          h.current.onSweepDone(msg.ids, msg.add);
          break;
        case 'omni:animations':
          setState((s) => ({ ...s, animations: { count: msg.count, scrolling: msg.scrolling, selected: msg.selected } }));
          break;
        case 'omni:watched-rects':
          setState((s) => ({ ...s, watchedRects: msg.rects }));
          break;
        case 'omni:css-rules':
          setState((s) => ({ ...s, cssRules: { id: msg.id, rules: msg.rules } }));
          break;
      }
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, [frame, docKey]);

  const send = useCallback((msg: HostToSdk) => {
    // A frame of another site may not take the focus by itself (Chrome holds it back unless the
    // user acted inside that frame): to type into the element, the frame is given it from here.
    if (msg.type === 'omni:edit' && document.activeElement !== frame.current) frame.current?.focus({ preventScroll: true });
    // The sandboxed document has an opaque origin, so "*" is the only target that reaches it.
    frame.current?.contentWindow?.postMessage(msg, '*');
  }, [frame]);

  return { ...state, send, lastScroll: scroll };
}
