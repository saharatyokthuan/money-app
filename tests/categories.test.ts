import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { guessCategory } from "../src/server/categories";
import { handleApi } from "../src/server/api";
import { buildMcpServer } from "../src/server/mcp";
import type { Db } from "../src/server/db";
import { createSession, registerOwner } from "../src/server/services/auth";
import { setBudget, listBudgets } from "../src/server/services/budgets";
import { createCategory, deleteCategory, updateCategory } from "../src/server/services/categories";
import { createRecurringRule, listRecurringRules } from "../src/server/services/recurring";
import {
  addTransactions,
  deleteTransaction,
  listCategories,
  listTransactions,
} from "../src/server/services/transactions";
import { createTestDb } from "./sqlite-db";

const NEW_EXPENSE = ["หนี้/ให้ยืม", "AI/ซอฟต์แวร์", "ครอบครัว/ให้คนอื่น"] as const;
const SEEDED_ORDER = [
  "อาหาร",
  "เครื่องดื่ม/กาแฟ",
  "เดินทาง",
  "ช้อปปิ้ง",
  "บิล/ค่าน้ำไฟ",
  "บันเทิง",
  "สุขภาพ",
  ...NEW_EXPENSE,
  "อื่นๆ",
  "เงินเดือน",
  "รายได้เสริม",
  "รายรับอื่นๆ",
];
const BILL_ADDED = ["ค่าบ้าน", "ค่ามือถือ", "อินเตอร์เน็ต", "ค่าเน็ต"] as const;
const OLD_BILL_KEYWORDS = "ค่าไฟ,ค่าน้ำ,ค่าเน็ต,อินเทอร์เน็ต,ค่าโทรศัพท์,ค่าเช่า,ค่าห้อง,บิล,ประกัน,ผ่อน";

const OLD_CATEGORIES: Array<[string, "expense" | "income", string, string, number]> = [
  ["อาหาร", "expense", "utensils", "ข้าว", 0],
  ["เครื่องดื่ม/กาแฟ", "expense", "coffee", "กาแฟ", 1],
  ["เดินทาง", "expense", "car", "แท็กซี่", 2],
  ["ช้อปปิ้ง", "expense", "shopping-bag", "shopee", 3],
  ["บิล/ค่าน้ำไฟ", "expense", "receipt", OLD_BILL_KEYWORDS, 4],
  ["บันเทิง", "expense", "clapperboard", "หนัง", 5],
  ["สุขภาพ", "expense", "heart-pulse", "ยา", 6],
  ["อื่นๆ", "expense", "circle-ellipsis", "", 7],
  ["เงินเดือน", "income", "wallet", "เงินเดือน,salary", 8],
  ["รายได้เสริม", "income", "trending-up", "โบนัส", 9],
  ["รายรับอื่นๆ", "income", "piggy-bank", "ได้เงิน", 10],
];

function openBeforeNewCategories(): Database.Database {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const dir = join(__dirname, "..", "migrations");
  for (const file of readdirSync(dir).sort()) {
    if (file.startsWith("0004")) break;
    sqlite.exec(readFileSync(join(dir, file), "utf8"));
  }
  return sqlite;
}

function applyNewCategoryMigration(sqlite: Database.Database) {
  sqlite.exec(readFileSync(join(__dirname, "..", "migrations", "0004_categories.sql"), "utf8"));
}

function applyDropClaudeKeyword(sqlite: Database.Database) {
  sqlite.exec(readFileSync(join(__dirname, "..", "migrations", "0005_drop_claude_keyword.sql"), "utf8"));
}

function insertUser(sqlite: Database.Database, id: string, email: string) {
  sqlite.prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, 'x', '2026-01-01T00:00:00.000Z')").run(id, email);
}

function insertOldCategories(sqlite: Database.Database, userId: string) {
  const stmt = sqlite.prepare(
    "INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  for (const [name, kind, icon, keywords, sort] of OLD_CATEGORIES) {
    stmt.run(`${userId}-${sort}`, userId, name, kind, icon, keywords, sort);
  }
}

