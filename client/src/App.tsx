import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MOVABLE, PULL, parseInline, planStyles, shapeKind, type PullView, type ResponsiveInfo, type AlignCommand, type ArrangeCommand, type BoxHandle, type DocInfo, type EditOp, type EffectKind, type EffectOptions, type ElementId, type ElementInfo, type EmbedToHost, type LiveInfo, type NoteView, type OpResult, type Rect, type SampleKind, type SampleSpec, type ShapeChange, type TextSpot } from '@omnihtml/shared';
import { api, labelOf, type RecordField, type TraceCandidate } from './api.ts';
import { AddMenu, isSample, type AddKind } from './AddMenu.tsx';
import { ALIGN_ITEMS, SPACE_ITEMS } from './Arrange.tsx';
import { CodeView } from './CodeView.tsx';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { DataEditor } from './DataEditor.tsx';
import { DesignPanel } from './DesignPanel.tsx';
import { ElementBar } from './ElementBar.tsx';
import { embedded, embedQuery, fromHost, toHost } from './embed.ts';
import { CodeTargetPicker, partsKey, partsOf, ruleKey, type CodeParts } from './CodeTarget.tsx';
import { Chevron } from './Chevron.tsx';
import { FileBrowser } from './FileBrowser.tsx';
import { frameOf, Handles, type ShapeTarget } from './Handles.tsx';
import { HistoryPanel } from './HistoryPanel.tsx';
import { NotesPanel } from './NotesPanel.tsx';
import { ASK_ABOVE_BYTES, prepareImage, type PreparedImage } from './image.ts';
import { ImageChoice } from './ImageChoice.tsx';
import { groupOps, structureSteps, whereIs, type StructureStep } from './structure.ts';
import { addColumnOp, addRowOp, deleteColumnOp, moveColumnOp, nextCell, tableContext } from './table.ts';
import { Inspector } from './Inspector.tsx';
import { LayerTree } from './LayerTree.tsx';
import { OpenBar, Welcome } from './OpenBar.tsx';
import { holds, inDocument, onCanvas, pageView, type PageView } from './pageView.ts';
import { SampleDialog } from './Samples.tsx';
import { TraceChooser } from './TraceChooser.tsx';
import { useDoc, type SaveStatus } from './useDoc.ts';
import { useSdk } from './useSdk.ts';
import { WidthBar } from './WidthBar.tsx';
import { AnimBar } from './AnimBar.tsx';
import { useKeepSection } from './keepSection.ts';

type Tab = 'design' | 'info' | 'history' | 'notes';
type FormatCmd = 'bold' | 'italic' | 'underline' | 'strikeThrough' | 'link' | 'unlink' | 'foreColor' | 'removeFormat';
interface MoveDrag { id: ElementId; items: { id: ElementId; rect: Rect }[] | null; target: { id: ElementId; position: 'before' | 'after'; line: Rect } | null }

/** Elements that hold content blocks; new headings, text and images go next to these, not inside a sentence. */
const BLOCK = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav', 'figure', 'blockquote', 'pre', 'ul', 'ol', 'li', 'table', 'img', 'hr', 'details', 'form', 'dl']);
const PHRASING_ONLY = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'a', 'button', 'label', 'b', 'strong', 'i', 'em', 'small', 'code', 'summary', 'figcaption', 'dt']);
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** Per-browser preferences (panel sizes); storage may be off, and then the defaults hold. */
const stored = (key: string, fallback: string) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* not remembered */ } };

const isField = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable="true"]');
const ARROW_NUDGE: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** The layers' share of the left panel's height, until the line between them and the code is dragged. */
const SPLIT = 0.4;
const comboOf = (e: KeyboardEvent) => `${e.ctrlKey || e.metaKey ? 'Mod+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.altKey ? 'Alt+' : ''}${e.key.length === 1 ? e.key.toUpperCase() : e.key}`;

