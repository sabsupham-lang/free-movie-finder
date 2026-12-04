// CSV and PDF reports. Built entirely in the browser from the signed-in
// user's own records (which RLS already limits to that user).
import { DateTime } from "luxon";
import { shiftBasePay, shiftPaidSeconds, shiftUnpaidBreakSeconds, type Totals } from "./engine";
import { formatHM, formatMoney, formatHours } from "./money";
import type { Shift } from "./types";
import type { DateRange } from "./periods";
import { formatRange } from "./periods";

/** Quote a CSV cell; neutralise spreadsheet formulas (CSV injection). */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const SHIFT_CSV_HEADER = ["date", "clock_in", "clock_out", "time_zone", "total_hours", "unpaid_break_hours", "paid_hours", "hourly_rate", "currency", "gross_earnings", "source", "edited", "notes", "shift_id"];

export function shiftsToCsv(shifts: Shift[], tz: string, nowMs: number): string {
  const rows = [SHIFT_CSV_HEADER.join(",")];
  for (const sh of [...shifts].sort((a, b) => a.started_at.localeCompare(b.started_at))) {
    const start = DateTime.fromISO(sh.started_at, { zone: tz });
    const endMs = sh.ended_at ? new Date(sh.ended_at).getTime() : nowMs;
    const totalSec = (endMs - start.toMillis()) / 1000;
    rows.push(
      [
        start.toISODate(),
        start.toFormat("yyyy-LL-dd HH:mm:ss"),
        sh.ended_at ? DateTime.fromISO(sh.ended_at, { zone: tz }).toFormat("yyyy-LL-dd HH:mm:ss") : "IN PROGRESS",
        tz,
        formatHours(totalSec, 4),
        formatHours(shiftUnpaidBreakSeconds(sh, nowMs), 4),
        formatHours(shiftPaidSeconds(sh, nowMs), 4),
        String(Number(sh.hourly_rate)),
        sh.currency,
        shiftBasePay(sh, nowMs).toDecimalPlaces(2).toFixed(2),
        sh.source,
        sh.is_edited ? "yes" : "no",
        sh.notes ?? "",
        sh.id,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return rows.join("\r\n") + "\r\n";
}

export function downloadBlob(content: BlobPart, filename: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export interface ReportInput {
  title: string;
  name: string;
  range: DateRange;
  tz: string;
  currency: string;
  totals: Totals;
  shifts: Shift[];
  deductions?: { total: string; net: string } | null;
  nowMs: number;
  overtimeNote?: string | null;
}

export async function buildPdf(r: ReportInput): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, r.currency);
  const W = doc.internal.pageSize.getWidth();

  doc.setFillColor(20, 72, 45);
  doc.rect(0, 0, W, 64, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("WORKMATE", 40, 40);
  doc.setFontSize(11);
  doc.setFont("helvetica", "normal");
  doc.text(r.title, W - 40, 40, { align: "right" });

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text(r.name, 40, 92);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(`${formatRange(r.range)}  ·  times in ${r.tz}`, 40, 108);
  doc.text(`Generated ${DateTime.fromMillis(r.nowMs, { zone: r.tz }).toFormat("LLL d, yyyy h:mm a")}`, 40, 122);

  const summary: [string, string][] = [
    ["Paid hours", `${formatHours(r.totals.paidSeconds)} (${formatHM(r.totals.paidSeconds)})`],
    ["Shifts", String(r.totals.shiftCount)],
    ["Days worked", String(r.totals.dayCount)],
    ["Regular pay", money(r.totals.regularPay)],
  ];
  if (r.totals.overtimeSeconds > 0) summary.push(["Overtime", `${formatHM(r.totals.overtimeSeconds)} = ${money(r.totals.overtimePay)}`]);
  summary.push(["Gross earnings", money(r.totals.gross)]);
  if (r.deductions) {
    summary.push(["Estimated deductions", r.deductions.total]);
    summary.push(["Estimated take-home", r.deductions.net]);
  }
  autoTable(doc, {
    startY: 138,
    head: [["Summary", ""]],
    body: summary,
    theme: "grid",
    styles: { fontSize: 10, cellPadding: 5 },
    headStyles: { fillColor: [47, 143, 91] },
    columnStyles: { 1: { halign: "right", fontStyle: "bold" } },
    margin: { left: 40, right: 40, bottom: 70 },
  });

  const rows = [...r.shifts]
    .sort((a, b) => a.started_at.localeCompare(b.started_at))
    .map((sh) => {
      const st = DateTime.fromISO(sh.started_at, { zone: r.tz });
      return [
        st.toFormat("ccc LLL d"),
        st.toFormat("h:mm a"),
        sh.ended_at ? DateTime.fromISO(sh.ended_at, { zone: r.tz }).toFormat("h:mm a") : "in progress",
        formatHM(shiftUnpaidBreakSeconds(sh, r.nowMs)),
        formatHours(shiftPaidSeconds(sh, r.nowMs)),
        money(sh.hourly_rate),
        money(shiftBasePay(sh, r.nowMs)),
        (sh.notes ?? "").slice(0, 60),
      ];
    });
  autoTable(doc, {
    head: [["Date", "In", "Out", "Break", "Hours", "Rate", "Gross", "Notes"]],
    body: rows.length ? rows : [["No shifts in this range", "", "", "", "", "", "", ""]],
    theme: "striped",
    styles: { fontSize: 8.5, cellPadding: 4 },
    headStyles: { fillColor: [47, 143, 91] },
    columnStyles: { 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" } },
    margin: { left: 40, right: 40, bottom: 70 },
  });

  const notes = [
    "Gross earnings are calculated from the recorded shifts at each shift's own hourly rate.",
    r.overtimeNote ?? "",
    r.deductions ? "Deductions and take-home are the user's own estimates, not payroll figures." : "",
    "Shifts that cross midnight are counted per day in totals; the table lists each shift by its start date.",
  ].filter(Boolean);
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(110, 110, 110);
    const h = doc.internal.pageSize.getHeight();
    if (i === pages) notes.forEach((n, j) => doc.text(n, 40, h - 44 + j * 9));
    doc.text(`Page ${i} of ${pages}`, W - 40, h - 20, { align: "right" });
  }
  return doc.output("blob");
}
