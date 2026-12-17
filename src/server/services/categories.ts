// หมวดที่ผู้ใช้สร้างเอง: เพิ่ม แก้ชื่อ/คำค้น และลบ
// หน้าเว็บกับ MCP เรียกฟังก์ชันชุดนี้ รายการของหมวดที่ลบจะย้ายไปหมวดสำรอง

import { DEFAULT_CATEGORIES, FALLBACK_CATEGORY_NAME, type Kind } from "../categories";
import { type Db, newId, nowIso } from "../db";
import { type Category, listCategories, ServiceError } from "./transactions";

const NAME_MAX = 40;
const KEYWORDS_MAX = 500;
const CUSTOM_ICON = "tag";

export interface CategoryInput {
  name: string;
  kind: Kind;
  keywords?: string;
}

export interface CategoryPatch {
  name?: string;
  keywords?: string;
}

export interface DeleteCategoryResult {
  ok: true;
  reassigned: number;
  fallbackName: string;
}

function normalizeName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!trimmed) throw new ServiceError("invalid_input", "ใส่ชื่อหมวด");
  if (trimmed.length > NAME_MAX) throw new ServiceError("invalid_input", `ชื่อหมวดยาวได้ไม่เกิน ${NAME_MAX} ตัวอักษร`);
  return trimmed;
}

function normalizeKeywords(input: string | undefined): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of (input ?? "").split(",")) {
    const keyword = part.trim();
    if (!keyword) continue;
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(keyword);
  }
  const keywords = out.join(",");
  if (keywords.length > KEYWORDS_MAX) throw new ServiceError("invalid_input", "คำค้นยาวเกินไป");
  return keywords;
}

function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function isDefaultCategory(cat: { name: string; kind: Kind }): boolean {
  return DEFAULT_CATEGORIES.some((c) => c.name === cat.name && c.kind === cat.kind);
}

function isFallbackCategory(cat: { name: string; kind: Kind }): boolean {
  return cat.name === FALLBACK_CATEGORY_NAME[cat.kind];
}