export function App() {
  const [notice, setNotice] = useState<string | null>(null);
  const flash = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((n) => (n === msg ? null : n)), 3200);
  }, []);
  const d = useDoc(flash);
  const { doc, byId } = d;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<ElementId | null>(null);
  const [expanded, setExpanded] = useState<Set<ElementId>>(new Set());
  const [browseAt, setBrowseAt] = useState<string | null | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const [tab, setTab] = useState<Tab>('design');
  const [dataId, setDataId] = useState<ElementId | null>(null);
  const [sampleAsk, setSampleAsk] = useState<SampleKind | null>(null);
  // The code panel opens with a selection ("auto") unless it was opened or closed by hand. Inside
  // VS Code there is none: the code editor next to it shows the code.
  const [codeMode, setCodeModeState] = useState<'auto' | 'open' | 'closed'>(() => stored('omni.code', 'auto') as 'auto' | 'open' | 'closed');
  const setCodeMode = (mode: 'open' | 'closed') => { setCodeModeState(mode); store('omni.code', mode); };
  const [codeParts, setCodePartsState] = useState<CodeParts>(() => partsOf(stored('omni.code-parts', 'html')));
  const setCodeParts = (p: CodeParts) => { setCodePartsState(p); store('omni.code-parts', partsKey(p)); };
  /** Inside VS Code: whether the picked code goes to the agent with each message; null until the extension says. */
  const [attach, setAttach] = useState<{ on: boolean; can: boolean } | null>(null);
  const [leftWidth, setLeftWidth] = useState(() => Number(stored('omni.left', '340')) || 340);
  // The layers fold only by hand: a click in the page leaves them as they are. Inside VS Code they
  // are a side bar that goes away whole, for the room, and starts away.
  const layersKey = embedded ? 'omni.embed.layers' : 'omni.layers';
  const [layersOpen, setLayersOpenState] = useState(() => stored(layersKey, embedded ? 'closed' : 'open') === 'open');
  const setLayersOpen = (on: boolean) => { setLayersOpenState(on); store(layersKey, on ? 'open' : 'closed'); };
  /** The layers' share of the left panel's height while the code shows too. */
  const [split, setSplitState] = useState(() => Number(stored('omni.split', String(SPLIT))) || SPLIT);
  const setSplit = (s: number) => { setSplitState(s); store('omni.split', s.toFixed(3)); };
  const [resizing, setResizing] = useState<'width' | 'height' | null>(null);
  // The SDK reports hovering in the page; hovering in the layer tree is known only here.
  const [treeHover, setTreeHover] = useState<ElementId | null>(null);
  /** The character a click in the page landed on, for the code panel; other ways of selecting clear it. */
  const [spot, setSpot] = useState<{ id: ElementId; at: TextSpot } | null>(null);
  const [linkPrompt, setLinkPrompt] = useState<string | null>(null);
  const [moveDrag, setMoveDrag] = useState<MoveDrag | null>(null);
  /** Run-time facts about the selection when it sits in script-drawn content. */
  const [live, setLive] = useState<(LiveInfo & { id: ElementId }) | null>(null);
  const [choices, setChoices] = useState<{ candidates: TraceCandidate[]; selector: string; newText: string } | null>(null);
  const [record, setRecord] = useState<{ block: string; fields: RecordField[] } | null>(null);
  /** Input laid over script-drawn text that cannot be edited in the page itself (SVG). */
  const [overlayEdit, setOverlayEdit] = useState<{ id: ElementId; value: string } | null>(null);
  /** In-app "Save as" path box, for systems without a native dialog. */
  const [saveAsPath, setSaveAsPath] = useState<string | null>(null);
  const [draftNoteHidden, setDraftNoteHidden] = useState(false);
  /** "Light or original?" for a big picture; resolves with the data URL to embed, or null. */
  const [imageAsk, setImageAsk] = useState<{ image: PreparedImage; resolve(src: string | null): void } | null>(null);
  const [dragKind, setDragKind] = useState<'image' | 'file'>('file');
  /** Extra selected elements (Shift+click, or a box swept over the page), besides the main selection. */
  const [multi, setMulti] = useState<ElementId[]>([]);
  /** The right-click menu, in window coordinates. */
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [styleCopied, setStyleCopied] = useState(false);
  /** A resize or rotate handle is being dragged; the pointer, in the document's viewport. */
  const [shaping, setShaping] = useState<{ x: number; y: number } | null>(null);
  /** The screen width to show the page at. null fills the canvas. */
  const [pageWidth, setPageWidth] = useState<number | null>(null);
  /** The page's animations held still, or slowed: kept here, so a page drawn again keeps them so. */
  const [animPaused, setAnimPaused] = useState(false);
  const [animRate, setAnimRate] = useState(1);
  /** The right panel, kept on the section being looked at as the selection changes. */
  const panelBody = useKeepSection(selectedId);
  const [area, setArea] = useState({ w: 800, h: 600 });
  const [pressedBeside, setPressedBeside] = useState<'slide' | 'sweep' | null>(null);
  const view = pageView(pageWidth, area);
  const fileInput = useRef<HTMLInputElement>(null);
  const filePurpose = useRef<'insert' | 'replace'>('insert');
  const frame = useRef<HTMLIFrameElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  /** View to restore after the iframe re-renders. */
  const restore = useRef<{ scroll: { x: number; y: number }; selected: ElementId | null; selector?: string } | null>(null);

  // Handlers run later, so they may use the callbacks defined below.
  const sdk = useSdk(frame, doc ? `${doc.renderUrl}#${d.renderNonce}` : null, {
    onReady: () => {
      const r = restore.current;
      restore.current = null;
      if (r) {
        sdk.send({ type: 'omni:scroll-to', x: r.scroll.x, y: r.scroll.y });
        // Script-drawn elements get new ids on every render: find them again by selector.
        if (r.selector) sdk.send({ type: 'omni:select-selector', selector: r.selector });
        else if (r.selected && byId.has(r.selected)) select(r.selected, false);
      } else if (selectedId) select(selectedId, false);
    },
    onSelect: (id, info, add, at) => {
      if (add) { toggleMulti(id); return; }
      setLive(info ? { ...info, id } : null);
      setSpot(at ? { id, at } : null);
      select(id, true);
    },
    onPaste: (html, text) => void pasteContent(html, text),
    onPatchFailed: () => reloadView(),
    onTracedEdit: (e) => void traceEdit(e),
    onKey: (combo) => handleKey(combo),
    onDrag: (kinds) => { setDragKind(kinds.some((k) => k.startsWith('image/')) ? 'image' : 'file'); setDragging(true); },
    onPasteImage: (file) => void addImage(file),
    onBlocked: (href) => flash(`Link not followed in the editor: ${href}`),
    onEditEnd: (id, html) => {
      setLinkPrompt(null);
      if (html === null) return;
      void d.apply({ kind: 'replace_inline', id, html }).then((r) => (r ? follow(r) : reloadView()));
    },
    onEditRequest: (id) => {
      if (live && live.id === id && live.editable && !live.inPlace) { setOverlayEdit({ id, value: live.text }); return; }
      const el = byId.get(id);
      if (!el) return;
      setTab('design');
      if (sdk.dynamic.has(id)) flash('A script draws this part. Edit its data in the Design panel.');
      else if (el.can.text) flash('Edit this text in the Design panel.');
      else flash('This holds other elements. Double-click the text inside it.');
    },
    onLinkRequest: (href) => setLinkPrompt(href ?? ''),
    onSiblings: (id, items) => setMoveDrag((m) => (m && m.id === id ? { ...m, items } : m)),
    onShapeDone: (changes) => design.commitChanges(changes),
    onArrangeMove: (moves) => {
      const ops = moves.map((m) => ({ kind: 'move' as const, ...m }));
      if (selectedId) void d.apply(ops.length === 1 ? ops[0]! : { kind: 'batch', id: selectedId, ops }).then((r) => follow(r));
    },
    onNotice: (text) => flash(text),
    onNestingLook: (changes) => finishStep(changes),
    // Shown landing, it was measured there already: no need to try the move again.
    onPullOut: (moves, changes) => { pendingStep.current = { cmd: 'out', label: 'Pull out', note: '', moves, unwrap: null, pulled: true }; finishStep(changes); },
    onGroupStyle: (style) => finishGroup(style),
    onSweepDone: (ids, add) => selectSwept(ids, add),
    onContext: (x, y) => {
      const box = canvas.current?.getBoundingClientRect();
      const at = onCanvas({ x, y, w: 0, h: 0 }, view);
      setMenu({ x: at.x + (box?.left ?? 0), y: at.y + (box?.top ?? 0) });
    },
  });

  const hasDoc = !!doc;
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const measure = () => setArea({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [hasDoc]);

  const roots = useMemo(() => (doc?.elements ?? []).filter((e) => e.parent === null).map((e) => e.id), [doc?.elements]);
  const ancestors = useCallback((id: ElementId | null): ElementInfo[] => {
    const out: ElementInfo[] = [];
    for (let e = id ? byId.get(id) : undefined; e; e = e.parent ? byId.get(e.parent) : undefined) out.unshift(e);
    return out;
  }, [byId]);
  const siblingsOf = useCallback((id: ElementId): ElementId[] => {
    const el = byId.get(id);
    if (!el) return [];
    return el.parent ? byId.get(el.parent)?.children ?? [] : roots;
  }, [byId, roots]);

  // ---------------------------------------------------------------- opening

  const show = useCallback((info: DocInfo) => {
    d.setDoc(info);
    setSelectedId(null);
    setError(null);
    restore.current = null;
    const parent = new Map(info.elements.map((e) => [e.id, e.parent]));
    const open = new Set<ElementId>();
    for (const e of info.elements) {
      let depth = 0;
      for (let p = e.parent; p; p = parent.get(p) ?? null) depth++;
      if (depth < 2 && e.children.length) open.add(e.id);
    }
    setExpanded(open);
    history.replaceState(null, '', `?doc=${info.docId}${embedQuery}`);
    document.title = `${info.name} — OmniHTML`;
  }, [d]);

  const open = useCallback(async (path: string) => {
    setBusy(true);
    try { show(await api.open(path)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }, [show]);

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const path = q.get('open'), docId = q.get('doc');
    if (path) void open(path);
    else if (docId) api.doc(docId).then(show).catch(() => history.replaceState(null, '', location.pathname));
  }, []); // once, on load

  const docDir = doc ? doc.path.replace(/[\\/][^\\/]*$/, '') : null;

  const saveAsTo = useCallback(async (path: string, overwrite: boolean) => {
    try {
      const next = await d.saveAs(path, overwrite);
      if (next) { show(next); flash(`Saved as ${next.name}. You are now editing that file; the original is unchanged.`); }
      setSaveAsPath(null);
    } catch (e) {
      const msg = (e as Error).message;
      if (/already exists/.test(msg) && confirm(`${msg} Replace it?`)) return saveAsTo(path, true);
      flash(msg);
    }
  }, [d, show, flash]);

  const saveAs = useCallback(async () => {
    if (!doc) return;
    try {
      const r = await api.pickSave(doc.docId);
      // The native dialog already asked about replacing an existing file.
      if (r.supported) { if (r.path) await saveAsTo(r.path, true); }
      else setSaveAsPath(doc.path.replace(/(\.html?)$/i, '-copy$1'));
    } catch (e) {
      flash((e as Error).message);
    }
  }, [doc, saveAsTo, flash]);

  const discard = useCallback(() => {
    if (!doc?.state.dirty) return;
    if (!confirm('Discard all edits that are not saved to the file?')) return;
    setSelectedId(null);
    void d.discard();
  }, [doc, d]);

  const pick = useCallback(async () => {
    try {
      const r = await api.pick(docDir ?? undefined);
      if (!r.supported) setBrowseAt(docDir);
      else if (r.path) await open(r.path);
    } catch (e) {
      flash((e as Error).message);
    }
  }, [docDir, open, flash]);

  const dropFile = useCallback(async (file: File | undefined) => {
    setDragging(false);
    if (!file) return;
    if (file.type.startsWith('image/') && doc) { void addImageRef.current(file); return; }
    if (!/\.html?$/i.test(file.name)) { flash(`Not an HTML file: ${file.name}`); return; }
    setBusy(true);
    try {
      const { path } = await api.locate(file);
      if (path) await open(path);
      else { flash(`Couldn't find where ${file.name} lives. Pick it with Browse.`); setBrowseAt(docDir); }
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [open, flash, docDir, doc]);

  // ---------------------------------------------------------------- selection and the live view

  const select = useCallback((id: ElementId | null, fromDoc = false) => {
    setSelectedId(id);
    setMulti([]);
    setLinkPrompt(null);
    if (!fromDoc) setLive(null);
    if (id) {
      setExpanded((prev) => {
        const next = new Set(prev);
        for (const a of ancestors(id).slice(0, -1)) next.add(a.id);
        return next;
      });
    }
    if (!fromDoc) sdk.send({ type: 'omni:select', id, reveal: true });
    if (id) sdk.send({ type: 'omni:request-styles', id });
  }, [ancestors, sdk]);

  const dynamicWithin = useCallback((id: ElementId, dynamic: ReadonlySet<ElementId>): boolean => {
    const el = byId.get(id);
    if (!el) return false;
    return dynamic.has(id) || el.children.some((c) => dynamicWithin(c, dynamic));
  }, [byId]);

  const liveSel = live && live.id === selectedId ? live : null;

  const reloadView = useCallback((selector?: string) => {
    restore.current = { scroll: sdk.lastScroll.current, selected: selectedId, selector: selector ?? liveSel?.selector };
    d.setRenderNonce((n) => n + 1);
  }, [selectedId, d, sdk, liveSel]);

  /** Bring the iframe up to date after an edit: patch in place, or re-render when scripts own the content. */
  const follow = useCallback((r: OpResult | null, ctx: { scriptsIn?: ElementId } = {}) => {
    if (!r) return;
    const p = r.patch;
    if (p) {
      let reload = p.kind === 'reload';
      if (p.kind === 'content' || p.kind === 'insert') {
        const ids = [...p.html.matchAll(/data-omni-id="([^"]+)"/g)].map((m) => m[1]!);
        if (p.kind === 'content') ids.push(p.id);
        if (ids.some((id) => sdk.dynamic.has(id))) reload = true;
      }
      if (ctx.scriptsIn && dynamicWithin(ctx.scriptsIn, sdk.dynamic)) reload = true;
      if (reload) {
        if (p.kind !== 'reload') reloadView();
        else restore.current = { scroll: sdk.lastScroll.current, selected: r.focus ?? selectedId, selector: liveSel?.selector };
      } else sdk.send({ type: 'omni:patch', patch: p });
    }
    // A re-render of a container (table edits) keeps the current selection; new elements get selected.
    const keep = r.patch?.kind === 'content' && !!selectedId && r.focus !== selectedId;
    // Re-selecting the element that is already selected would also drop a multi-selection.
    if (r.focus !== undefined && r.focus !== null && r.focus !== selectedId && r.patch?.kind !== 'attrs' && !liveSel && r.patch?.kind !== 'reload' && !keep) {
      if (restore.current) restore.current.selected = r.focus;
      else select(r.focus);
    } else if (selectedId) sdk.send({ type: 'omni:request-styles', id: selectedId });
  }, [sdk, dynamicWithin, reloadView, select, selectedId, liveSel]);

  /** Write a new value into a script/data literal; the page re-renders and the selection is found again. */
  const applyLiteral = useCallback((c: { block: string; start: number; end: number; value: string | number | boolean }, selector: string) => {
    void d.apply({ kind: 'replace_literal', id: c.block, start: c.start, end: c.end, value: c.value }).then((r) => {
      if (!r) { reloadView(selector); return; }
      restore.current = { scroll: sdk.lastScroll.current, selected: null, selector };
      if (r.patch?.kind !== 'reload') d.setRenderNonce((n) => n + 1);
    });
  }, [d, reloadView, sdk]);

  /** A script-drawn text was edited: find the value it came from and change that instead. */
  const traceEdit = useCallback(async (e: { anchor: ElementId | null; selector: string; old: string; new: string }) => {
    if (!doc) return;
    const { candidates } = await api.trace(doc.docId, e.anchor, e.old, e.new).catch(() => ({ candidates: [] as TraceCandidate[] }));
    if (!candidates.length) {
      flash('The script computes this text, so there is no stored value to change. Nothing was changed.');
      reloadView(e.selector);
      return;
    }
    const [best, next] = candidates;
    if (!next || best!.score - next.score >= 1) applyLiteral(best!, e.selector);
    else setChoices({ candidates, selector: e.selector, newText: e.new });
  }, [doc, flash, reloadView, applyLiteral]);

  // The data record behind a script-drawn item (a chart bar's label and value, …).
  useEffect(() => {
    setRecord(null);
    if (!doc || !liveSel?.text || liveSel.text.length > 120) return;
    let alive = true;
    api.record(doc.docId, liveSel.anchor, liveSel.text).then((r) => { if (alive) setRecord(r.record); }).catch(() => undefined);
    return () => { alive = false; };
  }, [doc?.docId, liveSel?.id, liveSel?.text]); // eslint-disable-line react-hooks/exhaustive-deps

  // Which elements the SDK may turn editable: rich text, not drawn by scripts.
  useEffect(() => {
    if (!doc || !sdk.ready) return;
    const ids = doc.elements.filter((e) => e.can.inline && !ancestors(e.id).some((a) => sdk.dynamic.has(a.id))).map((e) => e.id);
    sdk.send({ type: 'omni:editable', ids });
  }, [doc?.elements, sdk.ready, sdk.dynamic]); // ancestors/send follow elements

  // ---------------------------------------------------------------- actions

  // Script-made elements are not in the source: describe them from what the page reported.
  const selected: ElementInfo | null = !selectedId ? null : byId.get(selectedId) ?? (liveSel ? {
    id: liveSel.id, tag: liveSel.tag, parent: liveSel.anchor, children: [], line: byId.get(liveSel.anchor ?? '')?.line ?? 0,
    heading: '', nth: 0, text: liveSel.text, attrs: {},
    can: { text: false, inline: false, structure: false, style: true, data: false },
  } : null);
  const locked = !!liveSel || (!!selected && ancestors(selected.id).some((a) => sdk.dynamic.has(a.id)));
  const canEdit = !!selected && ((selected.can.inline && !locked) || !!liveSel?.editable);
  const editing = !!sdk.editingId;
  // SVG parts and table parts size themselves; a multi-selection has no single box.
  const kindOf = (e: ElementInfo) => shapeKind(e.tag, ancestors(e.parent).some((a) => a.tag === 'svg'));
  const shapeAs: ShapeTarget | null = !selected?.can.style ? null
    : multi.length ? ([selected.id, ...multi].every((id) => { const e = byId.get(id); return !!e && MOVABLE.has(kindOf(e)); }) ? 'group' : null)
    : liveSel ? shapeKind(selected.tag, liveSel.inSvg)
    : kindOf(selected);
  const path = selected ? (byId.has(selected.id) ? ancestors(selected.id) : [...ancestors(selected.parent), selected]) : [];

  const canArrange = shapeAs === 'group' || (!!shapeAs && shapeAs !== 'none' && MOVABLE.has(shapeAs));

  // What sits inside what. Script-drawn parts have no place in the source to move from.
  const steps = useMemo(() => {
    if (!selectedId || liveSel || locked || editing || !doc) return [];
    const chosen = new Set([selectedId, ...multi]);
    return structureSteps(doc.elements.filter((e) => chosen.has(e.id)), byId);
  }, [selectedId, multi, liveSel, locked, editing, doc, byId]);

  /** The selection in document order, for what depends on it (grouping, the menus). */
  const chosen = useMemo(() => {
    const ids = new Set(selectedId ? [selectedId, ...multi] : []);
    return (doc?.elements ?? []).filter((e) => ids.has(e.id));
  }, [doc?.elements, selectedId, multi]);
  const canGroup = !liveSel && !locked && !editing && !!groupOps(chosen, byId, null);
  const finishGroup = (style: string | null) => {
    const ops = groupOps(chosen, byId, style);
    const first = chosen[0];
    if (!ops || !first) return;
    void d.apply({ kind: 'batch', id: first.id, ops }).then((r) => {
      follow(r);
      setMulti([]);
      // The new group is what is selected now.
      const group = r?.elements?.find((e) => e.children.includes(first.id));
      if (group) { if (restore.current) restore.current.selected = group.id; else select(group.id); }
    });
  };

  /** The step waiting for the SDK to measure how to keep the look. */
  const pendingStep = useRef<StructureStep | null>(null);
  const runStep = useCallback((step: StructureStep) => {
    pendingStep.current = step;
    sdk.send({ type: 'omni:try-nesting', moves: step.moves, unwrap: step.unwrap });
  }, [sdk]);
  const finishStep = (changes: ShapeChange[]) => {
    const step = pendingStep.current;
    pendingStep.current = null;
    if (!step || !selected) return;
    const looks = changes.map((c) => ({ kind: 'set_styles' as const, id: c.id, styles: c.styles }));
    // Pulled out by dragging, it takes its place where it was shown: the move by hand goes.
    if (step.pulled) {
      for (const m of step.moves) {
        const look = looks.find((l) => l.id === m.id);
        if (look) look.styles = { ...look.styles, translate: null };
        else looks.push({ kind: 'set_styles', id: m.id, styles: { translate: null } });
      }
    }
    const moves = step.moves.map((m) => ({ kind: 'reparent' as const, ...m }));
    // Styles first when ungrouping: the box they are measured for is gone afterwards.
    const ops: EditOp[] = step.unwrap ? [...looks, { kind: 'unwrap', id: step.unwrap }] : [...moves, ...looks];
    const inside = step.unwrap ? selected.children[0] : undefined;
    const op = ops.length === 1 ? ops[0]! : { kind: 'batch' as const, id: step.unwrap ? selected.parent ?? selected.id : selected.id, ops };
    void d.apply(op).then((r) => {
      follow(r);
      // Ungrouped: the selection goes to what was inside.
      if (r && inside) { if (restore.current) restore.current.selected = inside; else select(inside); }
      // Not moved after all: what was pulled goes back to where it was.
      if (!r && step.pulled) for (const m of step.moves) sdk.send({ type: 'omni:clear-preview', id: m.id });
    });
  };

  const act = useMemo(() => ({
    arrange: (cmd: ArrangeCommand) => sdk.send({ type: 'omni:arrange', cmd }),
    align: (cmd: AlignCommand) => sdk.send({ type: 'omni:align', cmd }),
    group: () => sdk.send({ type: 'omni:try-group' }),
    copyStyle: () => { sdk.send({ type: 'omni:style', action: 'pick' }); setStyleCopied(true); },
    edit: () => {
      if (!selectedId) return;
      if (liveSel?.editable && !liveSel.inPlace) setOverlayEdit({ id: selectedId, value: liveSel.text });
      else sdk.send({ type: 'omni:edit', id: selectedId });
    },
    duplicate: () => {
      if (!selected?.can.structure) return;
      if (multi.length) {
        const ids = [selected.id, ...multi].filter((id) => byId.get(id)?.can.structure);
        void d.apply({ kind: 'batch', id: selected.id, ops: ids.map((id) => ({ kind: 'duplicate' as const, id })) }).then((r) => follow(r));
        return;
      }
      void d.apply({ kind: 'duplicate', id: selected.id }).then((r) => follow(r, { scriptsIn: selected.id }));
    },
    remove: () => {
      if (!selected?.can.structure) return;
      if (multi.length) {
        const ids = [selected.id, ...multi].filter((id) => byId.get(id)?.can.structure);
        void d.apply({ kind: 'batch', id: selected.id, ops: ids.map((id) => ({ kind: 'remove' as const, id })) }).then((r) => {
          follow(r);
          if (r) select(null);
        });
        return;
      }
      const sibs = siblingsOf(selected.id);
      const i = sibs.indexOf(selected.id);
      const next = sibs[i + 1] ?? sibs[i - 1] ?? selected.parent;
      void d.apply({ kind: 'remove', id: selected.id }).then((r) => {
        follow(r);
        if (r) select(next ?? null);
      });
    },
    move: (dir: -1 | 1) => {
      if (!selected?.can.structure) return;
      const sibs = siblingsOf(selected.id);
      const target = sibs[sibs.indexOf(selected.id) + dir];
      if (!target) return;
      void d.apply({ kind: 'move', id: selected.id, target, position: dir < 0 ? 'before' : 'after' }).then((r) => follow(r));
    },
    dragStart: (e: React.PointerEvent) => {
      if (!selectedId) return;
      e.preventDefault();
      setMoveDrag({ id: selectedId, items: null, target: null });
      sdk.send({ type: 'omni:request-siblings', id: selectedId });
    },
    format: (cmd: FormatCmd, value?: string) => {
      sdk.send({ type: 'omni:format', cmd, value });
    },
    finishEdit: (commit: boolean) => sdk.send({ type: 'omni:edit-finish', commit }),
    add: (kind: AddKind) => void addElementRef.current(kind),
    replaceImage: () => pickImageFile('replace'),
  }), [selected, selectedId, d, follow, siblingsOf, select, sdk, liveSel, multi, byId]);

  // ---------------------------------------------------------------- adding elements and images

  /** Where a new element goes: after the selected block (not inside a sentence), else at the end of the page. */
  const insertSpot = useCallback((kind: AddKind): { id: ElementId; position: 'after' | 'append' } | null => {
    if (!doc) return null;
    let el = selected && byId.has(selected.id) ? selected : null;
    if (kind === 'item') {
      for (let e = el; e; e = e.parent ? byId.get(e.parent) ?? null : null) if (e.tag === 'li') return { id: e.id, position: 'after' };
      return null;
    }
    while (el && (!BLOCK.has(el.tag) || (el.parent && PHRASING_ONLY.has(byId.get(el.parent)?.tag ?? '')))) el = el.parent ? byId.get(el.parent) ?? null : null;
    if (el && !['html', 'head', 'body'].includes(el.tag)) return { id: el.id, position: 'after' };
    const body = doc.elements.find((e) => e.tag === 'body');
    if (body) return { id: body.id, position: 'append' };
    const top = doc.elements.filter((e) => e.parent === null && e.tag !== 'head' && e.tag !== 'title' && e.tag !== 'meta' && e.tag !== 'style');
    return top.length ? { id: top[top.length - 1]!.id, position: 'after' } : null;
  }, [doc, selected, byId]);

  /** A class the document already uses for this tag, preferring neighbours of the spot: new elements match the design. */
  const classFor = useCallback((tag: string, near: ElementId | null): string => {
    const nearEl = near ? byId.get(near) : null;
    const siblings = nearEl?.parent ? byId.get(nearEl.parent)?.children ?? [] : [];
    const pick = (e: ElementInfo | undefined) => (e && e.tag === tag && e.attrs.class ? e.attrs.class : null);
    for (const id of siblings) { const c = pick(byId.get(id)); if (c) return c; }
    for (const e of doc?.elements ?? []) { const c = pick(e); if (c) return c; }
    return '';
  }, [byId, doc]);

  const insertHtml = useCallback(async (html: string, spot: { id: ElementId; position: 'after' | 'append' }, edit: boolean) => {
    const r = await d.apply({ kind: 'insert_html', id: spot.id, position: spot.position, html });
    follow(r);
    // New text: start typing right away (the placeholder is selected, so typing replaces it).
    if (r?.focus && edit) setTimeout(() => sdk.send({ type: 'omni:edit', id: r.focus! }), 60);
  }, [d, follow, sdk]);

  const addElement = useCallback(async (kind: AddKind) => {
    if (kind === 'image') { pickImageFile('insert'); return; }
    if (isSample(kind)) { setSampleAsk(kind); return; }
    const spot = insertSpot(kind);
    if (!spot) { flash(kind === 'item' ? 'Select an item in a list first.' : 'Nowhere to add this here.'); return; }
    const near = spot.position === 'after' ? spot.id : null;
    const cls = (tag: string) => { const c = classFor(tag, near); return c ? ` class="${escapeHtml(c)}"` : ''; };
    const nearTag = near ? byId.get(near)?.tag ?? '' : '';
    let html = '';
    switch (kind) {
      case 'heading': {
        const level = /^h[1-6]$/.test(nearTag) ? nearTag : doc?.elements.some((e) => e.tag === 'h2') ? 'h2' : 'h3';
        html = `<${level}${cls(level)}>New heading</${level}>`;
        break;
      }
      case 'text': html = `<p${cls('p')}>New text</p>`; break;
      case 'item': html = `<li${cls('li')}>New item</li>`; break;
      case 'divider': html = `<hr${cls('hr')}>`; break;
      case 'button': {
        const model = doc?.elements.find((e) => (e.tag === 'a' || e.tag === 'button') && /btn|button|cta/i.test(e.attrs.class ?? ''));
        html = model
          ? `<${model.tag} class="${escapeHtml(model.attrs.class!)}"${model.tag === 'a' ? ' href="#"' : ''}>Button</${model.tag}>`
          : '<a href="#" style="display: inline-block; padding: 10px 18px; border-radius: 8px; background: #E44D26; color: #fff; text-decoration: none; font-weight: 600">Button</a>';
        break;
      }
    }
    await insertHtml(html, spot, kind !== 'divider');
  }, [insertSpot, classFor, byId, doc, flash, insertHtml]);
  // Toolbar actions are memoized; they reach the latest version through this ref.
  const addElementRef = useRef(addElement);
  addElementRef.current = addElement;

  const addSample = useCallback(async (spec: SampleSpec) => {
    const spot = insertSpot('text');
    if (!spot) { flash('Nowhere to add this here.'); return; }
    follow(await d.apply({ kind: 'insert_sample', id: spot.id, position: spot.position, spec }));
  }, [insertSpot, flash, follow, d]);

  /** The picture to embed: small ones as they are; for big ones, ask (light or original). */
  const chooseImage = useCallback(async (file: File): Promise<{ src: string; name: string } | null> => {
    let image: PreparedImage;
    try { image = await prepareImage(file); } catch (e) { flash((e as Error).message); return null; }
    if (!image.light || image.original.bytes <= ASK_ABOVE_BYTES) return { src: image.original.dataUrl, name: image.name };
    const src = await new Promise<string | null>((resolve) => setImageAsk({ image, resolve }));
    return src ? { src, name: image.name } : null;
  }, [flash]);

  /** Insert a picture after the selection, or swap the selected picture. */
  const addImage = useCallback(async (file: File, mode?: 'insert' | 'replace') => {
    const replace = mode ? mode === 'replace' : selected?.tag === 'img' && byId.has(selected.id);
    const chosen = await chooseImage(file);
    if (!chosen) return;
    if (replace && selected) {
      // srcset would keep showing the old picture.
      const r = await d.apply({ kind: 'set_attrs', id: selected.id, attrs: { src: chosen.src, srcset: null, ...(selected.attrs.alt ? {} : { alt: chosen.name }) } });
      follow(r);
      return;
    }
    const spot = insertSpot('image');
    if (!spot) { flash('Nowhere to add the picture here.'); return; }
    const cls = classFor('img', spot.position === 'after' ? spot.id : null);
    await insertHtml(`<img src="${chosen.src}" alt="${escapeHtml(chosen.name)}"${cls ? ` class="${escapeHtml(cls)}"` : ''} style="max-width: 100%; height: auto">`, spot, false);
  }, [selected, byId, chooseImage, d, follow, insertSpot, classFor, insertHtml, flash]);

  const pickImageFile = (purpose: 'insert' | 'replace') => {
    filePurpose.current = purpose;
    fileInput.current?.click();
  };

  /** Names for the classes that the editor's rules for one screen width find elements by. */
  const freshClasses = useCallback(() => {
    let last = 0;
    for (const e of doc?.elements ?? []) for (const m of (e.attrs.class ?? '').matchAll(/\bomni-(\d+)\b/g)) last = Math.max(last, Number(m[1]));
    return () => `omni-${++last}`;
  }, [doc]);

  /**
   * Style changes to one element as ops: in its style attribute, or, where the page sets these properties
   * for other screen widths, as rules for the width the page is shown at. null: the plain style attribute.
   * What a script draws has no attribute to write: only rules, kept with its nearest source element (drawn).
   */
  const styleOps = useCallback((id: ElementId, styles: Record<string, string | null>, info: ResponsiveInfo | undefined, fresh: () => string, exact = false, drawn?: ElementId): EditOp[] | null => {
    if (drawn) {
      if (!info?.anchor?.selector) return null;
      const plan = planStyles(styles, info, {}, fresh, exact);
      return plan.rules.map((r) => ({ kind: 'set_rule', id: drawn, selector: plan.selector!, media: r.media, prop: r.prop, value: r.value }));
    }
    const el = byId.get(id);
    if (!el || !info) return null;
    const plan = planStyles(styles, info, parseInline(el.attrs.style ?? ''), fresh, exact);
    if (!plan.selector && Object.entries(plan.inline).every(([prop, value]) => styles[prop] === value)) return null;
    const ops: EditOp[] = [];
    if (plan.addClass) ops.push({ kind: 'set_attr', id, name: 'class', value: [el.attrs.class?.trim(), plan.addClass].filter(Boolean).join(' ') });
    if (Object.keys(plan.inline).length) ops.push({ kind: 'set_styles', id, styles: plan.inline });
    for (const r of plan.rules) ops.push({ kind: 'set_rule', id, selector: plan.selector!, media: r.media, prop: r.prop, value: r.value });
    return ops;
  }, [byId]);

  /** Filling the space here is no chosen screen width: edits change what is shown, at every width but the page's own others. */
  const asShown = useCallback((info: ResponsiveInfo | undefined) => (info && pageWidth === null ? { ...info, fit: true } : info), [pageWidth]);
  /** What decides where an element's style changes go: the selection's, and the rest of a multi-selection's. */
  const infoOf = useCallback((id: ElementId) => {
    const s = sdk.styles;
    return s && s.id === selectedId ? asShown(id === s.id ? s.responsive : s.others[id]) : undefined;
  }, [sdk.styles, selectedId, asShown]);
  const responsive = useMemo(() => (selectedId ? infoOf(selectedId) : undefined), [infoOf, selectedId]);

  /**
   * Style changes to every selected element as one undo step, each where it belongs: its style attribute,
   * or rules for one screen width. A preview gives way once they are in, also where only rules changed.
   */
  const styleSelection = useCallback((styles: Record<string, string | null>, opts: { exact?: boolean; coalesce?: string; only?: (id: ElementId) => boolean } = {}) => {
    if (!selectedId) return;
    const fresh = freshClasses();
    const drawn = liveSel?.generated ? (liveSel.anchor ?? doc!.elements[0]!.id) : undefined;
    const ids = drawn ? [selectedId] : [selectedId, ...multi].filter((x) => opts.only?.(x) ?? true);
    let ruled = false;
    const ops = ids.flatMap((x): EditOp[] => {
      const planned = styleOps(x, styles, infoOf(x), fresh, opts.exact, drawn);
      if (planned) { ruled ||= planned.some((o) => o.kind === 'set_rule'); return planned; }
      if (drawn) { ruled = true; return Object.entries(styles).map(([prop, value]) => ({ kind: 'set_rule', id: drawn, selector: liveSel!.selector, prop, value })); }
      const [[prop, value]] = Object.entries(styles) as [[string, string | null]];
      return [Object.keys(styles).length === 1 ? { kind: 'set_style', id: x, prop, value } : { kind: 'set_styles', id: x, styles }];
    });
    if (!ops.length) return;
    const clear = () => { for (const x of ids) sdk.send({ type: 'omni:clear-preview', id: x }); };
    // One undo step per drag of a slider, and another one at another breakpoint.
    const key = opts.coalesce && `${drawn ? liveSel!.selector : ids.join()}:${opts.coalesce}@${responsive?.bound ?? ''}`;
    void d.apply(ops.length === 1 ? ops[0]! : { kind: 'batch', id: drawn ?? selectedId, ops }, key || undefined).then((r) => {
      if (!r?.patch) clear();
      follow(r);
      if (r?.patch && ruled) clear();
    });
  }, [selectedId, freshClasses, liveSel, doc, multi, styleOps, infoOf, sdk, responsive, d, follow]);

  const design = useMemo(() => ({
    preview: (prop: string, value: string | null) => { if (selectedId) sdk.send({ type: 'omni:preview-style', id: selectedId, prop, value }); },
    clearPreview: () => { if (selectedId) sdk.send({ type: 'omni:clear-preview', id: selectedId }); },
    /** exact: write the value as given, even where the page's own value scales with the screen. */
    commit: (prop: string, value: string | null, exact = false) => styleSelection({ [prop]: value }, { exact, coalesce: prop, only: (x) => !!byId.get(x)?.can.style }),
    replaceText: (text: string) => { if (selectedId) void d.apply({ kind: 'replace_text', id: selectedId, text }).then((r) => follow(r)); },
    editText: act.edit,
    editData: (id: string) => setDataId(id),
    editField: (f: RecordField, value: string | number | boolean) => {
      if (record && liveSel) applyLiteral({ block: record.block, start: f.start, end: f.end, value }, liveSel.selector);
    },
    commitMany: (styles: Record<string, string | null>) => styleSelection(styles),
    /** Each element's own new styles, as one undo step. */
    commitChanges: (changes: ShapeChange[]) => {
      if (!selectedId || !changes.length) return;
      if (liveSel?.generated) { styleSelection(changes[0]!.styles); return; }
      const fresh = freshClasses();
      let ruled = false;
      const ops = changes.flatMap((c): EditOp[] => {
        const planned = styleOps(c.id, c.styles, asShown(c.responsive), fresh);
        ruled ||= !!planned?.some((o) => o.kind === 'set_rule');
        return planned ?? [{ kind: 'set_styles', id: c.id, styles: c.styles }];
      });
      void d.apply(ops.length === 1 ? ops[0]! : { kind: 'batch', id: selectedId, ops }).then((r) => {
        follow(r);
        // The drag's own preview gives way to the rules.
        if (r?.patch && ruled) for (const c of changes) sdk.send({ type: 'omni:clear-preview', id: c.id });
      });
    },
    /** Take back what the editor set for the screen width the page is shown at: it follows the wider screens again. */
    resetWidth: () => {
      if (!selectedId) return;
      const drawn = liveSel?.generated ? (liveSel.anchor ?? doc!.elements[0]!.id) : undefined;
      const ops: EditOp[] = (drawn ? [selectedId] : [selectedId, ...multi]).flatMap((x) => {
        const info = infoOf(x), a = info?.anchor;
        if (!info || info.fit || !a || !(a.selector || a.cls)) return [];
        const selector = a.selector ?? `.${a.cls}`.repeat(a.repeat);
        return Object.entries(info.own).flatMap(([prop, rules]) => rules
          .filter((r) => r.bound === info.bound)
          .map((r) => ({ kind: 'set_rule' as const, id: drawn ?? x, selector, media: r.media, prop, value: null })));
      });
      if (ops.length) void d.apply(ops.length === 1 ? ops[0]! : { kind: 'batch', id: drawn ?? selectedId, ops }).then((r) => follow(r));
    },
    setAttr: (name: string, value: string | null) => {
      if (selectedId) void d.apply({ kind: 'set_attr', id: selectedId, name, value }).then((r) => follow(r));
    },
    setAttrs: (attrs: Record<string, string | null>) => {
      if (selectedId) void d.apply({ kind: 'set_attrs', id: selectedId, attrs }).then((r) => follow(r));
    },
    // A part inside, changed from the selection's panel: the selection stays where it is.
    commitOn: (id: ElementId, styles: Record<string, string | null>) => {
      if (byId.get(id)?.can.style) void d.apply({ kind: 'set_styles', id, styles }).then((r) => follow(r && { ...r, focus: null }));
    },
    previewOn: (id: ElementId, prop: string, value: string | null) => sdk.send({ type: 'omni:preview-style', id, prop, value }),
    setEffectOn: (id: ElementId, effect: EffectKind, value: number | null, options?: EffectOptions) => {
      if (!byId.get(id)?.can.style) return;
      void d.apply({ kind: 'set_effect', id, effect, value, ...(options ? { options } : {}) }).then((r) => {
        follow(r && { ...r, focus: null });
        sdk.send({ type: 'omni:replay', id });
      });
    },
    setEffect: (effect: EffectKind, value: number | null, options?: EffectOptions) => {
      if (!selectedId) return;
      const ids = [selectedId, ...multi].filter((x) => byId.get(x)?.can.style);
      const ops = ids.map((x) => ({ kind: 'set_effect' as const, id: x, effect, value, ...(options ? { options } : {}) }));
      void d.apply(ops.length === 1 ? ops[0]! : { kind: 'batch', id: selectedId, ops }).then((r) => {
        follow(r);
        // A changed number would not show on an animation that has already played.
        for (const id of ids) sdk.send({ type: 'omni:replay', id });
      });
    },
    replaceImage: () => pickImageFile('replace'),
    turnInto: (tag: string) => void turnIntoRef.current(tag),
    // Table actions are defined further down; reach them through a ref.
    tableActions: {
      addRow: (below: boolean) => tableRef.current.addRow(below),
      deleteRow: () => tableRef.current.deleteRow(),
      addColumn: (right: boolean) => tableRef.current.addColumn(right),
      deleteColumn: () => tableRef.current.deleteColumn(),
      moveColumn: (dir: -1 | 1) => tableRef.current.moveColumn(dir),
    },
  }), [selectedId, d, follow, act.edit, sdk, liveSel, doc, record, applyLiteral, multi, byId, styleOps, freshClasses, asShown, styleSelection, infoOf]);

  // ---------------------------------------------------------------- tables, types, multi-selection, clipboard

  const table = useMemo(() => (selected && byId.has(selected.id) ? tableContext(selected.id, byId) : null), [selected, byId]);

  /** Select a cell and start typing in it. */
  const editCell = useCallback((id: ElementId) => {
    select(id);
    setTimeout(() => sdk.send({ type: 'omni:edit', id }), 60);
  }, [select, sdk]);

  const tableActions = {
    addRow: (below: boolean) => {
      if (!table) return;
      void d.apply(addRowOp(table, below)).then((r) => {
        follow(r);
        const row = r?.focus ? r.elements?.find((e) => e.id === r.focus) : null;
        if (row?.children[0]) setTimeout(() => editCell(row.children[0]!), 80);
      });
    },
    deleteRow: () => { if (table) void d.apply({ kind: 'remove', id: table.row.id }).then((r) => { follow(r); if (r) select(table.table.id); }); },
    addColumn: (right: boolean) => { if (table?.simple && table.col >= 0) void d.apply(addColumnOp(table, right)).then((r) => follow(r)); },
    deleteColumn: () => { if (table?.simple && table.col >= 0) void d.apply(deleteColumnOp(table)).then((r) => { follow(r); if (r) select(table.row.id); }); },
    moveColumn: (dir: -1 | 1) => { const op = table && moveColumnOp(table, dir); if (op) void d.apply(op).then((r) => follow(r)); },
  };

  const tableRef = useRef(tableActions);
  tableRef.current = tableActions;

  /** Tab / Shift+Tab out of a cell: next cell, or a new row at the end. */
  const tabCell = useCallback((back: boolean) => {
    const id = sdk.editingId ?? selectedId;
    const t = id ? tableContext(id, byId) : null;
    if (!t?.cell) return;
    const next = nextCell(t, back);
    if (next) { editCell(next.id); return; }
    if (!back) {
      const last = { ...t, row: t.rows[t.rows.length - 1]!, rowIndex: t.rows.length - 1 };
      void d.apply(addRowOp(last, true)).then((r) => {
        follow(r);
        const row = r?.focus ? r.elements?.find((e) => e.id === r.focus) : null;
        if (row?.children[0]) setTimeout(() => editCell(row.children[0]!), 80);
      });
    }
  }, [sdk.editingId, selectedId, byId, editCell, d, follow]);

  /** Paragraph ↔ heading ↔ quote ↔ bulleted/numbered list. */
  const turnInto = useCallback(async (tag: string) => {
    if (!selected || !doc || tag === selected.tag) return;
    const isList = (t: string) => t === 'ul' || t === 'ol';
    const cls = selected.attrs.class ? ` class="${escapeHtml(selected.attrs.class)}"` : '';
    let op: EditOp;
    if (isList(tag) === isList(selected.tag)) {
      op = { kind: 'retag', id: selected.id, tag };
    } else if (isList(tag)) {
      const { text } = await api.source(doc.docId, selected.id);
      op = { kind: 'replace_outer', id: selected.id, html: `<${tag}${cls}><li>${text}</li></${tag}>` };
    } else {
      // A list becomes one block per item.
      const items = selected.children.filter((c) => byId.get(c)?.tag === 'li');
      const texts = await Promise.all(items.map((c) => api.source(doc.docId, c).then((r) => r.text)));
      op = {
        kind: 'batch', id: selected.id,
        ops: [
          ...texts.map((t, i) => ({ kind: 'insert_html' as const, id: i === 0 ? selected.id : '$last', position: 'after' as const, html: `<${tag}>${t}</${tag}>` })),
          { kind: 'remove' as const, id: selected.id },
        ],
      };
    }
    const r = await d.apply(op);
    follow(r);
  }, [selected, doc, byId, d, follow]);

  const turnIntoRef = useRef(turnInto);
  turnIntoRef.current = turnInto;

  /** Shift+click: add to or take out of the selection. */
  const toggleMulti = useCallback((id: ElementId) => {
    if (!byId.has(id)) return;
    if (!selectedId) { select(id); return; }
    if (id === selectedId) {
      const [first, ...rest] = multi;
      if (!first) return;
      setSelectedId(first);
      setMulti(rest);
      sdk.send({ type: 'omni:select', id: first, reveal: false });
      return;
    }
    setMulti((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  }, [byId, selectedId, multi, select, sdk]);

  /** A box swept over the page: what it took is the selection, or joins it with Shift. */
  const selectSwept = useCallback((ids: ElementId[], add: boolean) => {
    const taken = ids.filter((id) => byId.has(id));
    if (add && selectedId) {
      setMulti((m) => [...new Set([...m, ...taken])].filter((id) => id !== selectedId));
      return;
    }
    const [first = null, ...rest] = taken;
    select(first);
    setMulti(rest);
  }, [byId, selectedId, select]);

  useEffect(() => { sdk.send({ type: 'omni:multi', ids: multi }); }, [multi]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Paste HTML (elements copied here or elsewhere) or text after the selection. */
  const pasteContent = useCallback(async (html: string, text: string) => {
    if (!doc) return;
    let roots: string[] = [];
    if (html) {
      const body = new DOMParser().parseFromString(html, 'text/html').body;
      const nodes = [...body.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && n.textContent!.trim()));
      const blocks = nodes.every((n) => n instanceof Element && BLOCK.has(n.localName));
      roots = blocks ? (nodes as Element[]).map((n) => n.outerHTML) : nodes.length ? [`<p>${nodes.map((n) => (n instanceof Element ? n.outerHTML : escapeHtml(n.textContent!))).join('')}</p>`] : [];
    }
    if (!roots.length && text.trim()) roots = text.trim().split(/\n\s*\n/).map((para) => `<p>${escapeHtml(para.trim()).replace(/\n/g, '<br>')}</p>`);
    if (!roots.length) return;
    const spot = insertSpot('text');
    if (!spot) { flash('Nowhere to paste here.'); return; }
    const op: EditOp = roots.length === 1
      ? { kind: 'insert_html', id: spot.id, position: spot.position, html: roots[0]! }
      : { kind: 'batch', id: spot.id, ops: roots.map((h, i) => ({ kind: 'insert_html' as const, id: i === 0 ? spot.id : '$last', position: i === 0 ? spot.position : 'after' as const, html: h })) };
    const r = await d.apply(op);
    follow(r);
    if (r && roots.length > 1) flash(`Pasted ${roots.length} elements.`);
  }, [doc, insertSpot, d, follow, flash]);

  /** Copy (or cut) the selected element as HTML and text, for pasting here or elsewhere. */
  const copySelected = useCallback(async (cut: boolean) => {
    if (!doc || !selected || !byId.has(selected.id)) return;
    try {
      const { text } = await api.source(doc.docId, selected.id + '?outer=1');
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([text], { type: 'text/html' }),
        'text/plain': new Blob([selected.text], { type: 'text/plain' }),
      })]);
      flash(cut ? 'Cut. Paste it anywhere with Ctrl+V.' : 'Copied. Paste it anywhere with Ctrl+V.');
      if (cut) act.remove();
    } catch (e) {
      flash(`Could not copy: ${(e as Error).message}`);
    }
  }, [doc, selected, byId, flash, act]);

  const handleKey = useCallback((combo: string) => {
    switch (combo) {
      case 'Mod+Z': if (!editing) void d.undo().then((r) => follow(r)); break;
      case 'Mod+Shift+Z': case 'Mod+Y': if (!editing) void d.redo().then((r) => follow(r)); break;
      case 'Mod+S': void d.save(); break;
      case 'Mod+Shift+S': void saveAs(); break;
      case 'Mod+O': void pick(); break;
      case 'Mod+D': act.duplicate(); break;
      case 'Mod+G': if (canGroup) act.group(); break;
      case 'Mod+Shift+G': { const step = steps.find((s) => s.cmd === 'ungroup'); if (step) runStep(step); break; }
      case 'Mod+Alt+C': sdk.send({ type: 'omni:style', action: 'copy' }); setStyleCopied(true); break;
      case 'Mod+Alt+V': sdk.send({ type: 'omni:style', action: 'paste' }); break;
      case 'Alt+ArrowLeft': case 'Alt+ArrowRight': {
        const step = steps.find((s) => s.cmd === (combo === 'Alt+ArrowLeft' ? 'out' : 'into'));
        if (step) runStep(step);
        break;
      }
      case 'Mod+]': if (canArrange) act.arrange('forward'); break;
      case 'Mod+[': if (canArrange) act.arrange('backward'); break;
      case 'Mod+Shift+}': if (canArrange) act.arrange('front'); break;
      case 'Mod+Shift+{': if (canArrange) act.arrange('back'); break;
      case 'Delete': case 'Backspace': act.remove(); break;
      case 'Alt+ArrowUp': act.move(-1); break;
      case 'Alt+ArrowDown': act.move(1); break;
      case 'Enter': if (canEdit) act.edit(); break;
      case 'Tab': tabCell(false); break;
      case 'Shift+Tab': tabCell(true); break;
      case 'Escape':
        if (sdk.painting) sdk.send({ type: 'omni:style', action: 'cancel' });
        else if (moveDrag) setMoveDrag(null);
        else if (multi.length) setMulti([]);
        else if (selectedId && browseAt === undefined && !dataId && !sampleAsk) { setSelectedId(null); sdk.send({ type: 'omni:select', id: null, reveal: false }); }
        break;
    }
  }, [d, follow, pick, act, canEdit, canArrange, canGroup, steps, runStep, selectedId, browseAt, dataId, sampleAsk, moveDrag, editing, sdk, saveAs, tabCell, multi]);

  /** Tab moves between table cells only while a cell is selected (otherwise it moves focus as usual). */
  const tabbable = () => !!tableContext(selectedId, byId)?.cell;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const combo = comboOf(e);
      if (isField(e.target) && combo !== 'Mod+S' && combo !== 'Mod+O') return;
      if (['Mod+Z', 'Mod+Shift+Z', 'Mod+Y', 'Mod+S', 'Mod+Shift+S', 'Mod+O', 'Mod+D', 'Delete', 'Backspace', 'Alt+ArrowUp', 'Alt+ArrowDown', 'Alt+ArrowLeft', 'Alt+ArrowRight', 'Enter', 'Escape', 'Mod+G', 'Mod+Shift+G', 'Mod+Alt+C', 'Mod+Alt+V', 'Mod+]', 'Mod+[', 'Mod+Shift+}', 'Mod+Shift+{'].includes(combo) || ((combo === 'Tab' || combo === 'Shift+Tab') && tabbable())) {
        if (combo !== 'Escape' && combo !== 'Enter') e.preventDefault();
        handleKey(combo);
      } else if (ARROW_NUDGE[e.key] && !e.altKey && !e.ctrlKey && !e.metaKey && canArrangeRef.current) {
        e.preventDefault();
        const [dx, dy] = ARROW_NUDGE[e.key]!, step = e.shiftKey ? 10 : 1;
        sdk.send({ type: 'omni:nudge', dx: dx * step, dy: dy * step });
      }
    };
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      setDragKind([...e.dataTransfer.items].some((i) => i.type.startsWith('image/')) ? 'image' : 'file');
      setDragging(true);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isField(e.target) || !docRefForPaste.current) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) { e.preventDefault(); void addImageRef.current(file); return; }
      const html = e.clipboardData?.getData('text/html') ?? '', text = e.clipboardData?.getData('text/plain') ?? '';
      if (html || text) { e.preventDefault(); void pasteRef.current(html, text); }
    };
    // Copy/cut the selected element when focus is in the editor (not in a field, no text selected).
    const onCopy = (e: ClipboardEvent, cut: boolean) => {
      if (isField(e.target) || getSelection()?.toString()) return;
      e.preventDefault();
      void copyRef.current(cut);
    };
    const copy = (e: ClipboardEvent) => onCopy(e, false), cutIt = (e: ClipboardEvent) => onCopy(e, true);
    addEventListener('paste', onPaste);
    addEventListener('copy', copy);
    addEventListener('cut', cutIt);
    const stop = (e: DragEvent) => e.preventDefault();
    addEventListener('keydown', onKey);
    addEventListener('dragenter', onDragEnter);
    addEventListener('dragover', stop);
    addEventListener('drop', stop);
    return () => {
      removeEventListener('keydown', onKey);
      removeEventListener('dragenter', onDragEnter);
      removeEventListener('paste', onPaste);
      removeEventListener('copy', copy);
      removeEventListener('cut', cutIt);
      removeEventListener('dragover', stop);
      removeEventListener('drop', stop);
    };
  }, [handleKey]);
  const docRefForPaste = useRef(doc);
  docRefForPaste.current = doc;
  const addImageRef = useRef(addImage);
  addImageRef.current = addImage;
  const canArrangeRef = useRef(canArrange);
  canArrangeRef.current = canArrange;
  const pasteRef = useRef(pasteContent);
  pasteRef.current = pasteContent;
  const copyRef = useRef(copySelected);
  copyRef.current = copySelected;

  /** What the right-click menu offers for the selection, grouped by kind of action. */
  const menuItems = (): MenuItem[] => {
    const entry = (label: string, run: () => void, keys?: string): MenuItem => ({ label, run, keys });
    const blocks: MenuItem[][] = [];
    if (selected) {
      blocks.push([
        ...(canEdit && !multi.length ? [entry('Edit text', act.edit, 'Enter')] : []),
        ...(byId.has(selected.id) ? [entry('Cut', () => void copyRef.current(true), 'Ctrl+X'), entry('Copy', () => void copyRef.current(false), 'Ctrl+C')] : []),
        entry('Paste', () => void pasteFromMenu(), 'Ctrl+V'),
        ...(selected.can.structure ? [entry('Duplicate', act.duplicate, 'Ctrl+D'), entry('Delete', act.remove, 'Del')] : []),
      ]);
      blocks.push([
        entry('Copy style', act.copyStyle),
        ...(styleCopied ? [entry('Paste style', () => sdk.send({ type: 'omni:style', action: 'paste' }), 'Ctrl+Alt+V')] : []),
      ]);
      if (canArrange) blocks.push([entry('Bring to front', () => act.arrange('front'), 'Ctrl+Shift+]'), entry('Send to back', () => act.arrange('back'), 'Ctrl+Shift+[')]);
      if (canArrange && multi.length) {
        blocks.push([
          ...ALIGN_ITEMS.map((i) => entry(i.label, () => act.align(i.cmd))),
          ...(multi.length >= 2 ? SPACE_ITEMS.map((i) => entry(i.label, () => act.align(i.cmd))) : []),
        ]);
      }
      blocks.push([
        ...(canGroup ? [entry('Group', act.group, 'Ctrl+G')] : []),
        ...steps.map((s) => entry(s.label, () => runStep(s), s.keys ?? (s.cmd === 'ungroup' ? 'Ctrl+Shift+G' : undefined))),
      ]);
    } else blocks.push([entry('Paste', () => void pasteFromMenu(), 'Ctrl+V')]);
    return blocks.filter((b) => b.length).flatMap((b, i) => (i ? ['separator' as const, ...b] : b));
  };
  const pasteFromMenu = async () => {
    try {
      const items = await navigator.clipboard.read();
      const read = async (type: string) => {
        const item = items.find((i) => i.types.includes(type));
        return item ? (await item.getType(type)).text() : '';
      };
      await pasteRef.current(await read('text/html'), await read('text/plain'));
    } catch {
      flash('Press Ctrl+V to paste.');
    }
  };

  // Resize and rotate handles. The SDK does the reshaping: only it can measure the page.
  const pointerAt = (e: Pick<PointerEvent, 'clientX' | 'clientY'>) => {
    const box = canvas.current?.getBoundingClientRect();
    return inDocument(e.clientX - (box?.left ?? 0), e.clientY - (box?.top ?? 0), view);
  };
  const startShape = (handle: BoxHandle | 'rotate', e: React.PointerEvent) => {
    e.preventDefault();
    const at = pointerAt(e);
    sdk.send({ type: 'omni:shape-start', handle, ...at });
    setShaping(at);
  };
  const onShapeMove = (e: React.PointerEvent) => {
    if (!shaping) return;
    const at = pointerAt(e);
    setShaping(at);
    sdk.send({ type: 'omni:shape-move', ...at, shift: e.shiftKey });
  };
  // The release counts as a last move: a fast flick may have no move events at all.
  const onShapeEnd = (e: React.PointerEvent) => {
    if (!shaping) return;
    const at = pointerAt(e);
    if (at.x !== shaping.x || at.y !== shaping.y) sdk.send({ type: 'omni:shape-move', ...at, shift: e.shiftKey });
    sdk.send({ type: 'omni:shape-end', commit: true });
    setShaping(null);
  };

  // A drag begins in the page, whose frame should keep the pointer to the end. Not every path does,
  // and a page narrower than the canvas has room to leave, so what lands out here goes back to it.
  const sweeping = !!sdk.sweep;
  const sliding = !!sdk.moving || sweeping || !!pressedBeside;
  const pointerRef = useRef(pointerAt);
  pointerRef.current = pointerAt;
  useEffect(() => {
    if (!sliding) return;
    // Space held: the selection moves freely, as if no box held it.
    let free = false;
    const move = (e: PointerEvent) => sdk.send({ type: 'omni:slide-move', ...pointerRef.current(e), shift: e.shiftKey, alt: e.altKey, free });
    const space = (e: KeyboardEvent) => { if (e.key === ' ') { e.preventDefault(); free = e.type === 'keydown'; } };
    const end = () => { sdk.send({ type: 'omni:slide-end', commit: true }); setPressedBeside(null); };
    const cancel = () => { sdk.send({ type: 'omni:slide-end', commit: false }); end(); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', cancel);
    addEventListener('keydown', space, true);
    addEventListener('keyup', space, true);
    return () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', cancel);
      removeEventListener('keydown', space, true);
      removeEventListener('keyup', space, true);
    };
  }, [sliding, sdk.send]);

  // After a press out here, or with Shift, the page does not have the focus, so Esc lands here. The
  // button is still down: the shield stays until it comes up, or the release would click what is under it.
  const pressHeld = !!pressedBeside || sweeping;
  useEffect(() => {
    if (!pressHeld) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      sdk.send({ type: 'omni:slide-end', commit: false });
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [pressHeld, sdk.send]);

  // An outline can reach past a narrow page, where no frame is under it to take the press. It is
  // still the selection: only a press on bare canvas clears it, and that press can sweep a box.
  const onCanvasPress = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const at = pointerAt(e);
    const boxes = [sdk.selectedRect, ...multi.map((id) => sdk.multiRects[id])];
    const onSelection = boxes.some((r) => r && holds(r, at.x, at.y));
    if (!onSelection && !e.shiftKey) select(null);
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const slides = onSelection && !e.shiftKey;
    sdk.send(slides ? { type: 'omni:slide-press', ...at } : { type: 'omni:sweep-press', ...at, add: e.shiftKey });
    setPressedBeside(slides ? 'slide' : 'sweep');
  };

  // Drag-to-move: find the gap between siblings nearest the pointer.
  const onMovePointer = (e: React.PointerEvent) => {
    if (!moveDrag?.items) return;
    const { x, y } = pointerAt(e);
    const items = moveDrag.items;
    const others = items.filter((i) => i.id !== moveDrag.id);
    const horizontal = items.length > 1 && Math.abs(items[0]!.rect.y - items[1]!.rect.y) < Math.min(items[0]!.rect.h, items[1]!.rect.h) / 2;
    let best: MoveDrag['target'] = null, bestDist = Infinity;
    for (const it of others) {
      const r = it.rect;
      const mid = horizontal ? r.x + r.w / 2 : r.y + r.h / 2;
      const pos = horizontal ? x : y;
      const before = pos < mid;
      const dist = Math.abs(pos - mid) + (horizontal ? Math.abs(y - (r.y + r.h / 2)) : Math.abs(x - (r.x + r.w / 2))) * 0.25;
      if (dist < bestDist) {
        bestDist = dist;
        const line = horizontal ? { x: before ? r.x - 2 : r.x + r.w, y: r.y, w: 3, h: r.h } : { x: r.x, y: before ? r.y - 2 : r.y + r.h, w: r.w, h: 3 };
        best = { id: it.id, position: before ? 'before' : 'after', line };
      }
    }
    setMoveDrag({ ...moveDrag, target: best });
  };
  const codeOpen = !embedded && (codeMode === 'open' || (codeMode === 'auto' && !!selectedId));

  const bothOpen = layersOpen && codeOpen;

  /**
   * Drag one of the left panel's edges. The pointer soon crosses the page, whose frame would take
   * the moves: a shield over everything keeps them here.
   */
  const dragEdge = (e: React.PointerEvent<HTMLDivElement>, axis: 'width' | 'height', moved: (dx: number, dy: number) => void, done: () => void) => {
    e.preventDefault();
    const handle = e.currentTarget, x0 = e.clientX, y0 = e.clientY;
    handle.setPointerCapture(e.pointerId);
    setResizing(axis);
    const move = (ev: PointerEvent) => moved(ev.clientX - x0, ev.clientY - y0);
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      setResizing(null);
      done();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  };
  /** The panel's right edge widens it, to make room for the code. */
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const w0 = leftWidth;
    let w = w0;
    dragEdge(e, 'width', (dx) => { w = Math.round(Math.min(Math.max(220, w0 + dx), innerWidth * 0.6)); setLeftWidth(w); }, () => store('omni.left', String(w)));
  };
  /** The line between the layers and the code shares the height between them. */
  const startSplit = (e: React.PointerEvent<HTMLDivElement>) => {
    const layers = e.currentTarget.previousElementSibling as HTMLElement, code = e.currentTarget.nextElementSibling as HTMLElement;
    const h0 = layers.offsetHeight, room = h0 + code.offsetHeight, edge = Math.min(0.4, 64 / room);
    let s = split;
    dragEdge(e, 'height', (_, dy) => { s = Math.min(Math.max(edge, (h0 + dy) / room), 1 - edge); setSplitState(s); }, () => setSplit(s));
  };

  const onMoveEnd = () => {
    const m = moveDrag;
    setMoveDrag(null);
    if (m?.target) void d.apply({ kind: 'move', id: m.id, target: m.target.id, position: m.target.position }).then((r) => follow(r));
  };

  // Data blocks a locked (script-drawn) element probably reads: nearest ones up the tree.
  const dataBlocks = useMemo(() => {
    if (!selected || !doc) return [];
    const blocks = doc.elements.filter((e) => e.can.data);
    if (!blocks.length) return [];
    const within = (root: ElementId) => blocks.filter((b) => ancestors(b.id).some((a) => a.id === root));
    if (!locked) return within(selected.id).slice(0, 3);
    for (const a of ancestors(selected.id).reverse().slice(0, 5)) {
      const found = within(a.id);
      if (found.length) return found.slice(0, 3);
    }
    return blocks.slice(0, 3);
  }, [selected, doc, locked, ancestors]);

  // The CSS rules the selection is drawn with, asked of the page while the code shows CSS. An edit
  // may change them.
  const rulesFor = codeParts.css && (embedded || codeOpen) ? selectedId : null;
  useEffect(() => {
    if (rulesFor && sdk.ready) sdk.send({ type: 'omni:request-css-rules', id: rulesFor });
  }, [rulesFor, sdk.ready, doc?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const rules = rulesFor && sdk.cssRules?.id === rulesFor ? sdk.cssRules.rules : null;
  /** The elements' own code is shown: asked for, or CSS was and there is none. */
  const showHtml = codeParts.html || rules?.length === 0;

  // Inside VS Code: the code editor selects what is selected here, and this selects what its cursor is in.
  const sourceId = selectedId && byId.has(selectedId) ? selectedId : liveSel?.anchor ?? null;
  /** What the code asked for; not sent back, or the code's cursor would become a selection. */
  const hostPicked = useRef<ElementId | null>(null);
  /** The code to select, or null while the page is asked for the rules. */
  const codeWanted = rulesFor && !rules ? null : [showHtml, attach?.on, ...(rules ?? []).map(ruleKey)].join('|');
  useEffect(() => {
    if (!embedded || !doc || codeWanted === null) return;
    if (sourceId && sourceId === hostPicked.current) return;
    hostPicked.current = null;
    const ids = sourceId ? [sourceId, ...multi.filter((id) => id !== sourceId && byId.has(id))] : [];
    toHost({ type: 'omni-embed:select', docId: doc.docId, ids, html: showHtml, ...(rules?.length ? { rules } : {}) });
  }, [doc?.docId, sourceId, multi, codeWanted]); // eslint-disable-line react-hooks/exhaustive-deps
  const picker = (
    // Asked for here: the code editor is told again, though its cursor picked the element.
    <CodeTargetPicker parts={codeParts} rules={rules} disabled={!selectedId} onParts={(p) => { hostPicked.current = null; setCodeParts(p); }} />
  );
  // Ask the extension whether the picked code goes to the agent.
  useEffect(() => { if (embedded && doc) toHost({ type: 'omni-embed:attach', docId: doc.docId }); }, [doc?.docId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Notes for the agent (inside VS Code): the extension keeps them, and finds their elements again as
  // the page changes, so it is asked again with every change.
  const [notes, setNotes] = useState<NoteView[]>([]);
  const noteSend = (m: Omit<Extract<EmbedToHost, { type: 'omni-embed:notes' }>, 'type' | 'docId'> = {}) => { if (doc) toHost({ type: 'omni-embed:notes', docId: doc.docId, ...m }); };
  useEffect(() => { if (embedded && doc) noteSend(); }, [doc?.docId, doc?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const pinned = notes.flatMap((n) => (n.id && n.state !== 'done' ? [n.id] : []));
  useEffect(() => { if (embedded && sdk.ready) sdk.send({ type: 'omni:watch', ids: pinned }); }, [pinned.join(), sdk.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  // The page's animations as set here, again each time the page is drawn.
  useEffect(() => { if (sdk.ready) sdk.send({ type: 'omni:animations', paused: animPaused, rate: animRate }); }, [sdk.ready, animPaused, animRate]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Play again from the start: the page's animations, or one element's. Held still, they are let go. */
  const replay = (what: ElementId | 'page') => { setAnimPaused(false); sdk.send({ type: 'omni:animations', replay: what, paused: false }); };
  useEffect(() => fromHost((msg) => {
    if (msg.type === 'omni-embed:attach') { setAttach({ on: msg.on, can: msg.can }); return; }
    if (msg.type === 'omni-embed:notes') { setNotes(msg.notes); return; }
    if (!byId.has(msg.id) || msg.id === selectedId) return;
    hostPicked.current = msg.id;
    setSpot(null);
    select(msg.id);
  }), [byId, select, selectedId]);

  // Read-only view of the session for E2E checks.
  useEffect(() => {
    (window as unknown as { __omni: object }).__omni = {
      docId: doc?.docId ?? null, ready: sdk.ready, selectedId, dynamic: [...sdk.dynamic], select,
      editingId: sdk.editingId, state: doc?.state ?? null, styles: sdk.styles, live: liveSel, record,
      selectSelector: (selector: string) => sdk.send({ type: 'omni:select-selector', selector }), multi,
    };
  }, [doc, sdk.ready, sdk.dynamic, selectedId, select, sdk.editingId, sdk.styles, liveSel, record, multi]);

  const hovered = sdk.hoverId ? byId.get(sdk.hoverId) ?? null : null;
  const visible = !!sdk.selectedRect && sdk.selectedRect.w > 0 && sdk.selectedRect.h > 0;
  const selectedBox = sdk.selectedRect && onCanvas(sdk.selectedRect, view);
  const multiBox = (id: ElementId) => { const r = sdk.multiRects[id]; return r ? onCanvas(r, view) : null; };
  const shapingAt = shaping && onCanvas({ ...shaping, w: 0, h: 0 }, view);

  return (
    <div className="app">
      <header className={embedded ? 'bar embedded' : 'bar'}>
        {/* Inside VS Code, files are opened there. */}
        {!embedded && <a className="brand" href="/" title="OmniHTML home"><Mark /><span>Omni<em>HTML</em></span></a>}
        {!embedded && <OpenBar current={doc?.path ?? null} busy={busy} onOpen={open} onPick={pick} onBrowse={() => setBrowseAt(docDir)} />}
        {doc && (
          // Working on the page on one side, the file on the other, as design tools lay out their bars.
          <div className="doc-actions">
            <div className="doc-tools">
              {/* Inside VS Code, first what the agent is given: always there, so the bar does not shift. */}
              {embedded && (
                <>
                  {picker}
                  {attach && (
                    <label
                      className="attach"
                      title={attach.can
                        ? 'With each message, Claude Code is told every piece of code picked here, each with its lines'
                        : 'Needs Claude Code, and the HTML file inside the folder opened in VS Code'}
                    >
                      <input
                        type="checkbox" checked={attach.on} disabled={!attach.can}
                        onChange={(e) => { hostPicked.current = null; toHost({ type: 'omni-embed:attach', docId: doc.docId, on: e.target.checked }); }}
                      /> Attach to agent
                    </label>
                  )}
                  <span className="bar-sep" aria-hidden />
                </>
              )}
              <AddMenu onAdd={(k) => void addElement(k)} canItem={!!insertSpot('item')} className="in-top" />
              <button type="button" className="ghost icon" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!doc.state.canUndo || editing} onClick={() => void d.undo().then((r) => follow(r))}>↶</button>
              <button type="button" className="ghost icon" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!doc.state.canRedo || editing} onClick={() => void d.redo().then((r) => follow(r))}>↷</button>
            </div>
            <div className="doc-save">
              <SaveState status={d.status} savedAt={doc.state.savedAt} />
              {/* Inside VS Code the bar is narrow and the files are VS Code's: these two wait in the menu. */}
              {!embedded && <button type="button" className="ghost" onClick={discard} disabled={!doc.state.dirty} title="Throw away edits not saved to the file">Discard</button>}
              {!embedded && <button type="button" className="ghost" onClick={() => void saveAs()} title="Save as another file (Ctrl+Shift+S)">Save as…</button>}
              <button type="button" className="primary" onClick={() => void d.save()} disabled={!doc.state.dirty || d.status === 'saving' || d.status === 'readonly'} title="Save to the file (Ctrl+S)">Save</button>
              <label className="autosave" title="Edits are always kept in a draft. With this on, they are also written into the file a moment after each edit.">
                <input type="checkbox" checked={d.autosave} onChange={(e) => d.setAutosave(e.target.checked)} /> {embedded ? 'Auto-save' : 'Auto-save to file'}
              </label>
              {embedded && (
                <MoreMenu items={[
                  { label: 'Save as…', keys: 'Ctrl+Shift+S', run: () => void saveAs() },
                  { label: 'Discard unsaved edits', run: discard, disabled: !doc.state.dirty },
                ]} />
              )}
            </div>
          </div>
        )}
      </header>
      {error && <div className="error" role="alert">{error}</div>}
      {doc?.state.conflict && (
        <div className="conflict" role="alert">
          <span><strong>The file changed on disk</strong> while you had unsaved edits.</span>
          <button type="button" className="primary" onClick={() => void d.resolve('reapply')}>Use new version + reapply my edits</button>
          <button type="button" className="ghost" onClick={() => void d.resolve('reload')}>Use new version only</button>
          <button type="button" className="ghost" onClick={() => void d.resolve('keep')}>Keep mine (overwrite on save)</button>
        </div>
      )}
      {doc?.state.readOnly && <div className="error" role="status">Read-only: {doc.state.readOnly}</div>}
      {doc && doc.state.draft.restoredAt && doc.state.dirty && !draftNoteHidden && (
        <div className="info-bar" role="status">
          <span>Restored edits you had not saved (from {new Date(doc.state.draft.restoredAt).toLocaleString()}). They are in a draft, not in the file yet.</span>
          <button type="button" className="primary" onClick={() => void d.save()}>Save to file</button>
          <button type="button" className="ghost" onClick={discard}>Discard</button>
          <button type="button" className="ghost icon" aria-label="Dismiss" onClick={() => setDraftNoteHidden(true)}>✕</button>
        </div>
      )}
      {doc?.state.draft.staleAt && (
        <div className="conflict" role="alert">
          <span><strong>An unsaved draft</strong> from {new Date(doc.state.draft.staleAt).toLocaleString()} was made on an older version of this file.</span>
          <button type="button" className="primary" onClick={() => void d.resolveDraft('restore')}>Restore draft</button>
          <button type="button" className="ghost" onClick={() => void d.resolveDraft('drop')}>Delete draft</button>
        </div>
      )}
      {saveAsPath !== null && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setSaveAsPath(null); }}>
          <form className="save-as" onSubmit={(e) => { e.preventDefault(); void saveAsTo(saveAsPath, false); }}>
            <strong>Save as</strong>
            <span className="muted">The original file stays as it is. You keep editing the new file.</span>
            <input autoFocus aria-label="New file path" value={saveAsPath} onChange={(e) => setSaveAsPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setSaveAsPath(null); }} spellCheck={false} />
            <div className="row-end">
              <button type="button" className="ghost" onClick={() => setSaveAsPath(null)}>Cancel</button>
              <button type="submit" className="primary">Save</button>
            </div>
          </form>
        </div>
      )}

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems()} onClose={() => setMenu(null)} />}
      {browseAt !== undefined && (
        <FileBrowser start={browseAt} onClose={() => setBrowseAt(undefined)} onOpen={(p) => { setBrowseAt(undefined); void open(p); }} />
      )}
      {imageAsk && (
        <ImageChoice
          image={imageAsk.image}
          onPick={(v) => { imageAsk.resolve(v.dataUrl); setImageAsk(null); }}
          onCancel={() => { imageAsk.resolve(null); setImageAsk(null); }}
        />
      )}
      <input
        ref={fileInput} type="file" accept="image/*" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void addImage(f, filePurpose.current); }}
      />
      {choices && (
        <TraceChooser
          candidates={choices.candidates} newText={choices.newText}
          onPick={(c) => { const sel = choices.selector; setChoices(null); applyLiteral(c, sel); }}
          onCancel={() => { const sel = choices.selector; setChoices(null); reloadView(sel); }}
        />
      )}
      {sampleAsk && doc && (
        <SampleDialog
          kind={sampleAsk} palette={sdk.styles?.palette ?? []}
          tableClass={classFor('table', selected && byId.has(selected.id) ? selected.id : null)}
          onAdd={(spec) => { setSampleAsk(null); void addSample(spec); }}
          onCancel={() => setSampleAsk(null)}
        />
      )}
      {dataId && doc && (
        <DataEditor
          docId={doc.docId} id={dataId} onClose={() => setDataId(null)}
          onSave={(json) => { const id = dataId; setDataId(null); void d.apply({ kind: 'replace_data', id, json }).then((r) => follow(r)); }}
        />
      )}
      {dragging && (
        <div
          className="drop-overlay"
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
          onDragLeave={(e) => { if (!e.relatedTarget) setDragging(false); }}
          onDrop={(e) => { e.preventDefault(); void dropFile(e.dataTransfer.files[0]); }}
        >
          <div className="drop-card">
            {dragKind === 'image' && doc ? (
              <>
                <strong>{selected?.tag === 'img' && byId.has(selected.id) ? 'Drop to replace the picture' : 'Drop to add the picture'}</strong>
                <span>{selected?.tag === 'img' ? 'The selected picture is swapped' : 'It goes after the selected element'}</span>
              </>
            ) : (
              <>
                <strong>Drop to open</strong>
                <span>HTML files only · the file stays where it is</span>
              </>
            )}
          </div>
        </div>
      )}

      {!doc ? <Welcome onOpen={open} onPick={pick} onBrowse={() => setBrowseAt(null)} /> : (
        <div className={embedded ? `workspace embedded${layersOpen ? '' : ' layers-away'}` : 'workspace'} style={{ ['--left' as string]: `${leftWidth}px` }}>
          {/* Each part takes its share of the height while both are open, or all of it alone. */}
          <nav className="panel left" style={{ ['--layers' as string]: String(bothOpen ? split : 1), ['--code' as string]: String(bothOpen ? 1 - split : 1) }}>
            <section className={layersOpen ? 'layers open' : 'layers'} aria-label="Layers">
              <header className="fold-head">
                {embedded
                  ? <span className="fold-toggle">Layers</span>
                  : <button type="button" className="fold-toggle layers-toggle" aria-expanded={layersOpen} onClick={() => setLayersOpen(!layersOpen)}><Chevron open={layersOpen} /> Layers</button>}
              </header>
              {layersOpen && (
                <div className="layers-body">
                  <LayerTree
                    byId={byId}
                    roots={roots}
                    expanded={expanded}
                    selectedId={selectedId}
                    hoverId={sdk.hoverId}
                    dynamic={sdk.dynamic}
                    onToggle={(id) => setExpanded((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
                    multi={new Set(multi)}
                    onSelect={(id, add) => { if (add) toggleMulti(id); else { setSpot(null); select(id); } }}
                    onMenu={(id, x, y) => { if (id !== selectedId && !multi.includes(id)) select(id); setMenu({ x, y }); }}
                    onHover={(id) => { setTreeHover(id); sdk.send({ type: 'omni:hover', id }); }}
                  />
                </div>
              )}
            </section>
            {bothOpen && (
              <div
                className="split" role="separator" aria-orientation="horizontal" aria-label="Layers and code"
                aria-valuenow={Math.round(split * 100)} tabIndex={0}
                title="Drag to share the height · double-click to reset"
                onPointerDown={startSplit} onDoubleClick={() => setSplit(SPLIT)}
                onKeyDown={(e) => {
                  const step = e.key === 'ArrowUp' ? -0.05 : e.key === 'ArrowDown' ? 0.05 : 0;
                  // Not a nudge of the selected element.
                  if (step) { e.preventDefault(); e.stopPropagation(); setSplit(Math.min(Math.max(0.1, split + step), 0.9)); }
                }}
              />
            )}
            {!embedded && (
              <CodeView
                docId={doc.docId} rev={doc.state} open={codeOpen}
                onToggle={() => setCodeMode(codeOpen ? 'closed' : 'open')}
                focusId={selectedId && byId.has(selectedId) ? selectedId : liveSel?.anchor ?? null} spot={spot}
                multi={multi} hoverId={treeHover ?? sdk.hoverId} onSelect={(id) => { setSpot(null); select(id); }}
                rules={rulesFor ? rules : null} rulesPending={!!rulesFor && !rules} html={showHtml} picker={picker}
              />
            )}
            <div className="panel-resize" title="Drag to widen" onPointerDown={startResize} />
            {resizing && <div className={`resize-shield ${resizing}`} />}
          </nav>
          {embedded && (
            <button
              type="button" className="layers-tab" aria-expanded={layersOpen}
              aria-label={layersOpen ? 'Hide layers' : 'Show layers'} title={layersOpen ? 'Hide layers' : 'Show layers'}
              onClick={() => setLayersOpen(!layersOpen)}
            >{layersOpen ? '‹' : '›'}</button>
          )}

          <main className="stage">
            <div className={pageWidth === null ? 'canvas' : 'canvas sized'} ref={canvas} onPointerDown={onCanvasPress}>
              <iframe
                key={`${doc.renderUrl}#${d.renderNonce}`}
                ref={frame}
                src={`${doc.renderUrl}&n=${d.renderNonce}`}
                title={doc.name}
                // D3: scripts run, but with an opaque origin and no forms, popups or top navigation.
                sandbox="allow-scripts"
                style={pageWidth === null ? undefined : { left: view.left, width: view.w, height: view.h, transform: `scale(${view.scale})` }}
              />
              <div className="overlay" aria-hidden={!selected}>
                {sdk.hoverRect && sdk.hoverId !== selectedId && !moveDrag && <Box rect={onCanvas(sdk.hoverRect, view)} kind="hover" label={hovered ? labelOf(hovered) : null} />}
                {multi.map((id) => { const r = multiBox(id); return r && <Box key={id} rect={r} kind="selected" label={null} />; })}
                {selected && visible && <Box rect={selectedBox!} kind={editing ? 'editing' : 'selected'} label={editing ? null : labelOf(selected)} locked={locked} />}
                {selected && visible && !moveDrag && !shaping && !sdk.moving && !sweeping && (
                  <ElementBar
                    el={selected} rect={selectedBox!} bounds={area} canEdit={canEdit} traced={sdk.editingTraced} editing={editing}
                    canAdd={!liveSel && !!insertSpot('text') && !multi.length} inList={!!insertSpot('item')} count={1 + multi.length} canArrange={canArrange} canGroup={canGroup} steps={steps} onStep={runStep}
                    format={sdk.format} linkPrompt={linkPrompt} onLinkPrompt={setLinkPrompt} a={act}
                    onNote={embedded && sourceId ? (text) => noteSend({ add: { id: sourceId, text } }) : undefined}
                  />
                )}
                {overlayEdit && liveSel && overlayEdit.id === liveSel.id && selectedBox && (
                  <form
                    className="overlay-edit"
                    style={{ left: selectedBox.x - 4, top: selectedBox.y - 6, minWidth: Math.max(80, selectedBox.w + 24) }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const value = overlayEdit.value;
                      setOverlayEdit(null);
                      if (value !== liveSel.text) void traceEdit({ anchor: liveSel.anchor, selector: liveSel.selector, old: liveSel.text, new: value });
                    }}
                  >
                    <input
                      autoFocus aria-label="New text" value={overlayEdit.value}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setOverlayEdit({ ...overlayEdit, value: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') { e.stopPropagation(); setOverlayEdit(null); }
                        else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
                      }}
                      onBlur={(e) => e.currentTarget.form?.requestSubmit()}
                    />
                  </form>
                )}
                {sdk.moving?.x.map((x) => <div key={x} className="guide" style={{ left: x * view.scale + view.left, top: 0, bottom: 0, width: 1 }} />)}
                {sdk.moving?.y.map((y) => <div key={y} className="guide" style={{ top: y * view.scale, left: view.left, width: view.w * view.scale, height: 1 }} />)}
                {sdk.pull && <PullMarks pull={sdk.pull} view={view} />}
                {moveDrag?.target && <div className="drop-line" style={frameOf(onCanvas(moveDrag.target.line, view))} />}
                {sdk.sweep?.hits.map((r, i) => <Box key={i} rect={onCanvas(r, view)} kind="hover" label={null} />)}
                {sdk.sweep && <div className="sweep" style={frameOf(onCanvas(sdk.sweep.box, view))} />}
                {/* A numbered pin beside each element with a note, clear of the handles; a click opens the notes. */}
                {embedded && notes.map((n, i) => {
                  const r = n.id && n.state !== 'done' ? sdk.watchedRects[n.id] : undefined;
                  if (!r) return null;
                  const at = onCanvas(r, view);
                  return (
                    <button
                      key={n.note} type="button" className={`note-pin ${n.state}`} style={{ left: Math.max(2, at.x - 26), top: at.y + 1 }}
                      title={n.text} aria-label={`Note ${i + 1}: ${n.text}`}
                      onClick={() => { if (n.id) select(n.id); setTab('notes'); }}
                    >{i + 1}</button>
                  );
                })}
              </div>
              {shapeAs && shapeAs !== 'none' && visible && !editing && !moveDrag && !sdk.moving && !sweeping && (
                <Handles
                  rect={multi.length ? unionOf([selectedBox!, ...multi.flatMap((id) => multiBox(id) ?? [])]) : selectedBox!}
                  boundsH={area.h} kind={shapeAs} onResize={startShape} onRotate={(e) => startShape('rotate', e)}
                />
              )}
              {shapingAt && (
                <div className="move-shield shaping" onPointerMove={onShapeMove} onPointerUp={onShapeEnd} onPointerLeave={onShapeEnd}>
                  {sdk.shapeTip && <span className="size-tip" style={{ left: shapingAt.x + 14, top: shapingAt.y + 14 }}>{sdk.shapeTip}</span>}
                </div>
              )}
              {moveDrag && <div className="move-shield" onPointerMove={onMovePointer} onPointerUp={onMoveEnd} onPointerLeave={() => setMoveDrag(null)} />}
              {pressedBeside && <div className={pressedBeside === 'sweep' ? 'move-shield shaping' : 'move-shield'} />}
              {sdk.painting && <div className="paint-note" role="status">Click an element to paste this style. Esc cancels.</div>}
              {notice && <div className="toast" role="status">{notice}</div>}
            </div>
            <div className="stage-foot">
              <div className="crumbs" aria-label="Selection path" ref={(el) => { if (el) el.scrollLeft = el.scrollWidth; }}>
                {selected ? path.map((a, i, all) => (
                  <span key={a.id}>
                    <button type="button" className={i === all.length - 1 ? 'current' : ''} onClick={() => { if (byId.has(a.id)) select(a.id); }}>
                      {a.tag}{a.nth ? `:${a.nth}` : ''}
                    </button>
                    {i < all.length - 1 && <span className="sep">›</span>}
                  </span>
                )) : <span className="muted" title="Click or drag to select · double-click text to edit · Esc to deselect">Click to select · double-click to edit</span>}
              </div>
              <AnimBar
                count={sdk.animations.count} scrolling={sdk.animations.scrolling} paused={animPaused} rate={animRate}
                onReplay={() => replay('page')} onPause={setAnimPaused} onRate={setAnimRate}
              />
              <WidthBar width={pageWidth} view={view} bp={sdk.breakpoints} onChange={setPageWidth} />
            </div>
          </main>

          <aside className="panel right">
            <nav className="tabs-bar" role="tablist">
              {(embedded ? ['design', 'info', 'history', 'notes'] as const : ['design', 'info', 'history'] as const).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
                  {t === 'design' ? 'Design' : t === 'info' ? 'Info' : t === 'notes' ? `Notes${notes.some((n) => n.state === 'waiting') ? ` · ${notes.filter((n) => n.state === 'waiting').length}` : ''}` : `History${doc.state.cursor ? ` · ${doc.state.cursor}` : ''}`}
                </button>
              ))}
            </nav>
            <div className="tab-body" {...panelBody}>
              {tab === 'notes' ? (
                <NotesPanel
                  notes={notes} attached={!!attach?.on}
                  onSelect={(id) => { if (byId.has(id)) select(id); }}
                  onText={(note, text) => noteSend({ edit: { note, text } })}
                  onHold={(note, held) => noteSend({ edit: { note, held } })}
                  onRemove={(note) => noteSend({ remove: note })}
                />
              ) : tab === 'history' ? (
                <HistoryPanel
                  state={doc.state}
                  onSelect={(id) => { if (byId.has(id)) select(id); }}
                  onUndo={() => void d.undo().then((r) => follow(r))}
                  onRedo={() => void d.redo().then((r) => follow(r))}
                />
              ) : !selected ? (
                <p className="note">Select something in the document to change how it looks.</p>
              ) : tab === 'info' ? (
                <Inspector el={selected} locked={locked} visible={visible} onSetAttr={liveSel ? undefined : design.setAttr} />
              ) : (
                <DesignPanel
                  el={selected}
                  styles={sdk.styles?.id === selected.id ? sdk.styles.computed : null}
                  responsive={responsive ?? null}
                  palette={sdk.styles?.palette ?? []}
                  locked={locked}
                  live={liveSel}
                  record={record}
                  editing={editing}
                  dataBlocks={dataBlocks}
                  table={multi.length ? null : table}
                  fonts={sdk.styles?.fonts ?? []}
                  playing={sdk.animations.selected?.id === selected.id ? sdk.animations.selected : null}
                  onReplay={() => replay(selected.id)}
                  onPick={(id) => { if (byId.has(id)) select(id); }}
                  elementOf={(id) => byId.get(id)}
                  count={1 + multi.length}
                  {...design}
                  arrange={canArrange ? act.arrange : undefined}
                  structure={{ steps, inside: selected ? whereIs(selected, byId) : '', run: runStep }}
                  box={{ size: !!shapeAs && shapeAs !== 'none' && shapeAs !== 'group', place: canArrange }}
                  setBox={(v) => sdk.send({ type: 'omni:set-box', ...v })}
                  align={act.align}
                />
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

/**
 * The selection pulled at its box's edge: the box, and the band around it in which it still belongs
 * there, stronger the harder it is pulled. Pulled out, or held over another box long enough: the box
 * it goes into, with the selection shown where it lands and an outline where the pointer has it.
 * A box it is held over, not long enough yet, shows faintly. Held hard at its box's edge, or over
 * another box, a gauge runs round that box until it goes.
 */
function PullMarks({ pull, view }: { pull: PullView; view: PageView }) {
  const box = pull.box && onCanvas(pull.box, view);
  const band = PULL.out * PULL.resist * view.scale;
  const ghost = pull.ghost && onCanvas(pull.ghost, view);
  const over = pull.over && onCanvas(pull.over, view);
  return (
    <>
      {over && <div className="pull-over" style={{ left: over.x, top: over.y, width: over.w, height: over.h }} />}
      {box && <div className={ghost ? 'pull-box into' : 'pull-box'} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
      {box && pull.pull > 0 && (
        <div className="pull-band" style={{ left: box.x - band, top: box.y - band, width: box.w + band * 2, height: box.h + band * 2, borderWidth: band, opacity: 0.3 + 0.7 * pull.pull }} />
      )}
      {pull.gauges?.map((g) => <Gauge key={g.key} rect={onCanvas(g.box, view)} ms={g.ms} />)}
      {ghost && <div className="pull-ghost" style={{ left: ghost.x, top: ghost.y, width: ghost.w, height: ghost.h }} />}
    </>
  );
}

/** A stroke round the outside of a box, clockwise from the top middle, filling once over `ms`. */
function Gauge({ rect, ms }: { rect: Rect; ms: number }) {
  const pad = 3, w = rect.w + pad * 2, h = rect.h + pad * 2, at = pad / 2;
  return (
    <svg className="pull-gauge" style={{ left: rect.x - pad, top: rect.y - pad, width: w, height: h }}>
      <path d={`M${w / 2} ${at}H${w - at}V${h - at}H${at}V${at}Z`} pathLength={1} strokeWidth={pad} style={{ animationDuration: `${ms}ms` }} />
    </svg>
  );
}

/** "⋯": what the bar has no room for. */
function MoreMenu({ items }: { items: { label: string; keys?: string; run(): void; disabled?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('mousedown', close);
    return () => removeEventListener('mousedown', close);
  }, [open]);
  return (
    <span className="bar-pop more-menu" ref={ref}>
      <button type="button" className="ghost icon" title="More" aria-label="More" aria-expanded={open} onClick={() => setOpen((v) => !v)}>⋯</button>
      {open && (
        <span className="pop more-pop" role="menu">
          {items.map((i) => (
            <button key={i.label} type="button" role="menuitem" disabled={i.disabled} onClick={() => { setOpen(false); i.run(); }}>
              <span>{i.label}</span>{i.keys && <kbd>{i.keys}</kbd>}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

function SaveState({ status, savedAt }: { status: SaveStatus; savedAt: number | null }) {
  const text: Record<SaveStatus, string> = {
    saved: savedAt ? `Saved to file ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'No changes',
    unsaved: 'Draft · not in the file yet',
    saving: 'Saving…',
    conflict: 'Conflict',
    readonly: 'Read-only',
    error: 'Save failed',
  };
  return <span className={`save-state ${status}`} role="status">{text[status]}</span>;
}

export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <path fill="currentColor" d="M0 0H44V18H20V82H44V100H0Z M56 0H100V100H56V82H80V18H56Z M50 34H66V82H50Z" />
    </svg>
  );
}

/** The box around several rects. */
function unionOf(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

function Box({ rect, kind, label, locked }: { rect: Rect; kind: 'hover' | 'selected' | 'editing'; label: string | null; locked?: boolean }) {
  // The label stays level when the box turns.
  const level = rect.turned ? { transform: `rotate(${-rect.turned.angle}deg)`, transformOrigin: '0 100%' } : undefined;
  return (
    <div className={`box ${kind}`} style={frameOf(rect)}>
      {label && <span className={`chip ${rect.y < 22 ? 'inside' : ''}`} style={level}>{locked ? '🔒 ' : ''}{label}</span>}
    </div>
  );
}
