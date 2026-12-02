# OmniHTML: work on your agent's HTML, together with it

**"HTML is the new Black."** The Universal Visual Canvas & DOM Patch Engine for AI Agents.

Your agent writes the page. You open it here, beside the chat, as the page it is. Point at the
part you mean and say what you want; fix the small things yourself; leave notes. The agent gets
exactly what you pointed at, keeps what you fixed, and picks up your notes.

![In VS Code, a card picked in the visual editor marks its lines in the code. A message to Claude Code goes out with the picked lines, the edits made by hand and a note attached, and the agent shortens the card's title.](https://raw.githubusercontent.com/kochangin-ai/OmniHTML/main/.github/assets/agent.gif)

> **Zero dependencies.** This extension is all you install: no Node.js, no npm, no Python, no
> script. Its server, its editor and the page engine run inside it, on VS Code's own runtime.

## Working with your agent

- **You point, the agent knows.** Click an element and type "make this shorter" in Claude Code.
  The agent gets that element with its lines, and the CSS rules behind it, as what your message is
  about, not "the whole file is open". Each rule says how many elements of the page it draws, so
  the agent changes your card, not every card.
- **You fix, the agent keeps it.** Retype a heading, drag a section, change a color on the page.
  Before your next message your edits are saved into the file, and the agent is told what you
  changed, before and after, so it builds on your fixes instead of writing over them.
- **You leave a note, the agent picks it up.** 💬 on any element leaves a note ("too long",
  "use the brand orange"). Notes show as numbered pins and go with your next message, once each,
  with the element's code. Then just say "go through my notes".
- **The diff stays honest.** Each edit is a small splice at the element's own bytes. The agent's
  indentation, comments, CSS and scripts stay as they were, so `git diff` shows exactly what you did.

## Getting started

1. Open an HTML file and click the OmniHTML mark in the editor title. The visual editor opens beside
   the code.
2. Turn on **Attach to agent** in its top bar, then start a new Claude Code conversation.
3. Click something on the page and tell Claude Code what to do with it.

You can also open an HTML file in the visual editor in its own tab: **Reopen Editor With… →
OmniHTML Visual Editor**, or **Open With…** in the explorer. From the same list it can become your
default editor for `.html`. **Show Code** in its title bar brings the code up beside it. Or run
**OmniHTML: Show in Panel** to keep it in the bottom panel, under the code.

## At home in VS Code

![The visual editor in VS Code's Dark Modern theme, with a card picked and the design panel open, then the same view in Light Modern.](https://raw.githubusercontent.com/kochangin-ai/OmniHTML/main/.github/assets/theme.gif)

- **Your theme.** The editor wears your VS Code color theme, light, dark or high contrast, and
  changes with it. The page you edit keeps its own colors.
- **Always in the file.** Edits are written to the file a moment after you make them, so the code
  editor, Git and the agent always see the file as it is. History in the editor undoes them step
  by step.

### Picking is selecting

![Selecting a heading and then a card scrolls the code to their lines and marks them. CSS shows the rule that styles the card. A click on a line of code selects that element on the page.](https://raw.githubusercontent.com/kochangin-ai/OmniHTML/main/.github/assets/code.gif)

What you pick on the page is marked in the code, and putting the cursor in the code picks the
element it is in. **HTML** and **CSS** in the top bar choose what of it the code shows: its markup,
every CSS rule it is drawn with (its `@keyframes` too), or both.

## Edit it like a slide

### Type on the page

![A heading is clicked, then double-clicked and retyped on the page, and the change is saved to the file.](https://raw.githubusercontent.com/kochangin-ai/OmniHTML/main/.github/assets/edit.gif)

Click to select, double-click to type. The bar over the selection does bold, italic, links,
moving, duplicating and grouping.

### Design without writing CSS

![A number card is selected; its background, corners, shadow and padding change live from the design panel.](https://raw.githubusercontent.com/kochangin-ai/OmniHTML/main/.github/assets/design.gif)

Sliders and swatches for text, fill, padding, corners, border, shadow, size and layout, starting
from the colors the page already uses.

### Every screen width

![The page is shown at a phone's width and reflows. The heading is made smaller there; the panel says the change applies at 600px and narrower. Back at full width the heading is as it was.](https://raw.githubusercontent.com/kochangin-ai/OmniHTML/main/.github/assets/responsive.gif)

Preview at phone, tablet and desktop widths, or any width you type. A change at a width the page
has its own `@media` rules for applies only there, and **Fluid** sizes text from a phone to a
desktop with one `clamp()`.

### Motion

![Animation preset tiles play their motion on hover. Slide is picked for a row of cards, set to play on the children one after another, and played again.](https://raw.githubusercontent.com/kochangin-ai/OmniHTML/main/.github/assets/animation.gif)

Change the page's own animations for one element, or add presets like Fade, Slide and Pulse,
played as the page opens or as it scrolls into view, or on its children one after another.

### And more

Add headings, images, buttons, tables, charts, number cards and timelines; drag, resize, rotate,
group; copy a style from one element onto another.

Using Cursor, Windsurf or VSCodium? Each release's `.vsix` is on
[GitHub Releases](https://github.com/kochangin-ai/OmniHTML/releases): install it with **Extensions:
Install from VSIX…**.

## How it talks to Claude Code

**Attach to agent** adds one HTTP hook (`UserPromptSubmit`) to the folder's own
`.claude/settings.local.json`, which is not shared. Before each message, Claude Code itself asks
the extension, on `127.0.0.1` only and with a token kept in the extension's storage, for your pick,
your edits and your notes, and adds them to the message. Nothing is run on your machine for it, and
the extension sends nothing anywhere else. Turn it off and the hook is taken out again.

Without it, what you pick is selected in the code instead, so any chat that reads the editor's
selection gets it.

## Preview: known limits

This is a 0.1 preview, so expect rough edges, and please tell us about them on
[GitHub](https://github.com/kochangin-ai/OmniHTML/issues).

- It works on folders on your own computer. Remote-SSH, WSL and Codespaces come next.
- The agent link is made for Claude Code. Other agents get what you pick through the editor's
  selection, but not your edits or notes.
- Unsaved typing in the code editor isn't seen by the visual editor until you save.
- Opening a page runs its scripts (in a sandbox), so open pages you trust.
- Only a page's own `<style>` elements are searched for CSS rules, not separate `.css` files.
