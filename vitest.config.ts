import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The VS Code extension runs against a stand-in for VS Code's API.
  resolve: { alias: { vscode: fileURLToPath(new URL('./tests/fake-vscode.ts', import.meta.url)) } },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 120_000,
  },
});
