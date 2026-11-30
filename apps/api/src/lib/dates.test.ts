import { describe, expect, it } from "vitest";
import {
  addDays,
  computeStreaks,
  dayKey,
  isValidTimezone,
  lastDayKeys,
} from "./dates.js";

describe("dayKey", () => {
  it("returns the calendar day in the requested timezone", () => {
    const instant = new Date("2026-11-19T23:30:00Z");
    expect(dayKey(instant, "UTC")).toBe("2026-11-19");
    expect(dayKey(instant, "Asia/Tokyo")).toBe("2026-11-20"); // UTC+9, already the next day
    expect(dayKey(instant, "America/Los_Angeles")).toBe("2026-11-19");
  });
});

describe("addDays / lastDayKeys", () => {
  it("handles month and year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("lists the last n days oldest first, ending today", () => {
    expect(lastDayKeys("2026-11-19", 3)).toEqual(["2026-11-17", "2026-11-18", "2026-11-19"]);
  });
});

describe("computeStreaks", () => {
  it("counts consecutive days ending today", () => {
    const result = computeStreaks(["2026-11-17", "2026-11-18", "2026-11-19"], "2026-11-19");
    expect(result).toEqual({ current: 3, longest: 3 });
  });

  it("keeps yesterday's streak alive until a full day is missed", () => {
    expect(computeStreaks(["2026-11-17", "2026-11-18"], "2026-11-19").current).toBe(2);
  });

  it("resets the current streak after a missed day, but remembers the longest", () => {
    const result = computeStreaks(
      ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-18"],
      "2026-11-19",
    );
    expect(result).toEqual({ current: 1, longest: 4 });
  });

  it("is zero without activity", () => {
    expect(computeStreaks([], "2026-11-19")).toEqual({ current: 0, longest: 0 });
    expect(computeStreaks(["2026-11-10"], "2026-11-19").current).toBe(0);
  });
});

describe("isValidTimezone", () => {
  it("accepts IANA names and rejects nonsense", () => {
    expect(isValidTimezone("Africa/Casablanca")).toBe(true);
    expect(isValidTimezone("Not/AZone")).toBe(false);
  });
});
