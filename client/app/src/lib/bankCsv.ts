// Bank-statement CSV parsing (upload) and ledger CSV building (export).
//
// Banks disagree on everything, so the parser is lenient:
//   • delimiter: , ; or tab (sniffed from the header line)
//   • columns: matched by header name — a signed "Amount" column, or separate
//     Debit / Credit (money out / money in) columns
//   • dates: ISO (2026-09-08), or day-first DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY
//   • amounts: "1,234.56", "1.234,56", "-61", "€ 61.00", "(61.00)"
import type { BankMovementUpload } from "./ownerQueries";

export interface ParsedStatement {
  movements: BankMovementUpload[];
  skipped: number; // rows we couldn't read (bad date / amount)
  skippedSamples?: string[]; // first few unreadable rows, for the preview
  error?: string; // fatal: no usable columns found
}

function splitCsv(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, " ")
    .replace(/\s+/g, " ");

function findCol(headers: string[], patterns: RegExp[]): number {
  for (const p of patterns) {
    const i = headers.findIndex((h) => p.test(h));
    if (i >= 0) return i;
  }
  return -1;
}

export function parseAmount(raw: string | undefined): number | null {
  if (!raw) return null;
  let s = raw.trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (/-$/.test(s)) {
    neg = true;
    s = s.slice(0, -1);
  }
  s = s.replace(/[^\d.,-]/g, "");
  if (s.startsWith("-")) {
    neg = !neg;
    s = s.slice(1);
  }
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastComma > lastDot) {
    // "1.234,56" or "61,00" → comma is the decimal separator
    s = s.replace(/\./g, "").replace(",", ".");
  } else {
    s = s.replace(/,/g, "");
  }
  const n = Number(s);
  if (!Number.isFinite(n) || s === "") return null;
  return neg ? -n : n;
}

export function parseDate(raw: string | undefined, monthFirst = false): string | null {
  if (!raw) return null;
  const s = raw.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    let d = +m[1];
    let mo = +m[2];
    if (monthFirst) [d, mo] = [mo, d];
    else if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    return iso(y, mo, d);
  }
  const t = new Date(s);
  return isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10);
}

function iso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

// Day-first unless the file itself proves month-first (a middle part > 12
// with no first part > 12), e.g. a US export containing 03/25/2026.
function detectMonthFirst(rows: string[][], dateCol: number): boolean {
  let dayFirstProof = false;
  let monthFirstProof = false;
  for (const r of rows) {
    const m = (r[dateCol] ?? "").trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/);
    if (!m) continue;
    if (+m[1] > 12) dayFirstProof = true;
    if (+m[2] > 12) monthFirstProof = true;
  }
  return monthFirstProof && !dayFirstProof;
}

const HEADER_DATE = [
  /^date$/,
  /booking date/,
  /transaction date/,
  /posting date/,
  /value date/,
  /\bdate\b/,
];
const NOT_DATE = /birth|due|expir|maturity/;
const HEADER_DESC = [
  /description/,
  /details/,
  /narrative/,
  /payee/,
  /merchant/,
  /memo/,
  /particulars/,
  /reference/,
  /\bname\b/,
];
const NOT_DESC = /account|iban|number/;
const HEADER_AMOUNT = [/^amount$/, /amount/, /^value$/, /^sum$/];
const HEADER_DEBIT = [/debit/, /withdraw/, /money out/, /paid out/, /^out$/];
const HEADER_CREDIT = [/credit/, /deposit/, /money in/, /paid in/, /^in$/];

interface Cols {
  date: number;
  desc: number;
  amount: number;
  debit: number;
  credit: number;
  currency: number;
}

function locateColumns(rawHeaders: string[]): Cols {
  const headers = rawHeaders.map(norm);
  const without = (bad: RegExp) => headers.map((h) => (bad.test(h) ? "" : h));
  return {
    date: findCol(without(NOT_DATE), HEADER_DATE),
    desc: findCol(without(NOT_DESC), HEADER_DESC),
    amount: findCol(headers, HEADER_AMOUNT),
    debit: findCol(headers, HEADER_DEBIT),
    credit: findCol(headers, HEADER_CREDIT),
    currency: findCol(headers, [/currency/, /^ccy$/]),
  };
}

