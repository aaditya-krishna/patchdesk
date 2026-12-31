import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores([
    "**/node_modules/**",
    "**/.next/**",
    "**/coverage/**",
    "**/playwright-report/**",
    "**/test-results/**",
    "apps/web/lib/db/generated/**",
    "**/next-env.d.ts",
    // Answer-key tests copied into the target repo during verification; they compile there.
    "evals/seeded-bugs/repro/**",
    // Local Codex tooling copies; the source of truth is .claude/.
    ".agents/**",
    ".codex/**",
  ]),
  ...nextVitals,
  ...nextTs,
  {
    settings: { next: { rootDir: "apps/web/" } },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" },
      ],
      "import/no-default-export": "error",
    },
  },
  {
    // Next.js and tool configs require default exports.
    files: [
      "apps/web/app/**/{page,layout,not-found,error,loading,template,default}.tsx",
      "**/*.config.{ts,mjs}",
      "prisma.config.ts",
    ],
    rules: { "import/no-default-export": "off" },
  },
]);
