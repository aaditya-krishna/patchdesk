// ANSWER KEY (PatchDesk evals). Never copy into the target repository except during verification.
import { describe, expect, it } from "vitest";

import { paginate } from "../src/pagination.js";

describe("seeded B3", () => {
  it("seeded B3: paging through every page returns every item exactly once", () => {
    const items = Array.from({ length: 60 }, (_, index) => index + 1);
    const pages = [1, 2, 3].map((page) => paginate(items, page, 25).items);
    expect(pages.map((page) => page.length)).toEqual([25, 25, 10]);
    expect(pages.flat()).toEqual(items);
  });
});