function categoryNames(sqlite: Database.Database, userId: string): string[] {
  return sqlite
    .prepare("SELECT name FROM categories WHERE user_id = ? ORDER BY sort, name")
    .all(userId)
    .map((row) => (row as { name: string }).name);
}

function billKeywords(sqlite: Database.Database, userId: string): string[] {
  const row = sqlite
    .prepare("SELECT keywords FROM categories WHERE user_id = ? AND name = 'บิล/ค่าน้ำไฟ' AND kind = 'expense'")
    .get(userId) as { keywords: string };
  return row.keywords.split(",").map((k) => k.trim()).filter(Boolean);
}

async function setup() {
  const db = createTestDb();
  const { userId } = await registerOwner(db, "owner@example.com", "password123");
  return { db, userId };
}

describe("หมวดเริ่มต้นและ migration", () => {
  it("ผู้ใช้ใหม่ได้หมวดรายจ่ายใหม่ และคำค้นค่าบ้านของบิล", async () => {
    const { db, userId } = await setup();
    const cats = await listCategories(db, userId);
    expect(cats.map((c) => c.name)).toEqual(SEEDED_ORDER);
    const bill = cats.find((c) => c.name === "บิล/ค่าน้ำไฟ")!;
    for (const kw of BILL_ADDED) expect(bill.keywords.split(",")).toContain(kw);
    expect(bill.keywords.split(",").filter((k) => k === "ค่าเน็ต")).toHaveLength(1);
    const debt = cats.find((c) => c.name === "หนี้/ให้ยืม")!;
    expect(debt.kind).toBe("expense");
    expect(debt.keywords).toContain("จ่ายหนี้");
    const software = cats.find((c) => c.name === "AI/ซอฟต์แวร์")!;
    expect(software.keywords.split(",")).toContain("chatgpt");
    expect(software.keywords.split(",")).not.toContain("claude");
    expect(cats.find((c) => c.name === "ครอบครัว/ให้คนอื่น")?.keywords).toContain("ให้แม่");
  });

  it("ใส่หมวดใหม่ให้ผู้ใช้เดิมโดยไม่ซ้ำ และเติมคำค้นบิลที่ยังไม่มี", () => {
    const sqlite = openBeforeNewCategories();
    insertUser(sqlite, "old", "old@example.com");
    insertUser(sqlite, "other", "other@example.com");
    insertOldCategories(sqlite, "old");
    insertOldCategories(sqlite, "other");
    sqlite
      .prepare("INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort) VALUES ('pre-debt', 'other', 'หนี้/ให้ยืม', 'expense', 'hand-coins', 'หนี้', 50)")
      .run();

    applyNewCategoryMigration(sqlite);

    expect(categoryNames(sqlite, "old")).toEqual(SEEDED_ORDER);
    for (const kw of BILL_ADDED) expect(billKeywords(sqlite, "old")).toContain(kw);
    expect(billKeywords(sqlite, "old").filter((k) => k === "ค่าเน็ต")).toHaveLength(1);
    expect(categoryNames(sqlite, "other").filter((name) => name === "หนี้/ให้ยืม")).toHaveLength(1);
    expect(categoryNames(sqlite, "other")).toContain("AI/ซอฟต์แวร์");
    expect(categoryNames(sqlite, "other")).toContain("ครอบครัว/ให้คนอื่น");

    const sorts = sqlite.prepare("SELECT name, sort FROM categories WHERE user_id = 'old'").all() as Array<{ name: string; sort: number }>;
    applyNewCategoryMigration(sqlite);
    const again = sqlite.prepare("SELECT name, sort FROM categories WHERE user_id = 'old'").all() as Array<{ name: string; sort: number }>;
    expect(again).toEqual(sorts);
    expect(categoryNames(sqlite, "old").filter((name) => name === "AI/ซอฟต์แวร์")).toHaveLength(1);
    expect(billKeywords(sqlite, "old").filter((k) => k === "ค่าบ้าน")).toHaveLength(1);
  });

  it("ไม่แทรกซ้ำเมื่อมีชื่อเดียวกันคนละประเภท และไม่เลื่อนลำดับถ้ามีครบแล้ว", () => {
    const sqlite = openBeforeNewCategories();
    insertUser(sqlite, "mixed", "mixed@example.com");
    insertOldCategories(sqlite, "mixed");
    sqlite
      .prepare("UPDATE categories SET kind = 'income', sort = 20 WHERE user_id = 'mixed' AND name = 'อื่นๆ'")
      .run();
    sqlite
      .prepare("INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort) VALUES ('ai-income', 'mixed', 'AI/ซอฟต์แวร์', 'income', 'bot', 'ai', 21)")
      .run();

    applyNewCategoryMigration(sqlite);

    const ai = sqlite.prepare("SELECT kind FROM categories WHERE user_id = 'mixed' AND name = 'AI/ซอฟต์แวร์'").all() as Array<{ kind: string }>;
    expect(ai).toEqual([{ kind: "income" }]);
    expect(categoryNames(sqlite, "mixed")).toContain("หนี้/ให้ยืม");
    expect(categoryNames(sqlite, "mixed")).toContain("ครอบครัว/ให้คนอื่น");
  });

  it("ผู้ใช้ที่ไม่มีหมวดสำรองได้หมวดใหม่ต่อท้าย และคำค้นที่ใส่ไว้แล้วไม่ถูกต่อซ้ำ", () => {
    const sqlite = openBeforeNewCategories();
    insertUser(sqlite, "plain", "plain@example.com");
    sqlite
      .prepare("INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort) VALUES ('bill', 'plain', 'บิล/ค่าน้ำไฟ', 'expense', 'receipt', ?, 0)")
      .run(`${OLD_BILL_KEYWORDS},ค่าบ้าน,ค่ามือถือ,อินเตอร์เน็ต`);
    const before = sqlite.prepare("SELECT keywords FROM categories WHERE id = 'bill'").get() as { keywords: string };

    applyNewCategoryMigration(sqlite);
    applyNewCategoryMigration(sqlite);

    const names = categoryNames(sqlite, "plain");
    expect(names.slice(-3)).toEqual([...NEW_EXPENSE]);
    const after = sqlite.prepare("SELECT keywords FROM categories WHERE id = 'bill'").get() as { keywords: string };
    expect(after.keywords).toBe(before.keywords);
  });

  it("ตัดคำค้น claude ออกจาก AI/ซอฟต์แวร์ ไม่ว่า 0004 จะใส่หมวดนั้นแล้วหรือยัง", () => {
    const pending = openBeforeNewCategories();
    insertUser(pending, "old", "old@example.com");
    insertOldCategories(pending, "old");
    applyNewCategoryMigration(pending);
    applyDropClaudeKeyword(pending);
    const inserted = pending
      .prepare("SELECT keywords FROM categories WHERE user_id = 'old' AND name = 'AI/ซอฟต์แวร์' AND kind = 'expense'")
      .get() as { keywords: string };
    expect(inserted.keywords.split(",")).not.toContain("claude");
    expect(inserted.keywords).toBe("ai,chatgpt,grok,cursor,opencode,openai,ซอฟต์แวร์,subscription");

    const already = openBeforeNewCategories();
    const stmt = already.prepare(
      "INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort) VALUES (?, ?, 'AI/ซอฟต์แวร์', ?, 'bot', ?, 0)",
    );
    insertUser(already, "mid", "mid@example.com");
    stmt.run("mid", "mid", "expense", "ai,chatgpt,claude,grok");
    insertUser(already, "start", "start@example.com");
    stmt.run("start", "start", "expense", "claude,cursor");
    insertUser(already, "end", "end@example.com");
    stmt.run("end", "end", "expense", "cursor,claude");
    insertUser(already, "only", "only@example.com");
    stmt.run("only", "only", "expense", "claude");
    insertUser(already, "dup", "dup@example.com");
    stmt.run("dup", "dup", "expense", "claude,claude");
    insertUser(already, "income", "income@example.com");
    stmt.run("income", "income", "income", "claude,cursor");
    insertUser(already, "other", "other-cat@example.com");
    already
      .prepare("INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort) VALUES ('other', 'other', 'บันเทิง', 'expense', 'clapperboard', 'claude,หนัง', 0)")
      .run();

    applyDropClaudeKeyword(already);
    applyDropClaudeKeyword(already);

    const kw = (id: string) =>
      (already.prepare("SELECT keywords FROM categories WHERE id = ?").get(id) as { keywords: string }).keywords;
    expect(kw("mid")).toBe("ai,chatgpt,grok");
    expect(kw("start")).toBe("cursor");
    expect(kw("end")).toBe("cursor");
    expect(kw("only")).toBe("");
    expect(kw("dup")).toBe("");
    expect(kw("income")).toBe("claude,cursor");
    expect(kw("other")).toBe("claude,หนัง");
  });
});

