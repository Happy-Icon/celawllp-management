import { describe, expect, it } from "vitest";
import { resolveWorkspaceIdentity, type WorkspaceIdentityRow } from "./workspace-identity";

const actorId = "11111111-1111-4111-8111-111111111102";
const activeAdvocate: WorkspaceIdentityRow = {
  user_id: actorId,
  full_name: "Active Lawyer",
  roles: ["advocate"],
  account_status: "active",
  is_active: true,
  admin_mfa_recovery_pending: false,
  admin_mfa_verified_after: new Date("2026-01-01T00:00:00Z"),
};

describe("resolveWorkspaceIdentity", () => {
  it("returns only the active user's permitted identity and roles", () => {
    expect(
      resolveWorkspaceIdentity(actorId, activeAdvocate, { aal: "aal1", iat: 2_000_000_000 }),
    ).toEqual({
      state: "ready",
      userId: actorId,
      fullName: "Active Lawyer",
      roles: ["advocate"],
      assuranceLevel: "aal1",
      adminMfaRecoveryPending: false,
      mfaEnabled: false,
      firmMfaRequired: false,
    });
  });

  it.each([
    ["pending", { ...activeAdvocate, account_status: "pending" }],
    ["rejected", { ...activeAdvocate, account_status: "rejected" }],
    ["suspended", { ...activeAdvocate, account_status: "suspended" }],
    ["inactive", { ...activeAdvocate, is_active: false }],
    ["unmapped staff", { ...activeAdvocate, roles: ["staff"] }],
  ])("denies %s accounts", (_state, row) => {
    expect(resolveWorkspaceIdentity(actorId, row, { aal: "aal2", iat: 2_000_000_000 })).toBeNull();
  });

  it("rejects a row for a different actor", () => {
    expect(
      resolveWorkspaceIdentity("11111111-1111-4111-8111-111111111103", activeAdvocate, {
        aal: "aal1",
      }),
    ).toBeNull();
  });

  it("allows an administrator at AAL1 when optional MFA is disabled", () => {
    const admin: WorkspaceIdentityRow = {
      ...activeAdvocate,
      roles: ["admin"],
      mfa_enabled: false,
      require_mfa_firm_wide: false,
    };
    expect(resolveWorkspaceIdentity(actorId, admin, { aal: "aal1", iat: 2_000_000_000 })).toEqual({
      state: "ready",
      userId: actorId,
      fullName: "Active Lawyer",
      roles: ["admin"],
      assuranceLevel: "aal1",
      adminMfaRecoveryPending: false,
      mfaEnabled: false,
      firmMfaRequired: false,
    });
  });

  it("requires fresh AAL2 when per-user MFA or firm-wide MFA is enabled, or recovery is pending", () => {
    const adminMfaOn: WorkspaceIdentityRow = {
      ...activeAdvocate,
      roles: ["admin"],
      mfa_enabled: true,
      require_mfa_firm_wide: false,
    };
    expect(
      resolveWorkspaceIdentity(actorId, adminMfaOn, { aal: "aal1", iat: 2_000_000_000 }),
    ).toEqual({
      state: "mfa_required",
      userId: actorId,
      fullName: "Active Lawyer",
      roles: ["admin"],
      assuranceLevel: "aal1",
      adminMfaRecoveryPending: false,
      mfaEnabled: true,
      firmMfaRequired: false,
    });
    expect(
      resolveWorkspaceIdentity(
        actorId,
        { ...activeAdvocate, require_mfa_firm_wide: true },
        { aal: "aal1", iat: 2_000_000_000 },
      ),
    ).toEqual({
      state: "mfa_required",
      userId: actorId,
      fullName: "Active Lawyer",
      roles: ["advocate"],
      assuranceLevel: "aal1",
      adminMfaRecoveryPending: false,
      mfaEnabled: false,
      firmMfaRequired: true,
    });
    expect(
      resolveWorkspaceIdentity(actorId, adminMfaOn, { aal: "aal2", iat: 1_767_225_600 }),
    ).toEqual({
      state: "mfa_required",
      userId: actorId,
      fullName: "Active Lawyer",
      roles: ["admin"],
      assuranceLevel: "aal2",
      adminMfaRecoveryPending: false,
      mfaEnabled: true,
      firmMfaRequired: false,
    });
    expect(
      resolveWorkspaceIdentity(
        actorId,
        { ...adminMfaOn, admin_mfa_recovery_pending: true },
        { aal: "aal2", iat: 2_000_000_000 },
      ),
    ).toEqual({
      state: "mfa_required",
      userId: actorId,
      fullName: "Active Lawyer",
      roles: ["admin"],
      assuranceLevel: "aal2",
      adminMfaRecoveryPending: true,
      mfaEnabled: true,
      firmMfaRequired: false,
    });
  });

  it("allows an administrator with fresh AAL2 when MFA is enabled", () => {
    const admin: WorkspaceIdentityRow = {
      ...activeAdvocate,
      roles: ["admin"],
      mfa_enabled: true,
      require_mfa_firm_wide: true,
    };
    expect(resolveWorkspaceIdentity(actorId, admin, { aal: "aal2", iat: 2_000_000_000 })).toEqual({
      state: "ready",
      userId: actorId,
      fullName: "Active Lawyer",
      roles: ["admin"],
      assuranceLevel: "aal2",
      adminMfaRecoveryPending: false,
      mfaEnabled: true,
      firmMfaRequired: true,
    });
  });
});
