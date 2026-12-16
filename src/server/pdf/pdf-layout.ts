import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";

export interface ReportLetterhead {
  firm_name: string;
  firm_email: string;
  firm_address: string;
  generated_at: string;
  generated_by: string;
}

export interface TableColumn {
  header: string;
  width: number;
  align?: "left" | "right" | "center";
}

export const REPORT_COLORS = {
  navy: rgb(0.08, 0.14, 0.25),
  slate: rgb(0.28, 0.34, 0.42),
  muted: rgb(0.45, 0.5, 0.57),
  border: rgb(0.82, 0.85, 0.9),
  tint: rgb(0.95, 0.97, 0.99),
  headerBg: rgb(0.11, 0.18, 0.3),
  white: rgb(1, 1, 1),
  text: rgb(0.1, 0.12, 0.15),
  accentGreen: rgb(0.06, 0.45, 0.25),
  accentAmber: rgb(0.68, 0.42, 0.04),
  accentRed: rgb(0.7, 0.15, 0.15),
};

const WINANSI_SAFE_REPLACEMENTS: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u2013": "-",
  "\u2014": "--",
  "\u2026": "...",
  "\u00b7": "|",
  "\u2022": "*",
  "\u2192": "->",
  "\u2265": ">=",
  "\u2264": "<=",
  "\u00a0": " ",
};

/**
 * Normalizes arbitrary Unicode text (e.g. from user descriptions or case notes)
 * so pdf-lib's StandardFonts WinAnsi encoder never throws on unexpected glyphs.
 */
export function sanitizePdfText(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  for (const [char, replacement] of Object.entries(WINANSI_SAFE_REPLACEMENTS)) {
    text = text.split(char).join(replacement);
  }
  // Keep printable Latin-1 / Windows-1252 subset (0x20-0xFF) plus newlines/tabs
  return Array.from(text)
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (ch === "\n" || ch === "\r" || ch === "\t") return ch;
      if (code >= 0x20 && code <= 0xff) return ch;
      return "?";
    })
    .join("");
}

