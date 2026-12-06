import js from "@eslint/js";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["src/routeTree.gen.ts", "admin/src/routeTree.gen.ts", "**/.cloudflare/**", "**/.tanstack/**", "dist/**", "coverage/**", ".training-private/**", "benchmark-report/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ["src/feedback/*.mjs", "admin/src/*.mjs"], languageOptions: { globals: { ...globals.browser } } },
  { files: ["scripts/*.mjs"], ignores: ["scripts/aletsaf-preview*.mjs"], languageOptions: { globals: { ...globals.node } } },
  { files: ["admin/test/*.mjs"], languageOptions: { globals: { ...globals.node } } },
  {
    files: ["src/**/*.{ts,tsx}", "vite.config.ts"],
    languageOptions: { globals: { ...globals.browser } },
    plugins: {
      "jsx-a11y": jsxA11y,
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...jsxA11y.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
);
