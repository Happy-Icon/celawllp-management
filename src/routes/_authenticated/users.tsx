import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { UserPlus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrentUser } from "@/hooks/use-current-user";
import { inviteFirmUser } from "@/lib/users.functions";
import { errMsg } from "@/lib/queries";

export const Route = createFileRoute("/_authenticated/users")({
  head: () => ({ meta: [{ title: "User Management — C&E Law Firm Management System" }, { name: "description", content: "Manage C&E firm user accounts and assigned roles." }, { property: "og:title", content: "Firm User Management — C&E" }, { property: "og:description", content: "Manage user accounts and roles for C&E firm staff." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: UsersPage,
});

type Role = "admin" | "advocate" | "staff";

function UsersPage() {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const invite = useServerFn(inviteFirmUser);
  const q = useQuery({
    queryKey: ["users"],
    queryFn: async () => {
      const [p, r] = await Promise.all([supabase.from("profiles").select("*").order("created_at"), supabase.from("user_roles").select("user_id, role")]);
      if (p.error) throw p.error;
      if (r.error) throw r.error;
      return p.data.map((u) => ({ ...u, role: (r.data.find((x) => x.user_id === u.id)?.role ?? null) as Role | null }));
    },
  });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ email: "", full_name: "", role: "advocate" as Role });
  const add = useMutation({
    mutationFn: () => invite({ data: { ...f, redirectTo: `${window.location.origin}/reset-password` } }),
    onSuccess: () => { toast.success(`Invitation sent to ${f.email}`); qc.invalidateQueries({ queryKey: ["users"] }); setOpen(false); setF({ email: "", full_name: "", role: "advocate" }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const setRole = useMutation({
    mutationFn: async ({ id, role }: { id: string; role: Role }) => {
      const del = await supabase.from("user_roles").delete().eq("user_id", id);
      if (del.error) throw del.error;
      const ins = await supabase.from("user_roles").insert({ user_id: id, role });
      if (ins.error) throw ins.error;
    },
    onSuccess: () => { toast.success("Role updated"); qc.invalidateQueries({ queryKey: ["users"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const toggle = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase.from("profiles").update({ is_active: active }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Account updated"); qc.invalidateQueries({ queryKey: ["users"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });

  if (me && !me.isAdmin) {
    return <div><PageHeader title="User Management" /><p className="text-sm text-muted-foreground">Only administrators can manage users.</p></div>;
  }

  return (
    <div>
      <PageHeader title="User Management" description="Up to 4 firm users. New users receive an email invitation to set their password."
        actions={
          <FormDialog open={open} onOpenChange={setOpen} title="Invite user" busy={add.isPending} submitLabel="Send invitation"
            onSubmit={() => { if (!f.full_name.trim() || !/^\S+@\S+\.\S+$/.test(f.email)) return toast.error("Enter a name and a valid email."); add.mutate(); }}
            trigger={<Button><UserPlus className="h-4 w-4" /> Invite user</Button>}>
            <Field label="Full name *"><Input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} maxLength={120} /></Field>
            <Field label="Email *"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label="Role"><select className={selectClass} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
              <option value="admin">Administrator</option><option value="advocate">Advocate</option><option value="staff">Staff</option></select></Field>
          </FormDialog>
        } />
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <DataTable rows={q.data ?? []} getId={(r) => r.id} searchText={(r) => [r.full_name, r.email].join(" ")}
          columns={[
            { key: "n", header: "Name", cell: (r) => <span className="font-medium">{r.full_name}</span> },
            { key: "e", header: "Email", cell: (r) => r.email },
            { key: "r", header: "Role", cell: (r) => (
              <select aria-label="Role" className="rounded-md border bg-transparent px-2 py-1 text-xs" value={r.role ?? ""} disabled={r.id === me?.user.id}
                onChange={(e) => setRole.mutate({ id: r.id, role: e.target.value as Role })}>
                <option value="" disabled>none</option><option value="admin">admin</option><option value="advocate">advocate</option><option value="staff">staff</option>
              </select>
            ) },
            { key: "s", header: "Status", cell: (r) => r.is_active ? "Active" : "Deactivated" },
            { key: "a", header: "", cell: (r) => r.id === me?.user.id ? <span className="text-xs text-muted-foreground">You</span> : (
              <ConfirmDialog title={r.is_active ? "Deactivate this user?" : "Reactivate this user?"}
                description={r.is_active ? "They will immediately lose access to all firm records." : "They will regain access with their current role."}
                confirmLabel={r.is_active ? "Deactivate" : "Reactivate"} onConfirm={() => toggle.mutate({ id: r.id, active: !r.is_active })}
                trigger={<Button size="sm" variant="outline">{r.is_active ? "Deactivate" : "Reactivate"}</Button>} />
            ) },
          ]} />
      )}
    </div>
  );
}
