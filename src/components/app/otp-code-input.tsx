import { Fragment, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface OtpCodeInputProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  onComplete?: (code: string) => void;
  length?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  error?: boolean;
  ariaLabel?: string;
}

export function OtpCodeInput({
  id,
  value,
  onChange,
  onComplete,
  length = 8,
  disabled = false,
  autoFocus = false,
  error = false,
  ariaLabel = "Email verification code",
}: OtpCodeInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const lastCompletedRef = useRef<string | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const digits = value.replace(/\D/g, "").slice(0, length);

  useEffect(() => {
    if (digits.length < length) {
      lastCompletedRef.current = null;
    }
  }, [digits.length, length]);

  useEffect(() => {
    if (!autoFocus || disabled) return;
    const targetIndex = Math.min(digits.length, length - 1);
    inputRefs.current[targetIndex]?.focus();
    // Focus initial target slot when entering step or re-enabling
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus, disabled, length]);

  function focusSlot(index: number) {
    const clamped = Math.max(0, Math.min(index, length - 1));
    const el = inputRefs.current[clamped];
    if (el) {
      el.focus();
      el.select();
    }
  }

  function emitChange(next: string) {
    onChange(next);
    if (next.length === length && !disabled && next !== lastCompletedRef.current) {
      lastCompletedRef.current = next;
      onComplete?.(next);
    }
  }

  function updateSlot(index: number, raw: string) {
    const cleaned = raw.replace(/\D/g, "");
    if (!cleaned) {
      const next = Array.from({ length }, (_, idx) => (idx === index ? "" : (digits[idx] ?? "")))
        .join("")
        .slice(0, length);
      emitChange(next);
      return;
    }

    if (cleaned.length > 1) {
      const chars = Array.from({ length }, (_, idx) => digits[idx] ?? "");
      for (let offset = 0; offset < cleaned.length && index + offset < length; offset += 1) {
        chars[index + offset] = cleaned[offset] ?? "";
      }
      const next = chars.join("").slice(0, length);
      emitChange(next);
      focusSlot(Math.min(index + cleaned.length, length - 1));
      return;
    }

    const chars = Array.from({ length }, (_, idx) => digits[idx] ?? "");
    chars[index] = cleaned;
    const next = chars.join("").slice(0, length);
    emitChange(next);
    if (index < length - 1) {
      focusSlot(index + 1);
    }
  }

  function handleKeyDown(index: number, event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace") {
      event.preventDefault();
      if (digits[index]) {
        const chars = Array.from({ length }, (_, idx) =>
          idx === index ? "" : (digits[idx] ?? ""),
        );
        emitChange(chars.join("").slice(0, length));
      } else if (index > 0) {
        const chars = Array.from({ length }, (_, idx) =>
          idx === index - 1 ? "" : (digits[idx] ?? ""),
        );
        emitChange(chars.join("").slice(0, length));
        focusSlot(index - 1);
      }
      return;
    }

    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      focusSlot(index - 1);
      return;
    }

    if (event.key === "ArrowRight" && index < length - 1) {
      event.preventDefault();
      focusSlot(index + 1);
    }
  }

  function handlePaste(index: number, event: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "");
    if (!pasted) return;
    event.preventDefault();

    if (pasted.length >= length) {
      const next = pasted.slice(0, length);
      emitChange(next);
      focusSlot(length - 1);
      return;
    }

    updateSlot(index, pasted);
  }

  const midpoint = Math.floor(length / 2);

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="flex items-center justify-between gap-1.5"
    >
      {Array.from({ length }, (_, index) => {
        const char = digits[index] ?? "";
        const isFocused = focusedIndex === index;
        return (
          <Fragment key={index}>
            {index === midpoint && (
              <span
                aria-hidden="true"
                className={cn(
                  "mx-0.5 select-none text-base font-medium transition-colors",
                  error ? "text-destructive/80" : "text-muted-foreground/55",
                )}
              >
                –
              </span>
            )}
            <input
              ref={(el) => {
                inputRefs.current[index] = el;
              }}
              id={index === 0 ? id : undefined}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete={index === 0 ? "one-time-code" : "off"}
              aria-label={`${ariaLabel} digit ${index + 1} of ${length}`}
              aria-invalid={error || undefined}
              maxLength={length}
              disabled={disabled}
              placeholder={isFocused && !char ? "_" : ""}
              value={char}
              onFocus={(e) => {
                setFocusedIndex(index);
                e.currentTarget.select();
              }}
              onBlur={() => setFocusedIndex((cur) => (cur === index ? null : cur))}
              onChange={(e) => updateSlot(index, e.target.value)}
              onKeyDown={(e) => handleKeyDown(index, e)}
              onPaste={(e) => handlePaste(index, e)}
              className={cn(
                "h-12 w-full min-w-0 rounded-xl border bg-card text-center font-sans text-xl font-semibold tabular-nums shadow-sm transition-all placeholder:font-normal placeholder:text-muted-foreground/70 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-14",
                error
                  ? "border-destructive/65 bg-destructive/[0.03] text-destructive focus:border-destructive focus:ring-2 focus:ring-destructive/20"
                  : char
                    ? "border-primary/35 bg-card text-foreground focus:border-primary focus:ring-2 focus:ring-ring/35"
                    : "border-input text-foreground hover:border-primary/30 focus:border-primary focus:ring-2 focus:ring-ring/35",
              )}
            />
          </Fragment>
        );
      })}
    </div>
  );
}
