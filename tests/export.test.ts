import { describe, expect, it } from "vitest";
import { createTestDb } from "./sqlite-db";
import { handleApi } from "../src/server/api";
import { createSession, registerOwner } from "../src/server/services/auth";
import { exportUserData, EXPORT_SCHEMA, type ExportDocument } from "../src/server/services/export";
import { addTransactions, deleteTransaction, listCategories } from "../src/server/services/transactions";
import { setBudget } from "../src/server/services/budgets";
import { createRecurringRule } from "../src/server/services/recurring";
import { todayInBangkok } from "../src/server/thai-date";
import type { Db } from "../src/server/db";

async function setup() {
  const db = createTestDb();
  const { userId } = await registerOwner(db, "Owner@Example.com", "password123");
  return { db, userId };
}

async function insertOtherUser(db: Db) {
  const otherId = "11111111-1111-4111-8111-111111111111";
  const categoryId = "22222222-2222-4222-8222-222222222222";
  const txId = "33333333-3333-4333-8333-333333333333";
  const budgetId = "44444444-4444-4444-8444-444444444444";
  const ruleId = "55555555-5555-4555-8555-555555555555";
  const now = "2026-01-01T00:00:00.000Z";
  await db.batch([
    db
      .prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .bind(otherId, "other@example.com", "pbkdf2$secret-of-other-user", now),
    db
      .prepare("INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(categoryId, otherId, "ของคนอื่น", "expense", "circle-ellipsis", "ลับ", 0),
    db
      .prepare(
        `INSERT INTO transactions (id, user_id, kind, amount_satang, category_id, note, occurred_on, source, created_at, updated_at)
         VALUES (?, ?, 'expense', ?, ?, ?, '2026-01-02', 'web', ?, ?)`,
      )
      .bind(txId, otherId, 123456, categoryId, "ข้อมูลลับ", now, now),
    db
      .prepare(
        `INSERT INTO budgets (id, user_id, category_id, amount_satang, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(budgetId, otherId, categoryId, 999999, now, now),
    db
      .prepare(
        `INSERT INTO recurring_rules (
           id, user_id, kind, amount_satang, category_id, note, day_of_month, start_month, end_month, active, created_at, updated_at
         ) VALUES (?, ?, 'income', ?, NULL, 'กฎลับ', 25, '2026-01', NULL, 1, ?, ?)`,
      )
      .bind(ruleId, otherId, 424242, now, now),
  ]);
  return { otherId, categoryId };
}

describe("ส่งออกข้อมูล", () => {
  it("ครบหมวด รายการ และงบของผู้ใช้ อ้างหมวดทั้งชื่อและรหัส", async () => {
    const { db, userId } = await setup();
    const cats = await listCategories(db, userId);
    const food = cats.find((c) => c.name === "อาหาร")!;
    const drink = cats.find((c) => c.name === "เครื่องดื่ม/กาแฟ")!;
    await setBudget(db, userId, { category: "อาหาร", amountSatang: 500000 });
    await addTransactions(
      db,
      userId,
      [{ note: "กาแฟ", amountSatang: 6550, category: drink.id, occurredOn: "2026-10-05" }],
      "web",
    );

    const doc = await exportUserData(db, userId);

    expect(doc.schema).toBe(EXPORT_SCHEMA);
    expect(doc.schema).toBe("money-app/export@1");
    expect(doc.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(doc.user).toEqual({ id: userId, email: "owner@example.com" });
    expect(doc.categories).toEqual(
      cats.map((c) => ({ id: c.id, name: c.name, kind: c.kind, icon: c.icon, keywords: c.keywords, sort: c.sort })),
    );
    expect(doc.categories.find((c) => c.name === "อาหาร")?.keywords).toContain("ข้าว");

    const coffee = doc.transactions.find((t) => t.note === "กาแฟ");
    expect(coffee).toMatchObject({
      kind: "expense",
      amountSatang: 6550,
      categoryId: drink.id,
      categoryName: "เครื่องดื่ม/กาแฟ",
      occurredOn: "2026-10-05",
      source: "web",
      recurringId: null,
      deletedAt: null,
    });
    expect(doc.recurringRules).toEqual([]);

    expect(doc.budgets).toHaveLength(1);
    expect(doc.budgets[0]).toMatchObject({
      categoryId: food.id,
      categoryName: "อาหาร",
      amountSatang: 500000,
    });
    expect(doc.budgets[0].id).toEqual(expect.any(String));
    expect(doc.budgets[0].createdAt).toEqual(expect.any(String));
    expect(doc.budgets[0].updatedAt).toEqual(expect.any(String));
  });

  it("คงจำนวนเป็นสตางค์จำนวนเต็ม ไม่ปัดเป็นบาท", async () => {
    const { db, userId } = await setup();
    await addTransactions(db, userId, [{ note: "กาแฟ", amountSatang: 6550 }], "claude");
    await setBudget(db, userId, { category: "เครื่องดื่ม/กาแฟ", amountSatang: 100050 });

    const doc = await exportUserData(db, userId);
    const coffee = doc.transactions.find((t) => t.note === "กาแฟ")!;
    const budget = doc.budgets[0];

    expect(coffee.amountSatang).toBe(6550);
    expect(Number.isInteger(coffee.amountSatang)).toBe(true);
    expect(budget.amountSatang).toBe(100050);
    expect(Number.isInteger(budget.amountSatang)).toBe(true);
    expect(JSON.stringify(doc)).not.toContain('"amount"');
  });

  it("รวมรายการที่ลบแล้ว และทำเครื่องหมายด้วย deletedAt", async () => {
    const { db, userId } = await setup();
    const [kept, removed] = await addTransactions(
      db,
      userId,
      [
        { note: "กาแฟ", amountSatang: 5500 },
        { note: "ข้าวมันไก่", amountSatang: 6000 },
      ],
      "web",
    );
    await deleteTransaction(db, userId, removed.id);

    const doc = await exportUserData(db, userId);
    const alive = doc.transactions.find((t) => t.id === kept.id)!;
    const gone = doc.transactions.find((t) => t.id === removed.id)!;

    expect(doc.transactions).toHaveLength(2);
    expect(alive.deletedAt).toBeNull();
    expect(gone.deletedAt).toEqual(expect.any(String));
    expect(gone.note).toBe("ข้าวมันไก่");
    expect(gone.amountSatang).toBe(6000);
  });

  it("ไม่รวมข้อมูลของผู้ใช้อื่น รวมถึงรหัสผ่านและ session", async () => {
    const { db, userId } = await setup();
    const { otherId } = await insertOtherUser(db);
    await addTransactions(db, userId, [{ note: "กาแฟของฉัน", amountSatang: 4500 }], "web");
    const ownerSecret = await db
      .prepare("SELECT password_hash FROM users WHERE id = ?")
      .bind(userId)
      .first<{ password_hash: string }>();
    const otherSession = await createSession(db, otherId);
    const sessionRow = await db
      .prepare("SELECT id FROM sessions WHERE user_id = ?")
      .bind(otherId)
      .first<{ id: string }>();

    const doc = await exportUserData(db, userId);
    const raw = JSON.stringify(doc);

    expect(doc.user.id).toBe(userId);
    expect(doc.transactions.map((t) => t.note)).toEqual(["กาแฟของฉัน"]);
    expect(doc.categories.map((c) => c.name)).not.toContain("ของคนอื่น");
    expect(doc.budgets).toHaveLength(0);
    expect(doc.transactions.some((t) => t.amountSatang === 123456)).toBe(false);
    expect(doc.recurringRules).toEqual([]);
    expect(raw).not.toContain("กฎลับ");
    expect(raw).not.toContain("ข้อมูลลับ");
    expect(raw).not.toContain("other@example.com");
    expect(raw).not.toContain(ownerSecret!.password_hash);
    expect(raw).not.toContain("pbkdf2$secret-of-other-user");
    expect(raw).not.toContain(sessionRow!.id);
    expect(raw).not.toContain(otherSession.token);

    // 1 ม.ค. ยังไม่ถึงวันที่ 25 กฎลับจึงยังไม่สร้างธุรกรรม
    const other = await exportUserData(db, otherId, new Date("2026-01-01T04:00:00Z"));
    expect(other.user).toEqual({ id: otherId, email: "other@example.com" });
    expect(other.categories.map((c) => c.name)).toEqual(["ของคนอื่น"]);
    expect(other.transactions.map((t) => t.note)).toEqual(["ข้อมูลลับ"]);
    expect(other.transactions[0]).toMatchObject({ amountSatang: 123456, categoryName: "ของคนอื่น" });
    expect(other.budgets[0]).toMatchObject({ amountSatang: 999999, categoryName: "ของคนอื่น" });
    expect(other.recurringRules.map((r) => r.note)).toEqual(["กฎลับ"]);
    expect(other.recurringRules[0]).toMatchObject({ amountSatang: 424242, active: true, dayOfMonth: 25 });
    expect(JSON.stringify(other)).not.toContain("กาแฟของฉัน");
  });

  it("ส่งออกได้เกินเพดาน 500 รายการของหน้ารายการ", async () => {
    const { db, userId } = await setup();
    const now = "2026-06-01T00:00:00.000Z";
    await db.batch(
      Array.from({ length: 501 }, (_, i) =>
        db
          .prepare(
            `INSERT INTO transactions (id, user_id, kind, amount_satang, category_id, note, occurred_on, source, created_at, updated_at)
             VALUES (?, ?, 'expense', 100, NULL, ?, '2026-06-01', 'web', ?, ?)`,
          )
          .bind(`tx-${i}`, userId, `รายการ ${i}`, now, now),
      ),
    );

    const doc = await exportUserData(db, userId);
    expect(doc.transactions).toHaveLength(501);
    expect(doc.recurringRules).toEqual([]);
    expect(doc.transactions.every((t) => t.amountSatang === 100 && t.categoryId === null && t.categoryName === null)).toBe(true);
  });
});

describe("GET /api/export", () => {
  it("ต้องล็อกอิน และส่งไฟล์แนบแบบ no-store", async () => {
    const { db, userId } = await setup();
    const anon = await handleApi(new Request("http://localhost/api/export"), db);
    expect(anon.status).toBe(401);

    const session = await createSession(db, userId);
    const res = await handleApi(
      new Request("http://localhost/api/export", {
        headers: { Cookie: `money_session=${encodeURIComponent(session.token)}` },
      }),
      db,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(res.headers.get("Content-Disposition")).toBe(
      `attachment; filename="money-export-${todayInBangkok()}.json"`,
    );
    const body = (await res.json()) as ExportDocument;
    expect(body.schema).toBe("money-app/export@1");
    expect(body.user).toEqual({ id: userId, email: "owner@example.com" });
    expect(body.categories.length).toBeGreaterThan(0);
    expect(body.transactions).toEqual([]);
    expect(body.budgets).toEqual([]);
    expect(body.recurringRules).toEqual([]);
  });
});

describe("ส่งออกรายการประจำ", () => {
  it("อยู่ใน export@1 พร้อมรหัสที่เชื่อมกับธุรกรรมที่สร้าง และจำนวนยังเป็นสตางค์", async () => {
    const { db, userId } = await setup();
    const rule = await createRecurringRule(
      db,
      userId,
      {
        kind: "income",
        amountSatang: 2_800_000,
        category: "เงินเดือน",
        note: "เงินเดือน",
        dayOfMonth: 25,
        startMonth: "2026-10",
        endMonth: "2026-10",
      },
      new Date("2026-10-26T04:00:00.000Z"),
    );

    const doc = await exportUserData(db, userId);
    expect(doc.schema).toBe("money-app/export@1");
    expect(doc.recurringRules).toHaveLength(1);
    expect(doc.recurringRules[0]).toMatchObject({
      id: rule.id,
      kind: "income",
      amountSatang: 2_800_000,
      categoryName: "เงินเดือน",
      note: "เงินเดือน",
      dayOfMonth: 25,
      startMonth: "2026-10",
      endMonth: "2026-10",
      active: true,
      lastGeneratedMonth: "2026-10",
    });
    expect(JSON.stringify(doc.recurringRules)).not.toContain('"amount"');

    const salary = doc.transactions.find((t) => t.note === "เงินเดือน");
    expect(salary).toMatchObject({
      id: `rec_${rule.id}_2026-10`,
      source: "web",
      recurringId: rule.id,
      occurredOn: "2026-10-25",
      amountSatang: 2_800_000,
      deletedAt: null,
    });
  });
});
