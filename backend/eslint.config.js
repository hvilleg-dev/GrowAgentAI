// @ts-check
/**
 * ESLint flat config for the backend (ESLint 8.57 + typescript-eslint 6, already in devDependencies).
 *
 * Policy: rules that catch real bugs are errors; purely stylistic rules are left to Prettier
 * (`npm run format`) and are not enforced here. The goal is a lint step that passes on the current
 * code and stays green, so a failure always means "look at this".
 *
 * Run: `npm run lint` (from backend/).
 */
const tsPlugin = require('@typescript-eslint/eslint-plugin');
const tsParser = require('@typescript-eslint/parser');

/** Core ESLint rules that flag probable bugs (the bug-finding subset of `eslint:recommended`). */
const coreBugRules = {
  'constructor-super': 'error',
  'for-direction': 'error',
  'getter-return': 'error',
  'no-async-promise-executor': 'error',
  'no-case-declarations': 'error',
  'no-class-assign': 'error',
  'no-compare-neg-zero': 'error',
  'no-cond-assign': 'error',
  'no-const-assign': 'error',
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-control-regex': 'error',
  'no-debugger': 'error',
  'no-delete-var': 'error',
  'no-dupe-args': 'error',
  'no-dupe-else-if': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-empty-character-class': 'error',
  'no-empty-pattern': 'error',
  'no-ex-assign': 'error',
  'no-fallthrough': 'error',
  'no-func-assign': 'error',
  'no-global-assign': 'error',
  'no-import-assign': 'error',
  'no-invalid-regexp': 'error',
  'no-irregular-whitespace': 'error',
  'no-loss-of-precision': 'error',
  'no-misleading-character-class': 'error',
  'no-new-symbol': 'error',
  'no-obj-calls': 'error',
  'no-octal': 'error',
  'no-prototype-builtins': 'error',
  'no-regex-spaces': 'error',
  'no-self-assign': 'error',
  'no-setter-return': 'error',
  'no-shadow-restricted-names': 'error',
  'no-sparse-arrays': 'error',
  'no-this-before-super': 'error',
  'no-unexpected-multiline': 'error',
  'no-unreachable': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-unused-labels': 'error',
  'no-useless-backreference': 'error',
  'no-useless-catch': 'error',
  'no-with': 'error',
  'require-yield': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  // Compare with === (null checks via `== null` stay allowed).
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-inner-declarations': 'error',
  'no-useless-escape': 'error',
  'no-var': 'error',
  'prefer-const': 'error',
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-throw-literal': 'error',
};

/** Rules that need no type information. */
const tsRules = {
  '@typescript-eslint/no-unused-vars': [
    'warn',
    { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
  ],
  '@typescript-eslint/no-explicit-any': 'off', // pervasive in the current code; tracked as a follow-up
  '@typescript-eslint/ban-ts-comment': 'off',
  '@typescript-eslint/no-non-null-assertion': 'off',
  '@typescript-eslint/no-var-requires': 'off',
  '@typescript-eslint/no-empty-function': 'off',
  '@typescript-eslint/no-inferrable-types': 'off',
  '@typescript-eslint/no-this-alias': 'off',
  '@typescript-eslint/no-namespace': 'off',
  '@typescript-eslint/no-unsafe-declaration-merging': 'error',
  '@typescript-eslint/no-duplicate-enum-values': 'error',
  '@typescript-eslint/no-extra-non-null-assertion': 'error',
  '@typescript-eslint/no-misused-new': 'error',
  '@typescript-eslint/no-non-null-asserted-optional-chain': 'error',
  '@typescript-eslint/no-unnecessary-type-constraint': 'error',
  '@typescript-eslint/prefer-as-const': 'error',
  '@typescript-eslint/triple-slash-reference': 'error',
};

/** Rules that need type information (the real-bug ones for an async Express/TypeORM service). */
const typedRules = {
  // An un-awaited promise is a swallowed error or a race condition.
  '@typescript-eslint/no-floating-promises': 'error',
  '@typescript-eslint/await-thenable': 'error',
  '@typescript-eslint/no-for-in-array': 'error',
  // Express accepts async handlers, so only the checks that are real bugs stay on.
  '@typescript-eslint/no-misused-promises': [
    'error',
    { checksVoidReturn: false, checksConditionals: true },
  ],
};

module.exports = [
  {
    // Build output, dependencies and coverage are never linted.
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', '**/*.d.ts'],
  },
  {
    files: ['src/**/*.ts', 'tests/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2020,
        sourceType: 'module',
        // tsconfig.eslint.json covers src/ (including src/__tests__) and tests/; the build config
        // excludes the tests, so it cannot be used for linting them.
        project: ['./tsconfig.eslint.json'],
        tsconfigRootDir: __dirname,
        // The parser predates the TypeScript version pinned in the lockfile; the syntax used
        // here is supported, so the "unsupported version" banner is just noise.
        warnOnUnsupportedTypeScriptVersion: false,
      },
    },
    linterOptions: { reportUnusedDisableDirectives: 'warn' },
    plugins: { '@typescript-eslint': tsPlugin },
    rules: {
      ...coreBugRules,
      ...tsRules,
      ...typedRules,
    },
  },
  {
    // Entry points that start the process and handle their own failure (try/catch + exit code):
    // the top-level call is intentionally not awaited.
    files: ['src/app.ts', 'src/scripts/**/*.ts'],
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
];
