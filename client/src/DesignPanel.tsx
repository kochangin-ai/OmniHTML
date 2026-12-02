import { useEffect, useState, type ReactNode } from 'react';
import {
  EASES, EFFECT_TIMING, EFFECTS, FX_VARS, boundLabel, clampEnds, cssListWith, effectClass, effectState, effectVar, fluidSize, placeFor, splitCssList,
  type AlignCommand, type AnimationInfo, type AnimationStyle, type ArrangeCommand, type ComputedStyles, type EffectEase, type EffectFrom, type EffectInfo, type EffectKind, type EffectOptions, type ElementInfo, type LiveInfo, type MotionState, type PlayingOn, type ResponsiveInfo,
} from '@omnihtml/shared';
import type { RecordField } from './api.ts';
import { WIDTHS } from './pageView.ts';
import type { StructureStep } from './structure.ts';
import type { TableCtx } from './table.ts';
import { AlignRow, ArrangeRow, StructureList } from './Arrange.tsx';
import { Chevron } from './Chevron.tsx';
import { useFold } from './fold.ts';
import { needsBox } from './Handles.tsx';
import { TableTools, type TableActions } from './TableTools.tsx';

/** What a text block can be turned into. */
const TURN_INTO: [string, string][] = [
  ['p', 'Paragraph'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['h4', 'Heading 4'],
  ['blockquote', 'Quote'], ['ul', 'Bulleted list'], ['ol', 'Numbered list'],
];
const TURNABLE = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol']);
const SHADOWS: [string, string | null][] = [
  ['None', null],
  ['Soft', '0 1px 3px rgba(0, 0, 0, 0.12)'],
  ['Medium', '0 6px 18px rgba(0, 0, 0, 0.16)'],
  ['Strong', '0 16px 40px rgba(0, 0, 0, 0.24)'],
];

const BASICS = ['#000000', '#FFFFFF', '#1B1B1B', '#6B7280', '#E44D26', '#F59E0B', '#16A34A', '#2563EB', '#7C3AED', '#EC4899', '#DC2626', '#F2F1EB'];
const WEIGHTS: [number, string][] = [[300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold'], [800, 'Extra bold'], [900, 'Black']];
/** The named weight closest to a computed one (fonts report 401, 550 and the like). */
const nearestWeight = (w: number) => WEIGHTS.reduce((best, [x]) => (Math.abs(x - w) < Math.abs(best - w) ? x : best), 400);

export interface DesignActions {
  /** Live preview in the document only; not saved. */
  preview(prop: string, value: string | null): void;
  clearPreview(): void;
  /** Save one style property (null removes it). exact: as given, even where the page's value scales with the screen. */
  commit(prop: string, value: string | null, exact?: boolean): void;
  replaceText(text: string): void;
  editText(): void;
  editData(id: string): void;
  /** Change one field of the data record behind a script-drawn item. */
  editField(field: RecordField, value: string | number | boolean): void;
  /** Several style properties as one step (image size). */
  commitMany(styles: Record<string, string | null>): void;
  setAttr(name: string, value: string | null): void;
  setAttrs(attrs: Record<string, string | null>): void;
  /** Turn a built-in effect on with an amount, or off (null); a motion's options change only those given. */
  setEffect(effect: EffectKind, value: number | null, options?: EffectOptions): void;
  /** The same on a part inside, from the selection's panel; the selection stays. */
  commitOn(id: string, styles: Record<string, string | null>): void;
  previewOn(id: string, prop: string, value: string | null): void;
  setEffectOn(id: string, effect: EffectKind, value: number | null, options?: EffectOptions): void;
  replaceImage(): void;
  /** Paragraph ↔ heading ↔ quote ↔ list. */
  turnInto(tag: string): void;
  /** Take back what was set for the screen width the page is shown at. */
  resetWidth(): void;
  tableActions: TableActions;
}

interface Props extends DesignActions {
  /** Absent where stacking means nothing (table cells, the page). */
  arrange?(cmd: ArrangeCommand): void;
  structure: { steps: StructureStep[]; inside: string; run(step: StructureStep): void };
  /** Which of the exact values make sense here. */
  box: { size: boolean; place: boolean };
  setBox(v: { width?: number; height?: number; x?: number; y?: number }): void;
  align(cmd: AlignCommand): void;
  el: ElementInfo;
  styles: ComputedStyles | null;
  /** Where the page sets this element's styles for other screen widths (the main one of several). */
  responsive: ResponsiveInfo | null;
  palette: string[];
  locked: boolean;
  /** Set when the element sits in script-drawn content. */
  live: LiveInfo | null;
  record: { block: string; fields: RecordField[] } | null;
  editing: boolean;
  dataBlocks: ElementInfo[];
  table: TableCtx | null;
  fonts: string[];
  /** Elements the style changes apply to (multi-selection). */
  count: number;
  /** What plays on it and on the parts in it; null until the page has said. */
  playing: PlayingOn | null;
  /** Play its animations again from the start. */
  onReplay(): void;
  /** Select another element (a part inside that plays an animation). */
  onPick(id: string): void;
  elementOf(id: string): ElementInfo | undefined;
}

/** Style controls in the spirit of slide and design tools: pick, drag, see it live. */
export function DesignPanel(p: Props) {
  const s = p.styles;
  // An effect's numbers and an animation changed here live in the style attribute too; Animation shows them.
  const custom = parseStyle(p.el.attrs.style ?? '').filter(([prop]) => !prop.startsWith('--omni-fx-') && !ANIMATION_LONGHANDS.includes(prop));
  const textual = s && !['img', 'svg', 'canvas', 'video', 'iframe', 'hr', 'br', 'input'].includes(p.el.tag);

  const blockish = !!s && s.display !== 'inline';
  return (
    <div className="design">
      {p.count > 1 && <p className="note multi">{p.count} elements selected. Style changes apply to all of them.</p>}
      {p.table && !p.live && <Section title="Table"><TableTools t={p.table} a={p.tableActions} /></Section>}
      {(p.el.can.inline || p.el.can.text || p.el.can.data || p.dataBlocks.length > 0 || p.locked) && (
        <Section title="Content">
          {p.locked && (
            <p className="note lock">
              🔒 The page's script draws this part.{' '}
              {p.live?.editable ? 'Double-click the text to change it: the change goes into the value the script draws from.' : 'Change the data it is drawn from below.'}
            </p>
          )}
          {p.live?.editable && (
            <button type="button" className="wide primary" onClick={p.editText} disabled={p.editing}>
              {p.editing ? 'Editing… Enter saves, Esc cancels' : <>Edit text<kbd>Enter</kbd></>}
            </button>
          )}
          {p.record && (
            <div className="record">
              <div className="record-title">Data for this item</div>
              {p.record.fields.map((f) => <FieldInput key={`${f.key}-${f.start}`} field={f} onCommit={(v) => p.editField(f, v)} />)}
            </div>
          )}
          {p.el.can.inline && !p.locked && (
            <button type="button" className="wide primary" onClick={p.editText} disabled={p.editing}>
              {p.editing ? 'Editing… Enter saves, Esc cancels' : <>Edit text<kbd>Enter</kbd></>}
            </button>
          )}
          {!p.el.can.inline && p.el.can.text && !p.el.can.data && <TextField el={p.el} onCommit={p.replaceText} />}
          {(p.el.can.data ? [p.el] : p.dataBlocks).map((d) => (
            <button key={d.id} type="button" className="wide" onClick={() => p.editData(d.id)}>
              Edit data {d.attrs.id ? <code>#{d.attrs.id}</code> : null}
            </button>
          ))}
        </Section>
      )}

      {p.el.tag === 'img' && !p.live && <ImageSection {...p} />}
      {p.el.tag === 'a' && !p.live && <LinkSection el={p.el} setAttr={p.setAttr} setAttrs={p.setAttrs} />}

      {!p.el.can.style ? <p className="note">This element has no visual style to edit.</p> : !s ? <p className="note">Reading styles…</p> : (
        <>
          {p.responsive && <WidthSection info={p.responsive} onReset={p.resetWidth} />}
          {textual && (
            <Section title="Text">
              {TURNABLE.has(p.el.tag) && !p.live && p.count === 1 && (
                <Row label="Type">
                  <select className="select" value={p.el.tag === 'h5' || p.el.tag === 'h6' ? 'h4' : p.el.tag} onChange={(e) => p.turnInto(e.target.value)}>
                    {TURN_INTO.map(([t, label]) => <option key={t} value={t}>{label}</option>)}
                  </select>
                </Row>
              )}
              {p.fonts.length > 0 && (
                <Row label="Font">
                  <select className="select" value={p.fonts.includes(s.fontFamily) ? s.fontFamily : ''} onChange={(e) => p.commit('font-family', fontStack(e.target.value))} style={{ fontFamily: s.fontFamily }}>
                    {!p.fonts.includes(s.fontFamily) && <option value="">{s.fontFamily}</option>}
                    {p.fonts.map((f) => <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>)}
                  </select>
                </Row>
              )}
              <Row label="Size">
                <Slider min={8} max={Math.max(120, Math.ceil(s.fontSize * 1.5))} step={1} value={s.fontSize} unit="px" onPreview={(v) => p.preview('font-size', `${v}px`)} onCommit={(v) => p.commit('font-size', `${v}px`)} />
              </Row>
              {p.responsive && <FluidSize size={s.fontSize} info={p.responsive} commit={p.commit} />}
              <Row label="Weight">
                <select className="select" aria-label="Weight" value={nearestWeight(s.fontWeight)} onChange={(e) => p.commit('font-weight', e.target.value)} style={{ fontWeight: s.fontWeight }}>
                  {WEIGHTS.map(([w, label]) => <option key={w} value={w} style={{ fontWeight: w }}>{label}</option>)}
                </select>
              </Row>
              <div className="toggles" role="group" aria-label="Text style">
                <Toggle label="Italic" on={s.fontStyle === 'italic'} onClick={() => p.commit('font-style', s.fontStyle === 'italic' ? 'normal' : 'italic')}><i>I</i></Toggle>
                <Toggle label="Underline" on={s.textDecoration.includes('underline')} onClick={() => p.commit('text-decoration-line', toggleWord(s.textDecoration, 'underline'))}><u>U</u></Toggle>
                <Toggle label="Strikethrough" on={s.textDecoration.includes('line-through')} onClick={() => p.commit('text-decoration-line', toggleWord(s.textDecoration, 'line-through'))}><s>S</s></Toggle>
                <span className="gap" />
                {(['left', 'center', 'right', 'justify'] as const).map((a) => (
                  <Toggle key={a} label={`Align ${a}`} on={s.textAlign === a} onClick={() => p.commit('text-align', a)}><AlignIcon kind={a} /></Toggle>
                ))}
              </div>
              <Row label="Color"><Colors value={s.color} palette={p.palette} onPreview={(c) => p.preview('color', c)} onCommit={(c) => p.commit('color', c)} /></Row>
              <Row label="Line height">
                <Slider min={0.8} max={3} step={0.05} value={s.lineHeight ?? 1.4} onPreview={(v) => p.preview('line-height', String(v))} onCommit={(v) => p.commit('line-height', String(v))} />
              </Row>
              <Row label="Spacing">
                <Slider min={-0.1} max={0.5} step={0.01} value={s.letterSpacing} unit="em" onPreview={(v) => p.preview('letter-spacing', `${v}em`)} onCommit={(v) => p.commit('letter-spacing', `${v}em`)} />
              </Row>
            </Section>
          )}

          <Section title="Fill">
            <Row label="Background"><Colors value={s.backgroundColor} palette={p.palette} allowNone onPreview={(c) => p.preview('background-color', c)} onCommit={(c) => p.commit('background-color', c)} /></Row>
          </Section>

          {/* How the box itself looks: its inside, its edge, its shadow. */}
          <Section title="Box">
            <Row label="Padding">
              <Slider min={0} max={96} step={1} value={s.padding} unit="px" onPreview={(v) => p.preview('padding', `${v}px`)} onCommit={(v) => p.commit('padding', `${v}px`)} />
            </Row>
            <Row label="Corners">
              <Slider min={0} max={64} step={1} value={s.borderRadius} unit="px" onPreview={(v) => p.preview('border-radius', `${v}px`)} onCommit={(v) => p.commit('border-radius', `${v}px`)} />
            </Row>
            <Row label="Border">
              <Slider min={0} max={12} step={1} value={Math.round(s.borderWidth)} unit="px"
                onPreview={(v) => { p.preview('border-width', `${v}px`); if (s.borderStyle === 'none') p.preview('border-style', 'solid'); }}
                onCommit={(v) => p.commitMany({ 'border-width': `${v}px`, 'border-style': v ? (s.borderStyle === 'none' ? 'solid' : s.borderStyle) : null })} />
            </Row>
            {s.borderWidth > 0 && (
              <Row label="Border color"><Colors value={s.borderColor} palette={p.palette} onPreview={(c) => p.preview('border-color', c)} onCommit={(c) => p.commit('border-color', c)} /></Row>
            )}
            <Row label="Shadow">
              <div className="segmented four" role="group" aria-label="Shadow">
                {SHADOWS.map(([label, value]) => (
                  <button key={label} type="button" aria-pressed={value === null ? s.boxShadow === 'none' : s.boxShadow !== 'none' && shadowLabel(s.boxShadow) === label} onClick={() => p.commit('box-shadow', value)}>{label}</button>
                ))}
              </div>
            </Row>
            <Row label="Opacity">
              <Slider min={0} max={100} step={1} value={Math.round(s.opacity * 100)} unit="%" onPreview={(v) => p.preview('opacity', String(v / 100))} onCommit={(v) => p.commit('opacity', String(v / 100))} />
            </Row>
          </Section>

          {p.box.size && p.count === 1 && (
            <Section title="Size and position">
              <div className="num-grid">
                <NumField label="W" title="Width" value={Math.round(s.width)} onCommit={(width) => p.setBox({ width })} />
                <NumField label="H" title="Height" value={Math.round(s.height)} onCommit={(height) => p.setBox({ height })} />
                {p.box.place && <NumField label="X" title="Moved right from its place in the layout" value={s.x} onCommit={(x) => p.setBox({ x })} />}
                {p.box.place && <NumField label="Y" title="Moved down from its place in the layout" value={s.y} onCommit={(y) => p.setBox({ y })} />}
              </div>
            </Section>
          )}

          {p.arrange && (
            <Section title="Align">
              <AlignRow count={p.count} onAlign={p.align} />
              <p className="muted small">{p.count > 1 ? 'Lines the selected elements up with each other.' : 'Lines it up inside its parent.'}</p>
            </Section>
          )}

          {p.arrange && (
            <Section title="Overlap">
              <ArrangeRow onArrange={p.arrange} />
              <p className="muted small">Which one shows on top; nothing moves.</p>
            </Section>
          )}

          {p.structure.steps.length > 0 && (
            <Section title="Structure">
              <p className="muted small">Inside {p.structure.inside}</p>
              <StructureList steps={p.structure.steps} onStep={p.structure.run} />
            </Section>
          )}

          {/* Where the box sits: the space around it, its place in the line, its turn. */}
          {blockish && (
            <Section title="Layout">
              <Row label="Space above">
                <Slider min={0} max={160} step={1} value={Math.round(s.marginTop)} unit="px" onPreview={(v) => p.preview('margin-top', `${v}px`)} onCommit={(v) => p.commit('margin-top', `${v}px`)} />
              </Row>
              <Row label="Space below">
                <Slider min={0} max={160} step={1} value={Math.round(s.marginBottom)} unit="px" onPreview={(v) => p.preview('margin-bottom', `${v}px`)} onCommit={(v) => p.commit('margin-bottom', `${v}px`)} />
              </Row>
              <Row label="Rotate">
                <Slider min={-180} max={180} step={1} value={Math.round(s.rotate)} unit="°"
                  onPreview={(v) => { if (needsBox(s.display, p.el.tag)) p.preview('display', 'inline-block'); p.preview('rotate', `${v}deg`); }}
                  onCommit={(v) => p.commitMany({ rotate: v ? `${v}deg` : null, ...(needsBox(s.display, p.el.tag) ? { display: 'inline-block' } : {}) })} />
              </Row>
              {s.moved && (
                <div className="row-btns">
                  <button type="button" className="ghost" onClick={() => p.commitMany({ translate: null })}>Reset position</button>
                </div>
              )}
              <Row label="Position">
                <div className="segmented three" role="group" aria-label="Position">
                  {(['left', 'center', 'right'] as const).map((pos) => (
                    <button
                      key={pos} type="button" aria-pressed={blockAlign(s) === pos}
                      onClick={() => p.commitMany({
                        ...(p.el.tag === 'img' ? { display: 'block' } : {}),
                        'margin-left': pos === 'left' ? '0' : 'auto',
                        'margin-right': pos === 'right' ? '0' : 'auto',
                      })}
                    >{pos[0]!.toUpperCase() + pos.slice(1)}</button>
                  ))}
                </div>
              </Row>
            </Section>
          )}

          <AnimationSection p={p} />

          {custom.length > 0 && (
            <Section title="Custom styles">
              <ul className="custom-styles">
                {custom.map(([prop, value]) => (
                  <li key={prop}><code>{prop}: {value}</code><button type="button" aria-label={`Remove ${prop}`} title="Remove" onClick={() => p.commit(prop, null)}>✕</button></li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </div>
  );
}

const seconds = (ms: number) => `${Math.round(ms / 10) / 100}s`;
const timesText = (n: number | null) => (n === null ? 'repeats' : n === 1 ? 'once' : `${n} times`);
/** "1.2s · repeats · after 0.5s" */
const animLine = (a: AnimationInfo) => [
  seconds(a.duration),
  timesText(a.iterations),
  ...(a.delay ? [`after ${seconds(a.delay)}`] : []),
  ...(a.scroll ? ['follows the scroll'] : []),
].join(' · ');
/** A preset as its attributes set it, whether it plays now or is over. */
const presetLine = (m: MotionState, e: EffectInfo) => [
  ...(m.view ? ['in view'] : [seconds((m.time ?? e.time) * 1000), timesText(m.repeat === 'forever' ? null : m.repeat ?? e.repeat), ...(m.delay ? [`after ${m.delay}s`] : [])]),
  ...(m.stagger !== null ? ['children one by one'] : []),
].join(' · ');
/** A built-in effect by its name in the tiles; the page's own by its @keyframes name. */
const animName = (a: AnimationInfo) => (a.preset && EFFECTS.find((e) => effectClass(e.kind) === a.name)?.label) || a.name;

/** The properties an animation is changed with, for one element, in its style attribute. */
const ANIMATION_PROPS: Record<keyof AnimationStyle, string> = {
  name: 'animation-name', duration: 'animation-duration', delay: 'animation-delay', iterations: 'animation-iteration-count', easing: 'animation-timing-function',
};
const ANIMATION_LONGHANDS = Object.values(ANIMATION_PROPS);

/**
 * Everything that moves the element, in one place, a row each: its preset and the page's own
 * animations, each opened to be changed and taken off with ✕ (the page's only on this element);
 * what plays on the parts inside, to go to; tiles to add a preset, which plays in place of the
 * page's own; and a hover effect.
 */
function AnimationSection({ p }: { p: Props }) {
  const { motion } = effectState(p.el.attrs);
  const info = motion ? EFFECTS.find((e) => e.kind === motion.kind)! : null;
  const list = p.playing?.list ?? [];
  const mine = motion ? effectClass(motion.kind) : '';
  const own = list.filter((a) => !a.inside && !a.preset);
  // A preset it plays that is set on its parent, whose children play it one after another.
  const fromParent = list.filter((a) => !a.inside && a.preset && a.name !== mine);
  // Its own preset playing on its children is its row already.
  const inside = list.filter((a) => a.inside && !(motion?.stagger !== null && a.name === mine));
  const presets = !p.live;
  const editable = (a: AnimationInfo) => a.index >= 0 && p.count === 1 && !p.live && p.el.can.style;
  const keyOf = (a: AnimationInfo) => `${a.name}:${a.index}`;
  // One row open at a time: with only one, it starts open, and a preset just picked opens.
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setOpen(null), [p.el.id]);
  useEffect(() => { if (motion) setOpen('preset'); }, [motion?.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = [...(motion && presets ? ['preset'] : []), ...own.filter(editable).map(keyOf)];
  const opened = open ?? (rows.length === 1 && own.length + (motion ? 1 : 0) === 1 ? rows[0]! : '');
  const toggle = (key: string) => setOpen(opened === key ? '' : key);
  const changed = parseStyle(p.el.attrs.style ?? '').some(([prop]) => ANIMATION_LONGHANDS.includes(prop));
  /** One of the page's animations stopped on this element: none in its place in the list. */
  const turnOff = (a: AnimationInfo) => {
    if (p.playing) p.commit('animation-name', cssListWith(p.playing.style.name, splitCssList(p.playing.style.name).length, a.index, 'none'));
  };
  return (
    <Section title="Animation">
      {!motion && !list.length ? <p className="muted small">Nothing plays on it.</p> : (
        <ul className="anim-list">
          {motion && info && (
            <li>
              <div className="anim-item">
                <button type="button" className="anim-row" aria-expanded={presets ? opened === 'preset' : undefined} disabled={!presets} title="Change the preset" onClick={() => toggle('preset')}>
                  {presets && <Chevron open={opened === 'preset'} />}<code>{info.label}</code><em className="anim-tag">preset</em><span>{presetLine(motion, info)}</span>
                </button>
                {presets && <button type="button" className="anim-x" title="Remove the preset" aria-label={`Remove the ${info.label} preset`} onClick={() => p.setEffect(motion.kind, null)}>✕</button>}
              </div>
              {presets && opened === 'preset' && <PresetOptions el={p.el} motion={motion} info={info} preview={p.preview} setEffect={p.setEffect} />}
            </li>
          )}
          {own.map((a) => {
            const key = keyOf(a), can = editable(a), on = can && opened === key;
            return (
              <li key={key}>
                <div className="anim-item">
                  <button type="button" className="anim-row" aria-expanded={can ? on : undefined} disabled={!can} title={can ? 'Change it for this element' : undefined} onClick={() => toggle(key)}>
                    {can && <Chevron open={on} />}<code>{a.name}</code><span>{animLine(a)}</span>
                  </button>
                  {can && <button type="button" className="anim-x" title="Turn it off on this element only (Reset brings it back)" aria-label={`Turn off ${a.name} here`} onClick={() => turnOff(a)}>✕</button>}
                </div>
                {on && p.playing && <AnimationEditor a={a} style={p.playing.style} preview={p.preview} commit={p.commit} />}
              </li>
            );
          })}
          {fromParent.map((a) => (
            <li key={`parent-${a.name}`}>
              <button type="button" className="anim-row" disabled={!p.el.parent} title="Its parent plays it on its children one after another: select the parent to change it" onClick={() => p.el.parent && p.onPick(p.el.parent)}>
                <code>{animName(a)}</code><em className="anim-tag">preset</em><span>{animLine(a)} · set on its parent</span>
              </button>
            </li>
          ))}
          {inside.slice(0, 8).map((a, i) => {
            const key = `in:${a.target ?? i}:${a.name}:${a.index}`;
            return <InsidePart key={key} a={a} p={p} open={opened === key} onToggle={() => toggle(key)} />;
          })}
          {inside.length > 8 && <li className="muted small">and {inside.length - 8} more inside</li>}
        </ul>
      )}
      {/* A preset over on its children (it played once) is still there to play again. */}
      {(list.length > 0 || motion) && <button type="button" className="wide" disabled={list.length ? list.every((a) => a.scroll) : !!motion?.view} onClick={p.onReplay}>↻ Play again</button>}
      {p.playing?.replaced && <p className="muted small">The preset plays in place of <code>{p.playing.replaced}</code>; take it off and that plays again.</p>}
      {changed && p.count === 1 && !p.live && (
        <p className="anim-changed small">
          <span>Changed here for this element</span>
          <button type="button" className="link" title="Take the animation settings out of its style attribute" onClick={() => p.commitMany(Object.fromEntries(ANIMATION_LONGHANDS.map((prop) => [prop, null])))}>Reset</button>
        </p>
      )}
      {presets && <Presets el={p.el} motion={motion} preview={p.preview} setEffect={p.setEffect} />}
      <p className="muted small">Visitors who turn animations off in their system see the page still.</p>
    </Section>
  );
}

/** A part inside named the way the layers do: its tag and first class. */
const partLabel = (el: ElementInfo | undefined) => {
  if (!el) return 'a part inside';
  const cls = (el.attrs.class ?? '').split(/\s+/).find((c) => c && !c.startsWith('omni-fx-'));
  return cls ? `${el.tag}.${cls}` : el.tag;
};

/**
 * What plays on a part inside the selection. Its name goes to that part, like a link; its arrow opens
 * it to be changed right here, written on the part, the selection staying where it is.
 */
function InsidePart({ a, p, open, onToggle }: { a: AnimationInfo; p: Props; open: boolean; onToggle(): void }) {
  const part = a.target ? p.elementOf(a.target) : undefined;
  const style = a.target ? p.playing?.parts[a.target] : undefined;
  const motion = part ? effectState(part.attrs).motion : null;
  // Its own preset; one it plays for a parent of its own is changed on that parent.
  const preset = a.preset && motion && effectClass(motion.kind) === a.name ? motion : null;
  const info = preset ? EFFECTS.find((e) => e.kind === preset.kind)! : null;
  const can = !!part && part.can.style && !p.live && p.count === 1 && (preset ? true : !a.preset && a.index >= 0 && !!style);
  const label = partLabel(part);
  const off = () => {
    if (!part) return;
    if (preset) p.setEffectOn(part.id, preset.kind, null);
    else if (style) p.commitOn(part.id, { 'animation-name': cssListWith(style.name, splitCssList(style.name).length, a.index, 'none') });
  };
  return (
    <li>
      <div className="anim-item">
        {can ? (
          <button type="button" className="anim-caret" aria-expanded={open} aria-label={`${open ? 'Close' : 'Change'} ${a.name} on ${label}`} title="Change it here" onClick={onToggle}><Chevron open={open} /></button>
        ) : <span className="anim-caret" aria-hidden />}
        <span className="anim-row as-text">
          <button type="button" className="anim-link" disabled={!part} title={`Select ${label}`} onClick={() => part && p.onPick(part.id)}>{animName(a)}</button>
          {a.preset && <em className="anim-tag">preset</em>}
          <span>{animLine(a)} · on {label}</span>
        </span>
        {can && <button type="button" className="anim-x" title={preset ? 'Remove its preset' : `Turn it off on ${label} only`} aria-label={preset ? `Remove the preset on ${label}` : `Turn off ${a.name} on ${label}`} onClick={off}>✕</button>}
      </div>
      {open && can && part && (preset && info ? (
        <PresetOptions
          el={part} motion={preset} info={info}
          preview={(prop, value) => p.previewOn(part.id, prop, value)}
          setEffect={(effect, value, options) => p.setEffectOn(part.id, effect, value, options)}
        />
      ) : style && (
        <AnimationEditor
          a={a} style={style}
          preview={(prop, value) => p.previewOn(part.id, prop, value)}
          commit={(prop, value) => p.commitOn(part.id, { [prop]: value })}
        />
      ))}
    </li>
  );
}

/**
 * One of the page's own animations, changed for this element: an item of each animation list in its
 * style attribute, the others kept. Its CSS rule and @keyframes stay as they are.
 */
function AnimationEditor({ a, style, preview, commit }: { a: AnimationInfo; style: AnimationStyle; preview: DesignActions['preview']; commit: DesignActions['commit'] }) {
  const count = splitCssList(style.name).length;
  const list = (key: keyof AnimationStyle, value: string) => cssListWith(style[key], count, a.index, value);
  const set = (key: keyof AnimationStyle, value: string) => commit(ANIMATION_PROPS[key], list(key, value));
  const show = (key: keyof AnimationStyle, value: string) => preview(ANIMATION_PROPS[key], list(key, value));
  const ease = (Object.keys(EASES) as EffectEase[]).find((k) => EASES[k].css === a.easing);
  const repeat: number | 'forever' = a.iterations ?? 'forever';
  return (
    <div className="fx-options">
      {a.scroll ? <p className="muted small">It follows the scroll, not time.</p> : (
        <>
          <Row label="Duration">
            <Slider
              {...EFFECT_TIMING.time} max={Math.max(6, Math.ceil(a.duration / 1000))} value={Math.round(a.duration / 100) / 10} unit="s"
              onPreview={(v) => show('duration', `${v}s`)} onCommit={(v) => set('duration', `${v}s`)}
            />
          </Row>
          <Row label="Delay">
            <Slider
              {...EFFECT_TIMING.delay} max={Math.max(5, Math.ceil(a.delay / 1000))} value={Math.round(a.delay / 100) / 10} unit="s"
              onPreview={(v) => show('delay', `${v}s`)} onCommit={(v) => set('delay', `${v}s`)}
            />
          </Row>
          <Row label="Repeat">
            <select className="select" aria-label="Repeat" value={String(repeat)} onChange={(e) => set('iterations', e.target.value === 'forever' ? 'infinite' : e.target.value)}>
              {[...new Set([...REPEATS, repeat])].map((r) => <option key={r} value={String(r)}>{repeatLabel(r)}</option>)}
            </select>
          </Row>
        </>
      )}
      <Row label="Easing">
        <select className="select" aria-label="Easing" value={ease ?? ''} onChange={(e) => { if (e.target.value) set('easing', EASES[e.target.value as EffectEase].css); }}>
          {!ease && <option value="">Its own: {a.easing.length > 18 ? `${a.easing.slice(0, 17)}…` : a.easing}</option>}
          {(Object.keys(EASES) as EffectEase[]).map((k) => <option key={k} value={k}>{EASES[k].label}</option>)}
        </select>
      </Row>
    </div>
  );
}

/** The sides, by the way the element moves as it comes in. */
const SIDES: [EffectFrom, string, string][] = [['bottom', '↑', 'From below'], ['top', '↓', 'From above'], ['left', '→', 'From the left'], ['right', '←', 'From the right']];
const REPEATS: (number | 'forever')[] = [1, 2, 3, 5, 'forever'];
const repeatLabel = (r: number | 'forever') => (r === 'forever' ? 'Forever' : r === 1 ? 'Once' : `${r} times`);

/** A preset's own settings, under its row: its side, number, start and timing, and its children. */
function PresetOptions({ el, motion, info, preview, setEffect }: { el: ElementInfo; motion: MotionState; info: EffectInfo; preview: DesignActions['preview']; setEffect: DesignActions['setEffect'] }) {
  /** The preset as it is, with these changed. */
  const change = (options: EffectOptions) => setEffect(motion.kind, motion.amount ?? 1, options);
  const repeat = motion.repeat ?? info.repeat ?? 'forever';
  return (
    <div className="fx-options">
      {info.sides && (
        <Row label="From">
          <div className="segmented four" role="group" aria-label="From">
            {SIDES.map(([side, arrow, label]) => (
              <button key={side} type="button" aria-pressed={motion.from === side} title={label} aria-label={label} onClick={() => change({ from: side })}>{arrow}</button>
            ))}
          </div>
        </Row>
      )}
      {info.amount && (
        <Row label={info.amount.label}>
          <Slider
            min={info.amount.min} max={info.amount.max} step={info.amount.step} value={motion.amount ?? info.amount.value} unit={info.amount.unit}
            onPreview={(v) => preview(effectVar(info.kind), String(v))} onCommit={(v) => setEffect(info.kind, v)}
          />
        </Row>
      )}
      {info.sort === 'appear' && (
        <Row label="Starts">
          <div className="segmented two" role="group" aria-label="Starts">
            <button type="button" aria-pressed={!motion.view} title="Plays as the page opens, after its delay" onClick={() => change({ view: false })}>Page opens</button>
            <button type="button" aria-pressed={motion.view} title="Plays as it is scrolled into view, following the scroll" onClick={() => change({ view: true })}>In view</button>
          </div>
        </Row>
      )}
      {!motion.view && (
        <>
          <Row label="Duration">
            <Slider
              {...EFFECT_TIMING.time} max={6} value={motion.time ?? info.time} unit="s"
              onPreview={(v) => preview(FX_VARS.time, String(v))} onCommit={(v) => change({ time: v })}
            />
          </Row>
          <Row label="Delay">
            <Slider
              {...EFFECT_TIMING.delay} max={5} value={motion.delay ?? 0} unit="s"
              onPreview={(v) => preview(FX_VARS.delay, String(v))} onCommit={(v) => change({ delay: v })}
            />
          </Row>
          <Row label="Repeat">
            <select className="select" aria-label="Repeat" value={String(repeat)} onChange={(e) => change({ repeat: e.target.value === 'forever' ? 'forever' : Number(e.target.value) })}>
              {[...new Set([...REPEATS, repeat])].map((r) => <option key={r} value={String(r)}>{repeatLabel(r)}</option>)}
            </select>
          </Row>
        </>
      )}
      <Row label="Easing">
        <select className="select" aria-label="Easing" value={motion.ease ?? info.ease} onChange={(e) => change({ ease: e.target.value as EffectEase })}>
          {(Object.keys(EASES) as EffectEase[]).map((k) => <option key={k} value={k}>{EASES[k].label}</option>)}
        </select>
      </Row>
      {(el.children.length > 1 || motion.stagger !== null) && (
        <Row label="Children">
          <label className="fx-check" title="Its children play it one after another, instead of the element itself">
            <input type="checkbox" checked={motion.stagger !== null} onChange={(e) => change({ stagger: e.target.checked ? EFFECT_TIMING.stagger.value : null })} /> One after another
          </label>
        </Row>
      )}
      {motion.stagger !== null && (
        <Row label="Gap">
          <Slider
            {...EFFECT_TIMING.stagger} max={1} value={motion.stagger} unit="s"
            onPreview={(v) => preview(FX_VARS.stagger, String(v))} onCommit={(v) => change({ stagger: v })}
          />
        </Row>
      )}
      {motion.view && <p className="muted small">It follows the scroll; already on the first screen, it is shown as it is.</p>}
    </div>
  );
}

/**
 * Presets to add, as slide tools offer them: one to appear with or one to draw the eye, from tiles
 * that play it on hover (one at a time: another takes its place); and a hover effect.
 */
function Presets({ el, motion, preview, setEffect }: { el: ElementInfo; motion: MotionState | null; preview: DesignActions['preview']; setEffect: DesignActions['setEffect'] }) {
  const { hover } = effectState(el.attrs);
  const pick = (e: EffectInfo) => setEffect(e.kind, motion?.kind === e.kind ? null : e.amount?.value ?? 1);
  const hovers = EFFECTS.filter((e) => e.group === 'hover');
  const hoverInfo = hover ? hovers.find((e) => e.kind === hover.kind)! : null;
  return (
    <div className="fx-presets">
      <span className="fx-title">{motion ? 'Change the preset' : 'Add a preset'}</span>
      {(['appear', 'emphasis'] as const).map((sort) => {
        const name = sort === 'appear' ? 'Appear' : 'Emphasis';
        return (
          <div key={sort} className="fx-group">
            <span className="d-label" title={sort === 'appear' ? 'Plays once as the element comes in' : 'Keeps going to draw the eye'}>{name}</span>
            <div className="fx-tiles" role="group" aria-label={name}>
              {EFFECTS.filter((e) => e.sort === sort).map((e) => (
                <button
                  key={e.kind} type="button" className={`fx-tile fx-${e.kind}`} aria-pressed={motion?.kind === e.kind}
                  title={motion?.kind === e.kind ? `${e.tip} · click again to remove` : e.tip} onClick={() => pick(e)}
                >
                  <span className="fx-mini" aria-hidden><i /></span>{e.label}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      <Row label="On hover">
        <select
          className="select" aria-label="On hover" value={hover?.kind ?? ''}
          onChange={(e) => {
            const next = hovers.find((c) => c.kind === e.target.value);
            if (next) setEffect(next.kind, next.amount!.value);
            else if (hover) setEffect(hover.kind, null);
          }}
        >
          <option value="">None</option>
          {hovers.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
        </select>
      </Row>
      {hover && hoverInfo?.amount && (
        <Row label={hoverInfo.amount.label}>
          <Slider
            min={hoverInfo.amount.min} max={hoverInfo.amount.max} step={hoverInfo.amount.step} value={hover.amount} unit={hoverInfo.amount.unit}
            onPreview={(v) => preview(effectVar(hoverInfo.kind), String(v))} onCommit={(v) => setEffect(hoverInfo.kind, v)}
          />
        </Row>
      )}
    </div>
  );
}

/** Replace, describe and size a picture. */
function ImageSection(p: Props) {
  const src = p.el.attrs.src ?? '';
  const embedded = /^data:/.test(src);
  const size = /\((\d+ KB)\)$/.exec(src)?.[1];
  return (
    <Section title="Image">
      <button type="button" className="wide primary" onClick={p.replaceImage}>Replace image…</button>
      <p className="muted small one-line" title={embedded ? undefined : src}>{embedded ? `Saved inside the document${size ? ` · ${size}` : ''}` : src ? `Linked: ${src}` : 'No picture yet'}</p>
      <label className="field-col">
        <span>Description <small className="muted">(read aloud by screen readers, used by AI)</small></span>
        <AttrText value={p.el.attrs.alt ?? ''} placeholder="What does the picture show?" onCommit={(v) => p.setAttr('alt', v)} />
      </label>
      {p.styles && (
        <div className="d-row">
          <span className="d-label">Width</span>
          <div className="d-control">
            <Slider
              min={16} max={Math.max(1200, Math.round(p.styles.width * 1.5))} step={1} value={Math.round(p.styles.width)} unit="px"
              onPreview={(v) => { p.preview('width', `${v}px`); p.preview('max-width', '100%'); p.preview('height', 'auto'); }}
              onCommit={(v) => p.commitMany({ width: `${v}px`, 'max-width': '100%', height: 'auto' })}
            />
          </div>
        </div>
      )}
      <div className="row-btns">
        <button type="button" className="ghost" onClick={() => p.commitMany({ width: '100%', height: 'auto' })}>Fill width</button>
        <button type="button" className="ghost" onClick={() => p.commitMany({ width: null, height: null })}>Natural size</button>
      </div>
      <p className="muted small">Drag the handles in the page to resize or rotate.</p>
    </Section>
  );
}

function LinkSection({ el, setAttr, setAttrs }: { el: ElementInfo; setAttr(n: string, v: string | null): void; setAttrs(a: Record<string, string | null>): void }) {
  const newTab = el.attrs.target === '_blank';
  return (
    <Section title="Link">
      <label className="field-col">
        <span>Goes to</span>
        <AttrText value={el.attrs.href ?? ''} placeholder="https://… or #section" onCommit={(v) => setAttr('href', normalizeHref(v))} />
      </label>
      <label className="check">
        <input type="checkbox" checked={newTab} onChange={(e) => setAttrs(e.target.checked ? { target: '_blank', rel: 'noopener' } : { target: null, rel: null })} />
        Open in a new tab
      </label>
    </Section>
  );
}

/** "example.com" → "https://example.com", "me@x.com" → "mailto:…"; others as typed. */
function normalizeHref(h: string): string {
  const v = h.trim();
  if (!v || /^(https?:|mailto:|tel:|#|\/|\.\.?\/|\?)/i.test(v)) return v;
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v)) return `mailto:${v}`;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/i.test(v)) return `https://${v}`;
  return v;
}

function AttrText({ value, placeholder, onCommit }: { value: string; placeholder?: string; onCommit(v: string): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      className="attr-input" value={text} placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur(); }}
      onBlur={() => { if (text !== value) onCommit(text); }}
    />
  );
}

/** One value of a data record: numbers stay numbers, true/false stays a switch. */
function FieldInput({ field, onCommit }: { field: RecordField; onCommit(v: string | number | boolean): void }) {
  const [text, setText] = useState(String(field.value));
  useEffect(() => setText(String(field.value)), [field.value, field.start]);
  const commit = () => {
    if (field.type === 'number') { const n = Number(text.replace(/,/g, '')); if (Number.isFinite(n) && n !== field.value) onCommit(n); else setText(String(field.value)); }
    else if (text !== field.value) onCommit(text);
  };
  return (
    <label className="field">
      <span>{field.key}</span>
      {field.type === 'boolean'
        ? <input type="checkbox" checked={field.value === true} onChange={(e) => onCommit(e.target.checked)} />
        : <input
            inputMode={field.type === 'number' ? 'decimal' : undefined} value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur(); }}
            onBlur={commit}
          />}
    </label>
  );
}

/** A number typed in: it takes effect on Enter or on leaving the field. */
/** Properties named once: a shorthand drops out where its longhands are listed. */
const propNames = (props: string[]) => props.filter((p) => !props.some((q) => q !== p && q.startsWith(`${p}-`))).join(', ');

/** Which screens a change reaches here, and what this element has of its own for them. */
function WidthSection({ info, onReset }: { info: ResponsiveInfo; onReset(): void }) {
  // Filling the space here, the page keeps its own values only for the screens not shown.
  const page = Object.keys(info.doc).filter((prop) => placeFor(info, prop).doc.length);
  const bound = info.fit ? null : info.bound;
  if (!info.bp || (bound === null && !page.length)) return null;
  const here = Object.entries(info.own).filter(([, rules]) => rules.some((r) => r.bound === bound)).map(([prop]) => prop);
  return (
    <Section title="Screen width">
      <p className="muted small width-scope">
        {!info.anchor ? 'The page styles this element by its id, so changes apply at every width.'
          : bound === null ? `Changes here apply at every width, except where the page sets its own for other screens: ${propNames(page)}.`
          : `Changes here apply at ${boundLabel(info.bp, bound)}. ${info.bp.dir === 'max' ? 'Wider' : 'Narrower'} screens keep theirs.`}
      </p>
      {bound !== null && here.length > 0 && (
        <div className="width-own">
          <span className="small">Set for these screens: {propNames(here)}</span>
          <button type="button" className="ghost" title="Take these back: these screens follow the others again" onClick={onReset}>Reset</button>
        </div>
      )}
    </Section>
  );
}

const PHONE = WIDTHS.find((w) => w.name === 'Phone')!.width;
const DESKTOP = WIDTHS.find((w) => w.name === 'Desktop')!.width;

/** A text size that scales with the screen between a phone and a desktop, as Utopia writes it. */
function FluidSize({ size, info, commit }: { size: number; info: ResponsiveInfo; commit(prop: string, value: string | null, exact?: boolean): void }) {
  const text = info.fluid['font-size']?.text ?? '';
  const ends = clampEnds(text);
  // Turned on, it keeps today's size at today's width, with a phone's size 70% of a desktop's.
  const t = Math.min(1, Math.max(0, (info.at - PHONE) / (DESKTOP - PHONE)));
  const large = Math.round(size / (0.7 + 0.3 * t));
  const write = (small: number, big: number) => commit('font-size', fluidSize(small, big, PHONE, DESKTOP), true);
  return (
    <div className="fluid">
      <button type="button" className="ghost" aria-pressed={!!text} title="Scale the size with the screen, from a phone to a desktop"
        onClick={() => (text ? commit('font-size', `${Math.round(size)}px`, true) : write(Math.round(large * 0.7), large))}>Fluid</button>
      {ends && (
        <div className="num-grid">
          <NumField label="Phone" title={`Size on a screen ${PHONE}px wide`} value={Math.round(ends[0])} onCommit={(v) => write(v, ends[1])} />
          <NumField label="Desktop" title={`Size on a screen ${DESKTOP}px wide`} value={Math.round(ends[1])} onCommit={(v) => write(ends[0], v)} />
        </div>
      )}
      {text && !ends && <span className="muted small">Scales with the screen: <code>{text}</code></span>}
    </div>
  );
}

function NumField({ label, title, value, onCommit }: { label: string; title: string; value: number; onCommit(v: number): void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => { const v = Number(text); if (text.trim() && Number.isFinite(v) && v !== value) onCommit(v); else setText(String(value)); };
  return (
    <label className="num-field" title={title}>
      <span>{label}</span>
      <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} onBlur={commit} />
    </label>
  );
}

/** A part of the panel that folds by its title; Alt+click folds or opens them all. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, toggle] = useFold(title);
  return (
    <section className={open ? 'd-section' : 'd-section folded'}>
      <h3>
        <button type="button" className="d-head" aria-expanded={open} title={open ? 'Fold (Alt+click: all)' : 'Open (Alt+click: all)'} onClick={(e) => toggle(e.altKey)}>
          {title}<Chevron open={open} />
        </button>
      </h3>
      {open && children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="d-row"><span className="d-label">{label}</span><div className="d-control">{children}</div></div>;
}

function Toggle({ label, on, onClick, children }: { label: string; on: boolean; onClick(): void; children: ReactNode }) {
  return <button type="button" className="toggle" aria-label={label} title={label} aria-pressed={on} onClick={onClick}>{children}</button>;
}

/** Drag to preview, release to save; or type an exact number. */
function Slider({ min, max, step, value, unit, onPreview, onCommit }: {
  min: number; max: number; step: number; value: number; unit?: string;
  onPreview(v: number): void; onCommit(v: number): void;
}) {
  const [draft, setDraft] = useState(value);
  const [text, setText] = useState(fmt(value));
  useEffect(() => { setDraft(value); setText(fmt(value)); }, [value]);
  const commit = (v: number) => { if (Number.isFinite(v) && v !== value) onCommit(v); };
  return (
    <div className="slider">
      <input
        type="range" min={min} max={max} step={step} value={Math.min(max, Math.max(min, draft))}
        onChange={(e) => { const v = Number(e.target.value); setDraft(v); setText(fmt(v)); onPreview(v); }}
        onPointerUp={() => commit(draft)}
        onKeyUp={() => commit(draft)}
      />
      <input
        className="num" inputMode="decimal" value={text} aria-label="Value"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { const v = Number(text); setDraft(v); commit(v); } }}
        onBlur={() => { const v = Number(text); if (v !== value) commit(v); }}
      />
      {unit && <span className="unit">{unit}</span>}
    </div>
  );
}

const fmt = (v: number) => String(Math.round(v * 1000) / 1000);

function Colors({ value, palette, allowNone, onPreview, onCommit }: {
  value: string; palette: string[]; allowNone?: boolean; onPreview(c: string): void; onCommit(c: string): void;
}) {
  // The document's own colors first, then the basics (always all of them).
  const swatches = [...new Set([...palette.slice(0, 10), ...BASICS])];
  const current = value.toUpperCase();
  return (
    <div className="colors">
      <div className="swatches">
        {allowNone && <button type="button" className="swatch none" title="None" aria-pressed={value === 'transparent'} onClick={() => onCommit('transparent')} />}
        {swatches.map((c) => (
          <button key={c} type="button" className="swatch" title={c} aria-label={c} aria-pressed={current === c} style={{ background: c }} onClick={() => onCommit(c)} />
        ))}
        <label className="swatch custom" title="Custom color">
          <input type="color" value={value.startsWith('#') ? value : '#000000'} onInput={(e) => onPreview(e.currentTarget.value)} onChange={(e) => onCommit(e.target.value.toUpperCase())} />
        </label>
      </div>
      <code className="hex">{value}</code>
    </div>
  );
}

function TextField({ el, onCommit }: { el: ElementInfo; onCommit(text: string): void }) {
  const [text, setText] = useState(el.text);
  useEffect(() => setText(el.text), [el.id, el.text]);
  return (
    <textarea
      className="text-field" rows={2} value={text} aria-label="Text"
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
      onBlur={() => { if (text !== el.text) onCommit(text); }}
    />
  );
}

function AlignIcon({ kind }: { kind: 'left' | 'center' | 'right' | 'justify' }) {
  const lines = { left: [14, 10, 14, 8], center: [14, 10, 14, 10], right: [14, 10, 14, 8], justify: [14, 14, 14, 14] }[kind];
  return (
    <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden>
      {lines.map((w, i) => {
        const x = kind === 'left' || kind === 'justify' ? 1 : kind === 'right' ? 15 - w : (16 - w) / 2;
        return <rect key={i} x={x} y={1 + i * 3.3} width={w} height={1.6} rx={0.8} fill="currentColor" />;
      })}
    </svg>
  );
}

/** "Space Grotesk" → '"Space Grotesk", sans-serif' (a fallback in case the font is missing). */
function fontStack(family: string): string {
  const generic = /^(serif|sans-serif|monospace|cursive|system-ui)$/.test(family);
  if (generic) return family;
  const fallback = /mono|code|consol/i.test(family) ? 'monospace' : /serif|georgia|times|batang|myeongjo/i.test(family) && !/sans/i.test(family) ? 'serif' : 'sans-serif';
  return `"${family.replace(/"/g, '')}", ${fallback}`;
}

function blockAlign(s: ComputedStyles): 'left' | 'center' | 'right' | null {
  if (s.marginLeft > 1 && Math.abs(s.marginLeft - s.marginRight) < 2) return 'center';
  if (s.marginLeft > 1 && s.marginRight < 1) return 'right';
  return s.marginLeft < 1 ? 'left' : null;
}

/** Which preset a computed shadow is closest to (by blur radius). */
function shadowLabel(shadow: string): string {
  const blur = Number(/(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px\s+(\d+(?:\.\d+)?)px/.exec(shadow)?.[3] ?? 0);
  return blur <= 6 ? 'Soft' : blur <= 24 ? 'Medium' : 'Strong';
}

function toggleWord(list: string, word: string): string {
  const words = new Set(list.split(/\s+/).filter((w) => w && w !== 'none'));
  if (words.has(word)) words.delete(word); else words.add(word);
  return words.size ? [...words].join(' ') : 'none';
}

function parseStyle(style: string): [string, string][] {
  return style.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
    const i = d.indexOf(':');
    return [d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim()] as [string, string];
  }).filter(([p]) => p);
}
