import { describe, expect, it } from "vitest";
import { parseBankCsv } from "./bankCsv";
import { layoutPdfRows, type PdfItem } from "./bankPdf";
import { parseStatementRows } from "./bankCsv";

describe("parseBankCsv", () => {
  it("parses a signed-amount CSV", () => {
    const r = parseBankCsv("Date,Description,Amount\n2026-09-08,Rent,1200.50\n2026-09-09,Fee,-5");
    expect(r.movements).toEqual([
      { date: "2026-09-08", amount: 1200.5, description: "Rent" },
      { date: "2026-09-09", amount: -5, description: "Fee" },
    ]);
  });

  it("finds the header below account info and ignores 'Date of birth' / 'Account name'", () => {
    const csv = [
      "Account holder;John",
      "",
      "Account name;Date of birth;Date;Details;Debit;Credit",
      "x;y;03/04/2026;Coffee;5,00;",
      "x;y;04/04/2026;Salary;;1.000,00",
    ].join("\n");
    const r = parseBankCsv(csv);
    expect(r.error).toBeUndefined();
    expect(r.movements.map((m) => [m.date, m.amount, m.description])).toEqual([
      ["2026-04-03", -5, "Coffee"],
      ["2026-04-04", 1000, "Salary"],
    ]);
  });

  it("detects month-first files", () => {
    const r = parseBankCsv("Date,Description,Amount\n03/25/2026,A,1\n03/04/2026,B,2");
    expect(r.movements.map((m) => m.date)).toEqual(["2026-03-25", "2026-03-04"]);
  });

  it("keeps identical same-day lines distinct without changing the first one's key", () => {
    const r = parseBankCsv("Date,Description,Amount\n2026-01-01,Coffee,-5\n2026-01-01,Coffee,-5");
    expect(r.movements[0].movementId).toBeUndefined();
    expect(r.movements[1].movementId).toBeTruthy();
  });

  it("reports skipped rows", () => {
    const r = parseBankCsv("Date,Description,Amount\nnot a date,X,1\n2026-01-01,Y,2");
    expect(r.skipped).toBe(1);
    expect(r.skippedSamples).toHaveLength(1);
  });
});

describe("layoutPdfRows", () => {
  const item = (str: string, x: number, y: number, w = str.length * 5): PdfItem => ({
    str,
    x,
    y,
    w,
  });
  const page: PdfItem[] = [
    item("Date", 50, 700),
    item("Description", 130, 700),
    item("Debit", 330, 700),
    item("Credit", 400, 700),
    item("01/09/2026", 50, 680),
    item("Rent", 130, 680),
    item("Payment", 160, 680),
    item("1,200.00", 400, 680),
    item("02/09/2026", 50, 660),
    item("Plumber", 130, 660),
    item("85.00", 332, 660),
    item("invoice 12", 130, 648),
  ];

  it("aligns cells to header columns, merging wrapped descriptions", () => {
    const table = layoutPdfRows([page]);
    expect(table[0]).toEqual(["Date", "Description", "Debit", "Credit"]);
    const parsed = parseStatementRows(table, { mergeContinuations: true });
    expect(parsed.movements).toEqual([
      { date: "2026-09-01", amount: 1200, description: "Rent Payment" },
      { date: "2026-09-02", amount: -85, description: "Plumber invoice 12" },
    ]);
    expect(parsed.skipped).toBe(0);
  });

  it("joins descriptions split above and below the date line", () => {
    const table = layoutPdfRows([
      [
        ...page.slice(0, 4),
        item("Transfer In", 130, 685),
        item("01/09/2026", 50, 680),
        item("650.00", 400, 680),
        item("INV-1", 130, 676),
        item("Direct Debit", 130, 660),
        item("02/09/2026", 50, 655),
        item("20.00", 332, 655),
        item("REF-2", 130, 651),
      ],
    ]);
    const parsed = parseStatementRows(table, { mergeContinuations: true });
    expect(parsed.movements.map((m) => m.description)).toEqual([
      "Transfer In INV-1",
      "Direct Debit REF-2",
    ]);
  });

  it("returns no rows when there is no header", () => {
    expect(layoutPdfRows([[item("hello", 10, 10)]])).toEqual([]);
  });
});
