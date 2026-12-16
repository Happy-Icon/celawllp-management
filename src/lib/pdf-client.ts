import type { GeneratedReportPdfResult } from "@/server/modules/reports.functions";

export function base64ToPdfBlob(base64Pdf: string): Blob {
  const binary = window.atob(base64Pdf);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: "application/pdf" });
}

export function downloadGeneratedPdf(result: GeneratedReportPdfResult): void {
  const blob = base64ToPdfBlob(result.base64Pdf);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = result.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function openGeneratedPdfPreviewTab(result: GeneratedReportPdfResult): void {
  const blob = base64ToPdfBlob(result.base64Pdf);
  const url = URL.createObjectURL(blob);
  const win = window.open(url, "_blank", "noopener,noreferrer");
  if (!win) {
    downloadGeneratedPdf(result);
    return;
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
