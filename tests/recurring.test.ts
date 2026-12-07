import { describe, expect, it } from "vitest";
import { createTestDb } from "./sqlite-db";
import type { Db } from "../src/server/db";
import { handleApi } from "../src/server/api";
import { buildMcpServer } from "../src/server/mcp";
import { occurredOn, dueMonths } from "../src/server/recurring-date";
import { createSession, registerOwner } from "../src/server/services/auth";
import {
  createRecurringRule,
  deleteRecurringRule,
  generateAllDueRecurring,
  generateDueForUser,
  listRecurringRules,
  updateRecurringRule,
  type RecurringInput,
} from "../src/server/services/recurring";
import { deleteTransaction, listTransactions, type Transaction } from "../src/server/services/transactions";
import { todayInBangkok } from "../src/server/thai-date";

async function setup() {
  const db = createTestDb();
  const { userId } = await registerOwner(db, "Owner@Example.com", "password123");
  return { db, userId };
}

async function txCount(db: Db, userId: string): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE user_id = ?").bind(userId).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

async function datesOf(db: Db, userId: string, now: Date): Promise<string[]> {
  const rows = await listTransactions(db, userId, { limit: 500 }, now);
  return rows.map((t) => t.occurredOn).sort();
}

function rule(partial: Partial<RecurringInput> & Pick<RecurringInput, "startMonth">): RecurringInput {
  return {
    kind: "expense",
    amountSatang: 450000,
    note: "ค่าเช่า",
    dayOfMonth: 1,
    category: "บิล/ค่าน้ำไฟ",
    ...partial,
  };
}

describe("วันของเดือน", () => {
  it("วันที่ 31 เลื่อนไปวันสุดท้ายของเดือนสั้น และกุมภาพันธ์ตามปีอธิกสุรทิน", () => {
    expect(occurredOn(2024, 2, 31)).toBe("2024-02-29");
    expect(occurredOn(2025, 2, 31)).toBe("2025-02-28");
    expect(occurredOn(2024, 2, 29)).toBe("2024-02-29");
    expect(occurredOn(2025, 2, 29)).toBe("2025-02-28");
    expect(occurredOn(2026, 4, 31)).toBe("2026-04-30");
    expect(occurredOn(2026, 1, 31)).toBe("2026-01-31");
    expect(occurredOn(2026, 12, 31)).toBe("2026-12-31");
  });

  it("เดือนปัจจุบันยังไม่ถึงวันกำหนดจะไม่นับว่าถึงกำหนด", () => {
    expect(dueMonths({ startMonth: "2026-03", endMonth: null, dayOfMonth: 31, today: "2026-03-30" })).toEqual([]);
    expect(dueMonths({ startMonth: "2026-03", endMonth: null, dayOfMonth: 31, today: "2026-03-31" })).toEqual(["2026-03"]);
    expect(dueMonths({ startMonth: "2026-02", endMonth: null, dayOfMonth: 31, today: "2026-03-01" })).toEqual(["2026-02"]);
  });
});

