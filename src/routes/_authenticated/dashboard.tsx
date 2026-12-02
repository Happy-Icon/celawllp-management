import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Users, Landmark, Gavel, Wallet, AlertTriangle, FileClock, CalendarClock, BellRing } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { formatKsh, formatDate } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — C&E Law Firm Management System" }, { name: "description", content: "Overview of C&E clients, matters, billing and upcoming work." }, { property: "og:title", content: "Firm Dashboard — C&E" }, { property: "og:description", content: "A practice overview of clients, matters, billing and deadlines." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Dashboard,
});

type Stats = { clients: number; active_land: number; active_litigation: number; outstanding: number; overdue: number; titles_pending: number; upcoming_court: number; reminders_due: number };

function Dashboard() {
  const q = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("dashboard_stats");
      if (error) throw error;
      return data as unknown as Stats;
    },
  });

  const cards = q.data ? [
    { label: "Registered clients", value: q.data.clients, icon: Users, to: "/clients", search: {} },
    { label: "Active land transactions", value: q.data.active_land, icon: Landmark, to: "/land", search: { filter: "active" } },
    { label: "Active litigation", value: q.data.active_litigation, icon: Gavel, to: "/litigation", search: { filter: "active" } },
    { label: "Outstanding balances", value: formatKsh(q.data.outstanding), icon: Wallet, to: "/billing", search: { filter: "outstanding" } },
    { label: "Overdue billing items", value: q.data.overdue, icon: AlertTriangle, to: "/billing", search: { filter: "overdue" }, alert: q.data.overdue > 0 },
    { label: "Land titles pending", value: q.data.titles_pending, icon: FileClock, to: "/land", search: { filter: "titles_pending" } },
    { label: "Court attendances (14 days)", value: q.data.upcoming_court, icon: CalendarClock, to: "/litigation", search: { filter: "upcoming_court" } },
    { label: "Reminders due", value: q.data.reminders_due, icon: BellRing, to: "/reminders", search: { filter: "due" }, alert: q.data.reminders_due > 0 },
  ] as const : [];

  return (
    <div>
      <PageHeader title="Dashboard" description={`Today, ${formatDate(new Date())} · Nairobi`} />
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map((c) => (
            <Link key={c.label} to={c.to} search={c.search as never}
              className="group rounded-lg border bg-card p-5 shadow-card transition hover:-translate-y-0.5 hover:border-ring">
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">{c.label}</span>
                <span className={`flex h-9 w-9 items-center justify-center rounded-md ${"alert" in c && c.alert ? "bg-destructive/10 text-destructive" : "bg-accent text-accent-foreground"}`}>
                  <c.icon className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-display text-3xl font-semibold text-foreground">{c.value}</p>
              <p className="mt-1 text-xs text-info opacity-0 transition group-hover:opacity-100">View list →</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
