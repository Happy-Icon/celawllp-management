export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export type CorrectionEntityType =
  | "matter_record"
  | "stage_entry"
  | "financial_posting"
  | "financial_agreement"
  | "court_event"
  | "court_attendance";

export interface CorrectionDiffEntry {
  field: string;
  label: string;
  oldValue: string;
  newValue: string;
  changed: boolean;
}

const FIELD_LABELS: Record<string, string> = {
  title: "Matter Title",
  opposing_party: "Opposing Party",
  court_or_registry: "Court / Registry",
  brief_description: "Brief Description",
  external_case_number: "Court Case Number",
  previous_stage: "Previous Stage",
  new_stage: "Stage",
  description: "Description",
  entry_kind: "Entry Kind",
  purpose: "Payment / Expense Purpose",
  fund_class: "Fund Classification",
  amount: "Amount (KSh)",
  method: "Payment Method",
  method_details: "Method Details",
  reference: "Payment Reference",
  transaction_date: "Transaction Date",
  category_label: "Fee Category",
  scheduled_at: "Court Date & Time",
  court: "Court Station",
  venue: "Courtroom",
  expected_stage: "Expected Stage",
  expected_action: "Expected Action",
  outcome: "Attendance Outcome",
  directions: "Directions",
  next_action: "Next Action",
  note: "Attendance Note",
};

export function formatSnapshotValue(value: JsonValue | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function buildCorrectionDiff(
  originalSnapshot: JsonObject,
  proposedChanges: JsonObject,
): CorrectionDiffEntry[] {
  const keys = Array.from(
    new Set([...Object.keys(originalSnapshot), ...Object.keys(proposedChanges)]),
  );
  return keys.map((field) => {
    const hasProposed = Object.prototype.hasOwnProperty.call(proposedChanges, field);
    const oldText = formatSnapshotValue(originalSnapshot[field]);
    const newText = hasProposed ? formatSnapshotValue(proposedChanges[field]) : oldText;
    return {
      field,
      label: FIELD_LABELS[field] ?? field.replace(/_/g, " "),
      oldValue: oldText,
      newValue: newText,
      changed: hasProposed && oldText !== newText,
    };
  });
}

export function extractChangedFields(
  original: Record<string, string>,
  draft: Record<string, string>,
): JsonObject {
  const changed: JsonObject = {};
  for (const [key, value] of Object.entries(draft)) {
    const trimmed = value.trim();
    const orig = (original[key] ?? "").trim();
    if (trimmed !== orig) {
      changed[key] = trimmed === "" ? null : trimmed;
    }
  }
  return changed;
}
