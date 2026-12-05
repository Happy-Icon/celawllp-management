import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errMsg } from "@/lib/queries";
import { formatDate, formatDateTime, formatKsh, todayNairobi, toNairobiIso } from "@/lib/format";
import {
  categoriesForMatter,
  categoryLabel,
  computeVat,
  KENYA_VAT_RATE,
  MATTER_TYPE_LIST,
  matterTypeLabel,
  validateOtherExpense,
  type ChargeCategory,
  type MatterType,
} from "@/lib/charge-categories";

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const okAmount = (v: string) => AMOUNT.test(v) && Number(v) > 0;
type Client = { id: string; full_name: string; client_number: string | null };

/**
 * Matter-aware New Charge with optional 16% Kenya VAT across all 6 practice areas.
 */
export function ChargeDialog({
  clients,
  onDone,
  clientId = "",
  matterId = "",
  matterType,
  small,
  label = "New charge",
}: {
  clients: Client[];
  onDone: () => void;
  clientId?: string;
  matterId?: string;
  matterType?: MatterType;
  small?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [f, setF] = useState({
    client_id: clientId,
    mtype: (matterType ?? "") as MatterType | "",
    matter_id: matterId,
    category: "" as ChargeCategory | "",
  });
  const [d, setD] = useState({
    description: "",
    amount: "",
    vat_applicable: false,
    vat_rate: String(KENYA_VAT_RATE),
    charge_date: todayNairobi(),
    due_date: "",
    notes: "",
    explain: "",
  });
  const [att, setAtt] = useState({ mode: "new" as "new" | "existing", id: "", at: "", court: "", purpose: "mention", fee: "" });
  const [fil, setFil] = useState({ mode: "new" as "new" | "existing", id: "", on: todayNairobi(), desc: "", fee: "" });
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setF({
        client_id: clientId,
        mtype: (matterType ?? "") as MatterType | "",
        matter_id: matterId,
        category: "",
      });
    }
  }, [clientId, matterId, matterType, open]);

  const matters = useQuery({
    queryKey: ["client-matters-full", f.client_id],
    enabled: !!f.client_id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("matters")
        .select(
          "id, matter_number, title, matter_type, status, opened_on, client_id, land_transactions(parcel_number, transaction_type), litigation_matters(case_number, court)",
        )
        .eq("client_id", f.client_id)
        .order("opened_on", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const needItems = f.category === "instruction_fee" || f.category === "attendance_fee" || f.category === "filing_fee";
  const items = useQuery({
    queryKey: ["matter-billing-items", f.matter_id],
    enabled: !!f.matter_id && needItems,
    queryFn: async () => {
      const [a, fl, ch] = await Promise.all([
        supabase.from("court_attendances").select("id, scheduled_at, purpose, court, fee").eq("matter_id", f.matter_id).order("scheduled_at"),
        supabase.from("court_filings").select("id, filed_on, description, fee").eq("matter_id", f.matter_id).order("filed_on"),
        supabase.from("charges").select("id, category, status, court_attendance_id, court_filing_id").eq("matter_id", f.matter_id),
      ]);
      for (const r of [a, fl, ch]) if (r.error) throw r.error;
      const live = (ch.data ?? []).filter((c) => c.status !== "cancelled");
      return {
        attendances: (a.data ?? []).map((x) => ({ ...x, billed: live.some((c) => c.court_attendance_id === x.id) })),
        filings: (fl.data ?? []).map((x) => ({ ...x, billed: live.some((c) => c.court_filing_id === x.id) })),
        instruction: live.find((c) => c.category === "instruction_fee") ?? null,
      };
    },
  });

  const filteredClients = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return clients;
    return clients.filter((c) => `${c.full_name} ${c.client_number ?? ""}`.toLowerCase().includes(s));
  }, [clients, search]);

  const typedMatters = (matters.data ?? []).filter((m) => m.matter_type === f.mtype);
  const matter = (matters.data ?? []).find((m) => m.id === f.matter_id);
  const cats = f.mtype ? categoriesForMatter(f.mtype) : [];
  const vatPreview = computeVat(Number(d.amount) || 0, d.vat_applicable, Number(d.vat_rate) || KENYA_VAT_RATE);

  const reset = () => {
    setF({ client_id: clientId, mtype: (matterType ?? "") as MatterType | "", matter_id: matterId, category: "" });
    setD({
      description: "",
      amount: "",
      vat_applicable: false,
      vat_rate: String(KENYA_VAT_RATE),
      charge_date: todayNairobi(),
      due_date: "",
      notes: "",
      explain: "",
    });
    setAtt({ mode: "new", id: "", at: "", court: "", purpose: "mention", fee: "" });
    setFil({ mode: "new", id: "", on: todayNairobi(), desc: "", fee: "" });
    setSearch("");
    setErr(null);
  };

  const save = useMutation({
    mutationFn: async () => {
      const me = (await supabase.auth.getUser()).data.user?.id;
      if (f.category === "attendance_fee") {
        if (att.mode === "new") {
          const { error } = await supabase.from("court_attendances").insert({
            matter_id: f.matter_id,
            scheduled_at: toNairobiIso(att.at),
            court: att.court.trim() || null,
            purpose: att.purpose,
            fee: Number(att.fee),
            status: "attended",
            notes: d.notes.trim() || null,
            created_by: me,
          });
          if (error) throw error;
        } else {
          const { error } = await supabase.from("court_attendances").update({ fee: Number(att.fee) }).eq("id", att.id);
          if (error) throw error;
        }
        return;
      }
      if (f.category === "filing_fee") {
        if (fil.mode === "new") {
          const { error } = await supabase.from("court_filings").insert({
            matter_id: f.matter_id,
            filed_on: fil.on,
            description: fil.desc.trim(),
            fee: Number(fil.fee),
            notes: d.notes.trim() || null,
            created_by: me,
          });
          if (error) throw error;
        } else {
          const { error } = await supabase.from("court_filings").update({ fee: Number(fil.fee) }).eq("id", fil.id);
          if (error) throw error;
        }
        return;
      }

      const description = f.category === "other" ? d.explain.trim() : d.description.trim();
      const calc = computeVat(Number(d.amount), d.vat_applicable, Number(d.vat_rate) || KENYA_VAT_RATE);
      const { error } = await supabase.from("charges").insert({
        client_id: f.client_id,
        matter_id: f.matter_id,
        category: f.category,
        description,
        subtotal: calc.subtotal,
        vat_applicable: d.vat_applicable,
        vat_rate: calc.vatRate,
        vat_amount: calc.vatAmount,
        amount: calc.total,
        charge_date: d.charge_date,
        due_date: d.due_date || null,
        notes: d.notes.trim() || null,
        created_by: me,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Charge saved");
      onDone();
      setOpen(false);
      reset();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const submit = () => {
    if (save.isPending) return;
    setErr(null);
    if (!f.client_id) return setErr("Step 1: select a client.");
    if (!f.mtype) return setErr("Step 2: select the practice area.");
    if (!f.matter_id) return setErr("Step 3: select the matter being billed.");
    if (matter?.client_id !== f.client_id) return setErr("That matter belongs to a different client.");
    if (!f.category) return setErr("Step 4: select the charge category.");
    if (f.category === "instruction_fee") {
      if (items.data?.instruction) return setErr("This matter already has an instruction fee. Open the matter page to adjust it.");
      if (!okAmount(d.amount)) return setErr("Enter the instruction fee amount.");
    } else if (f.category === "attendance_fee") {
      if (att.mode === "new" && !att.at) return setErr("Enter the attendance date and time.");
      if (att.mode === "existing" && !att.id) return setErr("Select the attendance to bill.");
      if (!okAmount(att.fee)) return setErr("Enter the attendance fee.");
    } else if (f.category === "filing_fee") {
      if (fil.mode === "new" && !fil.desc.trim()) return setErr("Describe the document filed.");
      if (fil.mode === "existing" && !fil.id) return setErr("Select the filing to bill.");
      if (!okAmount(fil.fee)) return setErr("Enter the filing fee.");
    } else if (f.category === "other") {
      const v = validateOtherExpense(d.explain);
      if (v) return setErr(v);
      if (!okAmount(d.amount)) return setErr("Enter a valid amount, e.g. 25000.00");
    } else {
      if (!d.description.trim()) return setErr("Enter a description.");
      if (!okAmount(d.amount)) return setErr("Enter a valid amount, e.g. 25000.00");
    }
    if (!d.charge_date) return setErr("Enter the charge date.");
    save.mutate();
  };

  const setCat = (category: ChargeCategory) => {
    setF({ ...f, category });
    setErr(null);
    if (category !== "other" && category !== "attendance_fee" && category !== "filing_fee" && !d.description) {
      setD({ ...d, description: categoryLabel(category) });
    }
  };

  const unbilledAtt = items.data?.attendances.filter((a) => !a.billed) ?? [];
  const unbilledFil = items.data?.filings.filter((x) => !x.billed) ?? [];
  const showDirectAmount =
    Boolean(f.category) &&
    f.category !== "attendance_fee" &&
    f.category !== "filing_fee" &&
    !(f.category === "instruction_fee" && items.data?.instruction);

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o && !save.isPending) reset();
      }}
      title="New charge"
      busy={save.isPending}
      submitLabel="Save charge"
      onSubmit={submit}
      trigger={
        <Button size={small ? "sm" : "default"} variant={small ? "outline" : "default"}>
          <Plus className="h-4 w-4" /> {label}
        </Button>
      }
    >
      <Field label="1. Client *">
        {!clientId && <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search clients…" className="mb-2" />}
        <select
          aria-label="Client"
          className={selectClass}
          value={f.client_id}
          disabled={!!clientId}
          onChange={(e) => setF({ client_id: e.target.value, mtype: "", matter_id: "", category: "" })}
        >
          <option value="">Select client…</option>
          {filteredClients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.full_name} ({c.client_number})
            </option>
          ))}
        </select>
      </Field>

      <Field label="2. Practice area *">
        <select
          aria-label="Practice area"
          className={selectClass}
          value={f.mtype}
          disabled={!f.client_id || !!matterType}
          onChange={(e) => setF({ ...f, mtype: e.target.value as MatterType, matter_id: "", category: "" })}
        >
          <option value="">{f.client_id ? "Select practice area…" : "Select a client first"}</option>
          {MATTER_TYPE_LIST.map((t) => (
            <option key={t} value={t}>
              {matterTypeLabel(t)}
            </option>
          ))}
        </select>
      </Field>

      <Field label="3. Matter *">
        <select
          aria-label="Matter"
          className={selectClass}
          value={f.matter_id}
          disabled={!f.mtype || !!matterId}
          onChange={(e) => setF({ ...f, matter_id: e.target.value, category: "" })}
        >
          <option value="">
            {!f.mtype
              ? "Select the practice area first"
              : typedMatters.length === 0
                ? `No ${matterTypeLabel(f.mtype).toLowerCase()} matters for this client`
                : "Select matter…"}
          </option>
          {typedMatters.map((m) => (
            <option key={m.id} value={m.id}>
              {m.matter_number} — {m.title} · {m.land_transactions?.parcel_number ? `${m.land_transactions.parcel_number} · ` : ""}
              {m.litigation_matters?.case_number ? `${m.litigation_matters.case_number} · ` : ""}
              {m.status.replace("_", " ")} · opened {formatDate(m.opened_on)}
            </option>
          ))}
        </select>
      </Field>

      <Field label="4. Charge category *">
        <select
          aria-label="Charge category"
          className={selectClass}
          value={f.category}
          disabled={!f.matter_id}
          onChange={(e) => setCat(e.target.value as ChargeCategory)}
        >
          <option value="">{f.matter_id ? "Select category…" : "Select a matter first"}</option>
          {cats.map((c) => (
            <option key={c} value={c}>
              {categoryLabel(c)}
            </option>
          ))}
        </select>
      </Field>

      {f.category === "instruction_fee" &&
        (items.data?.instruction ? (
          <p className="rounded-md border bg-muted/40 p-3 text-sm">
            This matter already has an instruction fee.{" "}
            <Link
              to="/matters/$matterId"
              params={{ matterId: f.matter_id }}
              className="font-medium text-primary hover:underline"
              onClick={() => setOpen(false)}
            >
              Open the matter page
            </Link>{" "}
            to view or adjust it — a second one cannot be created.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Fee description *">
              <Input value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
            </Field>
            <Field label="Subtotal (KSh) *">
              <Input inputMode="decimal" value={d.amount} onChange={(e) => setD({ ...d, amount: e.target.value })} />
            </Field>
          </div>
        ))}

      {f.category === "attendance_fee" && (
        <div className="space-y-4">
          <Field label="Attendance">
            <select
              aria-label="Attendance"
              className={selectClass}
              value={att.mode === "new" ? "new" : att.id}
              onChange={(e) =>
                e.target.value === "new"
                  ? setAtt({ ...att, mode: "new", id: "" })
                  : setAtt({ ...att, mode: "existing", id: e.target.value })
              }
            >
              <option value="new">Record a new attendance…</option>
              {unbilledAtt.map((a) => (
                <option key={a.id} value={a.id}>
                  {formatDateTime(a.scheduled_at)} — {a.purpose}
                  {a.court ? ` at ${a.court}` : ""} (unbilled)
                </option>
              ))}
            </select>
          </Field>
          {att.mode === "new" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Date & time (Nairobi) *">
                <Input type="datetime-local" value={att.at} onChange={(e) => setAtt({ ...att, at: e.target.value })} />
              </Field>
              <Field label="Court / location">
                <Input value={att.court} onChange={(e) => setAtt({ ...att, court: e.target.value })} />
              </Field>
              <Field label="Purpose">
                <select className={selectClass} value={att.purpose} onChange={(e) => setAtt({ ...att, purpose: e.target.value })}>
                  {["mention", "hearing", "ruling", "judgment", "directions", "pre-trial", "other"].map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </Field>
              <Field label="Attendance fee (KSh) *">
                <Input inputMode="decimal" value={att.fee} onChange={(e) => setAtt({ ...att, fee: e.target.value })} />
              </Field>
            </div>
          ) : (
            <Field label="Attendance fee (KSh) *">
              <Input inputMode="decimal" value={att.fee} onChange={(e) => setAtt({ ...att, fee: e.target.value })} />
            </Field>
          )}
        </div>
      )}

      {f.category === "filing_fee" && (
        <div className="space-y-4">
          <Field label="Filing">
            <select
              aria-label="Filing"
              className={selectClass}
              value={fil.mode === "new" ? "new" : fil.id}
              onChange={(e) =>
                e.target.value === "new"
                  ? setFil({ ...fil, mode: "new", id: "" })
                  : setFil({ ...fil, mode: "existing", id: e.target.value })
              }
            >
              <option value="new">Record a new filing…</option>
              {unbilledFil.map((x) => (
                <option key={x.id} value={x.id}>
                  {formatDate(x.filed_on)} — {x.description} (unbilled)
                </option>
              ))}
            </select>
          </Field>
          {fil.mode === "new" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Filing date *">
                <Input type="date" value={fil.on} max={todayNairobi()} onChange={(e) => setFil({ ...fil, on: e.target.value })} />
              </Field>
              <Field label="Filing fee (KSh) *">
                <Input inputMode="decimal" value={fil.fee} onChange={(e) => setFil({ ...fil, fee: e.target.value })} />
              </Field>
              <Field label="Document / filing description *" className="sm:col-span-2">
                <Input
                  value={fil.desc}
                  onChange={(e) => setFil({ ...fil, desc: e.target.value })}
                  placeholder="e.g. Plaint and verifying affidavit"
                />
              </Field>
            </div>
          ) : (
            <Field label="Filing fee (KSh) *">
              <Input inputMode="decimal" value={fil.fee} onChange={(e) => setFil({ ...fil, fee: e.target.value })} />
            </Field>
          )}
        </div>
      )}

      {f.category === "other" && (
        <Field label="Explain Other Service/Expense *">
          <Textarea
            aria-label="Explain Other Service/Expense"
            rows={2}
            value={d.explain}
            onChange={(e) => setD({ ...d, explain: e.target.value })}
            placeholder="e.g. Title search at Kwale Land Registry"
          />
        </Field>
      )}

      {f.category &&
        f.category !== "instruction_fee" &&
        f.category !== "attendance_fee" &&
        f.category !== "filing_fee" &&
        f.category !== "other" && (
          <Field label="Description *">
            <Input value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
          </Field>
        )}

      {showDirectAmount && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Charge date *">
              <Input type="date" value={d.charge_date} onChange={(e) => setD({ ...d, charge_date: e.target.value })} />
            </Field>
            {f.category !== "instruction_fee" && (
              <Field label="Subtotal (KSh) *">
                <Input inputMode="decimal" value={d.amount} onChange={(e) => setD({ ...d, amount: e.target.value })} />
              </Field>
            )}
            <Field label="Due date">
              <Input type="date" value={d.due_date} onChange={(e) => setD({ ...d, due_date: e.target.value })} />
            </Field>
          </div>

          <div className="rounded-md border bg-muted/30 p-3 space-y-2">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={d.vat_applicable}
                onChange={(e) => setD({ ...d, vat_applicable: e.target.checked })}
              />
              Apply Kenya VAT ({d.vat_rate}%)
            </label>
            {d.vat_applicable && Number(d.amount) > 0 && (
              <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                <span>Subtotal: {formatKsh(vatPreview.subtotal)}</span>
                <span>VAT ({vatPreview.vatRate}%): {formatKsh(vatPreview.vatAmount)}</span>
                <span className="font-semibold text-foreground">Total: {formatKsh(vatPreview.total)}</span>
              </div>
            )}
          </div>
        </>
      )}

      {f.category && (
        <Field label="Supporting notes">
          <Textarea rows={2} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />
        </Field>
      )}
      {err && <p className="text-sm text-destructive">{err}</p>}
    </FormDialog>
  );
}
