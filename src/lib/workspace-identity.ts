export type WorkspaceRole = "admin" | "advocate" | "secretary";

export interface WorkspaceIdentityRow {
  user_id: string;
  full_name: string;
  roles: string[];
  account_status: string;
  is_active: boolean;
  admin_mfa_recovery_pending: boolean;
  admin_mfa_verified_after: Date | string;
  mfa_enabled?: boolean;
  require_mfa_firm_wide?: boolean;
}

export interface VerifiedWorkspaceClaims {
  aal?: unknown;
  iat?: unknown;
}

export type WorkspaceIdentityResult =
  | {
      state: "ready";
      userId: string;
      fullName: string;
      roles: WorkspaceRole[];
      assuranceLevel: "aal1" | "aal2" | null;
      adminMfaRecoveryPending: boolean;
      mfaEnabled: boolean;
      firmMfaRequired: boolean;
    }
  | {
      state: "mfa_required";
      userId: string;
      fullName: string;
      roles: WorkspaceRole[];
      assuranceLevel: "aal1" | "aal2" | null;
      adminMfaRecoveryPending: boolean;
      mfaEnabled: boolean;
      firmMfaRequired: boolean;
    };

const allowedRoles = new Set<WorkspaceRole>(["admin", "advocate", "secretary"]);

function hasFreshAdminAssurance(
  row: WorkspaceIdentityRow,
  claims: VerifiedWorkspaceClaims,
): boolean {
  if (claims.aal !== "aal2" || row.admin_mfa_recovery_pending) return false;

  const issuedAt =
    typeof claims.iat === "number"
      ? claims.iat
      : typeof claims.iat === "string" && /^\d+$/.test(claims.iat)
        ? Number(claims.iat)
        : Number.NaN;
  const verifiedAfter =
    row.admin_mfa_verified_after instanceof Date
      ? row.admin_mfa_verified_after.getTime()
      : Date.parse(row.admin_mfa_verified_after);

  return (
    Number.isSafeInteger(issuedAt) &&
    Number.isFinite(verifiedAfter) &&
    issuedAt > Math.floor(verifiedAfter / 1000)
  );
}

export function resolveWorkspaceIdentity(
  actorId: string,
  row: WorkspaceIdentityRow | null,
  claims: VerifiedWorkspaceClaims,
): WorkspaceIdentityResult | null {
  if (
    !row ||
    row.user_id !== actorId ||
    row.account_status !== "active" ||
    !row.is_active ||
    !Array.isArray(row.roles)
  ) {
    return null;
  }

  const roles = [
    ...new Set(
      row.roles.filter((role): role is WorkspaceRole => allowedRoles.has(role as WorkspaceRole)),
    ),
  ];
  if (roles.length === 0) return null;

  const mfaEnabled = Boolean(row.mfa_enabled);
  const firmMfaRequired = Boolean(row.require_mfa_firm_wide);
  const mfaRequired = mfaEnabled || firmMfaRequired || row.admin_mfa_recovery_pending;

  if (mfaRequired && !hasFreshAdminAssurance(row, claims)) {
    return {
      state: "mfa_required",
      userId: row.user_id,
      fullName: row.full_name,
      roles,
      assuranceLevel: claims.aal === "aal1" || claims.aal === "aal2" ? claims.aal : null,
      adminMfaRecoveryPending: row.admin_mfa_recovery_pending,
      mfaEnabled,
      firmMfaRequired,
    };
  }

  return {
    state: "ready",
    userId: row.user_id,
    fullName: row.full_name,
    roles,
    assuranceLevel: claims.aal === "aal1" || claims.aal === "aal2" ? claims.aal : null,
    adminMfaRecoveryPending: row.admin_mfa_recovery_pending,
    mfaEnabled,
    firmMfaRequired,
  };
}