export function formatNairobiTimestamp(isoOrDate: string | Date): string {
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) {
    return sanitizePdfText(isoOrDate);
  }
  const formatted = new Intl.DateTimeFormat("en-KE", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${formatted} EAT`;
}

export function formatNairobiDate(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return "—";
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) {
    return sanitizePdfText(isoOrDate);
  }
  return new Intl.DateTimeFormat("en-KE", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "short",
    day: "2-digit",
  }).format(date);
}

export function formatKes(amount: number | string | null | undefined): string {
  const numeric = Number(amount ?? 0);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  return `KES ${safe.toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function wrapText(
  rawText: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const text = sanitizePdfText(rawText).replace(/\r\n/g, "\n");
  if (!text.trim()) return [""];
  const paragraphs = text.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = words[0] ?? "";
    for (let i = 1; i < words.length; i += 1) {
      const word = words[i] ?? "";
      const candidate = `${current} ${word}`;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    // Hard-break a single long token that exceeds maxWidth
    while (
      font.widthOfTextAtSize(current, fontSize) > maxWidth &&
      current.length > 1
    ) {
      let cut = current.length - 1;
      while (
        cut > 1 &&
        font.widthOfTextAtSize(current.slice(0, cut), fontSize) > maxWidth
      ) {
        cut -= 1;
      }
      lines.push(current.slice(0, cut));
      current = current.slice(cut);
    }
    lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

export class PdfReportBuilder {
  readonly doc: PDFDocument;
  readonly fontRegular: PDFFont;
  readonly fontBold: PDFFont;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly margin = 42;
  readonly bottomMargin = 46;
  readonly contentWidth: number;
  readonly pages: PDFPage[] = [];
  page!: PDFPage;
  y = 0;
  private readonly letterhead: ReportLetterhead;
  private readonly reportTitle: string;
  private readonly subtitle: string;

  private constructor(
    doc: PDFDocument,
    fontRegular: PDFFont,
    fontBold: PDFFont,
    orientation: "portrait" | "landscape",
    letterhead: ReportLetterhead,
    reportTitle: string,
    subtitle: string,
  ) {
    this.doc = doc;
    this.fontRegular = fontRegular;
    this.fontBold = fontBold;
    this.pageWidth = orientation === "landscape" ? 841.89 : 595.28;
    this.pageHeight = orientation === "landscape" ? 595.28 : 841.89;
    this.contentWidth = this.pageWidth - this.margin * 2;
    this.letterhead = letterhead;
    this.reportTitle = reportTitle;
    this.subtitle = subtitle;
    this.addPage(true);
  }

  static async create(options: {
    orientation?: "portrait" | "landscape";
    letterhead: ReportLetterhead;
    title: string;
    subtitle?: string;
  }): Promise<PdfReportBuilder> {
    const doc = await PDFDocument.create();
    const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    return new PdfReportBuilder(
      doc,
      fontRegular,
      fontBold,
      options.orientation ?? "portrait",
      options.letterhead,
      options.title,
      options.subtitle ?? "",
    );
  }

  addPage(isFirstPage = false): void {
    const page = this.doc.addPage([this.pageWidth, this.pageHeight]);
    this.pages.push(page);
    this.page = page;
    this.y = this.pageHeight - this.margin;

    if (isFirstPage) {
      // Top navy accent bar
      page.drawRectangle({
        x: 0,
        y: this.pageHeight - 8,
        width: this.pageWidth,
        height: 8,
        color: REPORT_COLORS.navy,
      });

      const firmName = sanitizePdfText(
        this.letterhead.firm_name || "C & E Law LLP Advocates",
      );
      page.drawText(firmName.toUpperCase(), {
        x: this.margin,
        y: this.y,
        size: 14,
        font: this.fontBold,
        color: REPORT_COLORS.navy,
      });

      const genText = `Generated: ${formatNairobiTimestamp(
        this.letterhead.generated_at,
      )}`;
      const genWidth = this.fontRegular.widthOfTextAtSize(genText, 8.5);
      page.drawText(genText, {
        x: this.pageWidth - this.margin - genWidth,
        y: this.y + 2,
        size: 8.5,
        font: this.fontRegular,
        color: REPORT_COLORS.muted,
      });

      this.y -= 14;
      const addressLine = sanitizePdfText(
        `${this.letterhead.firm_address || ""} | ${
          this.letterhead.firm_email || ""
        }`,
      );
      page.drawText(addressLine, {
        x: this.margin,
        y: this.y,
        size: 8.5,
        font: this.fontRegular,
        color: REPORT_COLORS.slate,
      });

      const byText = sanitizePdfText(
        `Prepared by: ${this.letterhead.generated_by || "Authorized User"}`,
      );
      const byWidth = this.fontRegular.widthOfTextAtSize(byText, 8.5);
      page.drawText(byText, {
        x: this.pageWidth - this.margin - byWidth,
        y: this.y,
        size: 8.5,
        font: this.fontRegular,
        color: REPORT_COLORS.muted,
      });

      this.y -= 10;
      page.drawLine({
        start: { x: this.margin, y: this.y },
        end: { x: this.pageWidth - this.margin, y: this.y },
        thickness: 1.2,
        color: REPORT_COLORS.navy,
      });

      this.y -= 18;
      page.drawText(sanitizePdfText(this.reportTitle), {
        x: this.margin,
        y: this.y,
        size: 13,
        font: this.fontBold,
        color: REPORT_COLORS.navy,
      });

      if (this.subtitle) {
        this.y -= 14;
        page.drawText(sanitizePdfText(this.subtitle), {
          x: this.margin,
          y: this.y,
          size: 9.5,
          font: this.fontRegular,
          color: REPORT_COLORS.slate,
        });
      }
      this.y -= 14;
    } else {
      page.drawText(
        sanitizePdfText(
          `${this.letterhead.firm_name || "C & E Law LLP Advocates"} - ${
            this.reportTitle
          } (cont.)`,
        ),
        {
          x: this.margin,
          y: this.y,
          size: 8.5,
          font: this.fontRegular,
          color: REPORT_COLORS.muted,
        },
      );
      this.y -= 10;
      page.drawLine({
        start: { x: this.margin, y: this.y },
        end: { x: this.pageWidth - this.margin, y: this.y },
        thickness: 0.6,
        color: REPORT_COLORS.border,
      });
      this.y -= 16;
    }
  }

  ensureSpace(requiredHeight: number): void {
    if (this.y - requiredHeight < this.bottomMargin) {
      this.addPage(false);
    }
  }

  drawSectionHeading(title: string): void {
    this.ensureSpace(28);
    this.y -= 6;
    this.page.drawRectangle({
      x: this.margin,
      y: this.y - 4,
      width: this.contentWidth,
      height: 18,
      color: REPORT_COLORS.tint,
    });
    this.page.drawText(sanitizePdfText(title.toUpperCase()), {
      x: this.margin + 6,
      y: this.y + 1,
      size: 9.5,
      font: this.fontBold,
      color: REPORT_COLORS.navy,
    });
    this.y -= 18;
  }

  drawKeyValueGrid(
    pairs: Array<{ label: string; value: string | null | undefined }>,
    columns = 2,
  ): void {
    const colWidth = this.contentWidth / columns;
    const labelSize = 8;
    const valueSize = 9.5;
    const padding = 6;

    for (let i = 0; i < pairs.length; i += columns) {
      const rowPairs = pairs.slice(i, i + columns);
      const wrappedRows = rowPairs.map((pair) =>
        wrapText(
          sanitizePdfText(pair.value || "—"),
          this.fontRegular,
          valueSize,
          colWidth - padding * 2,
        ),
      );
      const maxLines = Math.max(...wrappedRows.map((w) => w.length), 1);
      const rowHeight = 14 + maxLines * 12 + 4;
      this.ensureSpace(rowHeight);

      rowPairs.forEach((pair, colIdx) => {
        const x = this.margin + colIdx * colWidth;
        this.page.drawText(sanitizePdfText(pair.label.toUpperCase()), {
          x: x + padding,
          y: this.y - 8,
          size: labelSize,
          font: this.fontBold,
          color: REPORT_COLORS.muted,
        });
        const colLines = wrappedRows[colIdx] ?? [];
        colLines.forEach((line, lineIdx) => {
          this.page.drawText(line, {
            x: x + padding,
            y: this.y - 20 - lineIdx * 12,
            size: valueSize,
            font: this.fontRegular,
            color: REPORT_COLORS.text,
          });
        });
      });

      this.y -= rowHeight;
    }
    this.y -= 4;
  }

  drawParagraph(text: string, fontSize = 9.5): void {
    const lines = wrapText(text, this.fontRegular, fontSize, this.contentWidth);
    for (const line of lines) {
      this.ensureSpace(14);
      this.page.drawText(line, {
        x: this.margin,
        y: this.y - 4,
        size: fontSize,
        font: this.fontRegular,
        color: REPORT_COLORS.text,
      });
      this.y -= 13;
    }
    this.y -= 4;
  }

  drawTable(
    columns: TableColumn[],
    rows: string[][],
    emptyMessage = "No records found for the selected criteria.",
  ): void {
    const totalColWidth = columns.reduce((acc, col) => acc + col.width, 0);
    const scale = totalColWidth > 0 ? this.contentWidth / totalColWidth : 1;
    const scaledColumns = columns.map((col) => ({
      ...col,
      width: col.width * scale,
    }));

    const drawHeader = () => {
      this.ensureSpace(24);
      const headerHeight = 20;
      this.page.drawRectangle({
        x: this.margin,
        y: this.y - headerHeight + 4,
        width: this.contentWidth,
        height: headerHeight,
        color: REPORT_COLORS.headerBg,
      });
      let x = this.margin;
      for (const col of scaledColumns) {
        const label = sanitizePdfText(col.header);
        const textWidth = this.fontBold.widthOfTextAtSize(label, 8);
        const drawX =
          col.align === "right"
            ? x + col.width - 5 - textWidth
            : col.align === "center"
              ? x + (col.width - textWidth) / 2
              : x + 5;
        this.page.drawText(label, {
          x: Math.max(x + 3, drawX),
          y: this.y - 9,
          size: 8,
          font: this.fontBold,
          color: REPORT_COLORS.white,
        });
        x += col.width;
      }
      this.y -= headerHeight;
    };

    if (rows.length === 0) {
      drawHeader();
      this.ensureSpace(22);
      this.page.drawText(sanitizePdfText(emptyMessage), {
        x: this.margin + 6,
        y: this.y - 11,
        size: 8.5,
        font: this.fontRegular,
        color: REPORT_COLORS.muted,
      });
      this.y -= 20;
      return;
    }

    drawHeader();

    rows.forEach((row, rowIdx) => {
      const fontSize = 8;
      const lineHeight = 10.5;
      const cellLines = scaledColumns.map((col, idx) =>
        wrapText(
          row[idx] ?? "",
          this.fontRegular,
          fontSize,
          Math.max(20, col.width - 10),
        ),
      );
      const maxLines = Math.max(...cellLines.map((l) => l.length), 1);
      const rowHeight = Math.max(16, maxLines * lineHeight + 7);

      if (this.y - rowHeight < this.bottomMargin) {
        this.addPage(false);
        drawHeader();
      }

      if (rowIdx % 2 === 1) {
        this.page.drawRectangle({
          x: this.margin,
          y: this.y - rowHeight + 4,
          width: this.contentWidth,
          height: rowHeight,
          color: REPORT_COLORS.tint,
        });
      }

      let x = this.margin;
      scaledColumns.forEach((col, idx) => {
        const lines = cellLines[idx] ?? [];
        lines.forEach((line, lineIdx) => {
          const textWidth = this.fontRegular.widthOfTextAtSize(line, fontSize);
          const drawX =
            col.align === "right"
              ? x + col.width - 5 - textWidth
              : col.align === "center"
                ? x + (col.width - textWidth) / 2
                : x + 5;
          this.page.drawText(line, {
            x: Math.max(x + 3, drawX),
            y: this.y - 8 - lineIdx * lineHeight,
            size: fontSize,
            font: this.fontRegular,
            color: REPORT_COLORS.text,
          });
        });
        x += col.width;
      });

      this.page.drawLine({
        start: { x: this.margin, y: this.y - rowHeight + 4 },
        end: { x: this.pageWidth - this.margin, y: this.y - rowHeight + 4 },
        thickness: 0.4,
        color: REPORT_COLORS.border,
      });

      this.y -= rowHeight;
    });

    this.y -= 8;
  }

  async finalize(): Promise<Uint8Array> {
    const total = this.pages.length;
    const footerTimestamp = formatNairobiTimestamp(
      this.letterhead.generated_at,
    );
    this.pages.forEach((p, idx) => {
      p.drawLine({
        start: { x: this.margin, y: 32 },
        end: { x: this.pageWidth - this.margin, y: 32 },
        thickness: 0.6,
        color: REPORT_COLORS.border,
      });
      p.drawText(
        sanitizePdfText(
          `CONFIDENTIAL - C & E Law LLP Legal File Management System | Generated ${footerTimestamp}`,
        ),
        {
          x: this.margin,
          y: 20,
          size: 7.5,
          font: this.fontRegular,
          color: REPORT_COLORS.muted,
        },
      );
      const pageLabel = `Page ${idx + 1} of ${total}`;
      const labelWidth = this.fontBold.widthOfTextAtSize(pageLabel, 7.5);
      p.drawText(pageLabel, {
        x: this.pageWidth - this.margin - labelWidth,
        y: 20,
        size: 7.5,
        font: this.fontBold,
        color: REPORT_COLORS.slate,
      });
    });

    return this.doc.save();
  }
}
