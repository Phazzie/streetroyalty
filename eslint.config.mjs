import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";
import colour, { readBaseline } from "./scripts/eslint-colour-tokens.mjs";

// Files that had old colour names or raw colours before 1.2 keep exactly those, and the
// PR that clears each other lane is named in the file (scripts/colour-baseline.json).
const colourBaseline = readBaseline();

/** Flat ESLint config for the TanStack Start app-builder template. */
export default tseslint.config(
  {
    ignores: [
      "dist/**",
      ".output/**",
      ".vercel/**",
      ".nitro/**",
      "node_modules/**",
      // Test reports.
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      // Vendored third-party skill files, kept as shipped.
      ".claude/**",
      "src/routeTree.gen.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  // CommonJS skill scripts are CommonJS on purpose.
  {
    files: ["**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  // Colour roles (1.2): old colour names out of code, no new raw colours in components.
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { colour },
    rules: { "colour/no-old-tokens": ["error", { baseline: colourBaseline }] },
  },
  // Also the pictures and emails, whose colours come from src/lib/tokens.ts (1.3).
  {
    files: [
      "src/components/**/*.tsx",
      "src/components/tag/story-card.ts",
      "src/lib/email/*.ts",
      "src/lib/gfx/garments/index.ts",
      "src/routes/**/*.tsx",
    ],
    ignores: ["src/**/*.test.tsx", "src/**/*.test.ts"],
    plugins: { colour },
    rules: { "colour/no-raw-hex": ["error", { baseline: colourBaseline }] },
  },
  // Disable rules that conflict with Prettier formatting.
  prettier,
);
