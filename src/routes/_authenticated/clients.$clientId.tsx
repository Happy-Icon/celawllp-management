import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, FileText } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { LoadingState, ErrorState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { PaymentDialog } from "@/components/app/payment-dialog";
import { ChargeDialog } from "@/components/app/charge-dialog";
import { Button } from "@/components/ui/button";
import { errMsg } from "@/lib/queries";
import { formatDate, formatKsh } from "@/lib/format";
import { categoryLabel, matterTotals } from "@/lib/charge-categories";
import { methodLabel } from "@/lib/payment-rules";
import { toast } from "sonner";
import { useCurrentUser } from "@/hooks/use-current-user";

export const Route = createFileRoute("/_authenticated/clients/$clientId")({
  head: () => ({
    meta: [
      { title: "Client Profile — C&E Law Firm Management System" },
      {
        name: "description",
        content: "Review one client's matters, charges, payments and outstanding balances.",
      },
      { property: "og:title", content: "Client Account Profile — C&E" },
      {
        property: "og:description",
        content: "Client matters, billing, payment history and account balances for C&E Advocates.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ClientPage,
});

function ClientPage() {
  const { clientId } = Route.useParams();
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const canAccessPrivateStorage = me?.isAdmin === true && me.assuranceLevel === "aal2";
  const q = useQuery({
    queryKey: ["client", clientId, canAccessPrivateStorage],
    queryFn: async () => {
      const paymentsQuery = canAccessPrivateStorage
        ? supabase
            .from("payments")
            .select("*, matters(matter_number, title)")
            .eq("client_id", clientId)
            .order("paid_on", { ascending: false })
        : supabase
            .from("payments")
            .select(
              "id, receipt_number, paid_on, amount, method, verification_status, matters(matter_number, title)",
            )
            .eq("client_id", clientId)
            .order("paid_on", { ascending: false });
      const [c, m, ch, p] = await Promise.all([
        supabase.from("clients").select("*").eq("id", clientId).single(),
        supabase
          .from("matters")
          .select("id, matter_number, title, matter_type, status, opened_on")
          .eq("client_id", clientId)
          .order("opened_on", { ascending: false }),
        supabase
          .from("charge_balances")
          .select("*")
          .eq("client_id", clientId)
          .order("charge_date", { ascending: false }),
        paymentsQuery,
      ]);
      for (const r of [c, m, ch, p]) if (r.error) throw r.error;
      if (!c.data) throw new Error("Client record not found.");
      return {
        client: c.data,
        matters: m.data ?? [],
        charges: ch.data ?? [],
        payments: (p.data ?? []).map((row) => ({
          ...row,
          evidence_path:
            canAccessPrivateStorage && "evidence_path" in row
              ? (row as { evidence_path: string | null }).evidence_path
              : null,
        })),
      };
    },
  });
  const refresh = () =>
    ["client", "clients", "charges", "payments", "dashboard-stats"].forEach((k) =>
      qc.invalidateQueries({ queryKey: [k] }),
    );

  if (q.isLoading) return <LoadingState />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { client, matters, charges, payments } = q.data;
  const toTotalLine = (c: (typeof charges)[number]) => ({
    category: c.category ?? "general",
    amount: c.amount ?? 0,
    amount_paid: c.amount_paid ?? 0,
    status: c.status ?? "pending",
  });
  const totals = matterTotals(charges.map(toTotalLine));
  const matterTotalsById = new Map(
    matters.map((m) => [
      m.id,
      matterTotals(charges.filter((c) => c.matter_id === m.id).map(toTotalLine)),
    ]),
  );

  const openEvidence = async (path: string) => {
    if (!canAccessPrivateStorage)
      return toast.error(
        "Private payment evidence is temporarily restricted to administrators with verified MFA.",
      );
    const { data, error } = await supabase.storage.from("documents").createSignedUrl(path, 120);
    if (error || !data) return toast.error(errMsg(error));
    window.open(data.signedUrl, "_blank", "noopener");
  };

  return (
    <div className="space-y-8">
      <div>
        <Link
          to="/clients"
          className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> All clients
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs text-muted-foreground">{client.client_number}</p>
            <h1 className="text-2xl font-semibold">{client.full_name}</h1>
            <p className="text-sm text-muted-foreground capitalize">
              {client.client_type}
              {client.phone ? ` · ${client.phone}` : ""}
              {client.email ? ` · ${client.email}` : ""}
              {client.kra_pin ? ` · KRA ${client.kra_pin}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" asChild>
              <Link to="/statements" search={{ client: clientId }}>
                <FileText className="h-4 w-4" /> Statement
              </Link>
            </Button>
            <ChargeDialog clients={[client]} clientId={clientId} onDone={refresh} />
            <PaymentDialog clients={[client]} clientId={clientId} onDone={refresh} />
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Total charges" value={formatKsh(totals.charged)} />
        <Stat label="Payments allocated" value={formatKsh(totals.paid)} />
        <Stat label="Outstanding balance" value={formatKsh(totals.outstanding)} strong />
      </div>

      <Section title="Matters" desc="Every land transaction and litigation case for this client.">
        {matters.length === 0 ? (
          <p className="text-sm text-muted-foreground">No matters yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3">No.</th>
                  <th className="pr-3">Matter</th>
                  <th className="pr-3">Type</th>
                  <th className="pr-3">Status</th>
                  <th className="pr-3 text-right">Charged</th>
                  <th className="pr-3 text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {matters.map((m) => {
                  const t = matterTotalsById.get(m.id) ?? matterTotals([]);
                  return (
                    <tr key={m.id}>
                      <td className="py-2 pr-3 font-mono text-xs">{m.matter_number}</td>
                      <td className="pr-3">
                        <Link
                          to="/matters/$matterId"
                          params={{ matterId: m.id }}
                          className="font-medium text-primary hover:underline"
                        >
                          {m.title}
                        </Link>
                      </td>
                      <td className="pr-3 capitalize">{m.matter_type}</td>
                      <td className="pr-3">
                        <StatusBadge status={m.status} />
                      </td>
                      <td className="pr-3 text-right">{formatKsh(t.charged)}</td>
                      <td className="pr-3 text-right font-medium">{formatKsh(t.outstanding)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        title="Billing & Payments — charges"
        desc="Every charge on this client's account, across all matters."
      >
        {charges.length === 0 ? (
          <p className="text-sm text-muted-foreground">No charges yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3">Date</th>
                  <th className="pr-3">Matter</th>
                  <th className="pr-3">Category</th>
                  <th className="pr-3">Description</th>
                  <th className="pr-3 text-right">Amount</th>
                  <th className="pr-3 text-right">Balance</th>
                  <th className="pr-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {charges.map((c) => {
                  const m = matters.find((x) => x.id === c.matter_id);
                  return (
                    <tr key={c.id}>
                      <td className="py-2 pr-3 whitespace-nowrap">{formatDate(c.charge_date)}</td>
                      <td className="pr-3">
                        {m ? (
                          <Link
                            to="/matters/$matterId"
                            params={{ matterId: m.id }}
                            className="text-primary hover:underline"
                          >
                            {m.matter_number}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="pr-3">{categoryLabel(c.category)}</td>
                      <td className="pr-3">{c.description}</td>
                      <td className="pr-3 text-right">{formatKsh(c.amount)}</td>
                      <td className="pr-3 text-right font-medium">{formatKsh(c.balance)}</td>
                      <td className="pr-3">
                        <StatusBadge status={c.is_overdue ? "overdue" : (c.status ?? "pending")} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Payment history" desc="Payments received from this client.">
        {payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No payments recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3">Receipt</th>
                  <th className="pr-3">Date</th>
                  <th className="pr-3">Matter</th>
                  <th className="pr-3">Method</th>
                  <th className="pr-3 text-right">Amount</th>
                  <th className="pr-3">Evidence</th>
                  <th className="pr-3">Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 font-mono text-xs">{p.receipt_number}</td>
                    <td className="pr-3 whitespace-nowrap">{formatDate(p.paid_on)}</td>
                    <td className="pr-3">
                      {p.matters ? `${p.matters.matter_number} — ${p.matters.title}` : "—"}
                    </td>
                    <td className="pr-3">{methodLabel(p.method)}</td>
                    <td className="pr-3 text-right">{formatKsh(p.amount)}</td>
                    <td className="pr-3">
                      {!canAccessPrivateStorage ? (
                        <span className="text-xs text-muted-foreground">Restricted</span>
                      ) : p.evidence_path ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => p.evidence_path && openEvidence(p.evidence_path)}
                        >
                          View
                        </Button>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="pr-3">
                      <StatusBadge
                        status={
                          p.verification_status === "pending"
                            ? "pending_verification"
                            : p.verification_status
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-lg border bg-card p-4 shadow-card">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl ${strong ? "font-semibold text-primary" : ""}`}>{value}</p>
    </div>
  );
}
function Section({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border bg-card p-4 shadow-card sm:p-6">
      <div className="mb-4">
        <h2 className="text-lg font-semibold">{title}</h2>
        {desc && <p className="text-sm text-muted-foreground">{desc}</p>}
      </div>
      {children}
    </section>
  );
}
