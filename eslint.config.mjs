import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/.data/**",
      "apps/api/drizzle/**",
      "playwright-report/**",
      "test-results/**",
      "e2e/screenshots/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  {
    files: [
      "packages/portal-kit/**/*.{ts,tsx}",
      "packages/patient-ui/**/*.{ts,tsx}",
      "packages/ui/**/*.{ts,tsx}",
      "apps/*-portal/**/*.{ts,tsx}",
    ],
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // CLI scripts and seed tooling may print to stdout.
    files: [
      "scripts/**",
      "apps/api/src/db/**",
      "apps/api/src/server.ts",
      "e2e/**",
      "**/*.config.*",
    ],
    rules: { "no-console": "off" },
  },
);