describe("สร้างรายการประจำ", () => {
  const june = new Date("2026-06-15T04:00:00Z"); // 15 มิ.ย. 11:00 ตามเวลาไทย

  it("เติมย้อนหลังทุกเดือนที่ขาด นับเดือนปัจจุบันเมื่อเลยวันที่กำหนดแล้ว", async () => {
    const { db, userId } = await setup();
    expect(todayInBangkok(june)).toBe("2026-06-15");
    const created = await createRecurringRule(db, userId, rule({ startMonth: "2026-03", dayOfMonth: 1 }), june);
    expect(await datesOf(db, userId, june)).toEqual(["2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01"]);
    expect(created.lastGeneratedMonth).toBe("2026-06");

    const beforePayday = await createRecurringRule(
      db,
      userId,
      rule({ startMonth: "2026-03", dayOfMonth: 20, note: "เงินเดือน", kind: "income", category: "เงินเดือน", amountSatang: 2_800_000 }),
      june,
    );
    const salary = (await listTransactions(db, userId, { limit: 20 }, june)).filter((t) => t.recurringId === beforePayday.id);
    expect(salary.map((t) => t.occurredOn).sort()).toEqual(["2026-03-20", "2026-04-20", "2026-05-20"]);
    expect(beforePayday.lastGeneratedMonth).toBe("2026-05");
  });

  it("ครั้งแรกไม่เกิน 36 เดือน และรอบถัดไปเติมที่เหลือจนครบ", async () => {
    const { db, userId } = await setup();
    const now = new Date("2026-06-20T04:00:00Z");
    expect(todayInBangkok(now)).toBe("2026-06-20");
    const created = await createRecurringRule(db, userId, rule({ startMonth: "2023-03", dayOfMonth: 1, note: "เงินเดือน", kind: "income", category: "เงินเดือน" }), now);
    expect(await txCount(db, userId)).toBe(36);
    expect(created.lastGeneratedMonth).toBe("2026-02");

    const more = await generateDueForUser(db, userId, now);
    expect(more.created).toBe(4);
    expect(await txCount(db, userId)).toBe(40);
    expect((await listRecurringRules(db, userId, now))[0].lastGeneratedMonth).toBe("2026-06");

    expect((await generateDueForUser(db, userId, now)).created).toBe(0);
    expect(await txCount(db, userId)).toBe(40);
  });

  it("รันซ้ำไม่สร้างแถวซ้ำ แม้ล้างเดือนที่จำไว้ และไม่กู้รายการที่ลบแล้ว", async () => {
    const { db, userId } = await setup();
    const now = new Date("2026-06-20T04:00:00Z");
    const created = await createRecurringRule(db, userId, rule({ startMonth: "2026-04", dayOfMonth: 1 }), now);
    const first = await listTransactions(db, userId, { limit: 20 }, now);
    expect(first.map((t) => t.id).sort()).toEqual(
      ["2026-04", "2026-05", "2026-06"].map((month) => `rec_${created.id}_${month}`),
    );
    expect(first.every((t) => t.source === "web" && t.recurringId === created.id)).toBe(true);

    expect((await generateDueForUser(db, userId, now)).created).toBe(0);
    await db.prepare("UPDATE recurring_rules SET last_generated_month = NULL WHERE id = ?").bind(created.id).run();
    expect((await generateDueForUser(db, userId, now)).created).toBe(0);
    expect(await txCount(db, userId)).toBe(3);

    const removed = first.find((t) => t.occurredOn === "2026-05-01") as Transaction;
    await deleteTransaction(db, userId, removed.id);
    expect((await generateDueForUser(db, userId, now)).created).toBe(0);
    expect(await listTransactions(db, userId, {}, now)).toHaveLength(2);
    expect(await listTransactions(db, userId, { deleted: true }, now)).toHaveLength(1);
  });

  it("กุมภาพันธ์ปีอธิกสุรทินเป็นวันที่ 29 และปีธรรมดาเป็นวันที่ 28", async () => {
    const { db, userId } = await setup();
    const now = new Date("2025-04-01T04:00:00Z"); // 1 เม.ย. 2025 11:00 ตามเวลาไทย
    expect(todayInBangkok(now)).toBe("2025-04-01");
    await createRecurringRule(db, userId, rule({ startMonth: "2024-01", dayOfMonth: 31, note: "ค่าเช่า" }), now);
    const byMonth = Object.fromEntries((await listTransactions(db, userId, { limit: 50 }, now)).map((t) => [t.occurredOn.slice(0, 7), t.occurredOn]));
    expect(byMonth["2024-02"]).toBe("2024-02-29");
    expect(byMonth["2025-02"]).toBe("2025-02-28");
    expect(byMonth["2024-04"]).toBe("2024-04-30");
    expect(byMonth["2024-01"]).toBe("2024-01-31");
    expect(byMonth["2025-03"]).toBe("2025-03-31");
    expect(byMonth["2025-04"]).toBeUndefined();
  });

  it("ใช้วันที่ตามเวลาไทย ไม่ใช่ UTC ตรงขอบ 17:05", async () => {
    const stillMarch = new Date("2026-03-31T16:59:00Z");
    const aprilMorning = new Date("2026-03-31T17:05:00Z");
    expect(todayInBangkok(stillMarch)).toBe("2026-03-31");
    expect(todayInBangkok(aprilMorning)).toBe("2026-04-01");

    const early = await setup();
    await createRecurringRule(early.db, early.userId, rule({ startMonth: "2026-03", dayOfMonth: 1 }), stillMarch);
    expect(await datesOf(early.db, early.userId, stillMarch)).toEqual(["2026-03-01"]);
    await generateDueForUser(early.db, early.userId, aprilMorning);
    expect(await datesOf(early.db, early.userId, aprilMorning)).toEqual(["2026-03-01", "2026-04-01"]);

    const rent = await setup();
    const rolled = new Date("2026-02-28T17:05:00Z");
    expect(todayInBangkok(rolled)).toBe("2026-03-01");
    await createRecurringRule(rent.db, rent.userId, rule({ startMonth: "2026-02", dayOfMonth: 31 }), rolled);
    expect(await datesOf(rent.db, rent.userId, rolled)).toEqual(["2026-02-28"]);

    const notYet = await setup();
    const march30 = new Date("2026-03-30T10:00:00Z");
    expect(todayInBangkok(march30)).toBe("2026-03-30");
    await createRecurringRule(notYet.db, notYet.userId, rule({ startMonth: "2026-03", dayOfMonth: 31 }), march30);
    expect(await txCount(notYet.db, notYet.userId)).toBe(0);
    const march31 = new Date("2026-03-31T10:00:00Z");
    await generateDueForUser(notYet.db, notYet.userId, march31);
    expect(await datesOf(notYet.db, notYet.userId, march31)).toEqual(["2026-03-31"]);
  });

  it("แก้หรือหยุดกฎไม่ลบรายการเดิม และเดือนถัดไปใช้ค่าใหม่", async () => {
    const { db, userId } = await setup();
    const june = new Date("2026-06-20T04:00:00Z");
    const created = await createRecurringRule(db, userId, rule({ startMonth: "2026-06", dayOfMonth: 1, amountSatang: 450000 }), june);
    const before = await listTransactions(db, userId, {}, june);
    expect(before).toHaveLength(1);
    expect(before[0].occurredOn).toBe("2026-06-01");

    await updateRecurringRule(db, userId, created.id, { amountSatang: 500000, dayOfMonth: 15, note: "ค่าเช่าใหม่" }, june);
    const edited = await listTransactions(db, userId, {}, june);
    expect(edited).toHaveLength(1);
    expect(edited[0]).toMatchObject({ id: before[0].id, amountSatang: 450000, occurredOn: "2026-06-01", note: "ค่าเช่า" });

    const july = new Date("2026-07-20T04:00:00Z");
    await generateDueForUser(db, userId, july);
    const julyRow = (await listTransactions(db, userId, { limit: 10 }, july)).find((t) => t.occurredOn.startsWith("2026-07"));
    expect(julyRow).toMatchObject({ amountSatang: 500000, occurredOn: "2026-07-15", note: "ค่าเช่าใหม่", recurringId: created.id });
    expect((await listTransactions(db, userId, { limit: 10 }, july)).find((t) => t.id === before[0].id)?.amountSatang).toBe(450000);

    await updateRecurringRule(db, userId, created.id, { active: false }, july);
    const september = new Date("2026-09-20T04:00:00Z");
    expect((await generateDueForUser(db, userId, september)).created).toBe(0);
    expect(await txCount(db, userId)).toBe(2);

    await updateRecurringRule(db, userId, created.id, { active: true }, september);
    expect(await txCount(db, userId)).toBe(4);
    expect((await listTransactions(db, userId, { limit: 10 }, september)).find((t) => t.id === before[0].id)?.deletedAt).toBeNull();
  });

  it("ลบกฎแล้วรายการที่สร้างแล้วยังอยู่ แค่ตัดลิงก์", async () => {
    const { db, userId } = await setup();
    const june = new Date("2026-06-20T04:00:00Z");
    const created = await createRecurringRule(db, userId, rule({ startMonth: "2026-06", dayOfMonth: 1 }), june);
    await deleteRecurringRule(db, userId, created.id);
    const left = await listTransactions(db, userId, {}, june);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ note: "ค่าเช่า", amountSatang: 450000, recurringId: null, deletedAt: null });
    expect(await listRecurringRules(db, userId)).toHaveLength(0);
  });

  it("ไม่สร้างเดือนในอนาคต และไม่เกินเดือนสิ้นสุด", async () => {
    const { db, userId } = await setup();
    const now = new Date("2026-06-20T04:00:00Z");
    const future = await createRecurringRule(db, userId, rule({ startMonth: "2099-01", note: "อนาคต" }), now);
    expect(future.lastGeneratedMonth).toBeNull();
    expect(await txCount(db, userId)).toBe(0);

    await createRecurringRule(db, userId, rule({ startMonth: "2026-01", endMonth: "2026-02", note: "สั้น" }), now);
    expect(await datesOf(db, userId, now)).toEqual(["2026-01-01", "2026-02-01"]);
  });

  it("แยกข้อมูลตามผู้ใช้", async () => {
    const { db, userId } = await setup();
    const now = new Date("2026-06-20T04:00:00Z");
    const mine = await createRecurringRule(db, userId, rule({ startMonth: "2026-06", note: "ของฉัน" }), now);
    const otherId = "11111111-1111-4111-8111-111111111111";
    const otherRuleId = "22222222-2222-4222-8222-222222222222";
    const ts = "2026-06-01T00:00:00.000Z";
    await db
      .prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .bind(otherId, "other@example.com", "hash", ts)
      .run();
    await db
      .prepare(
        `INSERT INTO recurring_rules (
           id, user_id, kind, amount_satang, category_id, note, day_of_month, start_month, end_month, active, created_at, updated_at
         ) VALUES (?, ?, 'expense', 100, NULL, 'ของคนอื่น', 1, '2026-06', NULL, 1, ?, ?)`,
      )
      .bind(otherRuleId, otherId, ts, ts)
      .run();

    expect((await generateDueForUser(db, userId, now)).created).toBe(0);
    expect(await txCount(db, otherId)).toBe(0);
    expect((await listRecurringRules(db, userId, now)).map((r) => r.note)).toEqual(["ของฉัน"]);

    const all = await generateAllDueRecurring(db, now);
    expect(all.created).toBe(1);
    const others = await listTransactions(db, otherId, {}, now);
    expect(others).toHaveLength(1);
    expect(others[0]).toMatchObject({ note: "ของคนอื่น", recurringId: otherRuleId, source: "web" });
    expect((await listTransactions(db, userId, {}, now)).every((t) => t.recurringId === mine.id)).toBe(true);

    await expect(updateRecurringRule(db, userId, otherRuleId, { note: "แฮก" })).rejects.toMatchObject({ code: "not_found" });
    await expect(deleteRecurringRule(db, userId, otherRuleId)).rejects.toMatchObject({ code: "not_found" });
    expect((await listRecurringRules(db, otherId, now))[0].note).toBe("ของคนอื่น");
  });

  it("ปฏิเสธหมวดคนละประเภท วันผิด และเดือนสิ้นสุดก่อนเดือนเริ่ม", async () => {
    const { db, userId } = await setup();
    await expect(createRecurringRule(db, userId, rule({ startMonth: "2026-06", kind: "income", category: "อาหาร" }))).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(createRecurringRule(db, userId, rule({ startMonth: "2026-06", dayOfMonth: 32 }))).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(createRecurringRule(db, userId, rule({ startMonth: "2026-06", endMonth: "2026-05" }))).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("source ยังรับได้แค่ web กับ claude", async () => {
    const { db, userId } = await setup();
    await expect(
      db
        .prepare(
          `INSERT INTO transactions (id, user_id, kind, amount_satang, note, occurred_on, source, created_at, updated_at)
           VALUES ('bad-source', ?, 'expense', 100, '', '2026-01-01', 'recurring', 't', 't')`,
        )
        .bind(userId)
        .run(),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("API รายการประจำ", () => {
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

  it("ต้องล็อกอิน สร้าง หยุด และลบได้ และเปิดรายการซ้ำไม่เพิ่มรายการ", async () => {
    const { db, userId } = await setup();
    const anon = await call(db, "/api/recurring", null);
    expect(anon.status).toBe(401);

    const session = await createSession(db, userId);
    const bad = await call(db, "/api/recurring", session.token, "POST", {
      kind: "expense",
      amount: 100,
      note: "ค่าเช่า",
      dayOfMonth: 32,
      startMonth: "2026-06",
    });
    expect(bad.status).toBe(400);

    const createdRes = await call(db, "/api/recurring", session.token, "POST", {
      kind: "income",
      amount: 28000,
      note: "เงินเดือน",
      category: "เงินเดือน",
      dayOfMonth: 25,
      startMonth: "2099-01",
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as { id: string; amountSatang: number; active: boolean };
    expect(created).toMatchObject({ amountSatang: 2_800_000, active: true, lastGeneratedMonth: null });

    const paused = await call(db, `/api/recurring/${created.id}`, session.token, "PATCH", { active: false });
    expect(paused.status).toBe(200);
    expect(((await paused.json()) as { active: boolean }).active).toBe(false);

    const removed = await call(db, `/api/recurring/${created.id}`, session.token, "DELETE");
    expect(removed.status).toBe(200);
    const list = await call(db, "/api/recurring", session.token);
    expect(await list.json()).toEqual([]);

    const month = todayInBangkok().slice(0, 7);
    const ruleId = "33333333-3333-4333-8333-333333333333";
    const ts = "2026-01-01T00:00:00.000Z";
    await db
      .prepare(
        `INSERT INTO recurring_rules (
           id, user_id, kind, amount_satang, category_id, note, day_of_month, start_month, end_month, active, created_at, updated_at
         ) VALUES (?, ?, 'expense', 10000, NULL, 'ค่าเน็ต', 1, ?, NULL, 1, ?, ?)`,
      )
      .bind(ruleId, userId, month, ts, ts)
      .run();

    const first = await call(db, "/api/transactions", session.token);
    expect(first.status).toBe(200);
    const txs = (await first.json()) as Array<{ id: string; recurringId: string | null; source: string; note: string }>;
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ id: `rec_${ruleId}_${month}`, recurringId: ruleId, source: "web", note: "ค่าเน็ต" });
    const second = await call(db, "/api/transactions", session.token);
    expect(second.status).toBe(200);
    expect(await txCount(db, userId)).toBe(1);
  });
});

describe("MCP รายการประจำ", () => {
  it("สร้างเซิร์ฟเวอร์พร้อมเครื่องมือรายการประจำได้", async () => {
    const { db, userId } = await setup();
    const server = buildMcpServer(db, userId);
    expect(server).toBeTruthy();
  });
});
