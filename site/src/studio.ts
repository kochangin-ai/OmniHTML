// "Touch the DOM" demo: select an element, edit it, and watch patches stream out.
import { $, $$ } from './util.ts';

type Patch =
  | { op: 'set_style'; eid: string; property: string; from: string; to: string }
  | { op: 'replace_text'; eid: string; from: string; to: string };

export function initStudio(): void {
  const preview = document.querySelector<HTMLElement>('#studioPreview');
  const doc = document.querySelector<HTMLElement>('#studioDoc');
  if (!preview || !doc) return;
  const box = $('#selectBox'), label = $('#selectLabel');
  const tagOut = $('#inspTag'), eidOut = $('#inspEid');
  const textIn = $<HTMLInputElement>('#inspText'), sizeIn = $<HTMLInputElement>('#inspSize');
  const sizeOut = $('#inspSizeOut'), weightIn = $<HTMLSelectElement>('#inspWeight');
  const swatches = $$<HTMLButtonElement>('#inspColors button');
  const list = $('#patchList'), empty = $('#patchEmpty'), count = $('#patchCount');

  const elements = $$('[data-eid]', doc);
  const original = new Map(elements.map((el) => [el, { text: el.children.length ? null : el.textContent, style: el.getAttribute('style') }]));
  const patches: Patch[] = [];
  let selected: HTMLElement | null = null;
  let textFrom: string | null = null, sizeFrom: string | null = null;

  const eid = (el: HTMLElement) => el.dataset.eid ?? '';
  const toHex = (rgb: string) => {
    const m = rgb.match(/\d+(\.\d+)?/g);
    if (!m) return rgb;
    return `#${m.slice(0, 3).map((n) => Math.round(+n).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  };
  const isLeaf = (el: HTMLElement) => el.children.length === 0;

  elements.forEach((el) => {
    if (el !== doc) el.tabIndex = 0;
    el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); select(el); });
    el.addEventListener('keydown', (e) => {
      if (e.target !== el) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(el); }
    });
  });

  function place(): void {
    if (!selected) { box.hidden = true; return; }
    const r = selected.getBoundingClientRect(), p = preview!.getBoundingClientRect();
    box.hidden = false;
    Object.assign(box.style, { left: `${r.left - p.left - 3}px`, top: `${r.top - p.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
  }

  function select(el: HTMLElement): void {
    selected = el;
    const cs = getComputedStyle(el);
    label.textContent = `${el.tagName.toLowerCase()} · ${eid(el)}`;
    tagOut.textContent = `<${el.tagName.toLowerCase()}>`;
    eidOut.textContent = eid(el);
    const leaf = isLeaf(el);
    textIn.disabled = !leaf;
    textIn.value = leaf ? el.textContent ?? '' : '';
    textIn.placeholder = leaf ? '' : 'Container — select a text element';
    const fs = Math.round(parseFloat(cs.fontSize));
    sizeIn.disabled = false; sizeIn.value = String(fs); sizeOut.textContent = `${fs}px`;
    weightIn.disabled = false; weightIn.value = String(Math.round(+cs.fontWeight / 100) * 100);
    const color = toHex(cs.color);
    swatches.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.color === color)));
    place();
  }

  function emit(p: Patch): void {
    patches.unshift(p);
    render();
  }
  function render(): void {
    count.textContent = String(patches.length);
    empty.hidden = patches.length > 0;
    list.innerHTML = '';
    for (const p of patches.slice(0, 8)) {
      const li = document.createElement('li');
      const pre = document.createElement('pre');
      pre.textContent = JSON.stringify(p, null, 2);
      li.append(pre); list.append(li);
    }
  }

  swatches.forEach((b) => b.addEventListener('click', () => {
    if (!selected) return;
    const from = toHex(getComputedStyle(selected).color), to = b.dataset.color ?? '';
    if (from === to) return;
    selected.style.color = to;
    swatches.forEach((s) => s.setAttribute('aria-pressed', String(s === b)));
    emit({ op: 'set_style', eid: eid(selected), property: 'color', from, to });
    place();
  }));

  sizeIn.addEventListener('input', () => {
    if (!selected) return;
    if (sizeFrom === null) sizeFrom = getComputedStyle(selected).fontSize;
    selected.style.fontSize = `${sizeIn.value}px`;
    sizeOut.textContent = `${sizeIn.value}px`;
    place();
  });
  sizeIn.addEventListener('change', () => {
    if (!selected || sizeFrom === null) return;
    const to = `${sizeIn.value}px`;
    if (to !== sizeFrom) emit({ op: 'set_style', eid: eid(selected), property: 'font-size', from: sizeFrom, to });
    sizeFrom = null;
  });

  weightIn.addEventListener('change', () => {
    if (!selected) return;
    const from = getComputedStyle(selected).fontWeight, to = weightIn.value;
    if (from === to) return;
    selected.style.fontWeight = to;
    emit({ op: 'set_style', eid: eid(selected), property: 'font-weight', from, to });
    place();
  });

  textIn.addEventListener('focus', () => { textFrom = selected?.textContent ?? null; });
  textIn.addEventListener('input', () => {
    if (!selected || textIn.disabled) return;
    selected.textContent = textIn.value;
    place();
  });
  textIn.addEventListener('change', () => {
    if (!selected || textFrom === null || textIn.value === textFrom) return;
    emit({ op: 'replace_text', eid: eid(selected), from: textFrom, to: textIn.value });
    textFrom = textIn.value;
  });

  const copyBtn = $<HTMLButtonElement>('#patchCopy');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(patches.slice().reverse(), null, 2));
      copyBtn.textContent = 'Copied';
    } catch { copyBtn.textContent = 'Copy failed'; }
    setTimeout(() => { copyBtn.textContent = 'Copy JSON'; }, 1400);
  });
  $('#patchReset').addEventListener('click', () => {
    for (const [el, o] of original) {
      if (o.text !== null) el.textContent = o.text;
      if (o.style === null) el.removeAttribute('style'); else el.setAttribute('style', o.style);
    }
    patches.length = 0;
    render();
    select($('.doc-title', doc));
  });

  addEventListener('resize', place);
  new ResizeObserver(place).observe(doc);
  render();
  select($('.doc-title', doc));
}
