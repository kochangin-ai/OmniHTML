import { describe, expect, it } from 'vitest';
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { ID_ATTR, INJECTED_ATTR, signatureHash, type SignatureNode } from '@omnihtml/shared';
import { EditSession, contentSignature, elementInfos, renderCopy } from '@omnihtml/server';
import { loadFixtures } from './fixtures.ts';

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];

const fixtures = loadFixtures();
const attr = (el: Element, name: string) => el.attrs.find((a) => a.name === name)?.value ?? null;

/** What the SDK computes from the live DOM, here from a parse of the render copy (no scripts run). */
function* domChildren(node: Node): Generator<SignatureNode> {
  if (!('childNodes' in node)) return;
  for (const c of node.childNodes) {
    if (c.nodeName === '#text') yield { kind: 'text', text: (c as DefaultTreeAdapterMap['textNode']).value };
    else if ('tagName' in c) {
      const id = attr(c, ID_ATTR);
      const injected = attr(c, INJECTED_ATTR) !== null;
      yield { kind: 'element', tag: c.tagName, id, injected, children: id || injected ? [] : domChildren(c) };
    }
  }
}

function withIds(root: Node): Element[] {
  const out: Element[] = [];
  const walk = (n: Node) => {
    if ('tagName' in n) {
      if (attr(n, ID_ATTR)) out.push(n);
      if (n.tagName === 'template') (n as DefaultTreeAdapterMap['template']).content.childNodes.forEach(walk);
    }
    if ('childNodes' in n) n.childNodes.forEach(walk);
  };
  walk(root);
  return out;
}

describe('render copy', () => {
  it.each(fixtures.map((f) => [f.name, f] as const))('%s', (_, f) => {
    const session = new EditSession(f.source);
    const html = renderCopy(session, { sdkSrc: '/__omni/sdk.js' });

    // Removing what was injected gives back the original, byte for byte.
    const stripped = html
      .replace(new RegExp(` ${ID_ATTR}="h[0-9a-z]+"`, 'g'), '')
      .replace(new RegExp(`<script[^>]*\\b${INJECTED_ATTR}\\b[^>]*>[\\s\\S]*?</script>`, 'g'), '');
    expect(stripped).toBe(f.source);

    // Every positioned element carries its id, in the same order.
    const tagged = withIds(parse(html));
    const ids = new Set(tagged.map((e) => attr(e, ID_ATTR)));
    // (Adoption-agency clones share one start tag, so only the first of them is addressable.)
    session.elements.forEach((el, i) => {
      if (session.elements.findIndex((e) => e.start === el.start) === i) expect(ids.has(session.idAt(i))).toBe(true);
    });

    // Without scripts running, the render copy has the same content signatures as the source.
    const mismatched = tagged
      .filter((el) => signatureHash(domChildren(el)) !== contentSignature(session, session.elements.findIndex((_, i) => session.idAt(i) === attr(el, ID_ATTR))))
      .filter((el) => !session.element(attr(el, ID_ATTR)!).displaced)
      .map((el) => `${el.tagName}#${attr(el, ID_ATTR)}`);
    expect(mismatched).toEqual([]);
  });

  it('describes elements for the UI', () => {
    const session = new EditSession('<h1>Title</h1><ul><li>a<li>b</ul><p>after <b>x</b></p>');
    const infos = elementInfos(session);
    const li = infos.filter((e) => e.tag === 'li');
    expect(li.map((e) => [e.nth, e.heading, e.text])).toEqual([[1, 'Title', 'a'], [2, 'Title', 'b']]);
    const p = infos.find((e) => e.tag === 'p')!;
    expect(p.can).toEqual({ text: false, inline: true, structure: true, style: true, data: false });
    expect(infos.find((e) => e.tag === 'h1')!.heading).toBe('');
  });
});
