// Size and complexity limits for TypeScript (docs/style/README.md, "Size limits").
// eslint.config.js applies them with every other rule; eslint.complexity.config.js applies
// only these, so the complexity report can be read on its own.

/** The limits, in one place. Change a limit here, then in docs/style/README.md. */
export const LIMITS = Object.freeze({
  cyclomatic: 10,
  cognitive: 15,
  depth: 4,
  params: 4,
  statements: 25,
  functionLines: 60,
  componentLines: 100,
  fileLines: 400,
  testFileLines: 800,
  nestedCallbacks: 3,
});

const lines = (max) => ({ max, skipBlankLines: true, skipComments: true, IIFEs: true });

/** Rules for application code. */
export const complexityRules = {
  complexity: ["error", LIMITS.cyclomatic],
  "sonarjs/cognitive-complexity": ["error", LIMITS.cognitive],
  "max-depth": ["error", LIMITS.depth],
  "max-params": ["error", LIMITS.params],
  "max-statements": ["error", LIMITS.statements],
  "max-lines-per-function": ["error", lines(LIMITS.functionLines)],
  "max-lines": ["error", { max: LIMITS.fileLines, skipBlankLines: true, skipComments: true }],
  "max-nested-callbacks": ["error", LIMITS.nestedCallbacks],
};

/** React components: JSX is verbose, so a component may be longer than a plain function. */
export const componentRules = {
  "max-lines-per-function": ["error", lines(LIMITS.componentLines)],
};

/** Tests: a describe block holds many tests, so size limits apply to files, not functions. */
export const testComplexityRules = {
  "max-lines-per-function": "off",
  "max-statements": "off",
  "max-nested-callbacks": "off",
  "max-lines": ["error", { max: LIMITS.testFileLines, skipBlankLines: true, skipComments: true }],
};
