import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["generated/", "uploads/", "coverage/"] },
  js.configs.recommended,
  {
    languageOptions: { globals: globals.node },
    rules: {
      // Prettier breaks long chains before a computed member access
      "no-unexpected-multiline": "off",
      // Logs go through lib/logger.js
      "no-console": "error",
    },
  },
  {
    files: ["prisma/seed.js", "tests/**"],
    rules: { "no-console": "off" },
  },
];
