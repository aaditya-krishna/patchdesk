import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // seeded-bugs/repro/*.test.ts are answer-key tests that only compile inside the target repo.
    include: ["*.test.ts"],
  },
});
