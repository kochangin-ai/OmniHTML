import { useLayoutEffect, useRef, useState } from 'react';

export type MenuItem = { label: string; keys?: string; run(): void } | 'separator';

/** The right-click menu. It opens at the pointer and stays inside the window. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setAt({ left: Math.min(x, innerWidth - r.width - 8), top: Math.max(8, Math.min(y, innerHeight - r.height - 8)) });
    ref.current?.focus();
  }, [x, y]);
  return (
    <div className="menu-shield" onPointerDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }}>
      <div
        ref={ref} className="context-menu" role="menu" tabIndex={-1} style={at}
        onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      >
        {items.map((item, i) => (item === 'separator'
          ? <hr key={`sep-${i}`} />
          : <button key={item.label} type="button" role="menuitem" onClick={() => { onClose(); item.run(); }}><span>{item.label}</span>{item.keys && <kbd>{item.keys}</kbd>}</button>))}
      </div>
    </div>
  );
}
