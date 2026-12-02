<p align="center">
  <img src=".github/assets/banner.svg" width="100%" alt="OmniHTML. HTML is the new Black. AI writes the page, you refine it in place, and every edit lands back in the source.">
</p>

<p align="center">
  <b>"HTML is the new Black."</b> The Universal Visual Canvas &amp; DOM Patch Engine for AI Agents.
</p>

<p align="center">
  Work on your agent's HTML together with it, in VS Code.<br>
  Point at the part you mean and say what you want. Fix things by hand, and the agent keeps your fixes.
</p>

<p align="center">
  <a href="#you-and-your-agent-on-the-same-page">You and your agent</a> ·
  <a href="#a-session">A session</a> ·
  <a href="#in-vs-code">In VS Code</a> ·
  <a href="#what-you-can-do">What you can do</a> ·
  <a href="#quick-start">Quick start</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.0%20preview-E44D26" alt="Version 0.1.0, preview">
  <img src="https://img.shields.io/badge/VS%20Code-zero%20dependencies-2F80ED" alt="VS Code extension with zero dependencies">
  <img src="https://img.shields.io/badge/works%20with-Claude%20Code-D97757" alt="Works with Claude Code">
  <img src="https://img.shields.io/badge/edits-byte--for--byte-16181D" alt="Edits are byte for byte">
</p>

<p align="center">
  <img src=".github/assets/vscode.svg" width="100%" alt="In VS Code, a card picked in the visual editor marks its lines in the code. A message to Claude Code goes out with the picked lines, the edits made by hand and a note attached, and the agent shortens the card's title in the code and on the page.">
</p>

## You and your agent, on the same page

Agents are good at writing whole pages as HTML: reports, slide decks, landing pages, dashboards.
The trouble starts with the small things after. "Make this card stand out" — which card? You fix a
typo yourself, and the agent's next pass writes over it. You end up describing the page in words to
something that could just look at it.

OmniHTML opens the agent's file as the page it is, in VS Code next to your Claude Code chat, and
keeps the two of you looking at the same thing.

- **You point, the agent knows.** Click an element and type "make this shorter". The agent gets that
  element with its lines, and the CSS behind it, as what your message is about. It does not get "the
  whole file is open", and it is told which rules other elements share, so it changes your card,
  not every card.
- **You fix, the agent keeps it.** Retype a heading, nudge a card, change a color right on the page.
  Before your next message, your edits are saved and the agent is told what you changed, before and
  after, so it builds on them instead of undoing them.
- **You leave a note, the agent picks it up.** Pin 💬 "too long" on one element and "use the brand
  orange" on another, then just say "go through my notes".
- **The diff stays honest.** Every edit is a small splice at the element's own bytes. Indentation,
  comments, and the agent's own CSS and scripts stay as they were, so `git diff` shows exactly what
  you did, and the agent's context isn't spent on noise.

## A session

1. Ask Claude Code for a page: *"Write a one-page Q3 report as `report.html`."*
2. Open it with OmniHTML. The page sits beside the chat, in your VS Code theme.
3. Fix what's quicker to fix yourself. Retype the title on the page, and drag the chart above the
   table.
4. Click the revenue card and tell the agent: *"Make this stand out more."*

With that message, Claude Code receives this, along with what it already sees:

```text
<omnihtml_user_edits file="…/report.html">
Since your last message, the user changed this file by hand in the OmniHTML
visual editor; the changes are saved in the file. Keep them unless asked to change them.
1. Edited text: <h1> #1, now at line 12
   before: <h1>Q3 Report</h1>
   after:  <h1>Q3 Results</h1>
2. Moved: <section> #2, now at line 40 …
</omnihtml_user_edits>

<omnihtml_pick file="…/report.html">
The user picked the <div> element below … It is what the message is about:
"this", "it", "the selected part" or "here" mean this element. …
Change this element only, unless the message asks for more. …

The picked element, the <div> element, lines 58 to 62 of …/report.html:
<div class="card kpi">
  <span class="label">Revenue</span> …

The CSS rules it is drawn with, in the same file:
line 21, .card, shared: it draws 6 elements of the page: …
</omnihtml_pick>
```

