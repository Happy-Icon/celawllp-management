import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Upload, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errMsg } from "@/lib/queries";
import { formatKsh, todayNairobi } from "@/lib/format";
import { categoryLabel, matterTypeLabel } from "@/lib/charge-categories";
import {
  PAYMENT_METHODS,
  methodFields,
  validateEvidence,
  validateReference,
} from "@/lib/payment-rules";
import { useCurrentUser } from "@/hooks/use-current-user";
import { removePaymentEvidence, uploadPaymentEvidence } from "@/lib/payment-evidence.functions";

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
type Client = { id: string; full_name: string; client_number: string | null };
const blank = (c = "", m = "") => ({
  client_id: c,
  matter_id: m,
  amount: "",
  paid_on: todayNairobi(),
  method: "mpesa",
  reference: "",
  notes: "",
});

export function PaymentDialog({
  clients,
  onDone,
  clientId = "",
  matterId = "",
  chargeId,
  label = "Record payment",
  small,
}: {
  clients: Client[];
  onDone: () => void;
  clientId?: string;
  matterId?: string;
  chargeId?: string;
  label?: string;
  small?: boolean;
}) {
  const { data: me } = useCurrentUser();
  // Evidence is uploaded through a server function that authorises firm
  // members (admin/advocate); reading it back stays administrator-only.
  const canUploadEvidence = Boolean(me && (me.isAdmin || me.roles.includes("advocate")));
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(() => blank(clientId, matterId));
  const [selCharge, setSelCharge] = useState<string>(chargeId ?? "auto");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const requestId = useRef(crypto.randomUUID());
  const fileInput = useRef<HTMLInputElement>(null);
  const rules = methodFields(f.method);

  useEffect(() => {
    if (!open) {
      setF(blank(clientId, matterId));
      setSelCharge(chargeId ?? "auto");
    }
  }, [clientId, matterId, chargeId, open]);

  const matters = useQuery({
    queryKey: ["client-matters", f.client_id],
    enabled: !!f.client_id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("matters")
        .select("id, matter_number, title, matter_type, status")
        .eq("client_id", f.client_id)
        .order("opened_on", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const outstanding = useQuery({
    queryKey: ["outstanding-charges", f.client_id],
    enabled: !!f.client_id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("charge_balances")
        .select("*")
        .eq("client_id", f.client_id)
        .in("status", ["pending", "partially_paid"])
        .order("charge_date");
      if (error) throw error;
      return data;
    },
  });
  const openCharges = (outstanding.data ?? []).filter(
    (c) => !f.matter_id || c.matter_id === f.matter_id || c.id === chargeId,
  );

  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const reset = () => {
    setF(blank(clientId, matterId));
    setSelCharge(chargeId ?? "auto");
    setFile(null);
    setErr(null);
    requestId.current = crypto.randomUUID();
  };

  const save = useMutation({
    mutationFn: async () => {
      let path: string | null = null;
      let mimeType: string | null = null;
      if (file) {
        if (!canUploadEvidence)
          throw new Error("Payment evidence upload is available to administrators and advocates.");
        const formData = new FormData();
        formData.set("file", file);
        formData.set("method", f.method);
        const uploaded = await uploadPaymentEvidence({ data: formData });
        path = uploaded.path;
        mimeType = uploaded.mimeType;
      }
      const { data, error } = await supabase.rpc("record_charge_payment", {
        _request_id: requestId.current,
        _client_id: f.client_id,
        _matter_id: f.matter_id || null,
        _charge_id: chargeId ?? (selCharge !== "auto" ? selCharge : null),
        _amount: Number(f.amount),
        _paid_on: f.paid_on,
        _method: f.method,
        _reference: rules.showReference ? f.reference.trim() || null : null,
        _notes: f.notes.trim() || null,
        _evidence_path: path,
        _evidence_mime: mimeType,
      });
      if (error) {
        // Don't leave an orphaned screenshot behind on a failed insert.
        if (path) await removePaymentEvidence({ data: { path } }).catch(() => undefined);
        throw error;
      }
      const row = Array.isArray(data) ? data[0] : data;
      return row as { unallocated: number; receipt_number: string };
    },
    onSuccess: (r) => {
      const left = Number(r?.unallocated ?? 0);
      toast.success(
        left > 0
          ? `Payment ${r?.receipt_number ?? ""} recorded. ${formatKsh(left)} held as unallocated credit.`
          : `Payment ${r?.receipt_number ?? ""} recorded and allocated`,
      );
      onDone();
      setOpen(false);
      reset();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const submit = () => {
    if (save.isPending) return;
    setErr(null);
    if (!f.client_id) return setErr("Select a client.");
    if (!AMOUNT.test(f.amount) || Number(f.amount) <= 0)
      return setErr("Enter a valid amount, e.g. 25000.00");
    if (rules.evidenceRequired && !canUploadEvidence) {
      return setErr(
        "This payment method requires evidence. Ask an administrator or advocate to record it.",
      );
    }
    if (file && !canUploadEvidence) {
      return setErr("Payment evidence upload is available to administrators and advocates.");
    }
    const r = validateReference(f.reference, f.method) ?? validateEvidence(file, f.method);
    if (r) return setErr(r);
    save.mutate();
  };

  const accept = useMemo(
    () =>
      rules.evidenceImagesOnly
        ? "image/jpeg,image/png,image/webp"
        : "image/jpeg,image/png,image/webp,application/pdf",
    [rules.evidenceImagesOnly],
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o && !save.isPending) reset();
      }}
      title="Record payment"
      busy={save.isPending}
      submitLabel="Record payment"
      onSubmit={submit}
      trigger={
        <Button size={small ? "sm" : "default"} variant={small ? "outline" : "default"}>
          <Plus className="h-4 w-4" /> {label}
        </Button>
      }
    >
      <Field label="Client *">
        <select
          className={selectClass}
          value={f.client_id}
          disabled={!!clientId}
          onChange={(e) => {
            setF({ ...f, client_id: e.target.value, matter_id: "" });
            setSelCharge(chargeId ?? "auto");
          }}
        >
          <option value="">Select client…</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.full_name} ({c.client_number})
            </option>
          ))}
        </select>
      </Field>

      <Field label="Matter">
        <select
          className={selectClass}
          value={f.matter_id}
          disabled={!f.client_id || !!matterId}
          onChange={(e) => {
            setF({ ...f, matter_id: e.target.value });
            setSelCharge(chargeId ?? "auto");
          }}
        >
          <option value="">
            {!f.client_id
              ? "Select a client first"
              : matters.data?.length === 0
                ? "No matters for this client"
                : "Any of this client's charges"}
          </option>
          {matters.data?.map((m) => (
            <option key={m.id} value={m.id}>
              {m.matter_number} — {m.title} ({matterTypeLabel(m.matter_type)})
            </option>
          ))}
        </select>
      </Field>

      {f.client_id && (
        <Field label="Apply payment to">
          {outstanding.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading outstanding charges…</p>
          ) : (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
              {!chargeId && (
                <label className="flex cursor-pointer items-start gap-2 rounded p-1.5 text-sm hover:bg-muted/60">
                  <input
                    type="radio"
                    className="mt-1"
                    name="charge-target"
                    checked={selCharge === "auto"}
                    onChange={() => setSelCharge("auto")}
                  />
                  <span>Automatic — oldest unpaid charges first</span>
                </label>
              )}
              {openCharges
                .filter((c): c is typeof c & { id: string } => !!c.id)
                .map((c) => (
                  <label
                    key={c.id}
                    className="flex cursor-pointer items-start gap-2 rounded p-1.5 text-sm hover:bg-muted/60"
                  >
                    <input
                      type="radio"
                      className="mt-1"
                      name="charge-target"
                      checked={selCharge === c.id}
                      onChange={() => setSelCharge(c.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{categoryLabel(c.category)}</span> —{" "}
                      {c.description}
                      <span className="block text-xs text-muted-foreground">
                        Charged {formatKsh(c.amount)} · paid {formatKsh(c.amount_paid)} ·{" "}
                        <span className="font-medium text-foreground">
                          outstanding {formatKsh(c.balance)}
                        </span>
                      </span>
                    </span>
                  </label>
                ))}
              {openCharges.length === 0 && (
                <p className="p-1.5 text-sm text-muted-foreground">
                  No outstanding charges{f.matter_id ? " on this matter" : " for this client"} — the
                  payment will be held as unallocated credit.
                </p>
              )}
            </div>
          )}
        </Field>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount (KSh) *">
          <Input
            inputMode="decimal"
            value={f.amount}
            onChange={(e) => setF({ ...f, amount: e.target.value })}
          />
        </Field>
        <Field label="Date paid *">
          <Input
            type="date"
            value={f.paid_on}
            max={todayNairobi()}
            onChange={(e) => setF({ ...f, paid_on: e.target.value })}
          />
        </Field>
        <Field label="Payment method *">
          <select
            aria-label="Payment method"
            className={selectClass}
            value={f.method}
            onChange={(e) => {
              setF({ ...f, method: e.target.value });
              setFile(null);
              setErr(null);
            }}
          >
            {PAYMENT_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
        {rules.showReference && (
          <Field label={`${rules.referenceLabel}${rules.referenceRequired ? " *" : ""}`}>
            <Input
              aria-label={rules.referenceLabel}
              value={f.reference}
              onChange={(e) => setF({ ...f, reference: e.target.value })}
            />
          </Field>
        )}
      </div>

      <Field
        label={
          rules.evidenceRequired
            ? "M-Pesa screenshot or photo of payment *"
            : "Supporting evidence (optional)"
        }
      >
        {canUploadEvidence ? (
          <>
            <input
              ref={fileInput}
              type="file"
              accept={accept}
              className="hidden"
              aria-label="Payment evidence"
              onChange={(e) => {
                const x = e.target.files?.[0] ?? null;
                e.target.value = "";
                const v = validateEvidence(x, f.method);
                if (x && v) {
                  setErr(v);
                  return;
                }
                setErr(null);
                setFile(x);
              }}
            />
            {file ? (
              <div className="flex items-start gap-3 rounded-md border bg-muted/40 p-3">
                {preview ? (
                  <img
                    src={preview}
                    alt="Selected evidence"
                    className="h-28 w-auto max-w-[60%] rounded border object-contain"
                  />
                ) : (
                  <span className="text-sm">PDF</span>
                )}
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate font-medium">{file.name}</p>
                  <p className="text-muted-foreground">{(file.size / 1024).toFixed(0)} KB</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setFile(null)}
                  aria-label="Remove file"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="flex w-full flex-col items-center gap-1 rounded-md border-2 border-dashed border-input p-5 text-sm text-muted-foreground hover:border-primary hover:text-foreground"
              >
                <Upload className="h-5 w-5" />
                {rules.evidenceImagesOnly
                  ? "Choose an image (JPG, PNG or WebP, up to 5 MB)"
                  : "Choose an image or PDF (up to 5 MB)"}
              </button>
            )}
          </>
        ) : (
          <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
            Evidence upload is available to administrator and advocate accounts. Ask an
            administrator or advocate to record this payment.
          </p>
        )}
      </Field>

      <Field label="Notes">
        <Textarea
          rows={2}
          value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
          placeholder={f.method === "mpesa" ? "e.g. Paid via M-Pesa from 0722…" : ""}
        />
      </Field>

      <p className="text-xs text-muted-foreground">
        Starts as “Pending verification”. Rejecting a payment automatically reverses its charge
        allocations.
      </p>
      {err && <p className="text-sm text-destructive">{err}</p>}
    </FormDialog>
  );
}
