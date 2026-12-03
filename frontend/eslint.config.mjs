import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/", "next-env.d.ts"]),
  {
    rules: {
      // Only real failures are logged
      "no-console": ["error", { allow: ["error", "warn"] }],
      // New React Compiler checks in eslint-plugin-react-hooks 7 that flag
      // working code written before them; left for a separate change
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
    },
  },
]);
