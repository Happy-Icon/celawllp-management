import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Users,
  Landmark,
  Gavel,
  Briefcase,
  Wallet,
  AlertTriangle,
  FileClock,
  CalendarClock,
  BellRing,
  CalendarCheck2,
  ClipboardCheck,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { useCurrentUser } from "@/hooks/use-current-user";
import { formatKsh, formatDate } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — C & E Law LLP" },
      { name: "description", content: "Overview of consultations, clients, matters, billing, and upcoming court dates." },
    ],
  }),
  component: Dashboard,
});

type Stats = {
  total_clients: number;
  active_land_matters: number;
  land_titles_pending: number;
  active_litigation_matters: number;
  active_other_matters: number;
  upcoming_court_dates: number;
  pending_consultations: number;
  outstanding_balance: number;
  overdue_charges: number;
  pending_payment_verifications: number;
  reminders_due: number;
};

function Dashboard() {
  const { data: me } = useCurrentUser();
  const isScopedAdvocate = Boolean(me && !me.isAdmin && me.roles.includes("advocate") && !me.roles.includes("staff"));
  const q = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("dashboard_stats");
      if (error) throw error;
      return data as unknown as Stats;
    },
  });

  const cards = q.data
    ? ([
        {
          label: "Pending consultations",
          value: q.data.pending_consultations,
          icon: CalendarCheck2,
          to: "/consultations",
          search: {},
          alert: q.data.pending_consultations > 0,
        },
        { label: "Registered clients", value: q.data.total_clients, icon: Users, to: "/clients", search: {} },
        { label: "Active land matters", value: q.data.active_land_matters, icon: Landmark, to: "/land", search: { filter: "active" } },
        {
          label: "Active litigation",
          value: q.data.active_litigation_matters,
          icon: Gavel,
          to: "/litigation",
          search: { filter: "active" },
        },
        {
          label: "Other practice matters",
          value: q.data.active_other_matters,
          icon: Briefcase,
          to: "/practice",
          search: { filter: "active" },
        },
        {
          label: "Outstanding balances",
          value: formatKsh(q.data.outstanding_balance),
          icon: Wallet,
          to: "/billing",
          search: { filter: "outstanding" },
        },
        {
          label: "Overdue charges",
          value: q.data.overdue_charges,
          icon: AlertTriangle,
          to: "/billing",
          search: { filter: "overdue" },
          alert: q.data.overdue_charges > 0,
        },
        {
          label: "Payments awaiting verification",
          value: q.data.pending_payment_verifications,
          icon: ClipboardCheck,
          to: "/billing",
          search: {},
          alert: q.data.pending_payment_verifications > 0,
        },
        {
          label: "Land titles pending",
          value: q.data.land_titles_pending,
          icon: FileClock,
          to: "/land",
          search: { filter: "titles_pending" },
        },
        {
          label: "Court attendances (14 days)",
          value: q.data.upcoming_court_dates,
          icon: CalendarClock,
          to: "/litigation",
          search: { filter: "upcoming_court" },
        },
        {
          label: "Reminders due (7 days)",
          value: q.data.reminders_due,
          icon: BellRing,
          to: "/reminders",
          search: { filter: "due" },
          alert: q.data.reminders_due > 0,
        },
      ] as const)
    : [];

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description={`${isScopedAdvocate ? "Your Assigned Matters & Schedule" : "Firm-Wide Overview"} · Today, ${formatDate(new Date())} · Africa/Nairobi`}
      />
      {q.isLoading ? (
        <LoadingState />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map((c) => (
            <Link
              key={c.label}
              to={c.to}
              search={c.search as never}
              className="group rounded-lg border bg-card p-5 shadow-card transition hover:-translate-y-0.5 hover:border-ring"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">{c.label}</span>
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-md ${
                    "alert" in c && c.alert ? "bg-destructive/10 text-destructive" : "bg-accent text-accent-foreground"
                  }`}
                >
                  <c.icon className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-display text-3xl font-semibold text-foreground">{c.value}</p>
              <p className="mt-1 text-xs text-info opacity-0 transition group-hover:opacity-100">View list &rarr;</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
