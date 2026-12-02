import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fetchClients, errMsg } from "@/lib/queries";
import { formatDate } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/clients")({
  head: () => ({ meta: [{ title: "Clients — C&E Law Firm Management System" }, { name: "description", content: "Search and manage the C&E Advocates client register." }, { property: "og:title", content: "Client Register — C&E" }, { property: "og:description", content: "Client contact details and matter relationships for C&E Advocates." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: ClientsPage,
});

const opt = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);
const schema = z.object({
  full_name: z.string().trim().min(1, "Name is required").max(200),
  client_type: z.enum(["individual", "company"]),
  id_number: opt(50),
  kra_pin: z.string().trim().toUpperCase().regex(/^$|^[A-Z]\d{9}[A-Z]$/, "KRA PIN format: A123456789Z").optional().transform((v) => v || null),
  email: z.string().trim().max(255).email("Invalid email").or(z.literal("")).optional().transform((v) => v || null),
  phone: z.string().trim().regex(/^$|^\+?[0-9 ]{9,15}$/, "Invalid phone number").optional().transform((v) => v || null),
  postal_address: opt(200),
  physical_address: opt(300),
  notes: opt(2000),
});
type FormState = Record<keyof z.input<typeof schema>, string>;
const empty: FormState = { full_name: "", client_type: "individual", id_number: "", kra_pin: "", email: "", phone: "", postal_address: "", physical_address: "", notes: "" };

function ClientsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["clients"], queryFn: fetchClients });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<FormState>(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const create = useMutation({
    mutationFn: async (values: z.output<typeof schema>) => {
      const { data: { user } } = await supabase.auth.getUser();
      const { error } = await supabase.from("clients").insert({ ...values, created_by: user?.id });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Client registered");
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      setOpen(false); setF(empty);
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
    create.mutate(r.data);
  }
  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <div>
      <PageHeader title="Clients" description="All registered firm clients."
        actions={
          <FormDialog open={open} onOpenChange={setOpen} title="Register client" onSubmit={submit} busy={create.isPending}
            trigger={<Button><Plus className="h-4 w-4" /> New client</Button>}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name / company name *" error={errors.full_name} className="sm:col-span-2"><Input value={f.full_name} onChange={set("full_name")} /></Field>
              <Field label="Type"><select className={selectClass} value={f.client_type} onChange={set("client_type")}><option value="individual">Individual</option><option value="company">Company</option></select></Field>
              <Field label="ID / Reg. number" error={errors.id_number}><Input value={f.id_number} onChange={set("id_number")} /></Field>
              <Field label="KRA PIN" error={errors.kra_pin}><Input value={f.kra_pin} onChange={set("kra_pin")} /></Field>
              <Field label="Phone" error={errors.phone}><Input value={f.phone} onChange={set("phone")} placeholder="+254 7XX XXX XXX" /></Field>
              <Field label="Email" error={errors.email} className="sm:col-span-2"><Input type="email" value={f.email} onChange={set("email")} /></Field>
              <Field label="Postal address"><Input value={f.postal_address} onChange={set("postal_address")} placeholder="P.O. Box" /></Field>
              <Field label="Physical address"><Input value={f.physical_address} onChange={set("physical_address")} /></Field>
              <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes} onChange={set("notes")} /></Field>
            </div>
          </FormDialog>
        } />
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <DataTable rows={q.data ?? []} getId={(r) => r.id}
          searchText={(r) => [r.client_number, r.full_name, r.phone, r.email, r.id_number, r.kra_pin].join(" ")}
          placeholder="Search name, phone, ID, KRA PIN…"
          emptyTitle="No clients yet" emptyDescription="Register your first client to start opening matters."
          columns={[
            { key: "no", header: "No.", cell: (r) => <span className="font-mono text-xs">{r.client_number}</span> },
            { key: "name", header: "Name", cell: (r) => <Link to="/clients/$clientId" params={{ clientId: r.id }} className="font-medium text-primary hover:underline">{r.full_name}</Link> },
            { key: "type", header: "Type", cell: (r) => <span className="capitalize">{r.client_type}</span>, hideOnMobile: true },
            { key: "phone", header: "Phone", cell: (r) => r.phone ?? "—" },
            { key: "email", header: "Email", cell: (r) => r.email ?? "—", hideOnMobile: true },
            { key: "created", header: "Registered", cell: (r) => formatDate(r.created_at), hideOnMobile: true },
          ]} />
      )}
    </div>
  );
}
