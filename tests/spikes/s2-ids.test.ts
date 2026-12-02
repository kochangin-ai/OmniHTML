// Spike S2 (D2): 50 mixed edits in a row with ephemeral ids. After every edit the
// re-parsed source must match a DOM-level shadow model, and every id must still
// point at the same logical element.
import { describe, expect, it } from 'vitest';
import { parse, serialize, type DefaultTreeAdapterMap } from 'parse5';
import type { EditOp } from '@omnihtml/shared';
import { EditError, EditSession } from '@omnihtml/server';
import { loadFixtures, rng } from '../fixtures.ts';

type Node = DefaultTreeAdapterMap['node'];
type ParentNode = DefaultTreeAdapterMap['parentNode'];
type Element = DefaultTreeAdapterMap['element'];

const STEPS = 50;
const TEXTS = ['수정됨', 'edited & <escaped>', '“따옴표” 👍', '  spaced  ', ''];

/** Located elements in the same pre-order as indexSource. */
function located(root: ParentNode): Element[] {
  const out: Element[] = [];
  const walk = (n: Node) => {
    if ('tagName' in n) {
      if (n.sourceCodeLocation?.startTag) out.push(n);
      if (n.tagName === 'template') (n as DefaultTreeAdapterMap['template']).content.childNodes.forEach(walk);
    }
    if ('childNodes' in n) n.childNodes.forEach(walk);
  };
  walk(root as Node);
  return out;
}

function clone(n: Node): Node {
  if (!('tagName' in n)) return { ...n } as Node;
  const c = { ...n, attrs: n.attrs.map((a) => ({ ...a })), childNodes: [] as Node[] } as Element;
  for (const child of n.childNodes) {
    const cc = clone(child);
    (cc as Element).parentNode = c;
    c.childNodes.push(cc as DefaultTreeAdapterMap['childNode']);
  }
  return c;
}

function detach(n: Element): void {
  const p = n.parentNode!;
  p.childNodes.splice(p.childNodes.indexOf(n), 1);
}

function insert(n: Element, ref: Element, after: boolean): void {
  const p = ref.parentNode!;
  n.parentNode = p;
  p.childNodes.splice(p.childNodes.indexOf(ref) + (after ? 1 : 0), 0, n);
}

/** Compare structure and text, ignoring whitespace layout. */
const normalize = (root: ParentNode) => serialize(root as DefaultTreeAdapterMap['document']).replace(/\s+/g, ' ').replace(/ ?([<>]) ?/g, '$1');

function inTemplate(el: Element): boolean {
  for (let p: ParentNode | null = el.parentNode; p; p = 'parentNode' in p ? (p.parentNode as ParentNode | null) : null) {
    if ('tagName' in p && p.tagName === 'template') return true;
    if (p.nodeName === '#document-fragment') return true;
  }
  return false;
}

describe('S2: ephemeral ids across 50 mixed edits', () => {
  const fixtures = loadFixtures().filter((f) => !f.name.includes('big-table'));
  it.each(fixtures.map((f, i) => [f.name, f, i] as const))('%s', (_, f, seed) => {
    const random = rng(1000 + seed);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
    const session = new EditSession(f.source);

    const shadowDoc = parse(f.source, { sourceCodeLocationInfo: true });
    const shadow = new Map<string, Element>();
    located(shadowDoc).forEach((n, i) => shadow.set(session.idAt(i), n));

    const counts: Record<string, number> = { replace_text: 0, set_attr: 0, remove: 0, duplicate: 0, move: 0, rejected: 0 };
    let steps = 0;
    for (let attempt = 0; steps < STEPS && attempt < 2000; attempt++) {
      const index = Math.floor(random() * session.elements.length);
      const el = session.elements[index]!;
      const id = session.idAt(index);
      const node = shadow.get(id)!;
      if (inTemplate(node) || el.tagName === 'template') continue;

      const r = random();
      let op: EditOp;
      if (r < 0.3) op = { kind: 'replace_text', id, text: pick(TEXTS) };
      else if (r < 0.45) op = { kind: 'set_attr', id, name: pick(['data-s2', 'title', 'class']), value: random() < 0.25 ? null : `v${steps}` };
      else if (r < 0.6) op = { kind: 'remove', id };
      else if (r < 0.8) op = { kind: 'duplicate', id };
      else {
        const siblings = session.elements.flatMap((e, i) => (i !== index && e.parent === el.parent ? [i] : []));
        if (siblings.length === 0) continue;
        op = { kind: 'move', id, target: session.idAt(pick(siblings)), position: random() < 0.5 ? 'before' : 'after' };
      }

      const before = session.source;
      try {
        session.apply(op);
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        expect(session.source).toBe(before);
        counts.rejected!++;
        continue;
      }
      counts[op.kind]!++;
      steps++;

      // Mirror the op on the shadow DOM.
      switch (op.kind) {
        case 'replace_text':
          node.childNodes = op.text ? [{ nodeName: '#text', value: op.text, parentNode: node } as DefaultTreeAdapterMap['textNode']] : [];
          break;
        case 'set_attr': {
          const a = node.attrs.find((x) => x.name === op.name);
          if (op.value === null) node.attrs = node.attrs.filter((x) => x !== a);
          else if (a) a.value = op.value;
          else node.attrs.push({ name: op.name, value: op.value });
          break;
        }
        case 'remove':
          detach(node);
          break;
        case 'duplicate': {
          const copy = clone(node) as Element;
          insert(copy, node, true);
          const fresh = located({ nodeName: '#document-fragment', childNodes: [copy] } as unknown as ParentNode);
          const start = session.element(id).index + session.element(id).size;
          fresh.forEach((n, k) => shadow.set(session.idAt(start + k), n));
          break;
        }
        case 'move':
          detach(node);
          insert(node, shadow.get(op.target)!, op.position === 'after');
          break;
      }

      const reparsed = parse(session.source);
      expect(normalize(reparsed), `step ${steps} ${JSON.stringify(op)} on <${el.tagName}>`).toBe(normalize(shadowDoc));

      // Every live id points at the shadow node at the same pre-order position.
      const order = located(shadowDoc);
      expect(order.length).toBe(session.elements.length);
      order.forEach((n, i) => {
        expect(shadow.get(session.idAt(i))).toBe(n);
        expect(session.elements[i]!.tagName).toBe(n.tagName);
      });
    }
    expect(steps).toBe(STEPS);
    console.log(`S2 ${f.name}:`, JSON.stringify(counts));
  });
});
