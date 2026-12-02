import { useEffect, useRef, useState } from 'react';
import type { AlignCommand, ArrangeCommand } from '@omnihtml/shared';
import type { StructureStep } from './structure.ts';

const ICONS: Record<StructureStep['cmd'], string> = { out: '⤴', top: '⇈', into: '⤵', ungroup: '⧉' };

const ITEMS: { cmd: ArrangeCommand; icon: string; label: string; short: string; keys: string }[] = [
  { cmd: 'front', icon: '⤒', label: 'Bring to front', short: 'Front', keys: 'Ctrl+Shift+]' },
  { cmd: 'forward', icon: '↑', label: 'Bring forward', short: 'Forward', keys: 'Ctrl+]' },
  { cmd: 'backward', icon: '↓', label: 'Send backward', short: 'Backward', keys: 'Ctrl+[' },
  { cmd: 'back', icon: '⤓', label: 'Send to back', short: 'Back', keys: 'Ctrl+Shift+[' },
];

export const ALIGN_ITEMS: { cmd: AlignCommand; label: string }[] = [
  { cmd: 'left', label: 'Align left' },
  { cmd: 'center', label: 'Align center' },
  { cmd: 'right', label: 'Align right' },
  { cmd: 'top', label: 'Align top' },
  { cmd: 'middle', label: 'Align middle' },
  { cmd: 'bottom', label: 'Align bottom' },
];
export const SPACE_ITEMS: { cmd: AlignCommand; label: string }[] = [
  { cmd: 'space-x', label: 'Space evenly across' },
  { cmd: 'space-y', label: 'Space evenly down' },
];

/**
 * The usual picture of lining up: the line they meet at, and two bars of different lengths against
 * it. Drawn for left, center and right; top, middle and bottom are the same turned.
 */
function AlignGlyph({ cmd }: { cmd: AlignCommand }) {
  const at = { left: 0, center: 1, right: 2, top: 0, middle: 1, bottom: 2 }[cmd as 'left'] ?? 0;
  const line = [2.5, 8, 13.5][at]!;
  const bar = (w: number, y: number) => {
    const x = at === 0 ? 4 : at === 2 ? 12 - w : 8 - w / 2;
    return <rect x={x} y={y} width={w} height={3} rx={0.8} />;
  };
  const down = cmd === 'top' || cmd === 'middle' || cmd === 'bottom';
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden style={down ? { transform: 'rotate(90deg)' } : undefined}>
      <rect x={line - 0.6} y={1} width={1.2} height={14} rx={0.6} />
      {bar(8, 4)}
      {bar(5, 9)}
    </svg>
  );
}

/** Lining up: to each other when several are selected, to the parent when one is. */
export function AlignRow({ count, onAlign }: { count: number; onAlign(cmd: AlignCommand): void }) {
  return (
    <>
      <div className="segmented align-row" role="group" aria-label="Align">
        {ALIGN_ITEMS.map((i) => <button key={i.cmd} type="button" title={i.label} aria-label={i.label} onClick={() => onAlign(i.cmd)}><AlignGlyph cmd={i.cmd} /></button>)}
      </div>
      {count >= 3 && (
        <div className="row-btns">
          {SPACE_ITEMS.map((i) => <button key={i.cmd} type="button" className="ghost" onClick={() => onAlign(i.cmd)}>{i.label}</button>)}
        </div>
      )}
    </>
  );
}

/** A menu button in the floating toolbar that closes when you click elsewhere. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('mousedown', close);
    return () => removeEventListener('mousedown', close);
  }, [open]);
  return { open, setOpen, ref };
}

/** Which element shows on top where they overlap: nothing moves on the page. */
export function ArrangeMenu({ onArrange }: { onArrange(cmd: ArrangeCommand): void }) {
  const { open, setOpen, ref } = useMenu();
  return (
    <span className="add-menu in-bar arrange-menu" ref={ref}>
      <button type="button" title="Overlap: which one shows on top" aria-label="Overlap" aria-expanded={open} onClick={() => setOpen((v) => !v)}>▤</button>
      {open && (
        <span className="pop add-pop" role="menu">
          {ITEMS.map((i) => (
            <button key={i.cmd} type="button" role="menuitem" onClick={() => { setOpen(false); onArrange(i.cmd); }}>
              <span className="add-icon" aria-hidden>{i.icon}</span>
              <span><strong>{i.label}</strong><small>{i.keys}</small></span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** What sits inside what: elements change parents. */
export function StructureMenu({ steps, onStep }: { steps: StructureStep[]; onStep(step: StructureStep): void }) {
  const { open, setOpen, ref } = useMenu();
  return (
    <span className="add-menu in-bar structure-menu" ref={ref}>
      <button type="button" title="Structure: what sits inside what" aria-label="Structure" aria-expanded={open} onClick={() => setOpen((v) => !v)}>⤴</button>
      {open && (
        <span className="pop add-pop" role="menu">
          {steps.map((s) => (
            <button key={s.cmd} type="button" role="menuitem" onClick={() => { setOpen(false); onStep(s); }}>
              <span className="add-icon" aria-hidden>{ICONS[s.cmd]}</span>
              <span><strong>{s.label}</strong><small>{s.keys ? `${s.note} · ${s.keys}` : s.note}</small></span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** The same steps, in the design panel. */
export function StructureList({ steps, onStep }: { steps: StructureStep[]; onStep(step: StructureStep): void }) {
  return (
    <div className="structure-list">
      {steps.map((s) => <button key={s.cmd} type="button" className="ghost" title={s.keys ? `${s.note} (${s.keys})` : s.note} onClick={() => onStep(s)}>{ICONS[s.cmd]} {s.label}</button>)}
    </div>
  );
}

/** The same four commands, in the design panel. */
export function ArrangeRow({ onArrange }: { onArrange(cmd: ArrangeCommand): void }) {
  return (
    <div className="segmented four order-row" role="group" aria-label="Order">
      {ITEMS.map((i) => <button key={i.cmd} type="button" title={`${i.label} (${i.keys})`} onClick={() => onArrange(i.cmd)}>{i.short}</button>)}
    </div>
  );
}
