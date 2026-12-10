import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { WorkspaceRole } from "@/lib/workspace-identity";
import { getManagementWorkspaceIdentity } from "@/server/modules/workspace-identity.functions";

const WORKSPACE_ROLES = new Set<WorkspaceRole>(["admin", "advocate", "secretary"]);

export function useCurrentUser() {
  return useQuery({
    queryKey: ["current-user"],
    queryFn: async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return null;

      if (import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true") {
        const workspace = await getManagementWorkspaceIdentity();
        if (workspace.userId !== user.id) {
          throw new Error("Workspace identity could not be verified.");
        }
        const roleList = workspace.roles;
        return {
          user,
          profile: {
            full_name: workspace.fullName,
            phone: null as string | null,
            title: null as string | null,
            is_active: true,
            account_status: "active",
            admin_mfa_recovery_pending: workspace.adminMfaRecoveryPending,
          },
          roles: roleList,
          isAdmin: workspace.state === "ready" && roleList.includes("admin"),
          assuranceLevel: workspace.assuranceLevel,
          workspaceState: workspace.state,
          mfaEnabled: workspace.mfaEnabled,
          firmMfaRequired: workspace.firmMfaRequired,
        };
      }

      const [{ data: profile }, { data: roles }, { data: aalData }, { data: firmMfaSetting }] =
        await Promise.all([
          supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
          supabase.from("user_roles").select("role").eq("user_id", user.id),
          supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
          supabase
            .from("app_settings")
            .select("value")
            .eq("key", "require_mfa_firm_wide")
            .maybeSingle(),
        ]);

      const roleList = (roles ?? [])
        .map((r) => r.role)
        .filter((role): role is WorkspaceRole => WORKSPACE_ROLES.has(role as WorkspaceRole));
      const assuranceLevel =
        aalData?.currentLevel === "aal1" || aalData?.currentLevel === "aal2"
          ? aalData.currentLevel
          : null;
      const hasAdminRole = roleList.includes("admin");
      const mfaEnabled = Boolean((profile as Record<string, unknown> | null)?.["mfa_enabled"]);
      const firmMfaRequired = firmMfaSetting?.value === true;
      const mfaLocked =
        (mfaEnabled || firmMfaRequired || Boolean(profile?.admin_mfa_recovery_pending)) &&
        assuranceLevel !== "aal2";

      return {
        user,
        profile,
        roles: roleList,
        isAdmin: hasAdminRole && !mfaLocked,
        assuranceLevel,
        workspaceState: mfaLocked ? ("mfa_required" as const) : ("ready" as const),
        mfaEnabled,
        firmMfaRequired,
      };
    },
    retry: 1,
    staleTime: 60_000,
  });
}
