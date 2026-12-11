import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { Check, Mail, UserPlus, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrentUser } from "@/hooks/use-current-user";
import {
  inviteFirmUser,
  listFirmUserStatuses,
  listPendingLawyerApplications,
  resendFirmInvite,
  reviewLawyerApplication,
} from "@/lib/users.functions";
import { COMPANY_EMAIL_DOMAIN, companyEmailSchema } from "@/lib/auth-rules";
import { errMsg } from "@/lib/queries";

export const Route = createFileRoute("/_authenticated/users")({
  head: () => ({
    meta: [
      { title: "User Management — C & E Law LLP" },
      {
        name: "description",
        content: "Invite lawyers and staff to C & E Law LLP and manage roles.",
      },
    ],
  }),
  component: UsersPage,
});

type Role = "admin" | "advocate" | "staff" | "secretary";

function UsersPage() {
  const qc = useQueryClient();
  const { data: me, isLoading: meLoading } = useCurrentUser();
  const invite = useServerFn(inviteFirmUser);
  const resend = useServerFn(resendFirmInvite);
  const fetchStatuses = useServerFn(listFirmUserStatuses);
  const fetchApplications = useServerFn(listPendingLawyerApplications);
  const reviewApplication = useServerFn(reviewLawyerApplication);

  const q = useQuery({
    queryKey: ["users"],
    enabled: Boolean(me?.isAdmin),
    queryFn: async () => {
      const [p, r, cap, authStatuses] = await Promise.all([
        supabase.from("profiles").select("*").order("created_at"),
        supabase.from("user_roles").select("user_id, role"),
        supabase.from("app_settings").select("value").eq("key", "max_active_users").maybeSingle(),
        fetchStatuses().catch(
          () =>
            ({}) as Record<
              string,
              { lastSignInAt: string | null; emailConfirmedAt: string | null }
            >,
        ),
      ]);
      if (p.error) throw p.error;
      if (r.error) throw r.error;
      const rows = p.data.map((u) => {
        const st = authStatuses[u.id];
        const invitePending = Boolean(st && !st.lastSignInAt && !st.emailConfirmedAt);
        return {
          ...u,
          role: (r.data.find((x) => x.user_id === u.id)?.role ?? null) as Role | null,
          invitePending,
        };
      });
      const maxActive = Number(cap.data?.value) || 15;
      return { rows, maxActive };
    },
  });

  const applications = useQuery({
    queryKey: ["pending-lawyer-applications"],
    enabled: Boolean(me?.isAdmin),
    queryFn: () => fetchApplications(),
  });

  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ email: "", full_name: "", title: "", role: "advocate" as Role });

  const add = useMutation({
    mutationFn: () =>
      invite({
        data: {
          email: f.email.trim().toLowerCase(),
          full_name: f.full_name.trim(),
          title: f.title.trim() || undefined,
          role: f.role,
        },
      }),
    onSuccess: () => {
      toast.success(`Invitation sent to ${f.email}`);
      qc.invalidateQueries({ queryKey: ["users"] });
      setOpen(false);
      setF({ email: "", full_name: "", title: "", role: "advocate" });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const resendInvite = useMutation({
    mutationFn: (email: string) =>
      resend({
        data: {
          email,
        },
      }),
    onSuccess: (_d, email) => toast.success(`Invitation re-sent to ${email}`),
    onError: (e) => toast.error(errMsg(e)),
  });

  const setRole = useMutation({
    mutationFn: async ({ id, role }: { id: string; role: Role }) => {
      const { error } = await supabase.rpc("set_user_role", {
        _target_user_id: id,
        _new_role: role,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Role updated");
      qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const review = useMutation({
    mutationFn: ({
      applicationId,
      decision,
    }: {
      applicationId: string;
      decision: "approved" | "rejected";
    }) => reviewApplication({ data: { applicationId, decision } }),
    onSuccess: (result) => {
      toast.success(
        result.status === "approved"
          ? result.activationSent
            ? "Application approved and activation email sent."
            : "Application approved; activation email was not sent. The lawyer can still sign in with email OTP."
          : "Application rejected.",
      );
      qc.invalidateQueries({ queryKey: ["pending-lawyer-applications"] });
      qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const toggle = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase.rpc("set_user_account_status", {
        _target_user_id: id,
        _account_status: active ? "active" : "suspended",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Account status updated");
      qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  if (meLoading) return <LoadingState />;
  if (!me?.isAdmin) {
    return (
      <div>
        <PageHeader title="User Management" />
        <p className="text-sm text-muted-foreground">Only administrators can manage firm users.</p>
      </div>
    );
  }

  const activeCount = (q.data?.rows ?? []).filter(
    (r) => r.is_active && r.account_status === "active",
  ).length;
  const maxActive = q.data?.maxActive ?? 15;

  return (
    <div>
      <PageHeader
        title="User Management"
        description={`Active seats: ${activeCount} / ${maxActive}. Invite firm members or review verified lawyer applications. New secretaries receive no file access until an explicit file assignment is granted.`}
        actions={
          <FormDialog
            open={open}
            onOpenChange={setOpen}
            title="Invite firm member"
            busy={add.isPending}
            submitLabel="Send invitation"
            onSubmit={() => {
              if (f.full_name.trim().length < 2) return toast.error("Enter the user's full name.");
              const emailCheck = companyEmailSchema.safeParse(f.email);
              if (!emailCheck.success)
                return toast.error(emailCheck.error.issues[0]?.message ?? "Invalid company email.");
              add.mutate();
            }}
            trigger={
              <Button>
                <UserPlus className="h-4 w-4" /> Invite firm member
              </Button>
            }
          >
            <Field label="Full name *">
              <Input
                value={f.full_name}
                onChange={(e) => setF({ ...f, full_name: e.target.value })}
                maxLength={120}
              />
            </Field>
            <Field label={`Company email (@${COMPANY_EMAIL_DOMAIN}) *`}>
              <Input
                type="email"
                placeholder={`name@${COMPANY_EMAIL_DOMAIN}`}
                value={f.email}
                onChange={(e) => setF({ ...f, email: e.target.value })}
              />
            </Field>
            <Field label="Title (optional)">
              <Input
                placeholder="e.g., Partner, Associate Advocate, Legal Clerk"
                value={f.title}
                onChange={(e) => setF({ ...f, title: e.target.value })}
                maxLength={120}
              />
            </Field>
            <Field label="Role">
              <select
                className={selectClass}
                value={f.role}
                onChange={(e) => setF({ ...f, role: e.target.value as Role })}
              >
                <option value="advocate">
                  Advocate (strictly scoped to assigned matters &amp; clients)
                </option>
                <option value="admin">Administrator (full firm-wide access)</option>
                <option value="secretary">Secretary (no files until assigned)</option>
              </select>
            </Field>
          </FormDialog>
        }
      />

      <section className="mb-8 rounded-lg border bg-card p-4">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Pending lawyer applications</h2>
            <p className="text-sm text-muted-foreground">
              Review email-verified applications before granting lawyer access.
            </p>
          </div>
          {applications.data && (
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs">
              {applications.data.length}
            </span>
          )}
        </div>
        {applications.isLoading ? (
          <LoadingState />
        ) : applications.error ? (
          <ErrorState error={applications.error} onRetry={() => applications.refetch()} />
        ) : applications.data?.length ? (
          <div className="space-y-3">
            {applications.data.map((application) => (
              <article
                key={application.id}
                className="rounded-md border p-4 transition-colors hover:border-primary/40"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-medium">{application.full_name}</h3>
                    <p className="text-sm text-muted-foreground">
                      {application.email}
                      {application.phone ? ` · ${application.phone}` : ""}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Submitted {new Date(application.submitted_at).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={review.isPending}
                      onClick={() =>
                        review.mutate({ applicationId: application.id, decision: "approved" })
                      }
                    >
                      <Check className="h-3.5 w-3.5" /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={review.isPending}
                      onClick={() =>
                        review.mutate({ applicationId: application.id, decision: "rejected" })
                      }
                    >
                      <X className="h-3.5 w-3.5" /> Reject
                    </Button>
                  </div>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-sm">
                  {application.application_statement}
                </p>
              </article>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No pending applications.</p>
        )}
      </section>

      {q.isLoading ? (
        <LoadingState />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable
          rows={q.data?.rows ?? []}
          getId={(r) => r.id}
          searchText={(r) => [r.full_name, r.email, r.title ?? ""].join(" ")}
          columns={[
            {
              key: "n",
              header: "Name",
              cell: (r) => (
                <div>
                  <div className="font-medium">{r.full_name}</div>
                  {r.title && <div className="text-xs text-muted-foreground">{r.title}</div>}
                </div>
              ),
            },
            { key: "e", header: "Email", cell: (r) => r.email },
            {
              key: "r",
              header: "Role",
              cell: (r) => (
                <select
                  aria-label="Role"
                  className="rounded-md border bg-transparent px-2 py-1 text-xs"
                  value={r.role ?? ""}
                  disabled={r.id === me.user.id || setRole.isPending}
                  onChange={(e) => setRole.mutate({ id: r.id, role: e.target.value as Role })}
                >
                  <option value="" disabled>
                    none
                  </option>
                  <option value="admin">admin</option>
                  <option value="advocate">advocate</option>
                  <option value="staff">staff (legacy, no protected access)</option>
                  <option value="secretary">secretary</option>
                </select>
              ),
            },
            {
              key: "s",
              header: "Status",
              cell: (r) =>
                r.account_status === "pending" ? (
                  <span className="font-medium text-amber-600">Pending approval / activation</span>
                ) : r.account_status === "rejected" ? (
                  <span className="text-muted-foreground">Application rejected</span>
                ) : !r.is_active ? (
                  <span className="text-muted-foreground">Suspended</span>
                ) : r.invitePending ? (
                  <span className="font-medium text-amber-600">Pending invite</span>
                ) : (
                  <span className="font-medium text-emerald-700">Active</span>
                ),
            },
            {
              key: "a",
              header: "",
              cell: (r) =>
                r.id === me.user.id ? (
                  <span className="text-xs text-muted-foreground">You</span>
                ) : (
                  <div className="flex items-center justify-end gap-2">
                    {r.is_active && r.invitePending && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={resendInvite.isPending}
                        onClick={() => resendInvite.mutate(r.email)}
                      >
                        <Mail className="h-3.5 w-3.5" /> Resend
                      </Button>
                    )}
                    <ConfirmDialog
                      title={r.is_active ? "Deactivate this user?" : "Reactivate this user?"}
                      description={
                        r.is_active
                          ? "They will immediately lose access and free an active seat."
                          : "They will regain access with their assigned role."
                      }
                      confirmLabel={r.is_active ? "Deactivate" : "Reactivate"}
                      onConfirm={() => toggle.mutate({ id: r.id, active: !r.is_active })}
                      trigger={
                        <Button size="sm" variant="outline" disabled={!r.role || toggle.isPending}>
                          {r.is_active ? "Deactivate" : "Reactivate"}
                        </Button>
                      }
                    />
                  </div>
                ),
            },
          ]}
        />
      )}
    </div>
  );
}