const hasMoney = (c: Cols) => c.amount >= 0 || c.debit >= 0 || c.credit >= 0;

/**
 * Turn a table of cells into movements. Shared by CSV and PDF input.
 * The header row is located within the first 40 rows (banks often put account
 * info above it). `mergeContinuations` appends date-less, amount-less rows to
 * the previous description (PDF statements wrap long descriptions).
 */
export function parseStatementRows(
  rows: string[][],
  opts: { mergeContinuations?: boolean } = {},
): ParsedStatement {
  if (rows.length < 2) return { movements: [], skipped: 0, error: "The file has no data rows." };

  let headerIdx = -1;
  let cols: Cols | null = null;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const c = locateColumns(rows[i]);
    if (c.date >= 0 && hasMoney(c)) {
      headerIdx = i;
      cols = c;
      break;
    }
  }
  if (!cols) {
    const c = locateColumns(rows[0]);
    return {
      movements: [],
      skipped: 0,
      error: c.date < 0 ? "No date column found." : "No amount (or debit/credit) column found.",
    };
  }

  const body = rows.slice(headerIdx + 1);
  const monthFirst = detectMonthFirst(body, cols.date);
  const headerSig = rows[headerIdx].map(norm).join("|");
  const movements: BankMovementUpload[] = [];
  const skippedSamples: string[] = [];
  let skipped = 0;
  for (const r of body) {
    if (r.map(norm).join("|") === headerSig) continue; // repeated header (PDF pages)
    const date = parseDate(r[cols.date], monthFirst);
    let amount: number | null = null;
    if (cols.amount >= 0) amount = parseAmount(r[cols.amount]);
    if (amount === null || amount === 0) {
      const out = cols.debit >= 0 ? parseAmount(r[cols.debit]) : null;
      const inn = cols.credit >= 0 ? parseAmount(r[cols.credit]) : null;
      if (inn) amount = Math.abs(inn);
      else if (out) amount = -Math.abs(out);
    }
    if (!date || amount === null || amount === 0) {
      const extra = cols.desc >= 0 ? (r[cols.desc] ?? "").trim() : "";
      if (opts.mergeContinuations && !date && extra && movements.length) {
        const last = movements[movements.length - 1];
        last.description = `${last.description} ${extra}`.slice(0, 300);
        continue;
      }
      skipped++;
      if (skippedSamples.length < 5) skippedSamples.push(r.join(" | ").slice(0, 120));
      continue;
    }
    const currency = cols.currency >= 0 ? r[cols.currency]?.trim().toUpperCase() : "";
    movements.push({
      date,
      amount: Math.round(amount * 100) / 100,
      description: (cols.desc >= 0 ? r[cols.desc]?.trim() : "") || "Bank movement",
      ...(/^[A-Z]{3}$/.test(currency ?? "") ? { currency } : {}),
    });
  }

  // The server dedupes on date|amount|description, which would merge two
  // genuinely identical lines (two €5 coffees). Give 2nd+ occurrences a stable
  // id; the first keeps none so previously-imported statements still dedupe.
  const seen = new Map<string, number>();
  for (const m of movements) {
    const key = `${m.date}|${Math.round(m.amount * 100)}|${m.description.toLowerCase()}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (n > 0) m.movementId = `${key}#${n}`;
  }
  return { movements, skipped, ...(skippedSamples.length ? { skippedSamples } : {}) };
}

export function parseBankCsv(text: string): ParsedStatement {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  // Sniff the delimiter from the first non-empty line.
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const delim = [";", "\t", ","].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best,
  );
  return parseStatementRows(splitCsv(clean, delim));
}

// ---------------------------------------------------------------- export

const cell = (v: unknown) => {
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  const s = v === null || v === undefined ? "" : String(v);
  // Quote always; neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function downloadCsv(filename: string, header: string[], rows: unknown[][]): void {
  const body = [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  // BOM so Excel opens UTF-8 (€, Greek names) correctly.
  const blob = new Blob([String.fromCharCode(0xfeff) + body], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
