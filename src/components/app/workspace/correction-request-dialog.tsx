import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { extractChangedFields, type CorrectionEntityType } from "@/lib/correction-diff";
import {
  applyAdminDirectAmendment,
  getActiveAdminCount,
  submitCorrectionRequest,
} from "@/server/modules/corrections.functions";

export interface CorrectionEditableField {
  key: string;
  label: string;
  initialValue: string;
  multiline?: boolean;
  inputType?: "text" | "number" | "date" | "datetime-local";
}

export function CorrectionRequestDialog({
  open,
  onOpenChange,
  matterId,
  entityType,
  entityId,
  title,
  fields,
  isAdmin = false,
  onSubmitted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  matterId: string;
  entityType: CorrectionEntityType;
  entityId: string;
  title: string;
  fields: CorrectionEditableField[];
  isAdmin?: boolean;
  onSubmitted?: () => Promise<void> | void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [directAmend, setDirectAmend] = useState(false);

  const adminCountQuery = useQuery({
    queryKey: ["workspace-active-admin-count"],
    queryFn: () => getActiveAdminCount(),
    enabled: open && isAdmin,
  });

  useEffect(() => {
    if (!open) return;
    const init: Record<string, string> = {};
    for (const f of fields) {
      init[f.key] = f.initialValue;
    }
    setDraft(init);
    setReason("");
    setDirectAmend(false);
  }, [open, fields]);

  const originalMap = Object.fromEntries(fields.map((f) => [f.key, f.initialValue]));
  const changed = extractChangedFields(originalMap, draft);
  const hasChanges = Object.keys(changed).length > 0;
  const soleAdmin = isAdmin && adminCountQuery.data === 1;

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!hasChanges) {
        throw new Error("Modify at least one field before submitting.");
      }
      const payload = {
        matterId,
        entityType,
        entityId,
        reason,
        proposedChanges: changed,
        requestId: crypto.randomUUID(),
      };
      if (directAmend && soleAdmin) {
        return applyAdminDirectAmendment({ data: payload });
      }
      return submitCorrectionRequest({ data: payload });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-correction-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-record-versions", matterId] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-financial-statement", matterId] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
      ]);
      if (onSubmitted) await onSubmitted();
      onOpenChange(false);
      toast.success(
        directAmend && soleAdmin
          ? "Traceable sole-administrator amendment applied."
          : "Correction request submitted for administrator approval.",
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not submit correction.");
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Request Correction — {title}</DialogTitle>
          <DialogDescription>
            Official records cannot be overwritten directly. Submit proposed changes with a clear
            reason; approved amendments preserve the original entry in the permanent audit trail.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitMutation.mutate();
          }}
          className="space-y-3"
        >
          {fields.map((field) => {
            const inputId = `correction-field-${field.key}`;
            return (
              <div key={field.key} className="space-y-1.5">
                <Label htmlFor={inputId}>{field.label}</Label>
                {field.multiline ? (
                  <Textarea
                    id={inputId}
                    rows={3}
                    value={draft[field.key] ?? ""}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                  />
                ) : (
                  <Input
                    id={inputId}
                    type={field.inputType ?? "text"}
                    value={draft[field.key] ?? ""}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                  />
                )}
              </div>
            );
          })}

          <div className="space-y-1.5">
            <Label htmlFor="correction-reason">
              Explanation of error &amp; justification (min 5 chars)
            </Label>
            <Textarea
              id="correction-reason"
              required
              minLength={5}
              maxLength={1000}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why the original record requires correction"
            />
          </div>

          {soleAdmin && (
            <label className="flex items-start gap-2 rounded-md border bg-muted/40 p-2.5 text-xs">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={directAmend}
                onChange={(e) => setDirectAmend(e.target.checked)}
              />
              <span>
                <strong>Sole-Administrator Direct Amendment:</strong> Apply immediately with full
                version snapshot &amp; audit trail (automatically disabled whenever 2+ active
                administrators exist).
              </span>
            </label>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={submitMutation.isPending}
              disabled={!hasChanges || reason.trim().length < 5}
            >
              {directAmend && soleAdmin ? "Apply Direct Amendment" : "Submit Correction Request"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
