import { useEffect, useState } from "react";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard,
  CalendarCheck2,
  CalendarDays,
  ClipboardCheck,
  Users,
  Landmark,
  Gavel,
  Briefcase,
  Receipt,
  FileBarChart,
  BellRing,
  FolderOpen,
  Globe,
  ScrollText,
  ShieldCheck,
  Settings,
  LogOut,
  Scale,
  ChevronDown,
  UserCheck,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useIdleTimeout } from "@/hooks/use-idle-timeout";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AdminMfaGate } from "@/components/app/admin-mfa-gate";
import { NotificationBell } from "@/components/app/notification-bell";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InfinityLoop } from "@/components/ui/infinity-loop";
import type { WorkspaceCategoryFilter, WorkspaceTab } from "@/lib/workspace-navigation";
import { logIdleSessionExpiry } from "@/server/modules/auth-audit.functions";
import { toast } from "sonner";

const coreNav = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/consultations", label: "Consultations", icon: CalendarCheck2 },
  { to: "/clients", label: "Clients", icon: Users },
  { to: "/land", label: "Land Transactions", icon: Landmark },
  { to: "/litigation", label: "Litigation", icon: Gavel },
  { to: "/practice", label: "Other Practice Areas", icon: Briefcase },
  { to: "/billing", label: "Billing & Payments", icon: Receipt },
  { to: "/statements", label: "Statements & Reports", icon: FileBarChart },
  { to: "/reminders", label: "Lawyer Reminders", icon: BellRing },
  { to: "/documents", label: "Documents", icon: FolderOpen },
] as const;

const ROLE_LABELS: Record<string, string> = {
  admin: "Administrator",
  advocate: "Lawyer",
  secretary: "Secretary",
};

function formatWorkspaceRoles(roles: string[]): string {
  if (roles.length === 0) return "No role";
  return roles.map((role) => ROLE_LABELS[role] ?? role).join(", ");
}

const ADMIN_ONLY_MEDIATED_PATHS = new Set(["/users", "/audit-logs", "/website"]);
const LAWYER_AND_ADMIN_MEDIATED_PATHS = new Set(["/consultations"]);

const adminNav = [
  { to: "/users", label: "User Management", icon: ShieldCheck },
  { to: "/website", label: "Website CMS", icon: Globe },
  { to: "/audit-logs", label: "Audit Logs", icon: ScrollText },
] as const;

interface MediatedNavItem {
  label: string;
  to?: "/consultations";
  tab?: WorkspaceTab;
  category?: WorkspaceCategoryFilter;
  icon: typeof LayoutDashboard;
}

interface MediatedNavGroup {
  groupLabel: string;
  items: MediatedNavItem[];
}

function getMediatedNavGroups(isAdmin: boolean, isLawyer: boolean): MediatedNavGroup[] {
  if (isAdmin) {
    return [
      {
        groupLabel: "Practice",
        items: [
          { label: "Dashboard", tab: "dashboard", icon: LayoutDashboard },
          { label: "Clients", tab: "clients", icon: Users },
          { label: "Legal Files", tab: "files", icon: FolderOpen },
          { label: "Consultations", to: "/consultations", icon: CalendarCheck2 },
          { label: "Court Diary", tab: "diary", icon: CalendarDays },
        ],
      },
      {
        groupLabel: "Operations & Finance",
        items: [
          { label: "Reminders & Delivery", tab: "reminders", icon: BellRing },
          { label: "Finance & Statements", tab: "finance", icon: Receipt },
          { label: "PDF Reports", tab: "reports", icon: FileBarChart },
          { label: "Pending Approvals", tab: "approvals", icon: ClipboardCheck },
        ],
      },
    ];
  }
  if (isLawyer) {
    return [
      {
        groupLabel: "My Practice",
        items: [
          { label: "Dashboard", tab: "dashboard", icon: LayoutDashboard },
          { label: "My Clients", tab: "clients", icon: Users },
          { label: "My Legal Files", tab: "files", icon: FolderOpen },
          { label: "My Consultations", to: "/consultations", icon: CalendarCheck2 },
          { label: "My Court Diary", tab: "diary", icon: CalendarDays },
        ],
      },
      {
        groupLabel: "Court & Finance",
        items: [
          { label: "Court Reminders", tab: "reminders", icon: BellRing },
          { label: "Finance & Statements", tab: "finance", icon: Receipt },
          { label: "PDF Reports", tab: "reports", icon: FileBarChart },
          { label: "Approvals & Invitations", tab: "approvals", icon: ClipboardCheck },
        ],
      },
    ];
  }
  return [
    {
      groupLabel: "Operational Portal",
      items: [
        { label: "Dashboard", tab: "dashboard", icon: LayoutDashboard },
        { label: "Assigned Files", tab: "files", icon: FolderOpen },
        { label: "Court Diary", tab: "diary", icon: CalendarDays },
        { label: "Operational Notices", tab: "reminders", icon: BellRing },
        { label: "PDF Reports", tab: "reports", icon: FileBarChart },
        { label: "Pending Invitations", tab: "approvals", icon: ClipboardCheck },
      ],
    },
  ];
}

