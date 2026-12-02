// Which e2e suites a change needs. Every suite goes through App.tsx, the SDK and the server, so a
// change to those has no owner here: it takes the quick CORE and leaves the rest to the nightly run.

export const SUITES = ['smoke', 'app', 'edit', 'live', 'media', 'power', 'shape', 'nesting', 'quick', 'width', 'sweep', 'samples', 'code', 'responsive', 'embed'];

const CORE = ['smoke', 'edit'];
const PRODUCT = /^(client|sdk|server|shared)\//;
const EVERYTHING = /^(package-lock\.json$|\.github\/workflows\/|tests\/e2e\/(cdp|changed|suites)\.ts$)/;

const OWNERS: [RegExp, string[]][] = [
  [/^fixtures\//, ['smoke', 'app']],
  [/^client\/src\/(FileBrowser|OpenBar)\./, ['app']],
  [/^client\/src\/(HistoryPanel|Inspector)\./, ['edit']],
  [/^client\/src\/DesignPanel\./, ['edit', 'samples', 'responsive']],
  [/^client\/src\/DataEditor\./, ['edit', 'live', 'samples']],
  [/^client\/src\/TraceChooser\.|^server\/src\/trace\./, ['live', 'responsive']],
  [/^shared\/src\/responsive\./, ['shape', 'width', 'responsive']],
  [/^client\/src\/AddMenu\./, ['media', 'samples']],
  [/^client\/src\/(ImageChoice|image)\./, ['media']],
  [/^client\/src\/Samples\.|^server\/src\/samples\./, ['samples']],
  [/^client\/src\/(TableTools|table)\./, ['power']],
  [/^server\/src\/rich\./, ['edit', 'power']],
  [/^client\/src\/(Handles|Arrange)\./, ['shape']],
  [/^client\/src\/(LayerTree|structure)\./, ['nesting']],
  [/^client\/src\/ElementBar\./, ['nesting', 'quick']],
  [/^client\/src\/ContextMenu\./, ['quick', 'width']],
  [/^client\/src\/WidthBar\./, ['width', 'responsive']],
  [/^client\/src\/CodeView\./, ['code']],
  [/^client\/src\/embed\./, ['embed']],
  [/^client\/src\/CodeTarget\./, ['code', 'embed']],
  [/^client\/src\/(Chevron|fold)\./, ['edit', 'code']],
  [/^client\/src\/NotesPanel\./, ['embed']],
  [/^client\/src\/AnimBar\./, ['samples']],
  // The extension's webview page, which the embed suite serves.
  [/^vscode\/src\/webview\./, ['embed']],
];

export function suitesFor(files: string[]): string[] {
  const picked = new Set<string>();
  for (const file of files) {
    if (EVERYTHING.test(file)) return SUITES;
    const own = /^tests\/e2e\/(\w+)\.ts$/.exec(file)?.[1];
    const needs = own ? [own] : OWNERS.find(([path]) => path.test(file))?.[1] ?? (PRODUCT.test(file) ? CORE : []);
    for (const suite of needs) picked.add(suite);
  }
  return SUITES.filter((suite) => picked.has(suite));
}
