import { describe, it, expect } from "vitest";
import { formatKsh, formatDate } from "./format";

describe("format", () => {
  it("formats KSh with Kenyan grouping and 2 decimals", () => {
    expect(formatKsh("1250000.5")).toBe("KSh 1,250,000.50");
  });
  it("formats dates in Nairobi time", () => {
    // 22:30 UTC is already the next day in Nairobi (UTC+3)
    expect(formatDate("2026-03-01T22:30:00Z")).toContain("02");
  });
});