5. The agent changes that one card, keeps your title and your layout, and the page updates beside
   the chat as the file changes.

## In VS Code

> **Zero dependencies.** The extension is all you install: no Node.js, no npm, no Python, no script
> for the hook. Its server, its editor and the page engine are bundled into it and run on VS Code's
> own runtime, and Claude Code reaches it with a hook it sends itself.

- **Beside the code, or in its place.** Open the visual editor in a tab beside the HTML file, or
  in the file's own tab with **Reopen Editor With…** (which can also make it your default for
  `.html`). It wears your VS Code theme, light or dark.
- **Picking is selecting.** What you pick on the page is marked in the code, and putting the cursor
  in the code picks the element it is in. So even without Claude Code, any chat or tool that reads
  the editor's selection gets what you picked.
- **Attach to agent** is one switch in the top bar. It adds a single HTTP hook (`UserPromptSubmit`)
  to the folder's own `.claude/settings.local.json`. Before each message, Claude Code asks the
  extension, on `127.0.0.1` only and with a token, for your pick, your edits and your notes, and
  adds them to your message. Nothing is run on your machine for it, and the extension itself sends
  nothing anywhere else.

For now it works on folders on your own computer. Remote-SSH, WSL and Codespaces are next. More
details are in [vscode/README.md](vscode/README.md).

## What you can do

Everything below works in VS Code and in the browser studio alike. In VS Code, the code panel is
VS Code's own editor.

### Edit in place

<img src=".github/assets/edit.gif" width="100%" alt="A heading is clicked, then double-clicked and retyped on the page. The top bar says it is saved to the file, and the code panel shows the new text on its line.">

Click to select, and double-click to type. The bar over the selection handles bold, italic, links,
moving, duplicating and grouping. Every edit is one step you can undo, listed in History. Nothing is
written to your file until you save, unless you turn on **Auto-save to file**.

### Design without writing CSS

<img src=".github/assets/design.gif" width="100%" alt="A number card is selected. Its background is set from the page's own colors, its corners are rounded with a slider, a strong shadow is picked, and its padding grows, all live on the page.">

The Design panel works like a slide tool's, with sliders and swatches for text, fill, padding,
corners, border, shadow, size, alignment and layout. Swatches start with the colors the page
already uses. You see each change live on the page, and it is written as one style change.

### See the code behind every element

<img src=".github/assets/code.gif" width="100%" alt="Selecting a heading and then a card scrolls the code panel to their lines and marks them. CSS shows the rule that styles the card. A click on a line of code selects that element on the page.">

The code panel follows the selection. **HTML** shows the element's markup, and **CSS** shows the rules
from the page's style sheets that draw it, `@keyframes` included. It works the other way too: click a
line of code and that element is selected on the page.

### Every screen width

<img src=".github/assets/responsive.gif" width="100%" alt="The page is shown at a phone's width and reflows. The heading is made smaller there; the panel says the change applies at 600px and narrower. Back at full width the heading is as it was.">

You can preview the page at phone, tablet and desktop widths, or at any width you type. A change made
at a width the page has its own `@media` rules for applies only there, and the panel tells you so.
**Fluid** sizes text from a phone to a desktop with one `clamp()`.

### Motion

<img src=".github/assets/animation.gif" width="100%" alt="Animation preset tiles play their motion on hover. Slide is picked for a row of cards, set to play on the children one after another, and played again.">

Everything that moves on the selected element is listed in one place, whoever wrote it.

- You can change the duration, delay, repeat count and easing of the page's own animations, or turn
  them off, for one element. Your changes go in its `style` attribute, so the original rule and
  `@keyframes` stay as they are.
- There are ten presets: Fade, Slide, Zoom, Wipe and Focus to appear with, and Pulse, Float, Shake,
  Blink and Spin to draw the eye. You set each one's timing, the side it comes in from (for Slide and
  Wipe), and whether it plays as the page opens or as it scrolls into view. A preset can also play on
  an element's children one after another. Presets stay still for visitors who ask their system for
  less motion.
- Under the page you can play animations again, pause them, or slow them down.

### And more

