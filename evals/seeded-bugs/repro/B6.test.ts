// ANSWER KEY (PatchDesk evals). Never copy into the target repository except during verification.
import { describe, expect, it } from "vitest";

import { exportCsv } from "../src/csv.js";
import { TaskStore } from "../src/store.js";

describe("seeded B6", () => {
  it("seeded B6: CSV export quotes fields with commas, quotes, and line breaks", () => {
    const store = new TaskStore();
    store.create({ title: "Review budget, Q3", notes: 'She said "ship it"\nthen left' });
    const [, row] = exportCsv(store.list()).split("\r\n");
    expect(row).toBe('1,"Review budget, Q3",todo,,,,normal,"She said ""ship it""\nthen left"');
  });
});
