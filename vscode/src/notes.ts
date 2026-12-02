// Notes the user leaves on parts of the page for the agent: "make this shorter" on a heading, "turn
// this into a table" on a paragraph. They are kept beside the file in the extension's storage, not in
// the file, and each finds its element again by how the element looked when the note was left: ids
// last one editing session only. The next message to the agent takes the waiting ones along.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ElementId, ElementInfo, NoteView } from '@omnihtml/shared';

/** How an element looked when a note was left on it. */
export interface Anchor { tag: string; line: number; htmlId?: string; cls?: string; text: string; html: string }

export interface Note {
  note: string;
  text: string;
  state: NoteView['state'];
  at: number;
  anchor: Anchor;
  /** The element's code when the agent was told: once it differs, the note is done. */
  sentCode?: string;
}

/** A document as it is now: its elements and each one's code. */
export interface DocNow { infos: readonly ElementInfo[]; codeOf(id: ElementId): string }

/** This much of an element's code tells it apart. */
const CODE_KEY = 200;
const TEXT_KEY = 120;
/** An element's code shown with its note, at most. */
const MAX_CODE = 600;

export const anchorOf = (info: ElementInfo, code: string): Anchor =>
  ({ tag: info.tag, line: info.line, htmlId: info.attrs.id, cls: info.attrs.class, text: info.text.slice(0, TEXT_KEY), html: code.slice(0, CODE_KEY) });

/**
 * The element a note is on now, by how alike it is to how it was: its id attribute counts most, then
 * its code, its text, its class; of equals, the nearest line. Too unlike, and it is not found.
 */
export function findAnchor(a: Anchor, now: DocNow): ElementId | null {
  let best: { id: ElementId; score: number; dist: number } | null = null;
  for (const info of now.infos) {
    if (info.tag !== a.tag) continue;
    let score = 0;
    if (a.htmlId && info.attrs.id === a.htmlId) score += 6;
    if (now.codeOf(info.id).slice(0, CODE_KEY) === a.html) score += 4;
    if (a.text && info.text.slice(0, TEXT_KEY) === a.text) score += 3;
    if (a.cls && info.attrs.class === a.cls) score += 1;
    if (score < 3) continue;
    const dist = Math.abs(info.line - a.line);
    if (!best || score > best.score || (score === best.score && dist < best.dist)) best = { id: info.id, score, dist };
  }
  return best?.id ?? null;
}

/** Where a document's notes are kept: by its path, apart from the file. */
export const notesFile = (storage: string, path: string) => join(storage, 'notes', `${createHash('sha1').update(path.toLowerCase()).digest('hex').slice(0, 16)}.json`);

export function loadNotes(file: string): Note[] {
  try { return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Note[]) : []; } catch { return []; }
}

export function saveNotes(file: string, notes: Note[]): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(notes));
}

const cut = (code: string) => (code.length > MAX_CODE ? `${code.slice(0, MAX_CODE)}…` : code);

/** What the agent is told of the notes going with a message; null when none are. */
export function notesContext(file: string, going: { note: Note; info: ElementInfo | null; code: string | null }[]): string | null {
  if (!going.length) return null;
  const items = going.map(({ note, info, code }, i) => {
    const said = `${i + 1}. "${note.text}"`;
    if (!info || code === null) return `${said} on an element no longer found (it was a <${note.anchor.tag}> at line ${note.anchor.line})`;
    const name = `<${info.tag}${info.attrs.id ? ` id="${info.attrs.id}"` : info.attrs.class ? ` class="${info.attrs.class.split(/\s+/)[0]}"` : ''}>`;
    return `${said} on ${name}, line ${info.line}:\n   ${cut(code).replace(/\n/g, '\n   ')}`;
  });
  return [
    `<omnihtml_notes file="${file}">`,
    'The user left these notes on parts of this page in the OmniHTML visual editor, each asking for something about that part. They go with this message.',
    ...items,
    '</omnihtml_notes>',
  ].join('\n');
}
