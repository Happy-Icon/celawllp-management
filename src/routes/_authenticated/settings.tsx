import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BellRing, Building2, Calendar, ShieldCheck, User } from "lucide-react";
import { PageHeader } from "@/components/app/states";
import { Badge } from "@/components/ui/badge";
import { useCurrentUser } from "@/hooks/use-current-user";
import { TIMEZONE } from "@/lib/format";
import { GOOGLE_CALENDAR_SYNC_ENABLED } from "@/lib/google-calendar-config";
import { readReminderScheduleSettings } from "@/server/modules/reminders.functions";
import { ReminderScheduleSettingsCard } from "@/components/app/workspace/reminder-schedule-settings-card";
import { ProfileSection } from "@/components/app/settings/profile-section";
import { SecuritySection } from "@/components/app/settings/security-section";
import { IntegrationsSection } from "@/components/app/settings/integrations-section";
import { FirmWorkflowsSection } from "@/components/app/settings/firm-workflows-section";

type SettingsSectionId = "profile" | "security" | "integrations" | "firm" | "reminders";

const VALID_SECTIONS = new Set<SettingsSectionId>([
  "profile",
  "security",
  "integrations",
  "firm",
  "reminders",
]);

export const Route = createFileRoute("/_authenticated/settings")({
  validateSearch: (search: Record<string, unknown>): { section?: SettingsSectionId } => {
    const raw = typeof search.section === "string" ? (search.section as SettingsSectionId) : undefined;
    return raw && VALID_SECTIONS.has(raw) ? { section: raw } : {};
  },
  head: () => ({
    meta: [
      { title: "Settings & Security — C & E Law LLP" },
      {
        name: "description",
        content: "Manage your profile, security, integrations, and firm configuration.",
      },
    ],
  }),
  component: SettingsPage,
});

interface SettingsNavItem {
  id: SettingsSectionId;
  label: string;
  subtitle: string;
  icon: typeof User;
  badge?: string;
}

function SettingsPage() {
  const { data: me } = useCurrentUser();
  const navigate = Route.useNavigate();
  const { section: searchSection } = Route.useSearch();
  const scheduleSettingsQuery = useQuery({
    queryKey: ["workspace-reminder-schedule-settings"],
    enabled: Boolean(me?.isAdmin),
    queryFn: () => readReminderScheduleSettings(),
  });

  const sections: SettingsNavItem[] = [
    {
      id: "profile",
      label: "Profile & Account",
      subtitle: "Identity, title & phone",
      icon: User,
    },
    {
      id: "security",
      label: "Security & MFA",
      subtitle: "Email OTP & authenticator",
      icon: ShieldCheck,
      badge: me?.mfaEnabled ? "MFA On" : undefined,
    },
    ...(GOOGLE_CALENDAR_SYNC_ENABLED
      ? [
          {
            id: "integrations" as const,
            label: "Integrations",
            subtitle: "Google Calendar diary sync",
            icon: Calendar,
          },
        ]
      : []),
    ...(me?.isAdmin
      ? [
          {
            id: "firm" as const,
            label: "Firm & Workflows",
            subtitle: "VAT, seats & practice setup",
            icon: Building2,
            badge: "Admin",
          },
          {
            id: "reminders" as const,
            label: "Reminder Cadence",
            subtitle: "Lead days & EAT dispatch",
            icon: BellRing,
            badge: "Admin",
          },
        ]
      : []),
  ];

  const resolvedSection: SettingsSectionId =
    searchSection && sections.some((s) => s.id === searchSection) ? searchSection : "profile";

  function setActiveSection(id: SettingsSectionId) {
    void navigate({
      to: "/settings",
      search: id === "profile" ? {} : { section: id },
      replace: true,
    });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="Settings & Security"
        description="Manage your workspace profile, authenticator security, calendar integrations, and firm defaults."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="font-normal">
              Currency: KSh
            </Badge>
            <Badge variant="outline" className="font-normal">
              {TIMEZONE}
            </Badge>
          </div>
        }
      />

      <nav aria-label="Settings sections" className="flex gap-2 overflow-x-auto pb-1 lg:hidden">
        {sections.map((section) => {
          const isActive = resolvedSection === section.id;
          return (
            <button
              key={section.id}
              type="button"
              onClick={() => setActiveSection(section.id)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? "border-primary bg-primary text-primary-foreground shadow-xs"
                  : "bg-card text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <section.icon className="h-4 w-4" />
              <span>{section.label}</span>
              {section.badge && (
                <Badge
                  variant={isActive ? "secondary" : "outline"}
                  className="px-1.5 py-0 text-[10px]"
                >
                  {section.badge}
                </Badge>
              )}
            </button>
          );
        })}
      </nav>

      <div className="grid items-start gap-6 lg:grid-cols-[248px_1fr]">
        <aside className="hidden lg:sticky lg:top-20 lg:block">
          <nav
            aria-label="Settings sections desktop"
            className="space-y-1 rounded-xl border bg-card p-2 shadow-card"
          >
            {sections.map((section) => {
              const isActive = resolvedSection === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => setActiveSection(section.id)}
                  className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                    isActive
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-foreground hover:bg-muted/60"
                  }`}
                >
                  <section.icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      isActive ? "text-primary-foreground" : "text-muted-foreground"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{section.label}</span>
                      {section.badge && (
                        <Badge
                          variant={isActive ? "secondary" : "outline"}
                          className="shrink-0 px-1.5 py-0 text-[10px]"
                        >
                          {section.badge}
                        </Badge>
                      )}
                    </div>
                    <p
                      className={`truncate text-xs ${
                        isActive ? "text-primary-foreground/80" : "text-muted-foreground"
                      }`}
                    >
                      {section.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </nav>
        </aside>

        <section aria-live="polite" className="min-w-0">
          {resolvedSection === "profile" && <ProfileSection />}
          {resolvedSection === "security" && <SecuritySection />}
          {resolvedSection === "integrations" && GOOGLE_CALENDAR_SYNC_ENABLED && (
            <IntegrationsSection />
          )}
          {resolvedSection === "firm" && me?.isAdmin && <FirmWorkflowsSection />}
          {resolvedSection === "reminders" && me?.isAdmin && (
            <ReminderScheduleSettingsCard
              settings={scheduleSettingsQuery.data}
              isLoading={scheduleSettingsQuery.isLoading}
              defaultExpanded={true}
            />
          )}
        </section>
      </div>
    </div>
  );
}
