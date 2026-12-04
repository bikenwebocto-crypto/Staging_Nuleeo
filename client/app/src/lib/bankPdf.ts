// Bank-statement PDF parsing, entirely in the browser (the file never leaves
// the device — only the parsed movements are sent, same as CSV).
//
// Text-based PDFs only: pdf.js gives us positioned text fragments, we rebuild
// table rows from their coordinates, align cells to the header's columns, and
// hand the resulting table to the same parser the CSV path uses. Scanned
// (image-only) PDFs contain no text and are reported as such.
import { parseStatementRows, type ParsedStatement } from "./bankCsv";

export interface PdfItem {
  str: string;
  x: number; // left edge
  w: number; // width
  y: number; // baseline (PDF space: larger = higher on the page)
}

interface Cell {
  text: string;
  x0: number;
  x1: number;
}

const LINE_TOLERANCE = 3; // pt: fragments within this y-distance share a line
const CELL_GAP = 4; // pt: closer fragments are one cell ("Rent  payment")

interface Line {
  y: number;
  cells: Cell[];
}

function toLines(items: PdfItem[]): Line[] {
  const sorted = items
    .filter((i) => i.str.trim())
    .sort((a, b) => (Math.abs(a.y - b.y) <= LINE_TOLERANCE ? a.x - b.x : b.y - a.y));
  const lines: PdfItem[][] = [];
  for (const it of sorted) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].y - it.y) <= LINE_TOLERANCE) line.push(it);
    else lines.push([it]);
  }
  return lines.map((line) => {
    const cells: Cell[] = [];
    for (const it of line.sort((a, b) => a.x - b.x)) {
      const last = cells[cells.length - 1];
      if (last && it.x - last.x1 <= CELL_GAP) {
        last.text += (it.x - last.x1 > 0.5 ? " " : "") + it.str.trim();
        last.x1 = it.x + it.w;
      } else cells.push({ text: it.str.trim(), x0: it.x, x1: it.x + it.w });
    }
    return { y: line[0].y, cells };
  });
}

const looksLikeHeader = (cells: Cell[]) => {
  const t = cells.map((c) => c.text.toLowerCase()).join(" ");
  return (
    /date/.test(t) && /(amount|debit|credit|withdraw|deposit|money (in|out)|paid (in|out))/.test(t)
  );
};

// Index of the header column whose left, right or centre edge is closest.
function nearestColumn(cell: Cell, cols: Cell[]): number {
  let best = 0;
  let bestDist = Infinity;
  const c = (cell.x0 + cell.x1) / 2;
  cols.forEach((h, i) => {
    const d = Math.min(
      Math.abs(cell.x0 - h.x0),
      Math.abs(cell.x1 - h.x1),
      Math.abs(c - (h.x0 + h.x1) / 2),
    );
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

const HEADER_DESCRIPTION = /description|details|narrative|particulars|payee|memo/i;
const HAS_DATE = /\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}-\d{2}-\d{2}/;
const SPLIT_DISTANCE = 8; // pt: max gap between a date line and its description

interface Row {
  y: number;
  row: string[];
}

/**
 * Some banks centre the date and amounts vertically against a two-line
 * description, leaving one line above the date line and one below. Fold those
 * into the date line's empty description cell, so they aren't appended to the
 * previous transaction.
 */
function joinSplitDescriptions(rows: Row[], desc: number): Row[] {
  const anchors = rows.filter((r) => !r.row[desc] && r.row.some((c) => HAS_DATE.test(c)));
  const parts = new Map<Row, string[]>();
  const used = new Set<Row>();
  for (const r of rows) {
    if (!r.row.every((c, i) => (i === desc ? c !== "" : c === ""))) continue;
    let best: Row | undefined;
    for (const a of anchors) {
      const d = Math.abs(a.y - r.y);
      if (d <= SPLIT_DISTANCE && (!best || d < Math.abs(best.y - r.y))) best = a;
    }
    if (!best) continue;
    parts.set(best, [...(parts.get(best) ?? []), r.row[desc]]);
    used.add(r);
  }
  parts.forEach((text, anchor) => {
    anchor.row[desc] = text.join(" ");
  });
  return rows.filter((r) => !used.has(r));
}

/**
 * Rebuild a header-aligned table from the text fragments of every page.
 * The first header-looking line defines the columns; all later lines (on any
 * page) are assigned to the nearest column. Returns [] if no header is found.
 */
export function layoutPdfRows(pages: PdfItem[][]): string[][] {
  const pageLines = pages.map(toLines);
  const header = pageLines.flat().find((l) => looksLikeHeader(l.cells));
  if (!header) return [];
  const cols = header.cells;
  const desc = cols.findIndex((c) => HEADER_DESCRIPTION.test(c.text));
  const table: string[][] = [cols.map((c) => c.text)];
  let started = false;
  // Page by page: y coordinates are only comparable within one page.
  for (const page of pageLines) {
    const rows: Row[] = [];
    for (const line of page) {
      if (!started) {
        started = line === header;
        continue;
      }
      const row = cols.map(() => "");
      for (const cell of line.cells) {
        const i = nearestColumn(cell, cols);
        row[i] = row[i] ? `${row[i]} ${cell.text}` : cell.text;
      }
      rows.push({ y: line.y, row });
    }
    const joined = desc < 0 ? rows : joinSplitDescriptions(rows, desc);
    table.push(...joined.map((r) => r.row));
  }
  return table;
}

const MAX_PAGES = 60;

export async function parseBankPdf(data: ArrayBuffer): Promise<ParsedStatement> {
  try {
    // Lazy: pdf.js is large, only load it when a PDF is actually chosen.
    // The legacy build polyfills very new JS features that the default build
    // assumes; without them valid PDFs fail to open in many current browsers.
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

    const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
    if (doc.numPages > MAX_PAGES) {
      return { movements: [], skipped: 0, error: `PDF has more than ${MAX_PAGES} pages.` };
    }
    const pages: PdfItem[][] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      pages.push(
        content.items.flatMap((it) =>
          // Skip rotated text (diagonal watermarks): it would corrupt rows.
          "str" in it && Math.abs(it.transform[1]) < 0.01
            ? [{ str: it.str, x: it.transform[4], w: it.width, y: it.transform[5] }]
            : [],
        ),
      );
    }
    if (!pages.some((pg) => pg.some((i) => i.str.trim()))) {
      return {
        movements: [],
        skipped: 0,
        error:
          "This PDF has no selectable text (scanned?). Download a text PDF or a CSV from your bank.",
      };
    }
    const table = layoutPdfRows(pages);
    if (!table.length) {
      return {
        movements: [],
        skipped: 0,
        error:
          "Couldn't find a transactions table (Date + Amount/Debit/Credit headers) in this PDF.",
      };
    }
    return parseStatementRows(table, { mergeContinuations: true });
  } catch (err) {
    console.error("Bank PDF parsing failed", err);
    return {
      movements: [],
      skipped: 0,
      error: "Couldn't read this PDF. It may be password-protected or corrupted.",
    };
  }
}
