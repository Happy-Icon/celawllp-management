export const TIMEZONE = "Africa/Nairobi";

const kes = new Intl.NumberFormat("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Formats a decimal amount (string or number from the database) as KSh. */
export function formatKsh(value: string | number | null | undefined): string {
  const n = typeof value === "string" ? Number(value) : (value ?? 0);
  if (!Number.isFinite(n)) return "KSh 0.00";
  return `KSh ${kes.format(n)}`;
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value.length === 10 ? `${value}T00:00:00+03:00` : value) : value;
  return new Intl.DateTimeFormat("en-KE", { timeZone: TIMEZONE, day: "2-digit", month: "short", year: "numeric" }).format(d);
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-KE", {
    timeZone: TIMEZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function todayNairobi(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());
}

/** Safely converts a datetime-local value (YYYY-MM-DDTHH:MM or YYYY-MM-DDTHH:MM:SS) to an ISO timestamp in Africa/Nairobi (+03:00). */
export function toNairobiIso(datetimeLocal: string): string {
  const trimmed = datetimeLocal.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed) ? `${trimmed}:00+03:00` : `${trimmed}+03:00`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) throw new Error("Invalid date and time.");
  return d.toISOString();
}