describe("เดาหมวดจากคำค้นใหม่", () => {
  it("จับหนี้ ซอฟต์แวร์ ครอบครัว และค่าบ้าน", async () => {
    const { db, userId } = await setup();
    const cats = await listCategories(db, userId);
    expect(guessCategory("จ่ายหนี้บัตร", "expense", cats)?.name).toBe("หนี้/ให้ยืม");
    expect(guessCategory("chatgpt plus", "expense", cats)?.name).toBe("AI/ซอฟต์แวร์");
    expect(guessCategory("cursor", "expense", cats)?.name).toBe("AI/ซอฟต์แวร์");
    expect(guessCategory("claude", "expense", cats)?.name).toBe("อื่นๆ");
    expect(guessCategory("ให้แม่", "expense", cats)?.name).toBe("ครอบครัว/ให้คนอื่น");
    expect(guessCategory("ค่าบ้านเดือนนี้", "expense", cats)?.name).toBe("บิล/ค่าน้ำไฟ");
    expect(guessCategory("ค่ามือถือ", "expense", cats)?.name).toBe("บิล/ค่าน้ำไฟ");
    expect(guessCategory("อินเตอร์เน็ตบ้าน", "expense", cats)?.name).toBe("บิล/ค่าน้ำไฟ");
    expect(guessCategory("ค่าเน็ต", "expense", cats)?.name).toBe("บิล/ค่าน้ำไฟ");

    const [debt, software, family, house] = await addTransactions(db, userId, [
      { note: "คืนหนี้", amountSatang: 10000 },
      { note: "grok รายเดือน", amountSatang: 2000 },
      { note: "ให้พ่อ", amountSatang: 50000 },
      { note: "ค่าบ้าน", amountSatang: 800000 },
    ], "web");
    expect(debt.categoryName).toBe("หนี้/ให้ยืม");
    expect(software.categoryName).toBe("AI/ซอฟต์แวร์");
    expect(family.categoryName).toBe("ครอบครัว/ให้คนอื่น");
    expect(house.categoryName).toBe("บิล/ค่าน้ำไฟ");
  });
});

