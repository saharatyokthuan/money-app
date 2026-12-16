// ส่งออกข้อมูลทั้งหมดของผู้ใช้คนเดียว เป็นเอกสาร JSON ที่มีเวอร์ชัน
// ใช้เป็นไฟล์สำรองก่อนย้ายข้อมูล: จำนวนเป็นสตางค์ และหมวดอ้างทั้งชื่อและรหัส
// ไม่รวมรหัสผ่านกับ session — เป็นความลับ ไม่ใช่ข้อมูลการเงินที่จะนำเข้าใหม่
// export@1 ยังเป็นเวอร์ชันเดิม: recurringRules กับ transactions.recurringId เพิ่มเข้ามา
// โปรแกรมที่อ่านเฉพาะฟิลด์เดิมยังใช้ไฟล์นี้ได้

import type { Kind } from "../categories";
import type { Db } from "../db";
import { nowIso } from "../db";
import { generateDueForUser } from "./recurring";
import type { Source } from "./transactions";
import { ServiceError } from "./transactions";

export const EXPORT_SCHEMA = "money-app/export@1" as const;

export interface ExportCategory {
  id: string;
  name: string;
  kind: Kind;
  icon: string;
  keywords: string;
  sort: number;
}

export interface ExportTransaction {
  id: string;
  kind: Kind;
  amountSatang: number;
  categoryId: string | null;
  categoryName: string | null;
  note: string;
  occurredOn: string;
  source: Source;
  recurringId: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ExportBudget {
  id: string;
  categoryId: string;
  categoryName: string;
  amountSatang: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExportRecurringRule {
  id: string;
  kind: Kind;
  amountSatang: number;
  categoryId: string | null;
  categoryName: string | null;
  note: string;
  dayOfMonth: number;
  startMonth: string;
  endMonth: string | null;
  active: boolean;
  lastGeneratedMonth: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExportDocument {
  schema: typeof EXPORT_SCHEMA;
  exportedAt: string;
  user: { id: string; email: string };
  categories: ExportCategory[];
  transactions: ExportTransaction[];
  budgets: ExportBudget[];
  recurringRules: ExportRecurringRule[];
}

interface TxRow {
  id: string;
  kind: Kind;
  amount_satang: number;
  category_id: string | null;
  category_name: string | null;
  note: string;
  occurred_on: string;
  source: Source;
  recurring_id: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface BudgetRow {
  id: string;
  category_id: string;
  category_name: string;
  amount_satang: number;
  created_at: string;
  updated_at: string;
}

interface RecurringRow {
  id: string;
  kind: Kind;
  amount_satang: number;
  category_id: string | null;
  category_name: string | null;
  note: string;
  day_of_month: number;
  start_month: string;
  end_month: string | null;
  active: number;
  last_generated_month: string | null;
  created_at: string;
  updated_at: string;
}

export async function exportUserData(db: Db, userId: string, now: Date = new Date()): Promise<ExportDocument> {
  const user = await db
    .prepare("SELECT id, email FROM users WHERE id = ?")
    .bind(userId)
    .first<{ id: string; email: string }>();
  if (!user) throw new ServiceError("not_found", "ไม่พบผู้ใช้");
  // เติมเดือนที่ขาดก่อนอ่าน เรียกซ้ำได้ ไม่สร้างรายการซ้ำ
  await generateDueForUser(db, userId, now);

  const { results: categories } = await db
    .prepare("SELECT id, name, kind, icon, keywords, sort FROM categories WHERE user_id = ? ORDER BY sort, name")
    .bind(userId)
    .all<ExportCategory>();

  const { results: txRows } = await db
    .prepare(
      `SELECT t.id, t.kind, t.amount_satang, t.category_id, c.name AS category_name,
              t.note, t.occurred_on, t.source, t.recurring_id, t.created_at, t.updated_at, t.deleted_at
       FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
       WHERE t.user_id = ?
       ORDER BY t.occurred_on, t.created_at, t.id`,
    )
    .bind(userId)
    .all<TxRow>();

  const { results: budgetRows } = await db
    .prepare(
      `SELECT b.id, b.category_id, c.name AS category_name, b.amount_satang, b.created_at, b.updated_at
       FROM budgets b
       JOIN categories c ON c.id = b.category_id AND c.user_id = b.user_id
       WHERE b.user_id = ?
       ORDER BY c.sort, c.name`,
    )
    .bind(userId)
    .all<BudgetRow>();

  const { results: recurringRows } = await db
    .prepare(
      `SELECT r.id, r.kind, r.amount_satang, r.category_id, c.name AS category_name, r.note,
              r.day_of_month, r.start_month, r.end_month, r.active, r.last_generated_month,
              r.created_at, r.updated_at
       FROM recurring_rules r
       LEFT JOIN categories c ON c.id = r.category_id AND c.user_id = r.user_id
       WHERE r.user_id = ?
       ORDER BY r.day_of_month, r.note, r.id`,
    )
    .bind(userId)
    .all<RecurringRow>();

  return {
    schema: EXPORT_SCHEMA,
    exportedAt: nowIso(),
    user: { id: user.id, email: user.email },
    categories,
    transactions: txRows.map((r) => ({
      id: r.id,
      kind: r.kind,
      amountSatang: r.amount_satang,
      categoryId: r.category_id,
      categoryName: r.category_name,
      note: r.note,
      occurredOn: r.occurred_on,
      source: r.source,
      recurringId: r.recurring_id,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    })),
    budgets: budgetRows.map((r) => ({
      id: r.id,
      categoryId: r.category_id,
      categoryName: r.category_name,
      amountSatang: r.amount_satang,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
    recurringRules: recurringRows.map((r) => ({
      id: r.id,
      kind: r.kind,
      amountSatang: r.amount_satang,
      categoryId: r.category_id,
      categoryName: r.category_name,
      note: r.note,
      dayOfMonth: r.day_of_month,
      startMonth: r.start_month,
      endMonth: r.end_month,
      active: Number(r.active) === 1,
      lastGeneratedMonth: r.last_generated_month,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  };
}
