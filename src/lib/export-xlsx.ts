// เขียนไฟล์ .xlsx ในเบราว์เซอร์ โมดูลนี้ถูกโหลดเฉพาะตอนกดดาวน์โหลด Excel
// (ผ่านคอมโพเนนต์ที่ปิด SSR) เพื่อไม่ให้ SheetJS เข้าบันเดิลของ Worker

import type { ExportDocument } from "./api";
import { exportSheets } from "./export-sheet";

const BAHT_FORMAT = "#,##0.00";

export async function buildExportXlsx(doc: ExportDocument): Promise<Uint8Array> {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  for (const sheet of exportSheets(doc)) {
    const ws = XLSX.utils.aoa_to_sheet([sheet.headers, ...sheet.rows]);
    if (sheet.amountColumn !== undefined) {
      for (let r = 1; r <= sheet.rows.length; r++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c: sheet.amountColumn })];
        if (cell && typeof cell.v === "number") cell.z = BAHT_FORMAT;
      }
    }
    ws["!cols"] = sheet.headers.map((_, i) => ({ wch: i === sheet.amountColumn ? 16 : 18 }));
    XLSX.utils.book_append_sheet(wb, ws, sheet.name);
  }
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

export async function downloadExportXlsx(doc: ExportDocument, filename: string): Promise<void> {
  const bytes = await buildExportXlsx(doc);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
