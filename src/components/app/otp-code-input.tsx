import { Fragment, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

interface OtpCodeInputProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  length?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  ariaLabel?: string;
}

export function OtpCodeInput({
  id,
  value,
  onChange,
  length = 8,
  disabled = false,
  autoFocus = false,
  ariaLabel = "Email verification code",
}: OtpCodeInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = value.replace(/\D/g, "").slice(0, length);

  useEffect(() => {
    if (!autoFocus || disabled) return;
    const targetIndex = Math.min(digits.length, length - 1);
    inputRefs.current[targetIndex]?.focus();
  }, [autoFocus, disabled, digits.length, length]);

  function focusSlot(index: number) {
    const clamped = Math.max(0, Math.min(index, length - 1));
    const el = inputRefs.current[clamped];
    if (el) {
      el.focus();
      el.select();
    }
  }

  function updateSlot(index: number, raw: string) {
    const cleaned = raw.replace(/\D/g, "");
    if (!cleaned) {
      const next = Array.from({ length }, (_, idx) => (idx === index ? "" : (digits[idx] ?? "")))
        .join("")
        .slice(0, length);
      onChange(next);
      return;
    }

    if (cleaned.length > 1) {
      const chars = Array.from({ length }, (_, idx) => digits[idx] ?? "");
      for (let offset = 0; offset < cleaned.length && index + offset < length; offset += 1) {
        chars[index + offset] = cleaned[offset] ?? "";
      }
      const next = chars.join("").slice(0, length);
      onChange(next);
      focusSlot(Math.min(index + cleaned.length, length - 1));
      return;
    }

    const chars = Array.from({ length }, (_, idx) => digits[idx] ?? "");
    chars[index] = cleaned;
    onChange(chars.join("").slice(0, length));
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
        onChange(chars.join("").slice(0, length));
      } else if (index > 0) {
        const chars = Array.from({ length }, (_, idx) =>
          idx === index - 1 ? "" : (digits[idx] ?? ""),
        );
        onChange(chars.join("").slice(0, length));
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
      onChange(next);
      focusSlot(length - 1);
      return;
    }

    updateSlot(index, pasted);
  }

  const midpoint = Math.floor(length / 2);
  const isComplete = digits.length === length;

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={ariaLabel}
        className="flex items-center justify-between gap-1.5"
      >
        {Array.from({ length }, (_, index) => {
          const char = digits[index] ?? "";
          return (
            <Fragment key={index}>
              {length === 8 && index === midpoint && (
                <span
                  aria-hidden="true"
                  className="mx-0.5 h-0.5 w-2 shrink-0 rounded-full bg-border"
                />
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
                maxLength={length}
                disabled={disabled}
                placeholder="·"
                value={char}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => updateSlot(index, e.target.value)}
                onKeyDown={(e) => handleKeyDown(index, e)}
                onPaste={(e) => handlePaste(index, e)}
                className={cn(
                  "h-12 w-full min-w-0 rounded-lg border bg-card text-center font-mono text-lg font-semibold text-foreground shadow-xs transition-all placeholder:text-muted-foreground/50 focus:border-[#c8a45c] focus:outline-none focus:ring-2 focus:ring-[#c8a45c]/25 disabled:cursor-not-allowed disabled:opacity-50",
                  char ? "border-primary/45 bg-muted/20" : "border-input",
                )}
              />
            </Fragment>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>Paste or type all {length} digits from your email</span>
        <span className={cn("font-mono font-medium", isComplete && "text-emerald-600")}>
          {digits.length} / {length} digits
        </span>
      </div>
    </div>
  );
}
