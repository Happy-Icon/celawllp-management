import { describe, expect, it } from "vitest";
import { verifiedActor } from "./workspace-actor";

describe("verifiedActor", () => {
  it("extracts verified UUID, assurance level, and integer issued-at timestamp", () => {
    expect(
      verifiedActor({
        userId: "11111111-1111-4111-8111-111111111101",
        claims: { aal: "aal2", iat: "2000" },
      }),
    ).toEqual({
      actorId: "11111111-1111-4111-8111-111111111101",
      assuranceLevel: "aal2",
      issuedAt: 2000,
    });
  });

  it("rejects missing or invalid actor identifiers and timestamps", () => {
    expect(() =>
      verifiedActor({ userId: "not-a-uuid", claims: { aal: "aal1", iat: 2000 } }),
    ).toThrow("Verified workspace identity is required.");
    expect(() =>
      verifiedActor({
        userId: "11111111-1111-4111-8111-111111111101",
        claims: { aal: "aal1" },
      }),
    ).toThrow("Verified workspace identity is required.");
  });
});
