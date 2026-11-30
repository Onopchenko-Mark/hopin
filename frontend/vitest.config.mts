import { defineConfig } from "vitest/config";

// Unit tests run in Node; component tests opt in to a DOM with a
// "@vitest-environment jsdom" comment at the top of the file
export default defineConfig({
  resolve: { tsconfigPaths: true },
  oxc: { jsx: { runtime: "automatic" } },
  // Imported stylesheets are not needed, and postcss.config.mjs is in the
  // form only Next.js reads
  css: { postcss: {} },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
