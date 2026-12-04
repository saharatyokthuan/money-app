import { describe, expect, it } from "vitest";
import { exportSheets } from "../src/lib/export-sheet";
import { buildExportXlsx } from "../src/lib/export-xlsx";
import type { ExportDocument } from "../src/lib/api";

const doc: ExportDocument = {
  schema: "money-app/export@1",
  exportedAt: "2026-12-04T00:00:00.000Z",
  user: { id: "u1", email: "owner@example.com" },
  categories: [
    { id: "c1", name: "อาหาร", kind: "expense", icon: "utensils", keywords: "ข้าว,กะเพรา", sort: 0 },
    { id: "c2", name: "เงินเดือน", kind: "income", icon: "wallet", keywords: "salary", sort: 8 },
  ],
  transactions: [
    {
      id: "t1",
      kind: "expense",
      amountSatang: 6550,
      categoryId: "c1",
      categoryName: "อาหาร",
      note: "ข้าว",
      occurredOn: "2026-10-05",
      source: "web",
      recurringId: null,
      createdAt: "2026-10-05T00:00:00.000Z",
      updatedAt: "2026-10-05T00:00:00.000Z",
      deletedAt: null,
    },
    {
      id: "t2",
      kind: "expense",
      amountSatang: 1000,
      categoryId: null,
      categoryName: null,
      note: "ลบทิ้ง",
      occurredOn: "2026-10-06",
      source: "claude",
      recurringId: null,
      createdAt: "2026-10-06T00:00:00.000Z",
      updatedAt: "2026-10-07T00:00:00.000Z",
      deletedAt: "2026-10-07T00:00:00.000Z",
    },
    {
      id: "rec_rule1_2026-10",
      kind: "income",
      amountSatang: 2_800_000,
      categoryId: "c2",
      categoryName: "เงินเดือน",
      note: "เงินเดือน",
      occurredOn: "2026-10-25",
      source: "web",
      recurringId: "rule1",
      createdAt: "2026-10-25T00:00:00.000Z",
      updatedAt: "2026-10-25T00:00:00.000Z",
      deletedAt: null,
    },
  ],
  budgets: [
    {
      id: "b1",
      categoryId: "c1",
      categoryName: "อาหาร",
      amountSatang: 500000,
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    },
  ],
  recurringRules: [
    {
      id: "rule1",
      kind: "income",
      amountSatang: 2_800_000,
      categoryId: "c2",
      categoryName: "เงินเดือน",
      note: "เงินเดือน",
      dayOfMonth: 25,
      startMonth: "2026-01",
      endMonth: null,
      active: true,
      lastGeneratedMonth: "2026-10",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "rule2",
      kind: "expense",
      amountSatang: 800000,
      categoryId: null,
      categoryName: null,
      note: "ค่าเช่า",
      dayOfMonth: 31,
      startMonth: "2026-01",
      endMonth: "2026-12",
      active: false,
      lastGeneratedMonth: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    },
  ],
};

describe("ชีต Excel", () => {
  it("มีชีตรายการ หมวด งบ ประจำ และแปลงสตางค์เป็นบาท", () => {
    const sheets = exportSheets(doc);
    expect(sheets.map((s) => s.name)).toEqual(["รายการ", "หมวด", "งบ", "ประจำ"]);

    const tx = sheets[0];
    expect(tx.headers).toEqual(["วันที่", "ประเภท", "หมวด", "บันทึก", "จำนวน (บาท)", "ที่มา", "สถานะ", "ลบเมื่อ", "รหัสรายการประจำ"]);
    expect(tx.amountColumn).toBe(4);
    expect(tx.rows[0]).toEqual(["2026-10-05", "รายจ่าย", "อาหาร", "ข้าว", 65.5, "เว็บ", "", "", ""]);
    expect(tx.rows[1]).toEqual(["2026-10-06", "รายจ่าย", "", "ลบทิ้ง", 10, "Claude", "ลบแล้ว", "2026-10-07T00:00:00.000Z", ""]);
    expect(tx.rows[2]).toEqual(["2026-10-25", "รายรับ", "เงินเดือน", "เงินเดือน", 28000, "ประจำ", "", "", "rule1"]);

    const categories = sheets[1];
    expect(categories.headers).toEqual(["ชื่อ", "ประเภท", "ไอคอน", "คำค้น", "ลำดับ"]);
    expect(categories.rows[0]).toEqual(["อาหาร", "รายจ่าย", "utensils", "ข้าว,กะเพรา", 0]);
    expect(categories.rows[1]).toEqual(["เงินเดือน", "รายรับ", "wallet", "salary", 8]);

    const budgets = sheets[2];
    expect(budgets.headers).toEqual(["หมวด", "จำนวน (บาท)"]);
    expect(budgets.amountColumn).toBe(1);
    expect(budgets.rows[0]).toEqual(["อาหาร", 5000]);

    const recurring = sheets[3];
    expect(recurring.headers).toEqual(["รหัส", "บันทึก", "ประเภท", "หมวด", "จำนวน (บาท)", "ทุกวันที่", "เดือนเริ่ม", "เดือนสิ้นสุด", "สถานะ", "สร้างล่าสุด"]);
    expect(recurring.amountColumn).toBe(4);
    expect(recurring.rows[0]).toEqual(["rule1", "เงินเดือน", "รายรับ", "เงินเดือน", 28000, 25, "2026-01", "", "ใช้งาน", "2026-10"]);
    expect(recurring.rows[1]).toEqual(["rule2", "ค่าเช่า", "รายจ่าย", "", 8000, 31, "2026-01", "2026-12", "หยุด", ""]);
  });

  it("ไฟล์ xlsx แสดงบาททศนิยม 2 ตำแหน่ง และปักธงรายการที่ลบ", async () => {
    const XLSX = await import("xlsx");
    const bytes = await buildExportXlsx(doc);
    const wb = XLSX.read(bytes, { type: "array" });
    expect(wb.SheetNames).toEqual(["รายการ", "หมวด", "งบ", "ประจำ"]);

    const tx = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets["รายการ"], { raw: false });
    expect(tx[0]["จำนวน (บาท)"]).toBe("65.50");
    expect(tx[0]["สถานะ"]).toBe("");
    expect(tx[1]["จำนวน (บาท)"]).toBe("10.00");
    expect(tx[1]["สถานะ"]).toBe("ลบแล้ว");
    expect(tx[1]["ที่มา"]).toBe("Claude");
    expect(tx[2]["ที่มา"]).toBe("ประจำ");
    expect(tx[2]["จำนวน (บาท)"]).toBe("28,000.00");
    expect(tx[2]["รหัสรายการประจำ"]).toBe("rule1");

    const budgets = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets["งบ"], { raw: false });
    expect(budgets[0]["จำนวน (บาท)"]).toBe("5,000.00");
    expect(budgets[0]["หมวด"]).toBe("อาหาร");

    const recurring = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets["ประจำ"], { raw: false });
    expect(recurring[0]["จำนวน (บาท)"]).toBe("28,000.00");
    expect(recurring[0]["สถานะ"]).toBe("ใช้งาน");
    expect(recurring[1]["จำนวน (บาท)"]).toBe("8,000.00");
    expect(recurring[1]["สถานะ"]).toBe("หยุด");
    expect(recurring[1]["บันทึก"]).toBe("ค่าเช่า");
  });
});
