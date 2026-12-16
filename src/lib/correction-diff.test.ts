import { describe, expect, it } from "vitest";
import { buildCorrectionDiff, extractChangedFields } from "./correction-diff";

describe("correction-diff helpers", () => {
  it("extracts only changed fields and converts cleared values to null", () => {
    const changed = extractChangedFields(
      { reference: "QAB12345", amount: "10000", purpose: "Legal fees" },
      { reference: "QAB12346", amount: "10000", purpose: "" },
    );
    expect(changed).toEqual({
      reference: "QAB12346",
      purpose: null,
    });
  });

  it("builds side-by-side field diff entries marking changed fields", () => {
    const diffs = buildCorrectionDiff(
      { reference: "BNK-001", amount: 5000, purpose: "Filing fees" },
      { reference: "BNK-002", amount: 5500 },
    );
    const refDiff = diffs.find((d) => d.field === "reference");
    const amtDiff = diffs.find((d) => d.field === "amount");
    const purposeDiff = diffs.find((d) => d.field === "purpose");

    expect(refDiff?.changed).toBe(true);
    expect(refDiff?.oldValue).toBe("BNK-001");
    expect(refDiff?.newValue).toBe("BNK-002");
    expect(amtDiff?.changed).toBe(true);
    expect(purposeDiff?.changed).toBe(false);
    expect(purposeDiff?.newValue).toBe("Filing fees");
  });
});
