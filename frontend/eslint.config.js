// ESLint: strict, type-aware rules for TypeScript and React (docs/style/typescript.md).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import sonarjs from "eslint-plugin-sonarjs";
import globals from "globals";
import { complexityRules, componentRules, testComplexityRules } from "./eslint.complexity.js";

const TEST_FILES = ["**/*.test.ts", "**/*.test.tsx", "src/test/**", "e2e/**"];
const NODE_FILES = ["e2e/**", "tools/**", "*.config.ts", "*.config.js", "eslint.*.js"];

export default tseslint.config(
  {
    ignores: [
      "dist/",
      "coverage/",
      "e2e-report/",
      "e2e-results/",
      "tour-results/",
      "click-through-results/",
      "node_modules/",
      "src/test/fixtures/",
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.json", "./tsconfig.node.json"],
        tsconfigRootDir: import.meta.dirname,
      },
      globals: globals.browser,
    },
    plugins: { "react-hooks": reactHooks, sonarjs },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-hooks/exhaustive-deps": "error",
      ...complexityRules,
      // Strict typing at module boundaries; inference inside.
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/consistent-type-definitions": ["error", "interface"],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      // React idioms: `onClick={() => setOpen(true)}` and async event handlers are fine;
      // un-awaited promises elsewhere are still errors (no-floating-promises).
      "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
      // Numbers read fine in template strings; `||` on strings deliberately treats "" as missing.
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "@typescript-eslint/prefer-nullish-coalescing": ["error", { ignorePrimitives: { string: true } }],
      // Magic numbers belong in named constants (docs/style/README.md, "Constants").
      "@typescript-eslint/no-magic-numbers": [
        "error",
        {
          ignore: [0, 1, -1],
          ignoreArrayIndexes: true,
          ignoreDefaultValues: true,
          ignoreEnums: true,
          ignoreNumericLiteralTypes: true,
          ignoreReadonlyClassProperties: true,
          ignoreTypeIndexes: true,
        },
      ],
      eqeqeq: ["error", "always"],
      "no-console": ["error", { allow: ["warn", "error"] }],
      "no-param-reassign": "error",
      "prefer-const": "error",
      "no-nested-ternary": "error",
      "sonarjs/no-identical-functions": "error",
      "sonarjs/no-collapsible-if": "error",
      "sonarjs/no-all-duplicated-branches": "error",
      "sonarjs/no-identical-conditions": "error",
    },
  },
  { files: ["**/*.tsx"], rules: componentRules },
  {
    files: TEST_FILES,
    rules: {
      ...testComplexityRules,
      "@typescript-eslint/no-magic-numbers": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/explicit-module-boundary-types": "off",
    },
  },
  // The API contract: declarations only, mirroring the backend's responses. It is data, not logic, so the
  // file-length limit does not apply (docs/style/README.md §3); it is not split.
  { files: ["src/shared/types.ts"], rules: { "max-lines": "off" } },
  { files: NODE_FILES, languageOptions: { globals: globals.node } },
  { files: ["**/*.js"], ...tseslint.configs.disableTypeChecked },
);
