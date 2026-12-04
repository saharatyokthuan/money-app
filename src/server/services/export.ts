// ส่งออกข้อมูลทั้งหมดของผู้ใช้คนเดียว เป็นเอกสาร JSON ที่มีเวอร์ชัน
// ใช้เป็นไฟล์สำรองก่อนย้ายข้อมูล: จำนวนเป็นสตางค์ และหมวดอ้างทั้งชื่อและรหัส
// ไม่รวมรหัสผ่านกับ session — เป็นความลับ ไม่ใช่ข้อมูลการเงินที่จะนำเข้าใหม่

import type { Kind } from "../categories";
import type { Db } from "../db";
import { nowIso } from "../db";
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

export interface ExportDocument {
  schema: typeof EXPORT_SCHEMA;
  exportedAt: string;
  user: { id: string; email: string };
  categories: ExportCategory[];
  transactions: ExportTransaction[];
  budgets: ExportBudget[];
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

export async function exportUserData(db: Db, userId: string): Promise<ExportDocument> {
  const user = await db
    .prepare("SELECT id, email FROM users WHERE id = ?")
    .bind(userId)
    .first<{ id: string; email: string }>();
  if (!user) throw new ServiceError("not_found", "ไม่พบผู้ใช้");

  const { results: categories } = await db
    .prepare("SELECT id, name, kind, icon, keywords, sort FROM categories WHERE user_id = ? ORDER BY sort, name")
    .bind(userId)
    .all<ExportCategory>();

  const { results: txRows } = await db
    .prepare(
      `SELECT t.id, t.kind, t.amount_satang, t.category_id, c.name AS category_name,
              t.note, t.occurred_on, t.source, t.created_at, t.updated_at, t.deleted_at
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
  };
}
