import { useCallback, useEffect, useRef, useState } from "react";

export const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_IDLE_WARNING_MS = 28 * 60 * 1000; // 28 minutes (2-minute warning)
export const IDLE_ACTIVITY_STORAGE_KEY = "celaw_last_activity_at";

export interface IdleTimingResult {
  elapsedMs: number;
  shouldShowWarning: boolean;
  isExpired: boolean;
  remainingSeconds: number;
}

export function computeIdleTiming(
  lastActivityMs: number,
  nowMs: number,
  timeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  warningMs = DEFAULT_IDLE_WARNING_MS,
): IdleTimingResult {
  const elapsedMs = Math.max(0, nowMs - lastActivityMs);
  const remainingMs = Math.max(0, timeoutMs - elapsedMs);
  return {
    elapsedMs,
    shouldShowWarning: elapsedMs >= warningMs && elapsedMs < timeoutMs,
    isExpired: elapsedMs >= timeoutMs,
    remainingSeconds: Math.ceil(remainingMs / 1000),
  };
}

interface UseIdleTimeoutOptions {
  enabled: boolean;
  timeoutMs?: number;
  warningMs?: number;
  onTimeout: () => void | Promise<void>;
}

export function useIdleTimeout({
  enabled,
  timeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  warningMs = DEFAULT_IDLE_WARNING_MS,
  onTimeout,
}: UseIdleTimeoutOptions) {
  const [showWarning, setShowWarning] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(
    Math.ceil((timeoutMs - warningMs) / 1000),
  );
  const lastActivityRef = useRef<number>(Date.now());
  const expiredTriggeredRef = useRef(false);
  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  const recordActivity = useCallback((nowMs = Date.now()) => {
    lastActivityRef.current = nowMs;
    expiredTriggeredRef.current = false;
    setShowWarning(false);
    try {
      window.localStorage.setItem(IDLE_ACTIVITY_STORAGE_KEY, String(nowMs));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, []);

  const staySignedIn = useCallback(() => {
    recordActivity(Date.now());
  }, [recordActivity]);

  useEffect(() => {
    if (!enabled) {
      setShowWarning(false);
      return;
    }

    lastActivityRef.current = Date.now();
    expiredTriggeredRef.current = false;
    try {
      window.localStorage.setItem(IDLE_ACTIVITY_STORAGE_KEY, String(lastActivityRef.current));
    } catch {
      // Ignore storage errors
    }

    let lastThrottle = 0;
    const handleUserActivity = () => {
      const now = Date.now();
      if (now - lastThrottle < 1000) return;
      lastThrottle = now;
      // Only auto-reset silently before warning threshold; once warning modal is visible, user explicitly confirms
      const status = computeIdleTiming(lastActivityRef.current, now, timeoutMs, warningMs);
      if (!status.shouldShowWarning && !status.isExpired) {
        recordActivity(now);
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== IDLE_ACTIVITY_STORAGE_KEY || !event.newValue) return;
      const parsed = Number(event.newValue);
      if (Number.isFinite(parsed) && parsed > lastActivityRef.current) {
        lastActivityRef.current = parsed;
        setShowWarning(false);
      }
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      "mousemove",
      "mousedown",
      "keydown",
      "scroll",
      "touchstart",
    ];

    for (const evt of activityEvents) {
      window.addEventListener(evt, handleUserActivity, { passive: true });
    }
    window.addEventListener("storage", handleStorage);

    const intervalId = window.setInterval(() => {
      const now = Date.now();
      const timing = computeIdleTiming(lastActivityRef.current, now, timeoutMs, warningMs);
      setRemainingSeconds(timing.remainingSeconds);

      if (timing.isExpired) {
        if (!expiredTriggeredRef.current) {
          expiredTriggeredRef.current = true;
          setShowWarning(false);
          void onTimeoutRef.current();
        }
      } else if (timing.shouldShowWarning) {
        setShowWarning(true);
      } else {
        setShowWarning(false);
      }
    }, 1000);

    return () => {
      for (const evt of activityEvents) {
        window.removeEventListener(evt, handleUserActivity);
      }
      window.removeEventListener("storage", handleStorage);
      window.clearInterval(intervalId);
    };
  }, [enabled, timeoutMs, warningMs, recordActivity]);

  return {
    showWarning,
    remainingSeconds,
    staySignedIn,
  };
}
