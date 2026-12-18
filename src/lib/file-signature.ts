export const DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;
export const FINANCIAL_EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;

export type DetectedDocumentFile = {
  mimeType: string;
  extension: string;
};

const EXTENSION_MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

function hasPrefix(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.byteLength < prefix.length) return false;
  return prefix.every((value, index) => bytes[index] === value);
}

function isWebp(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  return (
    hasPrefix(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

function containsAsciiMarker(bytes: Uint8Array, marker: string, caseInsensitive = false): boolean {
  const target = new TextEncoder().encode(caseInsensitive ? marker.toLowerCase() : marker);
  if (target.length === 0 || bytes.byteLength < target.length) return false;
  const limit = bytes.byteLength - target.length;
  for (let i = 0; i <= limit; i += 1) {
    let match = true;
    for (let j = 0; j < target.length; j += 1) {
      let byte = bytes[i + j]!;
      if (caseInsensitive && byte >= 65 && byte <= 90) {
        byte += 32;
      }
      if (byte !== target[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

function isSafeDocxArchive(bytes: Uint8Array): boolean {
  if (!hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04])) return false;
  return (
    containsAsciiMarker(bytes, "[Content_Types].xml") &&
    containsAsciiMarker(bytes, "word/document.xml") &&
    !containsAsciiMarker(bytes, "vbaProject.bin", true)
  );
}

export function detectAllowedDocumentFile(
  bytes: Uint8Array,
  fileName: string,
  maxBytes = DOCUMENT_MAX_BYTES,
): DetectedDocumentFile | null {
  if (bytes.byteLength < 1 || bytes.byteLength > maxBytes) return null;

  const trimmedName = fileName.trim();
  const dotIndex = trimmedName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === trimmedName.length - 1) return null;
  const extension = trimmedName.slice(dotIndex + 1).toLowerCase();
  const declaredMime = EXTENSION_MIME[extension];
  if (!declaredMime) return null;

  let detectedMime: string | null = null;
  if (hasPrefix(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    detectedMime = "application/pdf";
  } else if (hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    detectedMime = "image/png";
  } else if (hasPrefix(bytes, [0xff, 0xd8, 0xff])) {
    detectedMime = "image/jpeg";
  } else if (isWebp(bytes)) {
    detectedMime = "image/webp";
  } else if (isSafeDocxArchive(bytes)) {
    detectedMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }

  if (!detectedMime || detectedMime !== declaredMime) return null;

  return {
    mimeType: detectedMime,
    extension: extension === "jpeg" ? "jpg" : extension,
  };
}
