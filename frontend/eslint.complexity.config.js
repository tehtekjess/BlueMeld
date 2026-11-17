// Only the size and complexity rules (eslint.complexity.js), without type information, so the
// complexity check runs fast and reports on its own: `eslint -c eslint.complexity.config.js .`
import tseslint from "typescript-eslint";
import sonarjs from "eslint-plugin-sonarjs";
import { complexityRules, componentRules, testComplexityRules } from "./eslint.complexity.js";

export default tseslint.config(
  { ignores: ["dist/", "coverage/", "e2e-report/", "e2e-results/", "node_modules/", "src/test/fixtures/", "**/*.js"] },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: { parser: tseslint.parser },
    plugins: { sonarjs },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    rules: complexityRules,
  },
  { files: ["**/*.tsx"], rules: componentRules },
  { files: ["**/*.test.ts", "**/*.test.tsx", "src/test/**", "e2e/**"], rules: testComplexityRules },
  // The API contract is data, not logic: no file-length limit (eslint.config.js says why).
  { files: ["src/shared/types.ts"], rules: { "max-lines": "off" } },
);
