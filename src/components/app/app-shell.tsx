import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard,
  CalendarCheck2,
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
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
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
import { Button } from "@/components/ui/button";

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

const adminNav = [
  { to: "/website", label: "Website CMS", icon: Globe },
  { to: "/audit-logs", label: "Audit Logs", icon: ScrollText },
  { to: "/users", label: "User Management", icon: ShieldCheck },
] as const;

export function AppShell() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <div className="flex items-center gap-2 px-1 py-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground">
              <Scale className="h-4 w-4" />
            </div>
            <div className="leading-tight group-data-[collapsible=icon]:hidden">
              <p className="font-display text-base text-sidebar-accent-foreground">C &amp; E</p>
              <p className="text-[11px] text-sidebar-foreground/70">Law Firm Management</p>
            </div>
          </div>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {coreNav.map((item) => (
                  <SidebarMenuItem key={item.to}>
                    <SidebarMenuButton asChild isActive={pathname.startsWith(item.to)} tooltip={item.label}>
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
                      <SidebarMenuButton asChild isActive={pathname.startsWith(item.to)} tooltip={item.label}>
                        <Link to={item.to}>
                          <item.icon />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={pathname.startsWith("/settings")} tooltip="Settings">
                    <Link to="/settings">
                      <Settings />
                      <span>Settings</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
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
          <div className="ml-auto flex items-center gap-3 text-sm">
            <div className="hidden text-right sm:block">
              <p className="font-medium leading-tight">{me?.profile?.full_name || me?.user.email}</p>
              <p className="text-xs capitalize text-muted-foreground">{me?.roles.join(", ") || "no role"}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={signOut} className="sm:hidden">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl p-4 sm:p-6 lg:p-8">
          {me && me.roles.length === 0 ? (
            <div className="rounded-lg border bg-card p-8 text-center">
              <h2 className="text-xl font-semibold">Account not yet authorised</h2>
              <p className="mt-2 text-sm text-muted-foreground">Ask the firm administrator to assign you a role.</p>
              <Button variant="outline" className="mt-4" onClick={signOut}>
                Sign out
              </Button>
            </div>
          ) : me?.profile && !me.profile.is_active ? (
            <div className="rounded-lg border bg-card p-8 text-center">
              <h2 className="text-xl font-semibold">Account deactivated</h2>
              <p className="mt-2 text-sm text-muted-foreground">Contact the firm administrator.</p>
              <Button variant="outline" className="mt-4" onClick={signOut}>
                Sign out
              </Button>
            </div>
          ) : (
            <Outlet />
          )}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
