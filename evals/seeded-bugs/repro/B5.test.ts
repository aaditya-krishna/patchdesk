// ANSWER KEY (PatchDesk evals). Never copy into the target repository except during verification.
import { describe, expect, it } from "vitest";

import { nextDueDate } from "../src/recurrence.js";

describe("seeded B5", () => {
  it("seeded B5: monthly recurrence clamps to the last day of a shorter month", () => {
    expect(nextDueDate("2026-01-31", { kind: "monthly" })).toBe("2026-02-28");
    expect(nextDueDate("2026-01-30", { kind: "monthly" })).toBe("2026-02-28");
    expect(nextDueDate("2028-01-31", { kind: "monthly" })).toBe("2028-02-29");
    expect(nextDueDate("2026-03-31", { kind: "monthly" })).toBe("2026-04-30");
    expect(nextDueDate("2026-12-31", { kind: "monthly" })).toBe("2027-01-31");
  });
});