async function getOwnedCategory(db: Db, userId: string, id: string): Promise<Category> {
  const row = await db
    .prepare("SELECT id, name, kind, icon, keywords, sort FROM categories WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .first<Category>();
  if (!row) throw new ServiceError("not_found", "ไม่พบหมวดนี้");
  return row;
}

function assertKind(kind: string): asserts kind is Kind {
  if (kind !== "income" && kind !== "expense") throw new ServiceError("invalid_input", "ประเภทต้องเป็นรายรับหรือรายจ่าย");
}

export async function createCategory(db: Db, userId: string, input: CategoryInput): Promise<Category> {
  assertKind(input.kind);
  const name = normalizeName(input.name);
  const keywords = normalizeKeywords(input.keywords);
  const existing = await listCategories(db, userId);
  if (existing.some((c) => sameName(c.name, name))) throw new ServiceError("invalid_input", `มีหมวด "${name}" อยู่แล้ว`);

  const fallback = existing.find((c) => c.kind === input.kind && isFallbackCategory(c));
  const maxSort = existing.reduce((max, c) => Math.max(max, c.sort), -1);
  const sort = fallback ? fallback.sort : maxSort + 1;
  const id = newId();
  const insert = db
    .prepare("INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, userId, name, input.kind, CUSTOM_ICON, keywords, sort);
  if (fallback) {
    await db.batch([
      db.prepare("UPDATE categories SET sort = sort + 1 WHERE user_id = ? AND sort >= ?").bind(userId, fallback.sort),
      insert,
    ]);
  } else {
    await insert.run();
  }
  return getOwnedCategory(db, userId, id);
}

export async function updateCategory(db: Db, userId: string, id: string, patch: CategoryPatch): Promise<Category> {
  if (patch.name === undefined && patch.keywords === undefined) throw new ServiceError("invalid_input", "ไม่มีข้อมูลให้แก้");
  const current = await getOwnedCategory(db, userId, id);
  let name = current.name;
  let keywords = current.keywords;
  if (patch.name !== undefined) {
    name = normalizeName(patch.name);
    if (isFallbackCategory(current) && name !== current.name) {
      throw new ServiceError("invalid_input", "เปลี่ยนชื่อหมวดสำรองไม่ได้");
    }
    const existing = await listCategories(db, userId);
    if (existing.some((c) => c.id !== current.id && sameName(c.name, name))) {
      throw new ServiceError("invalid_input", `มีหมวด "${name}" อยู่แล้ว`);
    }
  }
  if (patch.keywords !== undefined) keywords = normalizeKeywords(patch.keywords);
  await db.prepare("UPDATE categories SET name = ?, keywords = ? WHERE id = ? AND user_id = ?").bind(name, keywords, id, userId).run();
  return getOwnedCategory(db, userId, id);
}

interface Usage {
  active: number;
  txs: number;
  rules: number;
  budgets: number;
}

async function categoryUsage(db: Db, userId: string, categoryId: string): Promise<Usage> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM transactions WHERE user_id = ? AND category_id = ? AND deleted_at IS NULL) AS active,
         (SELECT COUNT(*) FROM transactions WHERE user_id = ? AND category_id = ?) AS txs,
         (SELECT COUNT(*) FROM recurring_rules WHERE user_id = ? AND category_id = ?) AS rules,
         (SELECT COUNT(*) FROM budgets WHERE user_id = ? AND category_id = ?) AS budgets`,
    )
    .bind(userId, categoryId, userId, categoryId, userId, categoryId, userId, categoryId)
    .first<Usage>();
  return {
    active: Number(row?.active ?? 0),
    txs: Number(row?.txs ?? 0),
    rules: Number(row?.rules ?? 0),
    budgets: Number(row?.budgets ?? 0),
  };
}

export async function deleteCategory(db: Db, userId: string, id: string): Promise<DeleteCategoryResult> {
  const current = await getOwnedCategory(db, userId, id);
  if (isFallbackCategory(current)) throw new ServiceError("invalid_input", "ลบหมวดสำรองไม่ได้");

  const usage = await categoryUsage(db, userId, id);
  if (isDefaultCategory(current) && (usage.active > 0 || usage.rules > 0 || usage.budgets > 0)) {
    throw new ServiceError("invalid_input", "ลบหมวดเริ่มต้นที่ยังมีรายการ งบ หรือรายการประจำไม่ได้");
  }

  const fallbackName = FALLBACK_CATEGORY_NAME[current.kind];
  const needsMove = usage.txs > 0 || usage.rules > 0 || usage.budgets > 0;
  const fallback = needsMove
    ? (await listCategories(db, userId)).find((c) => c.kind === current.kind && c.name === fallbackName)
    : undefined;
  if (needsMove && !fallback) throw new ServiceError("invalid_input", "ไม่พบหมวดสำรองสำหรับย้ายรายการ");

  if (fallback) {
    const now = nowIso();
    await db.batch([
      db.prepare("UPDATE transactions SET category_id = ? WHERE user_id = ? AND category_id = ?").bind(fallback.id, userId, id),
      db.prepare("UPDATE recurring_rules SET category_id = ? WHERE user_id = ? AND category_id = ?").bind(fallback.id, userId, id),
      db
        .prepare(
          `DELETE FROM budgets WHERE user_id = ? AND category_id = ?
           AND EXISTS (SELECT 1 FROM budgets b WHERE b.user_id = ? AND b.category_id = ?)`,
        )
        .bind(userId, id, userId, fallback.id),
      db
        .prepare("UPDATE budgets SET category_id = ?, updated_at = ? WHERE user_id = ? AND category_id = ?")
        .bind(fallback.id, now, userId, id),
      db.prepare("DELETE FROM categories WHERE id = ? AND user_id = ?").bind(id, userId),
    ]);
  } else {
    await db.prepare("DELETE FROM categories WHERE id = ? AND user_id = ?").bind(id, userId).run();
  }

  return { ok: true, reassigned: usage.active, fallbackName };
}
