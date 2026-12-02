import { useLayoutEffect, useRef, useState } from 'react';
import type { ArrangeCommand, ElementInfo, Rect } from '@omnihtml/shared';
import { AddMenu, type AddKind } from './AddMenu.tsx';
import { ArrangeMenu, StructureMenu } from './Arrange.tsx';
import type { StructureStep } from './structure.ts';
import type { FormatState } from './useSdk.ts';

const TEXT_COLORS = ['#000000', '#FFFFFF', '#E44D26', '#DC2626', '#F59E0B', '#16A34A', '#2563EB', '#7C3AED', '#6B7280'];

export interface ElementActions {
  arrange(cmd: ArrangeCommand): void;
  copyStyle(): void;
  group(): void;
  edit(): void;
  add(kind: AddKind): void;
  replaceImage(): void;
  duplicate(): void;
  remove(): void;
  move(dir: -1 | 1): void;
  dragStart(e: React.PointerEvent): void;
  format(cmd: 'bold' | 'italic' | 'underline' | 'strikeThrough' | 'link' | 'unlink' | 'foreColor' | 'removeFormat', value?: string): void;
  finishEdit(commit: boolean): void;
}

/** Floating actions next to the selection, like a slide editor's context toolbar. */
export function ElementBar({ el, rect, bounds, canEdit, canAdd, canArrange, canGroup, steps, onStep, inList, count, traced, editing, format, linkPrompt, onLinkPrompt, onNote, a }: {
  el: ElementInfo; rect: Rect; bounds: { w: number; h: number }; canEdit: boolean; canAdd: boolean; canArrange: boolean; canGroup: boolean; steps: StructureStep[]; onStep(step: StructureStep): void; inList: boolean; count: number; traced: boolean; editing: boolean;
  format: FormatState | null; linkPrompt: string | null; onLinkPrompt(href: string | null): void;
  /** Leave a note on it for the agent (inside VS Code). */
  onNote?(text: string): void;
  a: ElementActions;
}) {
  const [colors, setColors] = useState(false);
  const [noting, setNoting] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(240);
  useLayoutEffect(() => { if (ref.current) setWidth(ref.current.offsetWidth); }, [editing, el.id, linkPrompt]);
  const above = rect.y > 46;
  // Below the element, clear of the rotate handle.
  const top = above ? rect.y - 42 : Math.min(rect.y + rect.h + 36, bounds.h - 40);
  // Right-aligned with the selection, so the element's label on the left stays readable.
  const left = Math.max(4, Math.min(rect.x + rect.w - width, bounds.w - width - 4));
  // Low on the canvas, its menus open upward so they stay on screen.
  const barClass = top > bounds.h - 260 ? 'element-bar pop-up' : 'element-bar';
  // Buttons keep focus (and the text selection) inside the document while editing.
  const keep = (e: React.MouseEvent) => e.preventDefault();

  if (editing && traced) {
    // Script-drawn text is plain; the change goes to the value the script draws it from.
    return (
      <div ref={ref} className="element-bar" style={{ top, left }} onMouseDown={keep} role="toolbar" aria-label="Editing script-drawn text">
        <span className="bar-note">Changes the value the script draws</span>
        <button type="button" className="done" onClick={() => a.finishEdit(true)}>Done</button>
      </div>
    );
  }

  if (editing) {
    return (
      <div ref={ref} className="element-bar" style={{ top, left }} onMouseDown={keep} role="toolbar" aria-label="Text formatting">
        <button type="button" aria-pressed={format?.bold} title="Bold (Ctrl+B)" onClick={() => a.format('bold')}><b>B</b></button>
        <button type="button" aria-pressed={format?.italic} title="Italic (Ctrl+I)" onClick={() => a.format('italic')}><i>I</i></button>
        <button type="button" aria-pressed={format?.underline} title="Underline (Ctrl+U)" onClick={() => a.format('underline')}><u>U</u></button>
        <button type="button" aria-pressed={format?.strike} title="Strikethrough" onClick={() => a.format('strikeThrough')}><s>S</s></button>
        <button type="button" aria-pressed={!!format?.link} title="Link (Ctrl+K)" onClick={() => onLinkPrompt(format?.link ?? '')}>🔗</button>
        <span className="bar-pop">
          <button type="button" title="Text color" onClick={() => setColors((v) => !v)}><span className="a-color">A</span></button>
          {colors && (
            <span className="pop colors-pop">
              {TEXT_COLORS.map((c) => <button key={c} type="button" className="swatch" style={{ background: c }} title={c} onClick={() => { a.format('foreColor', c); setColors(false); }} />)}
            </span>
          )}
        </span>
        <button type="button" title="Clear formatting" onClick={() => a.format('removeFormat')}>T<sub>x</sub></button>
        <span className="sep" />
        <button type="button" className="done" onClick={() => a.finishEdit(true)}>Done</button>
        {linkPrompt !== null && <LinkPrompt initial={linkPrompt} onApply={(href) => { onLinkPrompt(null); a.format(href ? 'link' : 'unlink', href); }} onCancel={() => onLinkPrompt(null)} />}
      </div>
    );
  }

  if (count > 1) {
    return (
      <div ref={ref} className={barClass} style={{ top, left }} role="toolbar" aria-label="Selection actions">
        <span className="bar-note">{count} selected</span>
        {canArrange && <ArrangeMenu onArrange={a.arrange} />}
        {steps.length > 0 && <StructureMenu steps={steps} onStep={onStep} />}
        {canGroup && <button type="button" title="Group (Ctrl+G)" onClick={a.group}>Group</button>}
        <button type="button" title="Duplicate all (Ctrl+D)" aria-label="Duplicate all" onClick={a.duplicate}>⧉</button>
        <button type="button" className="danger" title="Delete all (Del)" aria-label="Delete all" onClick={a.remove}>🗑</button>
      </div>
    );
  }

  return (
    <div ref={ref} className={barClass} style={{ top, left }} role="toolbar" aria-label="Element actions">
      {el.can.structure && !['tr', 'td', 'th', 'li'].includes(el.tag) && (
        <button type="button" className="handle" title="Drag to change the order" aria-label="Drag to change the order" onPointerDown={a.dragStart}>⠿</button>
      )}
      {canEdit && <button type="button" title="Edit text (Enter or double-click)" onClick={a.edit}>✎ Edit</button>}
      {el.tag === 'img' && <button type="button" title="Replace image" onClick={a.replaceImage}>🖼 Replace</button>}
      {el.can.structure && (
        <>
          <button type="button" title="Move up (Alt+↑)" aria-label="Move up" onClick={() => a.move(-1)}>↑</button>
          <button type="button" title="Move down (Alt+↓)" aria-label="Move down" onClick={() => a.move(1)}>↓</button>
          <button type="button" title="Duplicate (Ctrl+D)" aria-label="Duplicate" onClick={a.duplicate}>⧉</button>
          <button type="button" className="danger" title="Delete (Del)" aria-label="Delete" onClick={a.remove}>🗑</button>
        </>
      )}
      {canArrange && <ArrangeMenu onArrange={a.arrange} />}
      {steps.length > 0 && <StructureMenu steps={steps} onStep={onStep} />}
      <button type="button" title="Copy style: click another element to paste it (Ctrl+Alt+C copies, Ctrl+Alt+V pastes)" aria-label="Copy style" onClick={a.copyStyle}>🖌</button>
      {onNote && (
        <span className="bar-pop">
          <button type="button" className="note-btn" title="Leave a note on it for the agent" aria-label="Leave a note" aria-pressed={noting} onClick={() => setNoting((v) => !v)}>💬</button>
          {noting && <NotePrompt onAdd={(text) => { setNoting(false); onNote(text); }} onCancel={() => setNoting(false)} />}
        </span>
      )}
      {canAdd && <AddMenu onAdd={a.add} canItem={inList} label="+" className="in-bar" />}
      {el.tag === 'li' || el.tag === 'tr' || el.tag === 'td' || el.tag === 'th' ? (
        el.can.structure ? <button type="button" className="handle" title="Drag to change the order" aria-label="Drag to change the order" onPointerDown={a.dragStart}>⠿</button> : null
      ) : null}
    </div>
  );
}

/** A few words for the agent about this element: "make it shorter", "turn this into a table". */
function NotePrompt({ onAdd, onCancel }: { onAdd(text: string): void; onCancel(): void }) {
  const [text, setText] = useState('');
  return (
    <form className="pop note-pop" onMouseDown={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (text.trim()) onAdd(text.trim()); }}>
      <input
        autoFocus placeholder="A note for the agent, e.g. make it shorter" aria-label="Note for the agent" value={text}
        onChange={(e) => setText(e.target.value)}
        // Korean and other IMEs: Enter that ends a composition is not the end of the note.
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault(); }}
      />
      <button type="submit" className="primary" disabled={!text.trim()}>Add</button>
    </form>
  );
}

function LinkPrompt({ initial, onApply, onCancel }: { initial: string; onApply(href: string): void; onCancel(): void }) {
  const [href, setHref] = useState(initial);
  return (
    <form className="pop link-pop" onMouseDown={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); onApply(href.trim()); }}>
      <input autoFocus placeholder="https://… or #section" value={href} onChange={(e) => setHref(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }} />
      <button type="submit" className="primary">Apply</button>
      {initial && <button type="button" className="ghost" onClick={() => onApply('')}>Remove</button>}
    </form>
  );
}
