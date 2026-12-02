/** The small mark of a part that folds: pointing down while open, right while folded. Quiet until hovered. */
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg className={open ? 'chevron open' : 'chevron'} width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M3.5 1.8 6.7 5 3.5 8.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
