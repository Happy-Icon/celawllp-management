import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ArrowLeft, Plus, FileText } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { LoadingState, ErrorState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { CalendarConflictBanner } from "@/components/app/calendar-conflict-banner";
import { PaymentDialog } from "@/components/app/payment-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errMsg, fetchProfiles } from "@/lib/queries";
import { formatDate, formatDateTime, formatKsh, todayNairobi, toNairobiIso } from "@/lib/format";
import {
  categoriesForMatter,
  categoryLabel,
  matterTotals,
  validateOtherExpense,
  type MatterType,
} from "@/lib/charge-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { syncCalendarEntity } from "@/lib/google-calendar.functions";

export const Route = createFileRoute("/_authenticated/matters/$matterId")({
  head: () => ({
    meta: [
      { title: "Matter Details — C&E Law Firm Management System" },
      {
        name: "description",
        content: "Review matter charges, court activity, payments and documents.",
      },
      { property: "og:title", content: "Matter Details — C&E" },
      {
        property: "og:description",
        content: "Court activity, matter billing, payments and records for C&E Advocates.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MatterPage,
});

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const okAmount = (v: string, allowZero = false) => AMOUNT.test(v) && (allowZero || Number(v) > 0);

function MatterPage() {
  const { matterId } = Route.useParams();
  const qc = useQueryClient();
  const me = useCurrentUser();
  const roles = me.data?.roles ?? [];
  const isAdmin = roles.includes("admin");
  const canAccessPrivateStorage = me.data?.isAdmin === true && me.data.assuranceLevel === "aal2";
  const canSetFee = isAdmin || roles.includes("advocate");

  const q = useQuery({
    queryKey: ["matter", matterId, canAccessPrivateStorage],
    queryFn: async () => {
      const filingsQuery = canAccessPrivateStorage
        ? supabase.from("court_filings").select("*").eq("matter_id", matterId).order("filed_on")
        : supabase
            .from("court_filings")
            .select("id, matter_id, filed_on, description, fee, notes, created_at, created_by")
            .eq("matter_id", matterId)
            .order("filed_on");
      const [m, ch, att, fil, docs] = await Promise.all([
        supabase
          .from("matters")
          .select(
            "*, clients(id, full_name, client_number), litigation_matters(*), land_transactions(*), advocate:profiles!matters_responsible_advocate_fkey(full_name)",
          )
          .eq("id", matterId)
          .single(),
        supabase.from("charge_balances").select("*").eq("matter_id", matterId).order("charge_date"),
        supabase
          .from("court_attendances")
          .select("*, lawyer:profiles!court_attendances_attending_advocate_fkey(full_name)")
          .eq("matter_id", matterId)
          .order("scheduled_at"),
        filingsQuery,
        canAccessPrivateStorage
          ? supabase
              .from("documents")
              .select("*")
              .eq("matter_id", matterId)
              .order("created_at", { ascending: false })
          : Promise.resolve({ data: [], error: null }),
      ]);
      for (const r of [m, ch, att, fil, docs]) if (r.error) throw r.error;
      const chargeIds = (ch.data ?? []).map((c) => c.id!);
      const allocs = chargeIds.length
        ? await supabase
            .from("payment_allocations")
            .select(
              "amount, charge_id, created_at, payments(receipt_number, paid_on, method, verification_status)",
            )
            .in("charge_id", chargeIds)
            .order("created_at")
        : { data: [], error: null };
      if (allocs.error) throw allocs.error;
      const ids = [
        matterId,
        ...chargeIds,
        ...(att.data ?? []).map((a) => a.id),
        ...(fil.data ?? []).map((f) => f.id),
      ];
      const audit = await supabase
        .from("audit_logs")
        .select("id, table_name, action, created_at, actor")
        .in("record_id", ids)
        .order("created_at", { ascending: false })
        .limit(50);
      return {
        matter: m.data!,
        charges: ch.data ?? [],
        attendances: att.data ?? [],
        filings: (fil.data ?? []).map((row) => ({
          ...row,
          receipt_path:
            canAccessPrivateStorage && "receipt_path" in row
              ? (row as { receipt_path: string | null }).receipt_path
              : null,
        })),
        allocations: allocs.data ?? [],
        docs: docs.data ?? [],
        audit: audit.error ? null : audit.data,
      };
    },
  });
  const profiles = useQuery({ queryKey: ["profiles"], queryFn: fetchProfiles });
  const refresh = () =>
    ["matter", "charges", "payments", "dashboard-stats", "court-attendances"].forEach((k) =>
      qc.invalidateQueries({ queryKey: [k] }),
    );

  if (q.isLoading) return <LoadingState />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { matter, charges, attendances, filings, allocations, docs, audit } = q.data;
  const client = matter.clients!;
  const isLit = matter.matter_type === "litigation";
  const totals = matterTotals(
    charges.map((c) => ({
      category: c.category!,
      amount: c.amount!,
      amount_paid: c.amount_paid!,
      status: c.status!,
    })),
  );
  const instruction = charges.find(
    (c) => c.category === "instruction_fee" && c.status !== "cancelled",
  );
  const chargeFor = (key: "court_attendance_id" | "court_filing_id", id: string) =>
    charges.find((c) => c[key] === id);
  const others = charges.filter(
    (c) => !["instruction_fee", "attendance_fee", "filing_fee"].includes(c.category ?? ""),
  );
  const lit = matter.litigation_matters;
  const payBtn = (c: (typeof charges)[number]) =>
    c.status === "pending" || c.status === "partially_paid" ? (
      <PaymentDialog
        small
        label="Pay"
        clients={[client]}
        clientId={client.id}
        matterId={matterId}
        chargeId={c.id!}
        onDone={refresh}
      />
    ) : null;
  const chargeCell = (c?: (typeof charges)[number]) =>
    c ? (
      <span className="inline-flex items-center gap-2">
        <StatusBadge status={c.status!} />
        {Number(c.balance) > 0 && c.status !== "cancelled" && (
          <span className="text-xs text-muted-foreground">bal {formatKsh(c.balance)}</span>
        )}
      </span>
    ) : (
      <span className="text-xs text-muted-foreground">No fee</span>
    );

  const openDoc = async (path: string) => {
    if (!canAccessPrivateStorage)
      return toast.error(
        "Private files are temporarily restricted to administrators with verified MFA.",
      );
    const { data, error } = await supabase.storage.from("documents").createSignedUrl(path, 120);
    if (error || !data) return toast.error(errMsg(error));
    window.open(data.signedUrl, "_blank", "noopener");
  };

  return (
    <div className="space-y-8">
      <div>
        <Link
          to={isLit ? "/litigation" : matter.matter_type === "land" ? "/land" : "/practice"}
          className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs text-muted-foreground">{matter.matter_number}</p>
            <h1 className="text-2xl font-semibold">{matter.title}</h1>
            <p className="text-sm text-muted-foreground">
              {client.full_name} ({client.client_number})
              {lit?.case_number ? ` · ${lit.case_number}` : ""}
              {lit?.court ? ` · ${lit.court}` : ""}
              {matter.advocate?.full_name ? ` · ${matter.advocate.full_name}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge status={matter.status} />
            <PaymentDialog
              clients={[client]}
              clientId={client.id}
              matterId={matterId}
              onDone={refresh}
            />
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Total charges" value={formatKsh(totals.charged)} />
        <Stat label="Payments allocated" value={formatKsh(totals.paid)} />
        <Stat label="Outstanding balance" value={formatKsh(totals.outstanding)} strong />
      </div>

      {isLit && (
        <>
          <Section
            title="Instruction fee"
            desc="Fixed for this matter. Attendances and filings never change it."
            action={
              !instruction && canSetFee ? (
                <InstructionFeeDialog matterId={matterId} clientId={client.id} onDone={refresh} />
              ) : instruction && isAdmin ? (
                <InstructionFeeDialog
                  matterId={matterId}
                  clientId={client.id}
                  existing={{
                    id: instruction.id!,
                    amount: String(instruction.amount),
                    paid: Number(instruction.amount_paid),
                  }}
                  onDone={refresh}
                />
              ) : null
            }
          >
            {instruction ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-4">
                <div>
                  <p className="text-xl font-semibold">{formatKsh(instruction.amount)}</p>
                  <p className="text-xs text-muted-foreground">
                    Set {formatDate(instruction.charge_date)} · paid{" "}
                    {formatKsh(instruction.amount_paid)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {chargeCell(instruction)}
                  {payBtn(instruction)}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {canSetFee
                  ? "No instruction fee set yet."
                  : "No instruction fee set yet. An administrator or advocate can set it."}
              </p>
            )}
          </Section>

          <Section
            title="Court attendance register"
            desc={`Each attendance is billed separately. Total attendance fees: ${formatKsh(totals.byCategory.attendance_fee ?? 0)}`}
            action={
              <AttendanceDialog
                matterId={matterId}
                profiles={profiles.data ?? []}
                onDone={refresh}
              />
            }
          >
            <Table
              head={["Date", "Court / location", "Purpose", "Lawyer", "Fee", "Payment", ""]}
              empty="No attendances recorded."
              rows={attendances.map((a) => {
                const c = chargeFor("court_attendance_id", a.id);
                return [
                  a.id,
                  formatDateTime(a.scheduled_at),
                  a.court ?? "—",
                  <span key="p" className="capitalize">
                    {a.purpose}
                    {a.notes ? (
                      <span className="block text-xs normal-case text-muted-foreground">
                        {a.notes}
                      </span>
                    ) : null}
                  </span>,
                  a.lawyer?.full_name ?? "—",
                  formatKsh(a.fee),
                  chargeCell(c),
                  c ? payBtn(c) : null,
                ];
              })}
            />
          </Section>

          <Section
            title="Court filing register"
            desc={`Each filing is billed separately. Total filing fees: ${formatKsh(totals.byCategory.filing_fee ?? 0)}`}
            action={
              <FilingDialog
                matterId={matterId}
                clientId={client.id}
                canUploadDocuments={canAccessPrivateStorage}
                onDone={refresh}
              />
            }
          >
            <Table
              head={["Filed", "Document / filing", "Fee", "Receipt", "Payment", ""]}
              empty="No filings recorded."
              rows={filings.map((f) => {
                const c = chargeFor("court_filing_id", f.id);
                return [
                  f.id,
                  formatDate(f.filed_on),
                  <span key="d">
                    {f.description}
                    {f.notes ? (
                      <span className="block text-xs text-muted-foreground">{f.notes}</span>
                    ) : null}
                  </span>,
                  formatKsh(f.fee),
                  !canAccessPrivateStorage ? (
                    <span key="r" className="text-xs text-muted-foreground">
                      Restricted
                    </span>
                  ) : f.receipt_path ? (
                    <Button
                      key="r"
                      size="sm"
                      variant="ghost"
                      onClick={() => openDoc(f.receipt_path!)}
                    >
                      <FileText className="h-4 w-4" /> View
                    </Button>
                  ) : (
                    "—"
                  ),
                  chargeCell(c),
                  c ? payBtn(c) : null,
                ];
              })}
            />
          </Section>
        </>
      )}

      <Section
        title={isLit ? "Other expenses" : "Service & expense charges"}
        desc={
          isLit
            ? `Total other expenses: ${formatKsh(totals.byCategory.other ?? 0)}`
            : "Land service fees and explained other expenses for this transaction."
        }
        action={
          <OtherExpenseDialog
            matterId={matterId}
            clientId={client.id}
            mtype={matter.matter_type}
            onDone={refresh}
          />
        }
      >
        <Table
          head={["Date", "Category", "Explanation", "Amount", "Due", "Payment", ""]}
          empty="No expenses or service charges yet."
          rows={others.map((c) => [
            c.id!,
            formatDate(c.charge_date),
            categoryLabel(c.category),
            <span key="d">
              {c.description}
              {c.notes ? (
                <span className="block text-xs text-muted-foreground">{c.notes}</span>
              ) : null}
            </span>,
            formatKsh(c.amount),
            c.due_date ? formatDate(c.due_date) : "—",
            chargeCell(c),
            payBtn(c),
          ])}
        />
      </Section>

      <Section
        title="All charges on this matter"
        desc="Every billing item, as held in Billing & Payments."
      >
        <Table
          head={["Date", "Category", "Description", "Amount", "Paid", "Balance", "Status", ""]}
          empty="No charges yet."
          rows={charges.map((c) => [
            c.id!,
            formatDate(c.charge_date),
            categoryLabel(c.category),
            c.description,
            formatKsh(c.amount),
            formatKsh(c.amount_paid),
            formatKsh(c.balance),
            <StatusBadge key="s" status={c.is_overdue ? "overdue" : c.status!} />,
            payBtn(c),
          ])}
        />
      </Section>

      <Section title="Payment history" desc="Amounts applied to this matter's charges.">
        <Table
          head={["Paid on", "Receipt", "Applied to", "Amount", "Verification"]}
          empty="No payments applied yet."
          rows={allocations.map((a, i) => [
            `${a.charge_id}-${i}`,
            formatDate(a.payments?.paid_on),
            a.payments?.receipt_number ?? "—",
            charges.find((c) => c.id === a.charge_id)?.description ?? "—",
            formatKsh(a.amount),
            <StatusBadge key="v" status={a.payments?.verification_status ?? "pending"} />,
          ])}
        />
      </Section>

      <Section title="Documents">
        <Table
          head={["Name", "Category", "Uploaded", ""]}
          empty="No documents for this matter."
          rows={
            canAccessPrivateStorage
              ? docs.map((d) => [
                  d.id,
                  d.name,
                  d.category,
                  formatDate(d.created_at),
                  <Button key="o" size="sm" variant="ghost" onClick={() => openDoc(d.storage_path)}>
                    Open
                  </Button>,
                ])
              : []
          }
        />
        {!canAccessPrivateStorage && (
          <p className="text-sm text-muted-foreground">
            Private file access is temporarily disabled while authorized server-side file streaming
            is prepared.
          </p>
        )}
      </Section>

      <Section title="Activity history">
        {audit === null ? (
          <p className="text-sm text-muted-foreground">
            Activity history is visible to administrators.
          </p>
        ) : (
          <Table
            head={["When", "Record", "Action"]}
            empty="No activity recorded."
            rows={audit.map((l) => [
              String(l.id),
              formatDateTime(l.created_at),
              l.table_name.replace(/_/g, " "),
              l.action.toLowerCase(),
            ])}
          />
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
  action,
  children,
}: {
  title: string;
  desc?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border bg-card p-4 shadow-card sm:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          {desc && <p className="text-sm text-muted-foreground">{desc}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={i} className="py-2 pr-3">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(([id, ...cells]) => (
            <tr key={String(id)}>
              {cells.map((c, i) => (
                <td key={i} className="py-2 pr-3 align-top">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function useSave(fn: () => Promise<void>, msg: string, done: () => void) {
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      toast.success(msg);
      done();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
}
async function uid() {
  return (await supabase.auth.getUser()).data.user?.id;
}

function InstructionFeeDialog({
  matterId,
  clientId,
  existing,
  onDone,
}: {
  matterId: string;
  clientId: string;
  existing?: { id: string; amount: string; paid: number };
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(existing?.amount ?? "");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const save = useSave(
    async () => {
      if (existing) {
        const { error } = await supabase
          .from("charges")
          .update({ amount: amount as unknown as number, notes: `Adjusted: ${reason.trim()}` })
          .eq("id", existing.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("charges").insert({
          client_id: clientId,
          matter_id: matterId,
          category: "instruction_fee",
          description: "Instruction fee",
          amount: amount as unknown as number,
          created_by: await uid(),
        });
        if (error) throw error;
      }
    },
    existing ? "Instruction fee adjusted" : "Instruction fee set",
    () => {
      setOpen(false);
      onDone();
    },
  );
  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title={existing ? "Adjust instruction fee" : "Set instruction fee"}
      busy={save.isPending}
      trigger={
        <Button size="sm" variant={existing ? "outline" : "default"}>
          {existing ? (
            "Adjust"
          ) : (
            <>
              <Plus className="h-4 w-4" /> Set fee
            </>
          )}
        </Button>
      }
      onSubmit={() => {
        setErr(null);
        if (!okAmount(amount)) return setErr("Enter a valid amount.");
        if (existing && Number(amount) < existing.paid)
          return setErr(`Cannot go below the ${formatKsh(existing.paid)} already paid.`);
        if (existing && !reason.trim()) return setErr("Give a reason for the adjustment.");
        save.mutate();
      }}
    >
      <Field label="Instruction fee (KSh) *">
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      {existing && (
        <Field label="Reason for adjustment *">
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
      <p className="text-xs text-muted-foreground">
        {existing
          ? "Only administrators can adjust. The change is recorded in the activity history."
          : "This is a fixed fee for the matter and is billed once."}
      </p>
      {err && <p className="text-sm text-destructive">{err}</p>}
    </FormDialog>
  );
}

function AttendanceDialog({
  matterId,
  profiles,
  onDone,
}: {
  matterId: string;
  profiles: { id: string; full_name: string; email: string; is_active: boolean }[];
  onDone: () => void;
}) {
  const syncCal = useServerFn(syncCalendarEntity);
  const blank = {
    at: "",
    court: "",
    purpose: "mention",
    advocate: "",
    fee: "",
    notes: "",
    status: "attended",
  };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  const [err, setErr] = useState<string | null>(null);
  const save = useSave(
    async () => {
      const { data: inserted, error } = await supabase
        .from("court_attendances")
        .insert({
          matter_id: matterId,
          scheduled_at: toNairobiIso(f.at),
          court: f.court.trim() || null,
          purpose: f.purpose,
          attending_advocate: f.advocate || null,
          fee: (f.fee || "0") as unknown as number,
          notes: f.notes.trim() || null,
          status: f.status,
          created_by: await uid(),
        })
        .select("id")
        .single();
      if (error) throw error;
      if (inserted?.id) {
        await syncCal({
          data: {
            entityType: "court_attendance",
            entityId: inserted.id,
            appOrigin: window.location.origin,
          },
        }).catch(() => {});
      }
    },
    "Attendance recorded",
    () => {
      setOpen(false);
      setF(blank);
      onDone();
    },
  );
  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title="Record court attendance"
      busy={save.isPending}
      trigger={
        <Button size="sm">
          <Plus className="h-4 w-4" /> Add attendance
        </Button>
      }
      onSubmit={() => {
        setErr(null);
        if (!f.at) return setErr("Date and time are required.");
        if (f.fee && !okAmount(f.fee, true)) return setErr("Enter a valid fee.");
        save.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date & time (Nairobi) *">
          <Input
            type="datetime-local"
            value={f.at}
            onChange={(e) => setF({ ...f, at: e.target.value })}
          />
        </Field>
        <Field label="Court / location">
          <Input value={f.court} onChange={(e) => setF({ ...f, court: e.target.value })} />
        </Field>
        <Field label="Purpose">
          <select
            className={selectClass}
            value={f.purpose}
            onChange={(e) => setF({ ...f, purpose: e.target.value })}
          >
            {["mention", "hearing", "ruling", "judgment", "directions", "pre-trial", "other"].map(
              (p) => (
                <option key={p}>{p}</option>
              ),
            )}
          </select>
        </Field>
        <Field label="Status">
          <select
            className={selectClass}
            value={f.status}
            onChange={(e) => setF({ ...f, status: e.target.value })}
          >
            {["attended", "scheduled", "adjourned"].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Attending lawyer">
          <select
            className={selectClass}
            value={f.advocate}
            onChange={(e) => setF({ ...f, advocate: e.target.value })}
          >
            <option value="">—</option>
            {profiles
              .filter((p) => p.is_active)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name || p.email}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Fee charged (KSh)">
          <Input
            inputMode="decimal"
            placeholder="0 = no fee"
            value={f.fee}
            onChange={(e) => setF({ ...f, fee: e.target.value })}
          />
        </Field>
      </div>
      {f.advocate && f.at && (
        <CalendarConflictBanner
          advocateId={f.advocate}
          startIso={(() => {
            try {
              return toNairobiIso(f.at);
            } catch {
              return null;
            }
          })()}
          durationMinutes={f.purpose === "hearing" ? 120 : 60}
        />
      )}
      <Field label="Notes">
        <Textarea
          rows={2}
          value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
        />
      </Field>
      <p className="text-xs text-muted-foreground">
        A fee creates its own separate charge for this attendance.
      </p>
      {err && <p className="text-sm text-destructive">{err}</p>}
    </FormDialog>
  );
}

function FilingDialog({
  matterId,
  clientId,
  canUploadDocuments,
  onDone,
}: {
  matterId: string;
  clientId: string;
  canUploadDocuments: boolean;
  onDone: () => void;
}) {
  const blank = { on: todayNairobi(), desc: "", fee: "", notes: "" };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const save = useSave(
    async () => {
      let path: string | null = null;
      const me = await uid();
      if (file) {
        if (!canUploadDocuments)
          throw new Error(
            "Private document uploads are temporarily restricted to administrators with verified MFA.",
          );
        const ext =
          file.name
            .split(".")
            .pop()
            ?.toLowerCase()
            .replace(/[^a-z0-9]/g, "") || "bin";
        path = `filings/${matterId}/${crypto.randomUUID()}.${ext}`;
        const up = await supabase.storage
          .from("documents")
          .upload(path, file, { contentType: file.type });
        if (up.error) throw up.error;
        const docIns = await supabase.from("documents").insert({
          client_id: clientId,
          matter_id: matterId,
          name: file.name,
          category: "receipt",
          storage_path: path,
          mime_type: file.type,
          size_bytes: file.size,
          uploaded_by: me,
        });
        if (docIns.error) throw docIns.error;
      }
      const { error } = await supabase.from("court_filings").insert({
        matter_id: matterId,
        filed_on: f.on,
        description: f.desc.trim(),
        fee: (f.fee || "0") as unknown as number,
        notes: f.notes.trim() || null,
        receipt_path: path,
        receipt_mime: file?.type ?? null,
        created_by: me,
      });
      if (error) throw error;
    },
    "Filing recorded",
    () => {
      setOpen(false);
      setF(blank);
      setFile(null);
      onDone();
    },
  );
  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title="Record court filing"
      busy={save.isPending}
      trigger={
        <Button size="sm">
          <Plus className="h-4 w-4" /> Add filing
        </Button>
      }
      onSubmit={() => {
        setErr(null);
        if (!f.desc.trim()) return setErr("Describe the document filed.");
        if (f.fee && !okAmount(f.fee, true)) return setErr("Enter a valid fee.");
        if (file && file.size > 5 * 1024 * 1024) return setErr("Receipt must be 5 MB or smaller.");
        save.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Filing date *">
          <Input
            type="date"
            value={f.on}
            max={todayNairobi()}
            onChange={(e) => setF({ ...f, on: e.target.value })}
          />
        </Field>
        <Field label="Fee charged (KSh)">
          <Input
            inputMode="decimal"
            value={f.fee}
            onChange={(e) => setF({ ...f, fee: e.target.value })}
          />
        </Field>
      </div>
      <Field label="Document / filing description *">
        <Input
          value={f.desc}
          onChange={(e) => setF({ ...f, desc: e.target.value })}
          placeholder="e.g. Plaint and verifying affidavit"
        />
      </Field>
      {canUploadDocuments ? (
        <Field label="Receipt or supporting document">
          <Input
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
      ) : (
        <p className="text-xs text-muted-foreground">
          Private document upload is temporarily unavailable for non-administrator accounts.
        </p>
      )}
      <Field label="Notes">
        <Textarea
          rows={2}
          value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
        />
      </Field>
      {err && <p className="text-sm text-destructive">{err}</p>}
    </FormDialog>
  );
}

function OtherExpenseDialog({
  matterId,
  clientId,
  mtype,
  onDone,
}: {
  matterId: string;
  clientId: string;
  mtype: MatterType;
  onDone: () => void;
}) {
  const blank = {
    category: "other",
    on: todayNairobi(),
    explain: "",
    amount: "",
    due: "",
    notes: "",
  };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  const [err, setErr] = useState<string | null>(null);
  const save = useSave(
    async () => {
      const { error } = await supabase.from("charges").insert({
        client_id: clientId,
        matter_id: matterId,
        category: f.category,
        description: f.explain.trim(),
        amount: f.amount as unknown as number,
        charge_date: f.on,
        due_date: f.due || null,
        notes: f.notes.trim() || null,
        created_by: await uid(),
      });
      if (error) throw error;
    },
    "Charge recorded",
    () => {
      setOpen(false);
      setF(blank);
      onDone();
    },
  );
  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title="Add expense or charge"
      busy={save.isPending}
      trigger={
        <Button size="sm">
          <Plus className="h-4 w-4" /> Add expense
        </Button>
      }
      onSubmit={() => {
        setErr(null);
        const v =
          f.category === "other"
            ? validateOtherExpense(f.explain)
            : f.explain.trim()
              ? null
              : "Enter a description.";
        if (v) return setErr(v);
        if (!okAmount(f.amount)) return setErr("Enter a valid amount.");
        save.mutate();
      }}
    >
      <Field label="Category *">
        <select
          aria-label="Category"
          className={selectClass}
          value={f.category}
          onChange={(e) => {
            const c = e.target.value;
            setF({
              ...f,
              category: c,
              explain: c !== "other" && !f.explain ? categoryLabel(c) : f.explain,
            });
          }}
        >
          {categoriesForMatter(mtype)
            .filter((c) => c !== "instruction_fee" && c !== "attendance_fee" && c !== "filing_fee")
            .map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
        </select>
      </Field>
      <Field label={f.category === "other" ? "Explain Other Service/Expense *" : "Description *"}>
        <Textarea
          aria-label={f.category === "other" ? "Explain Other Service/Expense" : "Description"}
          rows={2}
          value={f.explain}
          onChange={(e) => setF({ ...f, explain: e.target.value })}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Date *">
          <Input type="date" value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} />
        </Field>
        <Field label="Amount (KSh) *">
          <Input
            inputMode="decimal"
            value={f.amount}
            onChange={(e) => setF({ ...f, amount: e.target.value })}
          />
        </Field>
        <Field label="Due date">
          <Input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} />
        </Field>
      </div>
      <Field label="Notes">
        <Textarea
          rows={2}
          value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
        />
      </Field>
      {err && <p className="text-sm text-destructive">{err}</p>}
    </FormDialog>
  );
}
