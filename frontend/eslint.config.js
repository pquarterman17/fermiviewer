// ESLint flat config, ported from quantized's frontend/eslint.config.js.
//
// Type-aware linting is ON (`recommendedTypeChecked`). typescript-eslint's
// peer range is `typescript <6.1.0`, which is why package.json pins
// `typescript ~6.0.3` (as quantized does); `tsc -b` (via `npm run build`)
// stays the type-error gate, and lint adds what tsc does not check: hooks
// discipline, unused vars, and async correctness (no-floating-promises,
// no-misused-promises, await-thenable, ...).
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  {
    ignores: ["dist/", "node_modules/", "coverage/", "public/"],
  },
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          // FourDPatternPanel.test.ts and .test.tsx share a basename, and the
          // project service resolves only one of the two; lint the other as a
          // default-project file (syntax-only rules, see below).
          allowDefaultProject: ["src/components/workshops/fourd/FourDPatternPanel.test.tsx"],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Config/tooling files live outside tsconfig.json's `include: ["src"]`,
    // so projectService cannot type-check them: syntax-only rules there.
    files: ["*.config.{js,ts,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // hooks v7's React-Compiler-prep rules are churny compiler-readiness
      // guidance, not bug reports; quantized keeps them OFF too.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/immutability": "off",
      "react-hooks/purity": "off",
      "react-hooks/static-components": "off",
      "react-hooks/preserve-manual-memoization": "off",
      // `_`-prefixed is the "deliberately unused" convention.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      // Assigning an async function to a `() => void` property is an
      // intentional pattern; the JSX-attribute half of the rule stays on.
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { properties: false } }],
    },
  },
  {
    // `unbound-method` is a false-positive generator against test doubles
    // (spy objects cast to real interfaces, save/restore of native methods).
    files: ["src/**/*.test.{ts,tsx}"],
    rules: {
      "@typescript-eslint/unbound-method": "off",
    },
  },
  {
    // Same follow-up-campaign opt-outs quantized carries: mostly mechanical,
    // stylistic or loosely-typed-data noise rather than bugs.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-unnecessary-type-assertion": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-base-to-string": "off",
    },
  },
  {
    // Default-project file (see parserOptions above): no tsconfig options
    // (jsx etc.), so no usable type info; keep the syntax-only rules.
    files: ["src/components/workshops/fourd/FourDPatternPanel.test.tsx"],
    extends: [tseslint.configs.disableTypeChecked],
    rules: { "@typescript-eslint/no-misused-promises": "off" },
  },
);
