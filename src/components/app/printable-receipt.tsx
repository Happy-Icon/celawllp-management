import { Printer } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatDate, formatKsh } from "@/lib/format";
import { methodLabel } from "@/lib/payment-rules";
import { categoryLabel } from "@/lib/charge-categories";

export type PrintableReceiptData = {
  receipt_number: string;
  paid_on: string;
  client_name: string;
  matter_label: string;
  method: string;
  reference: string | null;
  amount: number | string;
  verification_status: string;
  notes: string | null;
};

export type PrintableFeeNoteData = {
  id: string;
  charge_date: string;
  due_date: string | null;
  client_name: string;
  category: string | null;
  description: string;
  subtotal: number | string | null;
  vat_applicable: boolean | null;
  vat_rate: number | string | null;
  vat_amount: number | string | null;
  amount: number | string;
  balance: number | string;
  status: string;
};

export function PrintableReceiptDialog({
  receipt,
  onClose,
}: {
  receipt: PrintableReceiptData | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!receipt} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader className="no-print">
          <DialogTitle>Official Payment Receipt</DialogTitle>
        </DialogHeader>
        {receipt && (
          <div className="space-y-5 rounded-md border bg-white p-6 text-slate-900">
            <div className="flex items-start justify-between border-b pb-4">
              <div>
                <p className="font-display text-xl font-semibold">C &amp; E Law LLP Advocates</p>
                <p className="text-xs text-slate-500">5597-80401, Diani Beach, Kenya · info@celawllp.com</p>
              </div>
              <div className="text-right">
                <p className="text-xs uppercase tracking-wider text-slate-500">Official Receipt</p>
                <p className="font-mono text-sm font-semibold">{receipt.receipt_number}</p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-slate-500">Date Paid</dt>
              <dd className="text-right font-medium">{formatDate(receipt.paid_on)}</dd>
              <dt className="text-slate-500">Received From</dt>
              <dd className="text-right font-medium">{receipt.client_name}</dd>
              <dt className="text-slate-500">Matter</dt>
              <dd className="text-right">{receipt.matter_label}</dd>
              <dt className="text-slate-500">Method</dt>
              <dd className="text-right">{methodLabel(receipt.method)}</dd>
              {receipt.reference && (
                <>
                  <dt className="text-slate-500">Reference</dt>
                  <dd className="text-right font-mono text-xs">{receipt.reference}</dd>
                </>
              )}
              <dt className="text-slate-500">Verification</dt>
              <dd className="text-right capitalize">{receipt.verification_status}</dd>
            </dl>

            <div className="flex items-center justify-between rounded bg-slate-100 px-4 py-3">
              <span className="text-sm font-semibold">Amount Received</span>
              <span className="text-lg font-bold">{formatKsh(receipt.amount)}</span>
            </div>

            {receipt.notes && <p className="text-xs text-slate-600">Notes: {receipt.notes}</p>}

            <div className="no-print flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <Button onClick={() => window.print()}>
                <Printer className="h-4 w-4" /> Print / Save PDF
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function PrintableFeeNoteDialog({
  feeNote,
  onClose,
}: {
  feeNote: PrintableFeeNoteData | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!feeNote} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader className="no-print">
          <DialogTitle>Fee Note / Tax Invoice</DialogTitle>
        </DialogHeader>
        {feeNote && (
          <div className="space-y-5 rounded-md border bg-white p-6 text-slate-900">
            <div className="flex items-start justify-between border-b pb-4">
              <div>
                <p className="font-display text-xl font-semibold">C &amp; E Law LLP Advocates</p>
                <p className="text-xs text-slate-500">5597-80401, Diani Beach, Kenya · +254 757 199 141</p>
              </div>
              <div className="text-right">
                <p className="text-xs uppercase tracking-wider text-slate-500">
                  {feeNote.vat_applicable ? "Tax Invoice / Fee Note" : "Fee Note"}
                </p>
                <p className="font-mono text-xs">{feeNote.id.slice(0, 8).toUpperCase()}</p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-slate-500">Client</dt>
              <dd className="text-right font-medium">{feeNote.client_name}</dd>
              <dt className="text-slate-500">Date Issued</dt>
              <dd className="text-right">{formatDate(feeNote.charge_date)}</dd>
              <dt className="text-slate-500">Due Date</dt>
              <dd className="text-right">{formatDate(feeNote.due_date)}</dd>
              <dt className="text-slate-500">Category</dt>
              <dd className="text-right">{categoryLabel(feeNote.category)}</dd>
            </dl>

            <div className="rounded border p-3 text-sm">
              <p className="font-medium">{feeNote.description}</p>
            </div>

            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-500">Subtotal</dt>
                <dd>{formatKsh(feeNote.subtotal ?? feeNote.amount)}</dd>
              </div>
              {feeNote.vat_applicable && (
                <div className="flex justify-between">
                  <dt className="text-slate-500">Kenya VAT ({Number(feeNote.vat_rate ?? 16)}%)</dt>
                  <dd>{formatKsh(feeNote.vat_amount ?? 0)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t pt-2 font-semibold">
                <dt>Total Charged</dt>
                <dd>{formatKsh(feeNote.amount)}</dd>
              </div>
              <div className="flex justify-between text-slate-600">
                <dt>Outstanding Balance</dt>
                <dd className="font-semibold text-slate-900">{formatKsh(feeNote.balance)}</dd>
              </div>
            </dl>

            <div className="no-print flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <Button onClick={() => window.print()}>
                <Printer className="h-4 w-4" /> Print / Save PDF
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