const WORKSPACE_TAB_BREADCRUMBS: Record<string, string> = {
  dashboard: "Dashboard",
  clients: "Clients",
  files: "Legal Files",
  diary: "Court Diary",
  finance: "Finance & Statements",
  reminders: "Reminders & Delivery",
  reports: "PDF Reports",
  approvals: "Approvals & Invitations",
};

const CATEGORY_BREADCRUMBS: Record<string, string> = {
  litigation: "Litigation",
  civil_litigation: "Civil Litigation",
  criminal_litigation: "Criminal Litigation",
  conveyancing: "Conveyancing",
  other: "Other Practice Areas",
};

function getHeaderBreadcrumb(
  pathname: string,
  currentTab: string,
  currentCategory: string,
): { section: string; detail?: string } {
  if (pathname.startsWith("/workspace")) {
    const tabLabel = WORKSPACE_TAB_BREADCRUMBS[currentTab] ?? "Dashboard";
    const categoryLabel =
      currentTab === "files" && currentCategory !== "all"
        ? CATEGORY_BREADCRUMBS[currentCategory]
        : undefined;
    return {
      section: "Workspace",
      detail: categoryLabel ? `${tabLabel} — ${categoryLabel}` : tabLabel,
    };
  }
  if (pathname.startsWith("/consultations")) return { section: "Practice", detail: "Consultations" };
  if (pathname.startsWith("/users")) return { section: "Administration", detail: "User Management" };
  if (pathname.startsWith("/website")) return { section: "Administration", detail: "Website CMS" };
  if (pathname.startsWith("/audit-logs")) return { section: "Administration", detail: "Audit Logs" };
  if (pathname.startsWith("/settings")) return { section: "Account", detail: "Settings & Security" };
  return { section: "Practice Portal" };
}

function isMediatedItemActive(
  pathname: string,
  currentTab: string,
  _currentCategory: string,
  item: MediatedNavItem,
): boolean {
  if (item.to === "/consultations") return pathname.startsWith("/consultations");
  if (pathname !== "/workspace" || currentTab !== item.tab) return false;
  return true;
}

