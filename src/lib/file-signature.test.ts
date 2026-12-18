import { describe, expect, it } from "vitest";
import {
  detectAllowedDocumentFile,
  DOCUMENT_MAX_BYTES,
  FINANCIAL_EVIDENCE_MAX_BYTES,
} from "./file-signature";

describe("detectAllowedDocumentFile", () => {
  it("accepts matching PDF, PNG, JPEG, WebP, and DOCX signatures", () => {
    expect(
      detectAllowedDocumentFile(
        new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]),
        "pleading.pdf",
      ),
    ).toEqual({ mimeType: "application/pdf", extension: "pdf" });

    expect(
      detectAllowedDocumentFile(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
        "receipt.png",
      ),
    ).toEqual({ mimeType: "image/png", extension: "png" });

    expect(
      detectAllowedDocumentFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "scan.jpeg"),
    ).toEqual({ mimeType: "image/jpeg", extension: "jpg" });

    expect(
      detectAllowedDocumentFile(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
        "mpesa.webp",
      ),
    ).toEqual({ mimeType: "image/webp", extension: "webp" });

    const docxFixture = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04, 0x14, 0x00,
      ...new TextEncoder().encode("[Content_Types].xml word/document.xml"),
    ]);
    expect(detectAllowedDocumentFile(docxFixture, "affidavit.docx")).toEqual({
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      extension: "docx",
    });
  });

  it("rejects empty files, spoofed extensions, macro/plain ZIPs as DOCX, unknown types, and oversized payloads", () => {
    expect(detectAllowedDocumentFile(new Uint8Array(), "empty.pdf")).toBeNull();
    expect(
      detectAllowedDocumentFile(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), "malware.pdf"),
    ).toBeNull();
    expect(
      detectAllowedDocumentFile(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), "disguised.png"),
    ).toBeNull();
    expect(
      detectAllowedDocumentFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), "archive.zip"),
    ).toBeNull();
    expect(
      detectAllowedDocumentFile(
        new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode("payload.exe")]),
        "disguised.docx",
      ),
    ).toBeNull();
    expect(
      detectAllowedDocumentFile(
        new Uint8Array([
          0x50, 0x4b, 0x03, 0x04,
          ...new TextEncoder().encode("[Content_Types].xml word/document.xml word/vbaProject.bin"),
        ]),
        "macro.docx",
      ),
    ).toBeNull();
    expect(
      detectAllowedDocumentFile(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), "too-big.pdf", 4),
    ).toBeNull();
    expect(FINANCIAL_EVIDENCE_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(DOCUMENT_MAX_BYTES).toBe(25 * 1024 * 1024);
  });
});
