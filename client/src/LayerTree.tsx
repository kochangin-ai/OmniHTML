import { memo, useEffect, useRef } from 'react';
import type { ElementId, ElementInfo } from '@omnihtml/shared';
import { hintOf } from './api.ts';
import { Chevron } from './Chevron.tsx';

interface Props {
  byId: ReadonlyMap<ElementId, ElementInfo>;
  roots: ElementId[];
  expanded: ReadonlySet<ElementId>;
  selectedId: ElementId | null;
  /** Extra elements in a multi-selection. */
  multi?: ReadonlySet<ElementId>;
  hoverId: ElementId | null;
  dynamic: ReadonlySet<ElementId>;
  onToggle(id: ElementId): void;
  /** add: Shift+click, toggles the element in a multi-selection. */
  onSelect(id: ElementId, add?: boolean): void;
  onHover(id: ElementId | null): void;
  onMenu(id: ElementId, x: number, y: number): void;
}

export function LayerTree(props: Props) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!props.selectedId) return;
    root.current?.querySelector(`[data-row="${props.selectedId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [props.selectedId]);

  return (
    <div className="tree" ref={root} role="tree" aria-label="Layers" onMouseLeave={() => props.onHover(null)}>
      {props.roots.map((id) => <Row key={id} id={id} depth={0} {...props} />)}
    </div>
  );
}

const Row = memo(function Row(p: Props & { id: ElementId; depth: number }) {
  const el = p.byId.get(p.id);
  if (!el) return null;
  const open = p.expanded.has(p.id);
  const hasKids = el.children.length > 0;
  const cls = ['row', (p.selectedId === p.id || p.multi?.has(p.id)) && 'is-selected', p.hoverId === p.id && 'is-hover'].filter(Boolean).join(' ');
  return (
    <>
      <div
        className={cls}
        data-row={p.id}
        role="treeitem"
        aria-selected={p.selectedId === p.id}
        aria-expanded={hasKids ? open : undefined}
        style={{ paddingLeft: 8 + p.depth * 14 }}
        onClick={(e) => p.onSelect(p.id, e.shiftKey)}
        onContextMenu={(e) => { e.preventDefault(); p.onMenu(p.id, e.clientX, e.clientY); }}
        onMouseEnter={() => p.onHover(p.id)}
      >
        <button
          className="caret"
          tabIndex={-1}
          aria-label={open ? 'Collapse' : 'Expand'}
          style={{ visibility: hasKids ? 'visible' : 'hidden' }}
          onClick={(e) => { e.stopPropagation(); p.onToggle(p.id); }}
        >
          <Chevron open={open} />
        </button>
        <span className="tag">{el.tag}</span>
        <span className="hint">{hintOf(el)}</span>
        {el.text && !hasKids && <span className="preview">{el.text}</span>}
        {p.dynamic.has(p.id) && <span className="lock" title="Rendered or changed by the page's scripts">🔒</span>}
      </div>
      {open && el.children.map((c) => <Row key={c} {...p} id={c} depth={p.depth + 1} />)}
    </>
  );
});
