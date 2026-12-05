import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errMsg } from "@/lib/queries";
import { formatDate } from "@/lib/format";
import { useCurrentUser } from "@/hooks/use-current-user";

export const Route = createFileRoute("/_authenticated/clients")({
  head: () => ({
    meta: [
      { title: "Clients — C & E Law LLP" },
      { name: "description", content: "Search and manage the C & E Law LLP client register." },
    ],
  }),
  component: ClientsPage,
});

const PAGE_SIZE = 50;
const opt = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);
const schema = z.object({
  full_name: z.string().trim().min(2, "Name is required").max(200),
  client_type: z.enum(["individual", "company"]),
  id_number: opt(50),
  kra_pin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^$|^[A-Z]\d{9}[A-Z]$/, "KRA PIN format: A123456789Z")
    .optional()
    .transform((v) => v || null),
  email: z.string().trim().max(255).email("Invalid email").or(z.literal("")).optional().transform((v) => v || null),
  phone: z
    .string()
    .trim()
    .regex(/^$|^\+?[0-9 ]{9,15}$/, "Invalid phone number")
    .optional()
    .transform((v) => v || null),
  postal_address: opt(200),
  physical_address: opt(300),
  notes: opt(2000),
});
type FormState = Record<keyof z.input<typeof schema>, string>;
const empty: FormState = {
  full_name: "",
  client_type: "individual",
  id_number: "",
  kra_pin: "",
  email: "",
  phone: "",
  postal_address: "",
  physical_address: "",
  notes: "",
};

function ClientsPage() {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [f, setF] = useState<FormState>(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const q = useQuery({
    queryKey: ["clients-paged", page],
    queryFn: async () => {
      const { data, error, count } = await supabase
        .from("clients")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false })
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
  });

  const save = useMutation({
    mutationFn: async (values: z.output<typeof schema>) => {
      if (editingId) {
        const { error } = await supabase.from("clients").update(values).eq("id", editingId);
        if (error) throw error;
      } else {
        const { data: { user } } = await supabase.auth.getUser();
        const { error } = await supabase.from("clients").insert({ ...values, created_by: user?.id });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success(editingId ? "Client updated" : "Client registered");
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["clients-paged"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      setOpen(false);
      setEditingId(null);
      setF(empty);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("clients").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Client deleted");
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["clients-paged"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  function submit() {
    const r = schema.safeParse(f);
    if (!r.success) {
      setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    save.mutate(r.data);
  }

  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const rows = q.data?.rows ?? [];
  const total = q.data?.total ?? 0;

  return (
    <div>
      <PageHeader
        title="Clients"
        description="All registered firm clients."
        actions={
          <FormDialog
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (!o) {
                setEditingId(null);
                setF(empty);
                setErrors({});
              }
            }}
            title={editingId ? "Edit client" : "Register client"}
            submitLabel={editingId ? "Save changes" : "Register client"}
            onSubmit={submit}
            busy={save.isPending}
            trigger={
              <Button
                onClick={() => {
                  setEditingId(null);
                  setF(empty);
                }}
              >
                <Plus className="h-4 w-4" /> New client
              </Button>
            }
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name / company name *" error={errors.full_name} className="sm:col-span-2">
                <Input value={f.full_name} onChange={set("full_name")} />
              </Field>
              <Field label="Type">
                <select className={selectClass} value={f.client_type} onChange={set("client_type")}>
                  <option value="individual">Individual</option>
                  <option value="company">Company</option>
                </select>
              </Field>
              <Field label="ID / Reg. number" error={errors.id_number}>
                <Input value={f.id_number} onChange={set("id_number")} />
              </Field>
              <Field label="KRA PIN" error={errors.kra_pin}>
                <Input value={f.kra_pin} onChange={set("kra_pin")} placeholder="A123456789Z" />
              </Field>
              <Field label="Phone" error={errors.phone}>
                <Input value={f.phone} onChange={set("phone")} placeholder="+254 7XX XXX XXX" />
              </Field>
              <Field label="Email" error={errors.email} className="sm:col-span-2">
                <Input type="email" value={f.email} onChange={set("email")} />
              </Field>
              <Field label="Postal address">
                <Input value={f.postal_address} onChange={set("postal_address")} placeholder="P.O. Box" />
              </Field>
              <Field label="Physical address">
                <Input value={f.physical_address} onChange={set("physical_address")} />
              </Field>
              <Field label="Notes" className="sm:col-span-2">
                <Textarea value={f.notes} onChange={set("notes")} />
              </Field>
            </div>
          </FormDialog>
        }
      />

      {q.isLoading ? (
        <LoadingState />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <DataTable
            rows={rows}
            getId={(r) => r.id}
            searchText={(r) => [r.client_number, r.full_name, r.phone, r.email, r.id_number, r.kra_pin].join(" ")}
            placeholder="Search name, phone, ID, KRA PIN…"
            emptyTitle="No clients yet"
            emptyDescription="Register your first client to start opening matters."
            columns={[
              { key: "no", header: "No.", cell: (r) => <span className="font-mono text-xs">{r.client_number}</span> },
              {
                key: "name",
                header: "Name",
                cell: (r) => (
                  <Link to="/clients/$clientId" params={{ clientId: r.id }} className="font-medium text-primary hover:underline">
                    {r.full_name}
                  </Link>
                ),
              },
              { key: "type", header: "Type", cell: (r) => <span className="capitalize">{r.client_type}</span>, hideOnMobile: true },
              { key: "phone", header: "Phone", cell: (r) => r.phone ?? "—" },
              { key: "email", header: "Email", cell: (r) => r.email ?? "—", hideOnMobile: true },
              { key: "created", header: "Registered", cell: (r) => formatDate(r.created_at), hideOnMobile: true },
              {
                key: "act",
                header: "",
                cell: (r) => (
                  <div className="flex items-center justify-end gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Edit client"
                      onClick={() => {
                        setEditingId(r.id);
                        setF({
                          full_name: r.full_name,
                          client_type: (r.client_type as "individual" | "company") || "individual",
                          id_number: r.id_number ?? "",
                          kra_pin: r.kra_pin ?? "",
                          email: r.email ?? "",
                          phone: r.phone ?? "",
                          postal_address: r.postal_address ?? "",
                          physical_address: r.physical_address ?? "",
                          notes: r.notes ?? "",
                        });
                        setOpen(true);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    {me?.isAdmin && (
                      <ConfirmDialog
                        title={`Delete ${r.full_name}?`}
                        description="Clients with existing matters, charges, or payments cannot be deleted. This action is audited."
                        confirmLabel="Delete"
                        onConfirm={() => remove.mutate(r.id)}
                        trigger={
                          <Button size="icon" variant="ghost" aria-label="Delete client">
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        }
                      />
                    )}
                  </div>
                ),
              },
            ]}
          />
          {total > PAGE_SIZE && (
            <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="outline" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