export function AppShell() {
  const { pathname, searchStr } = useRouterState({
    select: (s) => ({
      pathname: s.location.pathname,
      searchStr: s.location.searchStr,
    }),
  });
  const searchParams = new URLSearchParams(searchStr);
  const currentWorkspaceTab = searchParams.get("tab") || "dashboard";
  const currentWorkspaceCategory = searchParams.get("category") || "all";
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);
  const {
    data: me,
    isLoading: isLoadingUser,
    isFetching: isFetchingUser,
    error: userError,
    refetch: refetchUser,
  } = useCurrentUser();
  const mediatedWorkspace = import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true";
  const isAdmin = Boolean(me?.isAdmin);
  const isLawyer = !isAdmin && Boolean(me?.roles.includes("advocate"));
  const mediatedGroups = getMediatedNavGroups(isAdmin, isLawyer);
  const breadcrumb = getHeaderBreadcrumb(pathname, currentWorkspaceTab, currentWorkspaceCategory);

  useEffect(() => {
    if (!signingOut && !isLoadingUser && !isFetchingUser && !userError && !me) {
      void navigate({ to: "/auth", replace: true });
    }
  }, [signingOut, isLoadingUser, isFetchingUser, userError, me, navigate]);

  async function signOut() {
    setSigningOut(true);
    await qc.cancelQueries();
    await supabase.auth.signOut();
    qc.clear();
    await navigate({ to: "/auth", replace: true });
  }

  const { showWarning, remainingSeconds, staySignedIn } = useIdleTimeout({
    enabled: Boolean(me) && !signingOut,
    onTimeout: async () => {
      await logIdleSessionExpiry().catch(() => undefined);
      toast.info("Signed out due to 30 minutes of inactivity.");
      await signOut();
    },
  });

  if (signingOut || isLoadingUser || (!me && isFetchingUser) || (!me && !userError)) {
    const loadingLabel = signingOut
      ? "Signing out…"
      : !me && !userError && !isLoadingUser && !isFetchingUser
        ? "Redirecting to sign in…"
        : "Loading secure workspace…";
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center bg-background px-6 text-center">
        <InfinityLoop className="h-14 w-14 text-primary" />
        <p className="mt-4 font-display text-lg font-semibold tracking-wider text-foreground">
          C <span className="text-[#c8a45c]">&amp;</span> E
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{loadingLabel}</p>
      </div>
    );
  }

  if (userError || !me) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-6">
        <div className="w-full max-w-md rounded-xl border bg-card p-8 text-center shadow-card">
          <h2 className="font-display text-xl font-semibold">Secure workspace unavailable</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Protected identity could not be verified. No workspace data has been loaded.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Button type="button" onClick={() => void refetchUser()}>
              Try again
            </Button>
            <Button type="button" variant="outline" onClick={signOut}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (me.workspaceState === "mfa_required") {
    return <AdminMfaGate />;
  }

  return (
    <SidebarProvider defaultOpen={true}>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <div className="flex items-center gap-2 px-1 py-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground">
              <Scale className="h-4 w-4" />
            </div>
            <div className="min-w-0 overflow-hidden whitespace-nowrap leading-tight transition-opacity duration-200 group-data-[collapsible=icon]:w-0 group-data-[collapsible=icon]:opacity-0">
              <p className="font-display text-base text-sidebar-accent-foreground">C &amp; E</p>
              <p className="text-[11px] text-sidebar-foreground/70">Law Firm Management</p>
            </div>
          </div>
        </SidebarHeader>
        <SidebarContent>
          {mediatedWorkspace ? (
            <>
              {mediatedGroups.map((group) => (
                <SidebarGroup key={group.groupLabel}>
                  <SidebarGroupLabel>{group.groupLabel}</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.items.map((item) => (
                        <SidebarMenuItem
                          key={`${item.to ?? item.tab ?? item.label}-${item.category ?? "default"}`}
                        >
                          <SidebarMenuButton
                            asChild
                            isActive={isMediatedItemActive(
                              pathname,
                              currentWorkspaceTab,
                              currentWorkspaceCategory,
                              item,
                            )}
                            tooltip={item.label}
                          >
                            {item.to === "/consultations" ? (
                              <Link to="/consultations">
                                <item.icon />
                                <span>{item.label}</span>
                              </Link>
                            ) : (
                              <Link
                                to="/workspace"
                                search={
                                  item.category
                                    ? { tab: item.tab ?? "files", category: item.category }
                                    : { tab: item.tab ?? "dashboard" }
                                }
                              >
                                <item.icon />
                                <span>{item.label}</span>
                              </Link>
                            )}
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}

              {me?.isAdmin && (
                <SidebarGroup>
                  <SidebarGroupLabel>Administration</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {adminNav.map((item) => (
                        <SidebarMenuItem key={item.to}>
                          <SidebarMenuButton
                            asChild
                            isActive={pathname.startsWith(item.to)}
                            tooltip={item.label}
                          >
                            <Link to={item.to}>
                              <item.icon />
                              <span>{item.label}</span>
                            </Link>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              )}

              <SidebarGroup>
                <SidebarGroupLabel>Account</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        asChild
                        isActive={pathname.startsWith("/settings")}
                        tooltip="Settings & Security"
                      >
                        <Link to="/settings">
                          <Settings />
                          <span>Settings &amp; Security</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </>
          ) : (
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  {coreNav.map((item) => (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton
                        asChild
                        isActive={pathname.startsWith(item.to)}
                        tooltip={item.label}
                      >
                        <Link to={item.to}>
                          <item.icon />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                  {me?.isAdmin &&
                    adminNav.map((item) => (
                      <SidebarMenuItem key={item.to}>
                        <SidebarMenuButton
                          asChild
                          isActive={pathname.startsWith(item.to)}
                          tooltip={item.label}
                        >
                          <Link to={item.to}>
                            <item.icon />
                            <span>{item.label}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname.startsWith("/settings")}
                      tooltip="Settings"
                    >
                      <Link to="/settings">
                        <Settings />
                        <span>Settings</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )}
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={signOut} tooltip="Sign out">
                <LogOut />
                <span>Sign out</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <header className="no-print sticky top-0 z-10 flex h-14 items-center gap-3 border-b bg-card/90 px-4 backdrop-blur">
          <SidebarTrigger />
          <div className="flex min-w-0 items-center gap-1.5 text-sm">
            <span className="truncate text-muted-foreground">{breadcrumb.section}</span>
            {breadcrumb.detail && (
              <>
                <span className="text-muted-foreground/60">/</span>
                <span className="truncate font-medium text-foreground">{breadcrumb.detail}</span>
              </>
            )}
          </div>
          <div className="ml-auto flex items-center gap-2 text-sm">
            {mediatedWorkspace && me?.profile?.account_status === "active" && me.roles.length > 0 && (
              <NotificationBell />
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-9 gap-2 px-2.5 text-left"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <UserCheck className="h-3.5 w-3.5" />
                  </span>
                  <span className="hidden leading-tight sm:block">
                    <span className="block max-w-[160px] truncate text-xs font-medium text-foreground">
                      {me?.profile?.full_name || me?.user.email}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      {formatWorkspaceRoles(me?.roles ?? [])}
                    </span>
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <p className="truncate text-sm font-medium">
                    {me?.profile?.full_name || me?.user.email}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {formatWorkspaceRoles(me?.roles ?? [])}
                  </p>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void navigate({ to: "/settings" })}>
                  <Settings className="h-4 w-4" />
                  Settings &amp; Security
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={signOut} className="text-destructive focus:text-destructive">
                  <LogOut className="h-4 w-4" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl p-4 sm:p-6 lg:p-8">
          {me?.profile && (!me.profile.is_active || me.profile.account_status !== "active") ? (
            <div className="rounded-lg border bg-card p-8 text-center">
              <h2 className="text-xl font-semibold">Account access is not active</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {me.profile.account_status === "pending"
                  ? "Your account is awaiting firm approval."
                  : me.profile.account_status === "rejected"
                    ? "Your application was not approved. Contact the firm or submit a new application."
                    : "Contact the firm administrator."}
              </p>
              {(me.profile.account_status === "pending" ||
                me.profile.account_status === "rejected") && (
                <p className="mt-3 text-sm">
                  <Link
                    to="/lawyer-application"
                    className="font-medium text-primary hover:underline"
                  >
                    Continue or submit a lawyer application
                  </Link>
                </p>
              )}
              <Button variant="outline" className="mt-4" onClick={signOut}>
                Sign out
              </Button>
            </div>
          ) : me && me.roles.length === 0 ? (
            <div className="rounded-lg border bg-card p-8 text-center">
              <h2 className="text-xl font-semibold">No firm role is assigned</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                This account cannot access protected firm data. Submit a lawyer application or
                contact the firm administrator.
              </p>
              <Link
                to="/lawyer-application"
                className="mt-3 inline-block text-sm font-medium text-primary hover:underline"
              >
                Submit a lawyer application
              </Link>
              <Button variant="outline" className="mt-4 block mx-auto" onClick={signOut}>
                Sign out
              </Button>
            </div>
          ) : me && !mediatedWorkspace && !me.isAdmin && !me.roles.includes("advocate") ? (
            <div className="rounded-lg border bg-card p-8 text-center">
              <h2 className="text-xl font-semibold">Secretary workspace is not available yet</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                This account has no matter or document access by default. File-specific secretary
                access will be enabled only through explicit assignments.
              </p>
              <Button variant="outline" className="mt-4" onClick={signOut}>
                Sign out
              </Button>
            </div>
          ) : mediatedWorkspace &&
            ((!me.isAdmin && ADMIN_ONLY_MEDIATED_PATHS.has(pathname)) ||
              (!me.isAdmin &&
                !me.roles.includes("advocate") &&
                LAWYER_AND_ADMIN_MEDIATED_PATHS.has(pathname))) ? (
            <div className="rounded-lg border bg-card p-8 text-center">
              <h2 className="text-xl font-semibold">Restricted operational scope</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                This section is outside your authorised firm role permissions.
              </p>
              <Button
                variant="outline"
                className="mt-4"
                onClick={() => navigate({ to: "/workspace", search: { tab: "dashboard" } })}
              >
                Return to Workspace
              </Button>
            </div>
          ) : (
            <Outlet />
          )}
        </main>
      </SidebarInset>

      <Dialog open={showWarning} onOpenChange={(open) => { if (!open) staySignedIn(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Session expiring soon due to inactivity</DialogTitle>
            <DialogDescription>
              For legal confidentiality, inactive sessions automatically sign out after 30 minutes.
              You will be signed out in {Math.floor(remainingSeconds / 60)}:
              {String(remainingSeconds % 60).padStart(2, "0")}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={signOut}>
              Sign Out Now
            </Button>
            <Button type="button" onClick={staySignedIn}>
              Stay Signed In
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SidebarProvider>
  );
}
