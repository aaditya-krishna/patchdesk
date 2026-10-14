// ANSWER KEY (PatchDesk evals). Never copy into the target repository except during verification.
import { describe, expect, it } from "vitest";

import { filterTasks } from "../src/filters.js";
import { TaskStore } from "../src/store.js";

describe("seeded B4", () => {
  it("seeded B4: label filters match regardless of capitalization", () => {
    const store = new TaskStore();
    store.create({ title: "A", labels: ["urgent"] });
    store.create({ title: "B", labels: ["Urgent"] });
    store.create({ title: "C", labels: ["later"] });
    const titles = filterTasks(store.list(), { label: "Urgent" }, "2026-03-10").map((t) => t.title);
    expect(titles).toEqual(["A", "B"]);
  });
});
