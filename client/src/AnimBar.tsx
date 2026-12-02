/** Slower, to see the motion: as a browser's developer tools offer. */
const RATES = [1, 0.5, 0.25];

interface Props {
  /** Animations playing on the page; scrolling: how many follow the scroll instead of time. */
  count: number;
  scrolling: number;
  paused: boolean;
  rate: number;
  onReplay(): void;
  onPause(paused: boolean): void;
  onRate(rate: number): void;
}

/** The page's animations: played again from the start, held still while editing, slowed down. Shown only when there are some. */
export function AnimBar({ count, scrolling, paused, rate, onReplay, onPause, onRate }: Props) {
  if (!count) return null;
  const note = scrolling ? ` · ${scrolling} follow the scroll: scroll to see them` : '';
  return (
    <div className="anim-bar" role="group" aria-label="Animations" title={`Animations on this page: ${count}${note}`}>
      <span className="anim-count">Motion {count}</span>
      <button type="button" title="Play all the page's animations again from the start" aria-label="Play again" onClick={onReplay}>↻</button>
      <button type="button" aria-pressed={paused} title={paused ? 'Let the animations play' : 'Hold the animations still, to pick and edit what moves'} aria-label={paused ? 'Play' : 'Pause'} onClick={() => onPause(!paused)}>{paused ? '▶' : '❚❚'}</button>
      <select aria-label="Speed" title="Play slower, to see the motion" value={rate} onChange={(e) => onRate(Number(e.target.value))}>
        {RATES.map((r) => <option key={r} value={r}>{r === 1 ? '1×' : `${r}×`}</option>)}
      </select>
    </div>
  );
}
