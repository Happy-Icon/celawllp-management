import { describe, expect, it } from "vitest";
import {
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_IDLE_WARNING_MS,
  computeIdleTiming,
} from "./use-idle-timeout";

describe("Phase 6C 30-minute idle timeout computation", () => {
  it("stays active before 28 minutes", () => {
    const start = 1_700_000_000_000;
    const res = computeIdleTiming(start, start + 15 * 60 * 1000);
    expect(res.shouldShowWarning).toBe(false);
    expect(res.isExpired).toBe(false);
  });

  it("shows warning between 28 and 30 minutes with countdown seconds", () => {
    const start = 1_700_000_000_000;
    const res = computeIdleTiming(
      start,
      start + DEFAULT_IDLE_WARNING_MS + 30_000,
      DEFAULT_IDLE_TIMEOUT_MS,
      DEFAULT_IDLE_WARNING_MS,
    );
    expect(res.shouldShowWarning).toBe(true);
    expect(res.isExpired).toBe(false);
    expect(res.remainingSeconds).toBe(90);
  });

  it("expires at 30 minutes", () => {
    const start = 1_700_000_000_000;
    const res = computeIdleTiming(start, start + DEFAULT_IDLE_TIMEOUT_MS);
    expect(res.shouldShowWarning).toBe(false);
    expect(res.isExpired).toBe(true);
    expect(res.remainingSeconds).toBe(0);
  });
});
