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

function toLines(items: PdfItem[]): Cell[][] {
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
    return cells;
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

/**
 * Rebuild a header-aligned table from the text fragments of every page.
 * The first header-looking line defines the columns; all later lines (on any
 * page) are assigned to the nearest column. Returns [] if no header is found.
 */
export function layoutPdfRows(pages: PdfItem[][]): string[][] {
  const lines = pages.flatMap(toLines);
  const headerIdx = lines.findIndex(looksLikeHeader);
  if (headerIdx < 0) return [];
  const cols = lines[headerIdx];
  const table: string[][] = [cols.map((c) => c.text)];
  for (const line of lines.slice(headerIdx + 1)) {
    const row = cols.map(() => "");
    for (const cell of line) {
      const i = nearestColumn(cell, cols);
      row[i] = row[i] ? `${row[i]} ${cell.text}` : cell.text;
    }
    table.push(row);
  }
  return table;
}

const MAX_PAGES = 60;

export async function parseBankPdf(data: ArrayBuffer): Promise<ParsedStatement> {
  try {
    // Lazy: pdf.js is large, only load it when a PDF is actually chosen.
    const pdfjs = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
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
          "str" in it ? [{ str: it.str, x: it.transform[4], w: it.width, y: it.transform[5] }] : [],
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
  } catch {
    return {
      movements: [],
      skipped: 0,
      error: "Couldn't read this PDF. It may be password-protected or corrupted.",
    };
  }
}
