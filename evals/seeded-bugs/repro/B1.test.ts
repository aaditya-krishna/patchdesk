// ANSWER KEY (PatchDesk evals). Never copy into the target repository except during verification.
import { describe, expect, it } from "vitest";

import { BoardView } from "../src/board.js";
import { TaskStore } from "../src/store.js";

describe("seeded B1", () => {
  it("seeded B1: completing at a position in a filtered view completes the visible task", () => {
    const store = new TaskStore();
    store.create({ title: "Book venue", labels: ["ops"] });
    store.create({ title: "Write copy", labels: ["launch"] });
    store.create({ title: "Draft press kit", labels: ["launch"] });
    const view = new BoardView(store, { label: "launch" }, "id", "2026-03-10");
    expect(view.visibleTasks()[1]?.title).toBe("Draft press kit");

    const completed = view.completeAt(1);

    expect(completed.title).toBe("Draft press kit");
    expect(store.get(3).status).toBe("done");
    expect(store.get(1).status).toBe("todo");
    expect(store.get(2).status).toBe("todo");
  });
});
