import { describe, expect, it } from 'vitest';
import { hookAnswer, inside, pickedContext, preferredPort, type PickedCode } from '../vscode/src/hook-context.ts';

const picked: PickedCode = {
  key: 'k1', file: 'C:\\work\\site\\page.html',
  elements: [{ startLine: 40, endLine: 40, tag: 'div', text: '<div class="card">Hi</div>' }],
  rules: [
    { startLine: 21, endLine: 24, rule: '.card', reach: 10, text: '.card {\n  padding: 8px;\n}' },
    { startLine: 30, endLine: 30, rule: '#hi', reach: 1, text: '#hi { color: red }' },
  ],
};

describe("Claude Code's hook: what a message is told of the picked code", () => {
  it('the picked element first, then its CSS rules, each with its lines', () => {
    const text = pickedContext(picked);
    expect(text.startsWith('<omnihtml_pick file="C:\\work\\site\\page.html">\n') && text.endsWith('\n</omnihtml_pick>')).toBe(true);
    expect(text).toContain('The picked element, the <div> element, line 40 of C:\\work\\site\\page.html:\n<div class="card">Hi</div>\n');
    expect(text).toContain('lines 21 to 24, .card, shared: it draws 10 elements of the page:\n.card {\n  padding: 8px;\n}\n');
    expect(text).toContain('line 30, #hi, drawing this element only:\n#hi { color: red }\n');
    expect(text.indexOf('line 40')).toBeLessThan(text.indexOf('lines 21'));
  });

  it('says the message is about the pick, which comes before the file the chat attached by itself', () => {
    const text = pickedContext(picked);
    expect(text).toContain('"this", "it", "the selected part" or "here" mean this element');
    expect(text).toContain('The pick comes before what the chat attached by itself from C:\\work\\site\\page.html: an <ide_opened_file> only says the file is open');
    expect(text).toContain('Change this element only, unless the message asks for more.');
    expect(text).not.toContain('may or may not be related');
  });

  it('with only the element, no rules; with several, the main one first', () => {
    const text = pickedContext({ ...picked, rules: [], elements: [...picked.elements, { startLine: 50, endLine: 52, tag: 'p', text: '<p>\n  Two\n</p>' }] });
    expect(text).toContain('The user picked 2 elements below');
    expect(text).toContain('The main picked element, the <div> element, line 40');
    expect(text).toContain('Also picked, the <p> element, lines 50 to 52');
    expect(text).not.toContain('CSS rules');
  });

  it('cuts a long piece short; its lines tell where the rest is', () => {
    expect(pickedContext({ ...picked, elements: [{ ...picked.elements[0]!, text: 'x'.repeat(5000) }] })).toContain('… (1,000 more characters)');
  });

  it('knows a file in the folder Claude Code works in, however the path is written', () => {
    expect(inside('C:\\work\\site\\page.html', 'c:/WORK/site/')).toBe(true);
    expect(inside('C:\\work\\site\\page.html', 'C:\\work\\other')).toBe(false);
    expect(inside('C:\\work\\site-2\\page.html', 'C:\\work\\site')).toBe(false);
  });

  it("answers in the form Claude Code reads from a UserPromptSubmit hook", () => {
    expect(hookAnswer('ANSWER')).toEqual({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'ANSWER' } });
  });

  it('listens for it on the same port for a folder each time, however its path is written', () => {
    const port = preferredPort('C:\\work\\site');
    expect(port).toBeGreaterThanOrEqual(41000);
    expect(port).toBeLessThan(49000);
    expect(preferredPort('c:/WORK/site')).toBe(port);
    expect(preferredPort('C:\\work\\other')).not.toBe(port);
  });
});
