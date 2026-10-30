export const PAYMENT_METHODS = [
  { value: "mpesa", label: "M-Pesa" },
  { value: "cheque", label: "Cheque" },
  { value: "bank", label: "RTGS / bank transfer" },
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "other", label: "Other" },
] as const;

export const methodLabel = (m: string) => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m;

export const EVIDENCE_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
export const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;

/** What the form asks for, per payment method. */
export function methodFields(method: string) {
  return {
    showEvidence: true,
    evidenceRequired: method === "mpesa",
    evidenceImagesOnly: method === "mpesa",
    showReference: method !== "mpesa",
    referenceRequired: method === "cheque" || method === "bank",
    referenceLabel: method === "cheque" ? "Cheque number" : method === "bank" ? "Bank transaction reference" : "Reference",
  };
}

export function validateEvidence(file: File | null, method: string): string | null {
  const f = methodFields(method);
  if (!file) return f.evidenceRequired ? "Attach the M-Pesa screenshot or a photo of the payment evidence." : null;
  const allowed = f.evidenceImagesOnly ? EVIDENCE_TYPES.filter((t) => t.startsWith("image/")) : EVIDENCE_TYPES;
  if (!allowed.includes(file.type)) return f.evidenceImagesOnly ? "Use a JPG, PNG or WebP image." : "Use a JPG, PNG, WebP image or a PDF.";
  if (file.size > EVIDENCE_MAX_BYTES) return "The file must be 5 MB or smaller.";
  return null;
}

export function validateReference(reference: string, method: string): string | null {
  const f = methodFields(method);
  if (f.referenceRequired && !reference.trim()) return `Enter the ${f.referenceLabel.toLowerCase()}.`;
  return null;
}
