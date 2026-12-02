# Security

## Reporting a problem

Please report security problems privately, through **Report a vulnerability** on the repository's
Security tab, not in a public issue. You will get an answer within a week.

## What OmniHTML does on your machine

- **A local server, on loopback only.** The studio and the VS Code extension start a small HTTP
  server on `127.0.0.1` (and `::1`). It serves the editor and the page you opened. It is not
  reachable from other machines.
- **The page runs as itself, in a sandbox.** The page you open is shown in a sandboxed frame on a
  separate origin, with its own CSS and scripts running. Its folder is served under an address with
  a random key per document, so other websites cannot guess it. The editor's API takes changes only
  as JSON, which a page on another origin cannot send to it.
- **The Claude Code hook.** With **Attach to agent** on, the extension adds an HTTP hook to the
  folder's own `.claude/settings.local.json`. It answers only on `127.0.0.1`, only to requests that
  carry a random token kept in the extension's storage, and only with what you picked, edited and
  noted in that folder. The extension sends nothing anywhere else, and there is no telemetry.

## Limits you should know

- **Open pages you trust.** A page's scripts run while you edit it. Inside the sandbox they can
  still read other files in the page's own folder through the local server, and, like any web
  page, send what they read over the network. Do not open an untrusted HTML file from a folder that
  holds files you would not share.
- **Edits are written to the file.** Saved edits change the HTML file on disk. Keep your work under
  version control.
