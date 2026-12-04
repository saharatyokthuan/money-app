// แปลงเอกสารส่งออกเป็นแถวของชีต Excel (ยังไม่แตะไลบรารี xlsx)
// ตัวเขียนไฟล์อยู่คนละโมดูล และโหลดเฉพาะในเบราว์เซอร์ เพื่อไม่ให้เข้าบันเดิลของ Worker

import type { ExportDocument } from "./api";

export interface ExportSheet {
  name: string;
  headers: string[];
  rows: (string | number)[][];
  /** คอลัมน์จำนวนเงิน (บาท) ที่ต้องแสดงทศนิยม 2 ตำแหน่ง */
  amountColumn?: number;
}

function baht(satang: number): number {
  return satang / 100;
}

function kindLabel(kind: "income" | "expense"): string {
  return kind === "income" ? "รายรับ" : "รายจ่าย";
}

function sourceLabel(source: "web" | "claude", recurringId: string | null): string {
  if (recurringId) return "ประจำ";
  return source === "claude" ? "Claude" : "เว็บ";
}

export function exportSheets(doc: ExportDocument): ExportSheet[] {
  return [
    {
      name: "รายการ",
      headers: ["วันที่", "ประเภท", "หมวด", "บันทึก", "จำนวน (บาท)", "ที่มา", "สถานะ", "ลบเมื่อ", "รหัสรายการประจำ"],
      amountColumn: 4,
      rows: doc.transactions.map((t) => [
        t.occurredOn,
        kindLabel(t.kind),
        t.categoryName ?? "",
        t.note,
        baht(t.amountSatang),
        sourceLabel(t.source, t.recurringId),
        t.deletedAt ? "ลบแล้ว" : "",
        t.deletedAt ?? "",
        t.recurringId ?? "",
      ]),
    },
    {
      name: "หมวด",
      headers: ["ชื่อ", "ประเภท", "ไอคอน", "คำค้น", "ลำดับ"],
      rows: doc.categories.map((c) => [c.name, kindLabel(c.kind), c.icon, c.keywords, c.sort]),
    },
    {
      name: "งบ",
      headers: ["หมวด", "จำนวน (บาท)"],
      amountColumn: 1,
      rows: doc.budgets.map((b) => [b.categoryName, baht(b.amountSatang)]),
    },
    {
      name: "ประจำ",
      headers: ["รหัส", "บันทึก", "ประเภท", "หมวด", "จำนวน (บาท)", "ทุกวันที่", "เดือนเริ่ม", "เดือนสิ้นสุด", "สถานะ", "สร้างล่าสุด"],
      amountColumn: 4,
      rows: doc.recurringRules.map((r) => [
        r.id,
        r.note,
        kindLabel(r.kind),
        r.categoryName ?? "",
        baht(r.amountSatang),
        r.dayOfMonth,
        r.startMonth,
        r.endMonth ?? "",
        r.active ? "ใช้งาน" : "หยุด",
        r.lastGeneratedMonth ?? "",
      ]),
    },
  ];
}
