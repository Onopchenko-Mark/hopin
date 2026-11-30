import { defineConfig } from "vitest/config";
import { testEnv } from "./tests/env.js";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.js"],
    env: testEnv,
    globalSetup: ["tests/global-setup.js"],
    setupFiles: ["tests/setup.js"],
    // All files share one database and one Redis db
    fileParallelism: false,
    silent: "passed-only",
    // npm run test:coverage; the HTML report goes to coverage/
    coverage: {
      provider: "v8",
      include: [
        "*.js",
        "controllers/**",
        "lib/**",
        "middleware/**",
        "routes/**",
        "utils/**",
      ],
      exclude: ["*.config.js"],
      reporter: ["text", "html"],
    },
  },
});