- **Add** headings, text, images, buttons and dividers, plus ready-made tables, bar, line, donut and
  progress charts, number cards, timelines, Q&A and callouts.
- **Edit data**: charts and lists that the page's own scripts draw from a JSON block can be changed
  through that data, in a table editor.
- **Arrange**: drag to reorder, resize and rotate with handles, nudge with the arrow keys, group and
  ungroup, and move an element out of its box.
- **Layers**: a tree of the whole document, which you can fold and resize next to the code.
- **Copy style** from one element and paste it onto another.

## Quick start

**In VS Code (preview).** The extension is all you install: no Node.js, no npm, no script. It is on
its way to the VS Code Marketplace. Meanwhile, and for editors without it (Cursor, Windsurf,
VSCodium), download `omnihtml-<version>.vsix` from the
[latest release](https://github.com/kochangin-ai/OmniHTML/releases/latest) and install it with
**Extensions: Install from VSIX…** in the command palette.

Or build it from source (this takes Node.js, once):

```bash
git clone https://github.com/kochangin-ai/OmniHTML
cd OmniHTML
npm install
npm run build
npm run vscode   # opens a VS Code window with the extension loaded
```

Open an HTML file there and click the OmniHTML mark in the editor title. Then turn on **Attach to
agent** in the visual editor's top bar, and start a new Claude Code conversation.

**In your browser.** The studio is the same editor, outside VS Code. It needs Node.js 22.18 or later.

```bash
npm start -- path/to/page.html   # after the install and build above
```

The studio opens in your browser at `http://localhost:5317`. You can also open a file from inside it,
by browsing or by dropping one onto the window. It edits the same way, but has no agent link: copy
what you need into your chat yourself.

## How it works

<p align="center">
  <img src=".github/assets/how-it-works.svg" width="100%" alt="The HTML file is parsed into a source map with byte offsets. The page runs as itself in a sandboxed frame, where a small script marks each element. You click and edit; each edit is a typed operation, written back to the file as one splice at the element's own bytes, so everything else stays byte for byte.">
</p>

- **Byte-exact round trip.** The server parses the file with location info and keeps it as text. Each
  edit becomes a splice at the exact bytes of the element it touches, never a re-serialization of the
  document. A round-trip test suite checks that untouched bytes stay identical.
- **The page runs as itself.** It renders in a sandboxed iframe on a separate origin, with its own CSS
  and scripts. A small dependency-free script inside it reports selections, sizes and styles. Content
  that scripts draw is traced back to the data it comes from.
- **Edits are operations.** Setting text, a style or an attribute, inserting, moving, wrapping and the
  rest are typed operations with undo. The editor patches the live page in place instead of
  reloading.

| Folder | What it holds |
|---|---|
| `server/` | Node server: parsing, source splices, edit sessions, documents and drafts |
| `client/` | The studio (React and Vite) |
| `sdk/` | The script inside the page frame (no dependencies) |
| `shared/` | Types and logic shared by all three |
| `vscode/` | The VS Code extension and the Claude Code hook |
| `site/` | The landing page |
| `tests/` | Unit tests (Vitest) and end-to-end tests that drive Chrome |

## Development

```bash
npm run dev          # the studio with hot reload
npm test             # unit tests
npm run check        # types, unit tests, build, and the end-to-end suites your changes touch
npm run check:all    # every end-to-end suite
```

The GIFs in this README were recorded from the real studio by a script.
`node scripts/readme/record.ts` drives it, `node scripts/readme/stills.ts` takes the frames of the
VS Code Marketplace page's GIFs, and `python scripts/readme/gif.py` (which needs Pillow) turns the
frames into GIFs.

## Status

OmniHTML is a 0.1 preview, so expect rough edges, and tell us about them. Known limits:

- In VS Code it works on folders on your own computer; Remote-SSH, WSL and Codespaces come next.
- The agent link is made for Claude Code. Other agents get what you pick through the editor's
  selection, but not your edits or notes.
- Only a document's own `<style>` elements are searched for CSS rules, not separate `.css` files.
- Opening a page runs its scripts in the sandbox, so open pages you trust.
- In VS Code, unsaved typing in the code editor isn't seen by the visual editor until you save.
