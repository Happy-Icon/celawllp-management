import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FileImage, Check, X, Printer, Ban } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { PaymentDialog } from "@/components/app/payment-dialog";
import { ChargeDialog } from "@/components/app/charge-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import {
  PrintableFeeNoteDialog,
  PrintableReceiptDialog,
  type PrintableFeeNoteData,
  type PrintableReceiptData,
} from "@/components/app/printable-receipt";
import { Button } from "@/components/ui/button";
import { fetchClients, filterSearch, errMsg } from "@/lib/queries";
import { formatDate, formatKsh } from "@/lib/format";
import { methodLabel } from "@/lib/payment-rules";
import { categoryLabel } from "@/lib/charge-categories";
import { useCurrentUser } from "@/hooks/use-current-user";

export const Route = createFileRoute("/_authenticated/billing")({
  validateSearch: filterSearch,
  head: () => ({
    meta: [
      { title: "Billing & Payments — C & E Law LLP" },
      {
        name: "description",
        content: "Client charges, VAT fee notes, M-Pesa evidence, receipts and balances.",
      },
    ],
  }),
  component: BillingPage,
});

const PAGE_SIZE = 50;

function BillingPage() {
  const { filter } = Route.useSearch();
  const qc = useQueryClient();
  const [chargePage, setChargePage] = useState(0);
  const [paymentPage, setPaymentPage] = useState(0);
  const [receipt, setReceipt] = useState<PrintableReceiptData | null>(null);
  const [feeNote, setFeeNote] = useState<PrintableFeeNoteData | null>(null);
  const me = useCurrentUser();
  const canVerify = !!me.data?.roles.some((r) => r === "admin" || r === "advocate");
  const isAdmin = !!me.data?.isAdmin;
  const canAccessPrivateStorage = isAdmin && me.data?.assuranceLevel === "aal2";

  const charges = useQuery({
    queryKey: ["charges", filter ?? "all", chargePage],
    queryFn: async () => {
      let query = supabase
        .from("charge_balances")
        .select("*", { count: "exact" })
        .order("charge_date", { ascending: false })
        .range(chargePage * PAGE_SIZE, chargePage * PAGE_SIZE + PAGE_SIZE - 1);

      if (filter === "outstanding") query = query.in("status", ["pending", "partially_paid"]);
      if (filter === "overdue") query = query.eq("is_overdue", true);

      const { data, error, count } = await query;
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
  });

  const payments = useQuery({
    queryKey: ["payments", paymentPage, canAccessPrivateStorage],
    queryFn: async () => {
      if (canAccessPrivateStorage) {
        const { data, error, count } = await supabase
          .from("payments")
          .select("*, clients(full_name), matters(matter_number, title)", { count: "exact" })
          .order("paid_on", { ascending: false })
          .range(paymentPage * PAGE_SIZE, paymentPage * PAGE_SIZE + PAGE_SIZE - 1);
        if (error) throw error;
        return { rows: data ?? [], total: count ?? 0 };
      }

      const { data, error, count } = await supabase
        .from("payments")
        .select(
          "id, amount, client_id, created_at, evidence_mime, matter_id, method, notes, paid_on, receipt_number, recorded_by, reference, request_id, updated_at, verification_note, verification_status, verified_at, verified_by, clients(full_name), matters(matter_number, title)",
          { count: "exact" },
        )
        .order("paid_on", { ascending: false })
        .range(paymentPage * PAGE_SIZE, paymentPage * PAGE_SIZE + PAGE_SIZE - 1);
      if (error) throw error;
      return {
        rows: (data ?? []).map((row) => ({
          ...row,
          evidence_mime: null,
          evidence_path: null,
        })),
        total: count ?? 0,
      };
    },
  });

  const clients = useQuery({ queryKey: ["clients"], queryFn: fetchClients });
  const clientName = (id: string | null) =>
    clients.data?.find((c) => c.id === id)?.full_name ?? "—";
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["charges"] });
    qc.invalidateQueries({ queryKey: ["payments"] });
    qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
  };

  const openEvidence = async (path: string) => {
    if (!canAccessPrivateStorage)
      return toast.error(
        "Private payment evidence is temporarily restricted to administrators with verified MFA.",
      );
    const { data, error } = await supabase.storage.from("documents").createSignedUrl(path, 120);
    if (error || !data) return toast.error(errMsg(error));
    window.open(data.signedUrl, "_blank", "noopener");
  };

  // Transactional RPC: rejecting a payment automatically deletes its allocations and reopens charges!
  const verify = useMutation({
    mutationFn: async ({ id, decision }: { id: string; decision: "verified" | "rejected" }) => {
      const { error } = await supabase.rpc("verify_payment", {
        _payment_id: id,
        _decision: decision,
        _note: null,
      });
      if (error) throw error;
    },
    onSuccess: (_d, vars) => {
      toast.success(
        vars.decision === "rejected"
          ? "Payment rejected and allocations reversed"
          : "Payment marked verified",
      );
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const cancelCharge = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("charges").update({ status: "cancelled" }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Charge cancelled");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const chargeRows = charges.data?.rows ?? [];
  const chargeTotal = charges.data?.total ?? 0;
  const paymentRows = payments.data?.rows ?? [];
  const paymentTotal = payments.data?.total ?? 0;

  return (
    <div className="space-y-10">
      <div>
        <PageHeader
          title="Billing & Payments"
          description={
            filter
              ? `Filtered: ${filter}`
              : "Fee notes, VAT billing register, and payment verification."
          }
          actions={
            <>
              <ChargeDialog clients={clients.data ?? []} onDone={refresh} />
              <PaymentDialog clients={clients.data ?? []} onDone={refresh} />
            </>
          }
        />

        {charges.isLoading ? (
          <LoadingState />
        ) : charges.error ? (
          <ErrorState error={charges.error} onRetry={() => charges.refetch()} />
        ) : (
          <>
            <DataTable
              rows={chargeRows}
              getId={(r) => r.id ?? ""}
              searchText={(r) =>
                [r.description, clientName(r.client_id), categoryLabel(r.category)].join(" ")
              }
              emptyTitle="No charges"
              emptyDescription="Add fees and disbursements to bill clients."
              columns={[
                { key: "date", header: "Date", cell: (r) => formatDate(r.charge_date) },
                { key: "client", header: "Client", cell: (r) => clientName(r.client_id) },
                {
                  key: "cat",
                  header: "Category",
                  cell: (r) => categoryLabel(r.category),
                  hideOnMobile: true,
                },
                {
                  key: "desc",
                  header: "Description",
                  hideOnMobile: true,
                  cell: (r) => (
                    <div>
                      <span>{r.description}</span>
                      {r.vat_applicable && (
                        <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium">
                          VAT {Number(r.vat_rate ?? 16)}%
                        </span>
                      )}
                    </div>
                  ),
                },
                {
                  key: "amt",
                  header: "Amount",
                  className: "text-right",
                  cell: (r) => formatKsh(r.amount),
                },
                {
                  key: "bal",
                  header: "Balance",
                  className: "text-right",
                  cell: (r) => <span className="font-medium">{formatKsh(r.balance)}</span>,
                },
                {
                  key: "due",
                  header: "Due",
                  cell: (r) => formatDate(r.due_date),
                  hideOnMobile: true,
                },
                {
                  key: "st",
                  header: "Status",
                  cell: (r) => (
                    <StatusBadge status={r.is_overdue ? "overdue" : (r.status ?? "pending")} />
                  ),
                },
                {
                  key: "act",
                  header: "",
                  cell: (r) => (
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Print fee note"
                        onClick={() =>
                          setFeeNote({
                            id: r.id ?? "",
                            charge_date: r.charge_date ?? "",
                            due_date: r.due_date,
                            client_name: clientName(r.client_id),
                            category: r.category,
                            description: r.description ?? "",
                            subtotal: r.subtotal,
                            vat_applicable: r.vat_applicable,
                            vat_rate: r.vat_rate,
                            vat_amount: r.vat_amount,
                            amount: r.amount ?? 0,
                            balance: r.balance ?? 0,
                            status: r.status ?? "pending",
                          })
                        }
                      >
                        <Printer className="h-4 w-4" />
                      </Button>
                      {isAdmin && r.status !== "cancelled" && r.status !== "paid" && r.id && (
                        <ConfirmDialog
                          title="Cancel this charge?"
                          description="Cancelled charges show a zero balance and are excluded from client statements."
                          confirmLabel="Cancel charge"
                          onConfirm={() => cancelCharge.mutate(r.id!)}
                          trigger={
                            <Button size="icon" variant="ghost" aria-label="Cancel charge">
                              <Ban className="h-4 w-4" />
                            </Button>
                          }
                        />
                      )}
                    </div>
                  ),
                },
              ]}
            />
            {chargeTotal > PAGE_SIZE && (
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Showing {chargePage * PAGE_SIZE + 1}–
                  {Math.min((chargePage + 1) * PAGE_SIZE, chargeTotal)} of {chargeTotal}
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={chargePage === 0}
                    onClick={() => setChargePage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={(chargePage + 1) * PAGE_SIZE >= chargeTotal}
                    onClick={() => setChargePage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <section>
        <h2 className="mb-4 text-xl font-semibold">Payment history</h2>
        {payments.isLoading ? (
          <LoadingState />
        ) : payments.error ? (
          <ErrorState error={payments.error} onRetry={() => payments.refetch()} />
        ) : (
          <>
            <DataTable
              rows={paymentRows}
              getId={(r) => r.id}
              searchText={(r) =>
                [
                  r.receipt_number,
                  r.clients?.full_name,
                  r.reference,
                  r.matters?.matter_number,
                  r.notes,
                ].join(" ")
              }
              emptyTitle="No payments recorded"
              columns={[
                {
                  key: "rc",
                  header: "Receipt",
                  cell: (r) => <span className="font-mono text-xs">{r.receipt_number}</span>,
                },
                { key: "date", header: "Date", cell: (r) => formatDate(r.paid_on) },
                { key: "client", header: "Client", cell: (r) => r.clients?.full_name ?? "—" },
                {
                  key: "matter",
                  header: "Matter",
                  cell: (r) =>
                    r.matters ? `${r.matters.matter_number} — ${r.matters.title}` : "On account",
                  hideOnMobile: true,
                },
                {
                  key: "m",
                  header: "Method",
                  cell: (r) => methodLabel(r.method),
                  hideOnMobile: true,
                },
                {
                  key: "ref",
                  header: "Reference",
                  cell: (r) => r.reference ?? "—",
                  hideOnMobile: true,
                },
                {
                  key: "amt",
                  header: "Amount",
                  className: "text-right",
                  cell: (r) => formatKsh(r.amount),
                },
                {
                  key: "ev",
                  header: "Evidence",
                  cell: (r) =>
                    !canAccessPrivateStorage ? (
                      <span className="text-xs text-muted-foreground">Restricted</span>
                    ) : r.evidence_path ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openEvidence(r.evidence_path!)}
                      >
                        <FileImage className="h-4 w-4" /> View
                      </Button>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    ),
                },
                {
                  key: "vs",
                  header: "Verification",
                  cell: (r) => (
                    <div className="flex items-center gap-1">
                      <StatusBadge
                        status={
                          r.verification_status === "pending"
                            ? "pending_verification"
                            : r.verification_status
                        }
                      />
                      {canVerify && r.verification_status === "pending" && (
                        <>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Mark verified"
                            disabled={verify.isPending}
                            onClick={() => verify.mutate({ id: r.id, decision: "verified" })}
                          >
                            <Check className="h-4 w-4" />
                          </Button>
                          <ConfirmDialog
                            title="Reject this payment?"
                            description="Rejecting this payment immediately reverses all allocations and restores the unpaid balance on affected charges."
                            confirmLabel="Reject & reverse"
                            onConfirm={() => verify.mutate({ id: r.id, decision: "rejected" })}
                            trigger={
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label="Mark rejected"
                                disabled={verify.isPending}
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            }
                          />
                        </>
                      )}
                      {r.verification_status !== "rejected" && (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label="Print receipt"
                          onClick={() =>
                            setReceipt({
                              receipt_number: r.receipt_number,
                              paid_on: r.paid_on,
                              client_name: r.clients?.full_name ?? "—",
                              matter_label: r.matters
                                ? `${r.matters.matter_number} — ${r.matters.title}`
                                : "Client Account",
                              method: r.method,
                              reference: r.reference,
                              amount: r.amount,
                              verification_status: r.verification_status,
                              notes: r.notes,
                            })
                          }
                        >
                          <Printer className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
            {paymentTotal > PAGE_SIZE && (
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Showing {paymentPage * PAGE_SIZE + 1}–
                  {Math.min((paymentPage + 1) * PAGE_SIZE, paymentTotal)} of {paymentTotal}
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={paymentPage === 0}
                    onClick={() => setPaymentPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={(paymentPage + 1) * PAGE_SIZE >= paymentTotal}
                    onClick={() => setPaymentPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <PrintableReceiptDialog receipt={receipt} onClose={() => setReceipt(null)} />
      <PrintableFeeNoteDialog feeNote={feeNote} onClose={() => setFeeNote(null)} />
    </div>
  );
}
