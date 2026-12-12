import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";
import colour from "./scripts/eslint-colour-tokens.mjs";

// Other lanes still use the old colour names. Each entry names the PR that clears it.
const oldTokenAllowList = [
  "src/components/studio/**", // 3.1b / 3.2
  "src/components/stores/**", // 1.6
  "src/components/golive/**", // 5.1 follow-up
  "src/components/rack/money-split.tsx", // 5.1 follow-up
  "src/routes/rack.$slug.tsx", // 1.6
  "src/routes/store.tsx", // 1.6
];

// Components that already had raw colour codes keep that many and no more. Lower a count
// when you clear one; delete the line at zero.
const rawHexBaseline = {
  "src/components/activity/activity-feed.tsx": 7,
  "src/components/chey/art.tsx": 9,
  "src/components/chey/chey-page.tsx": 1,
  "src/components/made/dpi-demo.tsx": 4,
  "src/components/makers/shop-window.tsx": 2,
  "src/components/rack/family-tree.tsx": 1,
  "src/components/rack/piece-tag.tsx": 2,
  "src/components/reports/stamp.tsx": 6,
  "src/components/site/home.tsx": 4,
  "src/components/tag/hang-tag.tsx": 32,
  "src/components/tag/qr-figure.tsx": 2,
  "src/components/tag/tag-page.tsx": 2,
  "src/components/tryon/mirror.tsx": 23,
};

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
  // Colour roles (1.2): old colour names out of code, no new raw colour codes in components.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: oldTokenAllowList,
    plugins: { colour },
    rules: { "colour/no-old-tokens": "error" },
  },
  {
    files: ["src/components/**/*.tsx"],
    ignores: [...oldTokenAllowList, "src/**/*.test.tsx"],
    plugins: { colour },
    rules: { "colour/no-raw-hex": ["error", { baseline: rawHexBaseline }] },
  },
  // Disable rules that conflict with Prettier formatting.
  prettier,
);
