// What Claude Code is told, with each message, of what the user did in the visual editor. Its chat
// attaches the code editor's main selection only, or, with none, that the file is open (which an
// agent can take for a request about the whole file); a UserPromptSubmit hook asks the extension
// before each message, and the extension answers with the picked elements, the CSS rules they are
// drawn with (each with its lines), and what was changed by hand (human-edits.ts).

/** Lines of the file's code, and the code. */
export interface PickedPiece { startLine: number; endLine: number; text: string }

/** What was picked last in one visual editor. */
export interface PickedCode {
  /** New with every pick: each conversation is told of a pick once. */
  key: string;
  file: string;
  /**
   * The picked elements, the main one first: what the message is about. Told even when the code
   * editor shows only their CSS.
   */
  elements: (PickedPiece & { tag: string })[];
  /** The CSS rules the main one is drawn with, when the code editor shows them. */
  rules: (PickedPiece & { rule: string; reach?: number })[];
}

/** What the hook asks a running extension: from which conversation, working in which folder. */
export interface TurnRequest { session_id?: string; cwd?: string }

/** Where Claude Code's HTTP hook posts on 127.0.0.1. */
export const HOOK_PATH = '/omnihtml/user-prompt';

/** The answer Claude Code reads from a UserPromptSubmit hook: this is added to what the agent is told. */
export interface HookAnswer { hookSpecificOutput: { hookEventName: 'UserPromptSubmit'; additionalContext: string } }
export const hookAnswer = (context: string): HookAnswer => ({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context } });

/**
 * The port a window listens on for the hook, the same for a folder each time (the hook's address
 * stays as it was set): one of 41000 to 48999, from the folder's path.
 */
export function preferredPort(folder: string): number {
  let h = 2166136261;
  for (const c of folder.replace(/\\/g, '/').toLowerCase()) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return 41000 + (h % 8000);
}

/** Longer pieces are cut: the lines tell where the rest is. */
const MAX_PIECE = 4000;
const MAX_PIECES = 8;

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
/** The file is in the folder (Claude Code's working folder), at any depth. */
export const inside = (file: string, dir: string) => norm(file).startsWith(`${norm(dir)}/`);

const cut = (text: string) => (text.length > MAX_PIECE ? `${text.slice(0, MAX_PIECE)}\n… (${(text.length - MAX_PIECE).toLocaleString('en')} more characters)` : text);
const lines = (p: PickedPiece) => (p.startLine === p.endLine ? `line ${p.startLine}` : `lines ${p.startLine} to ${p.endLine}`);

/**
 * The pick, said to come before what the chat attached by itself from the same file. Told less
 * plainly, an agent took the open file for a request about all of it, and changed the rule every
 * card shared when one card was picked.
 */
export function pickedContext(picked: PickedCode): string {
  const { elements, rules } = picked;
  const name = (e: PickedCode['elements'][number]) => `the <${e.tag}> element`;
  const one = elements.length === 1;
  const out = [
    `<omnihtml_pick file="${picked.file}">`,
    `The user picked ${one ? `${name(elements[0]!)} below` : `${elements.length} elements below`} in the OmniHTML visual editor, where the page is shown beside its code, before sending this message. `
      + `It is what the message is about: "this", "it", "the selected part" or "here" mean ${one ? 'this element' : 'these elements'}. `
      // A selection made in this file's code since would have cleared the pick: what the chat attached is older.
      + `The pick comes before what the chat attached by itself from ${picked.file}: an <ide_opened_file> only says the file is open, not that the message is about all of it, and an <ide_selection> there was made before the pick.`,
    `Change ${one ? 'this element' : 'these elements'} only, unless the message asks for more. `
      + 'A CSS rule below that draws other elements too is shared: to change the picked element alone, give it a style or a class of its own, and change the shared rule only when the message means all of them.',
    '',
  ];
  elements.slice(0, MAX_PIECES).forEach((e, i) => {
    out.push(`${one ? 'The picked element' : i === 0 ? 'The main picked element' : 'Also picked'}, ${name(e)}, ${lines(e)} of ${picked.file}:`, cut(e.text), '');
  });
  if (elements.length > MAX_PIECES) out.push(`… and ${elements.length - MAX_PIECES} more elements.`, '');
  if (rules.length) {
    out.push(`The CSS rules ${one ? 'it is' : 'the main one is'} drawn with, in the same file:`);
    for (const r of rules.slice(0, MAX_PIECES)) {
      const reach = !r.reach ? '' : r.reach > 1 ? `, shared: it draws ${r.reach} elements of the page` : ', drawing this element only';
      out.push(`${lines(r)}, ${r.rule}${reach}:`, cut(r.text), '');
    }
    if (rules.length > MAX_PIECES) out.push(`… and ${rules.length - MAX_PIECES} more rules.`, '');
  }
  while (out.at(-1) === '') out.pop();
  out.push('</omnihtml_pick>');
  return out.join('\n');
}
