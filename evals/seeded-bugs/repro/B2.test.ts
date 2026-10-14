// ANSWER KEY (PatchDesk evals). Never copy into the target repository except during verification.
import { describe, expect, it } from "vitest";

import { formatDueDate } from "../src/dates.js";

describe("seeded B2", () => {
  it("seeded B2: a due date shows the same calendar date in negative-offset timezones", () => {
    expect(formatDueDate("2026-03-10", "America/Chicago")).toBe("Mar 10");
    expect(formatDueDate("2026-03-10", "America/Los_Angeles")).toBe("Mar 10");
    expect(formatDueDate("2026-03-10", "Europe/Berlin")).toBe("Mar 10");
  });
});