describe("จัดการหมวด", () => {
  it("สร้างหมวดเอง กันชื่อซ้ำ และจัดลำดับไว้ก่อนหมวดสำรอง", async () => {
    const { db, userId } = await setup();
    const before = await listCategories(db, userId);
    const created = await createCategory(db, userId, { name: "  แมว  ", kind: "expense", keywords: " อาหารแมว, อาหารแมว , ทรายแมว " });
    expect(created).toMatchObject({ name: "แมว", kind: "expense", icon: "tag", keywords: "อาหารแมว,ทรายแมว" });
    const after = await listCategories(db, userId);
    const fallbackBefore = before.find((c) => c.name === "อื่นๆ")!;
    const fallbackAfter = after.find((c) => c.name === "อื่นๆ")!;
    expect(created.sort).toBe(fallbackBefore.sort);
    expect(fallbackAfter.sort).toBe(fallbackBefore.sort + 1);
    expect(after.filter((c) => c.kind === "expense").at(-1)?.name).toBe("อื่นๆ");

    await expect(createCategory(db, userId, { name: "แมว", kind: "income" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createCategory(db, userId, { name: "  ", kind: "expense" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createCategory(db, userId, { name: "x".repeat(41), kind: "expense" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createCategory(db, userId, { name: "ยาวพอดี", kind: "expense", keywords: "a".repeat(501) })).rejects.toMatchObject({
      code: "invalid_input",
    });

    const income = await createCategory(db, userId, { name: "ขายของเก่า", kind: "income" });
    const incomes = (await listCategories(db, userId)).filter((c) => c.kind === "income");
    expect(incomes.at(-1)?.name).toBe("รายรับอื่นๆ");
    expect(incomes.at(-2)?.name).toBe("ขายของเก่า");
    expect(income.keywords).toBe("");
  });

  it("แก้ชื่อและคำค้นได้ แต่ห้ามเปลี่ยนชื่อหมวดสำรองและห้ามชนชื่อคนอื่น", async () => {
    const { db, userId } = await setup();
    const created = await createCategory(db, userId, { name: "แมว", kind: "expense", keywords: "ทราย" });
    const renamed = await updateCategory(db, userId, created.id, { name: "สัตว์เลี้ยง", keywords: "หมา, แมว" });
    expect(renamed).toMatchObject({ name: "สัตว์เลี้ยง", keywords: "หมา,แมว" });

    await expect(updateCategory(db, userId, created.id, { name: "อาหาร" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(updateCategory(db, userId, created.id, {})).rejects.toMatchObject({ code: "invalid_input" });
    await expect(updateCategory(db, userId, "missing", { name: "ใหม่" })).rejects.toMatchObject({ code: "not_found" });
    await expect(updateCategory(db, "someone-else", created.id, { name: "แอบแก้" })).rejects.toMatchObject({ code: "not_found" });

    const fallback = (await listCategories(db, userId)).find((c) => c.name === "อื่นๆ")!;
    await expect(updateCategory(db, userId, fallback.id, { name: "เบ็ดเตล็ด" })).rejects.toMatchObject({ code: "invalid_input" });
    const updatedFallback = await updateCategory(db, userId, fallback.id, { keywords: "จิปาถะ" });
    expect(updatedFallback.name).toBe("อื่นๆ");
    expect(updatedFallback.keywords).toBe("จิปาถะ");
  });

  it("ลบหมวดสำรองไม่ได้ และลบหมวดเริ่มต้นที่ยังใช้อยู่ไม่ได้", async () => {
    const { db, userId } = await setup();
    const cats = await listCategories(db, userId);
    const fallback = cats.find((c) => c.name === "อื่นๆ")!;
    const incomeFallback = cats.find((c) => c.name === "รายรับอื่นๆ")!;
    const food = cats.find((c) => c.name === "อาหาร")!;
    await expect(deleteCategory(db, userId, fallback.id)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(deleteCategory(db, userId, incomeFallback.id)).rejects.toMatchObject({ code: "invalid_input" });

    await addTransactions(db, userId, [{ note: "ข้าว", amountSatang: 5000, category: food.id }], "web");
    await expect(deleteCategory(db, userId, food.id)).rejects.toMatchObject({ code: "invalid_input" });
    expect((await listTransactions(db, userId))[0].categoryName).toBe("อาหาร");

    await setBudget(db, userId, { category: "สุขภาพ", amountSatang: 10000 });
    const health = cats.find((c) => c.name === "สุขภาพ")!;
    await expect(deleteCategory(db, userId, health.id)).rejects.toMatchObject({ code: "invalid_input" });

    const entertainment = cats.find((c) => c.name === "บันเทิง")!;
    await createRecurringRule(db, userId, {
      kind: "expense",
      amountSatang: 10000,
      category: entertainment.id,
      note: "เน็ตฟลิกซ์",
      dayOfMonth: 1,
      startMonth: "2099-01",
    });
    await expect(deleteCategory(db, userId, entertainment.id)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("ลบหมวดที่สร้างเองแล้วย้ายรายการ งบ และรายการประจำไปหมวดสำรอง", async () => {
    const { db, userId } = await setup();
    const created = await createCategory(db, userId, { name: "แมว", kind: "expense", keywords: "ทราย" });
    const [active, gone] = await addTransactions(db, userId, [
      { note: "ทราย", amountSatang: 12000, category: created.id },
      { note: "อาหารแมว", amountSatang: 8000, category: created.id },
    ], "web");
    await deleteTransaction(db, userId, gone.id);
    await setBudget(db, userId, { category: created.id, amountSatang: 50000 });
    const rule = await createRecurringRule(db, userId, {
      kind: "expense",
      amountSatang: 10000,
      category: created.id,
      note: "ทรายรายเดือน",
      dayOfMonth: 2,
      startMonth: "2099-02",
    });
    const other = await addTransactions(db, userId, [{ note: "กาแฟ", amountSatang: 5500 }], "web");

    const result = await deleteCategory(db, userId, created.id);
    expect(result).toMatchObject({ ok: true, reassigned: 1, fallbackName: "อื่นๆ" });
    expect(await listCategories(db, userId)).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: created.id })]));
    expect((await listTransactions(db, userId)).find((t) => t.id === active.id)?.categoryName).toBe("อื่นๆ");
    expect((await listTransactions(db, userId, { deleted: true })).find((t) => t.id === gone.id)?.categoryName).toBe("อื่นๆ");
    expect((await listTransactions(db, userId)).find((t) => t.id === other[0].id)?.categoryName).toBe("เครื่องดื่ม/กาแฟ");
    expect((await listRecurringRules(db, userId)).find((r) => r.id === rule.id)?.categoryName).toBe("อื่นๆ");
    expect((await listBudgets(db, userId)).map((b) => b.categoryName)).toEqual(["อื่นๆ"]);

    const again = await createCategory(db, userId, { name: "หมา", kind: "expense" });
    await setBudget(db, userId, { category: again.id, amountSatang: 20000 });
    await deleteCategory(db, userId, again.id);
    const budgets = await listBudgets(db, userId);
    expect(budgets).toHaveLength(1);
    expect(budgets[0]).toMatchObject({ categoryName: "อื่นๆ", amountSatang: 50000 });
  });

  it("ลบหมวดเริ่มต้นที่ไม่มีรายการ งบ หรือรายการประจำได้", async () => {
    const { db, userId } = await setup();
    const shopping = (await listCategories(db, userId)).find((c) => c.name === "ช้อปปิ้ง")!;
    await deleteCategory(db, userId, shopping.id);
    expect((await listCategories(db, userId)).some((c) => c.name === "ช้อปปิ้ง")).toBe(false);
    expect(await listBudgets(db, userId)).toEqual([]);
  });

  it("ไม่มีหมวดสำรองแล้วย้ายรายการไม่ได้", async () => {
    const { db, userId } = await setup();
    await db.prepare("DELETE FROM categories WHERE user_id = ? AND name = 'อื่นๆ'").bind(userId).run();
    const created = await createCategory(db, userId, { name: "แมว", kind: "expense" });
    await addTransactions(db, userId, [{ note: "ทราย", amountSatang: 1000, category: created.id }], "web");
    await expect(deleteCategory(db, userId, created.id)).rejects.toMatchObject({ code: "invalid_input" });
    expect((await listTransactions(db, userId))[0].categoryId).toBe(created.id);
  });
});

function call(db: Db, path: string, token: string | null, method = "GET", body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Cookie = `money_session=${encodeURIComponent(token)}`;
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    headers.Origin = "http://localhost";
  }
  return handleApi(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    }),
    db,
  );
}

describe("API หมวด", () => {
  it("ต้องล็อกอิน และสร้าง แก้ ลบผ่าน /api/categories", async () => {
    const { db, userId } = await setup();
    const anon = await call(db, "/api/categories", null, "POST", { name: "แมว", kind: "expense" });
    expect(anon.status).toBe(401);

    const session = await createSession(db, userId);
    const bad = await call(db, "/api/categories", session.token, "POST", { name: "", kind: "expense" });
    expect(bad.status).toBe(400);

    const createdRes = await call(db, "/api/categories", session.token, "POST", {
      name: "แมว",
      kind: "expense",
      keywords: "ทราย,อาหารแมว",
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as { id: string; name: string; keywords: string };
    expect(created).toMatchObject({ name: "แมว", keywords: "ทราย,อาหารแมว" });

    const duplicate = await call(db, "/api/categories", session.token, "POST", { name: "แมว", kind: "expense" });
    expect(duplicate.status).toBe(400);

    const patched = await call(db, `/api/categories/${created.id}`, session.token, "PATCH", { keywords: "ลิเทอร์" });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ name: "แมว", keywords: "ลิเทอร์" });

    const missing = await call(db, "/api/categories/missing", session.token, "DELETE");
    expect(missing.status).toBe(404);

    const listed = (await (await call(db, "/api/categories", session.token)).json()) as Array<{ id: string; name: string }>;
    expect(listed.some((c) => c.id === created.id)).toBe(true);

    const tx = await call(db, "/api/transactions", session.token, "POST", {
      items: [{ note: "ทรายแมว", amount: 120, category: created.id }],
    });
    expect(tx.status).toBe(201);
    expect(await tx.json()).toEqual([expect.objectContaining({ categoryName: "แมว" })]);

    const removed = await call(db, `/api/categories/${created.id}`, session.token, "DELETE");
    expect(removed.status).toBe(200);
    expect(await removed.json()).toMatchObject({ ok: true, reassigned: 1, fallbackName: "อื่นๆ" });
    const after = (await (await call(db, "/api/transactions", session.token)).json()) as Array<{ categoryName: string }>;
    expect(after[0].categoryName).toBe("อื่นๆ");

    const fallback = listed.find((c) => c.name === "อื่นๆ")!;
    const blocked = await call(db, `/api/categories/${fallback.id}`, session.token, "DELETE");
    expect(blocked.status).toBe(400);
  });
});

describe("MCP หมวด", () => {
  it("เพิ่มหมวดผ่าน add_category แล้ว list_categories เห็น", async () => {
    const { db, userId } = await setup();
    const server = buildMcpServer(db, userId);
    const registered = (server as unknown as { _registeredTools: Record<string, { handler: (args: Record<string, unknown>) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }> })._registeredTools;
    expect(registered.add_category).toBeTruthy();
    expect(registered.list_categories).toBeTruthy();

    const added = await registered.add_category.handler({ name: "แมว", kind: "expense", keywords: "ทราย" });
    expect(added.isError).toBeUndefined();
    expect(JSON.parse(added.content[0].text)).toMatchObject({ name: "แมว", kind: "expense", keywords: "ทราย" });

    const listed = await registered.list_categories.handler({});
    const names = (JSON.parse(listed.content[0].text) as Array<{ name: string; kind: string; id: string }>).map((c) => c.name);
    expect(names).toContain("แมว");

    const dup = await registered.add_category.handler({ name: "แมว", kind: "expense" });
    expect(dup.isError).toBe(true);
  });
});
