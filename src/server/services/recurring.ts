// กฎรายรับรายจ่ายประจำ สร้างธุรกรรมเดือนละครั้ง
// หน้าเว็บ (API), MCP และ cron เรียกฟังก์ชันชุดนี้ชุดเดียวกัน
// เงินเป็นสตางค์ เดือนเป็น YYYY-MM วันที่เกิดรายการเป็นเวลาไทย

import { type Kind } from "../categories";
import { type Db, newId, nowIso } from "../db";
import { satangToBaht } from "../money";
import {
  MAX_MONTHS_PER_RUN,
  dueMonths,
  isYearMonth,
  occurredOn,
  recurringTransactionId,
} from "../recurring-date";
import { todayInBangkok } from "../thai-date";
import { type Category, listCategories, ServiceError } from "./transactions";

export { MAX_MONTHS_PER_RUN };

export interface RecurringRule {
  id: string;
  kind: Kind;
  amountSatang: number;
  amount: number;
  categoryId: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  note: string;
  dayOfMonth: number;
  startMonth: string;
  endMonth: string | null;
  active: boolean;
  lastGeneratedMonth: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecurringInput {
  kind: Kind;
  amountSatang: number;
  category?: string | null;
  note?: string;
  dayOfMonth: number;
  startMonth: string;
  endMonth?: string | null;
}

export interface RecurringPatch {
  kind?: Kind;
  amountSatang?: number;
  /** null หรือค่าว่าง = ไม่ระบุหมวด */
  category?: string | null;
  note?: string;
  dayOfMonth?: number;
  startMonth?: string;
  /** null = ไม่มีวันสิ้นสุด */
  endMonth?: string | null;
  active?: boolean;
}

export interface GenerateResult {
  created: number;
}

interface RuleRow {
  id: string;
  user_id: string;
  kind: Kind;
  amount_satang: number;
  category_id: string | null;
  category_name: string | null;
  category_icon: string | null;
  note: string;
  day_of_month: number;
  start_month: string;
  end_month: string | null;
  active: number;
  last_generated_month: string | null;
  created_at: string;
  updated_at: string;
}

const SELECT_RULE = `SELECT r.id, r.user_id, r.kind, r.amount_satang, r.category_id,
  c.name AS category_name, c.icon AS category_icon, r.note, r.day_of_month, r.start_month,
  r.end_month, r.active, r.last_generated_month, r.created_at, r.updated_at
  FROM recurring_rules r
  LEFT JOIN categories c ON c.id = r.category_id`;

function toRule(r: RuleRow): RecurringRule {
  return {
    id: r.id,
    kind: r.kind,
    amountSatang: r.amount_satang,
    amount: satangToBaht(r.amount_satang),
    categoryId: r.category_id,
    categoryName: r.category_name,
    categoryIcon: r.category_icon,
    note: r.note,
    dayOfMonth: r.day_of_month,
    startMonth: r.start_month,
    endMonth: r.end_month,
    active: Number(r.active) === 1,
    lastGeneratedMonth: r.last_generated_month,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function assertKind(kind: string): asserts kind is Kind {
  if (kind !== "income" && kind !== "expense") {
    throw new ServiceError("invalid_input", "ประเภทต้องเป็นรายรับหรือรายจ่าย");
  }
}

function assertAmount(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ServiceError("invalid_input", "จำนวนเงินต้องมากกว่า 0");
  }
}

function assertDay(day: number): void {
  if (!Number.isInteger(day) || day < 1 || day > 31) {
    throw new ServiceError("invalid_input", "วันที่ของเดือนต้องอยู่ระหว่าง 1 ถึง 31");
  }
}

function assertMonth(value: string, label: string): void {
  if (!isYearMonth(value)) throw new ServiceError("invalid_input", `${label}ไม่ถูกต้อง: ${value} (ต้องเป็น YYYY-MM)`);
}

async function resolveCategory(db: Db, userId: string, kind: Kind, category: string | null | undefined): Promise<string | null> {
  if (category == null || category.trim() === "") return null;
  const trimmed = category.trim();
  const key = trimmed.toLowerCase();
  const found = (await listCategories(db, userId)).find(
    (c: Category) => c.kind === kind && (c.id === trimmed || c.name.toLowerCase() === key),
  );
  if (!found) {
    const label = kind === "income" ? "รายรับ" : "รายจ่าย";
    throw new ServiceError("invalid_input", `ไม่พบหมวด${label} "${trimmed}"`);
  }
  return found.id;
}

async function getRow(db: Db, userId: string, id: string): Promise<RuleRow> {
  const row = await db.prepare(`${SELECT_RULE} WHERE r.id = ? AND r.user_id = ?`).bind(id, userId).first<RuleRow>();
  if (!row) throw new ServiceError("not_found", "ไม่พบรายการประจำนี้");
  return row;
}

function monthOfGeneratedId(ruleId: string, id: string): string | null {
  const prefix = recurringTransactionId(ruleId, "");
  if (!id.startsWith(prefix)) return null;
  const month = id.slice(prefix.length);
  return isYearMonth(month) ? month : null;
}

async function linkedMonths(db: Db, userId: string, ruleId: string): Promise<Set<string>> {
  const { results } = await db
    .prepare("SELECT id FROM transactions WHERE user_id = ? AND recurring_id = ?")
    .bind(userId, ruleId)
    .all<{ id: string }>();
  const months = new Set<string>();
  for (const row of results) {
    const month = monthOfGeneratedId(ruleId, row.id);
    if (month) months.add(month);
  }
  return months;
}

/** สร้างธุรกรรมที่ถึงกำหนดของกฎนี้ ไม่เกิน 36 เดือน รันซ้ำไม่สร้างแถวซ้ำ และไม่ลบของเดิม */
async function generateOne(db: Db, rule: RuleRow, today: string): Promise<number> {
  if (Number(rule.active) !== 1) return 0;
  const due = dueMonths({
    startMonth: rule.start_month,
    endMonth: rule.end_month,
    dayOfMonth: rule.day_of_month,
    today,
  });
  if (due.length === 0) return 0;

  const existing = await linkedMonths(db, rule.user_id, rule.id);
  const missing = due.filter((month) => !existing.has(month)).slice(0, MAX_MONTHS_PER_RUN);
  if (missing.length > 0) {
    const ts = nowIso();
    // source เป็น 'web' เพราะ CHECK รับแค่ web/claude — ตัวที่บอกว่าเป็นรายการประจำคือ recurring_id
    await db.batch(
      missing.map((month) => {
        const [year, monthNum] = month.split("-").map(Number);
        return db
          .prepare(
            `INSERT OR IGNORE INTO transactions
              (id, user_id, kind, amount_satang, category_id, note, occurred_on, source, created_at, updated_at, recurring_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'web', ?, ?, ?)`,
          )
          .bind(
            recurringTransactionId(rule.id, month),
            rule.user_id,
            rule.kind,
            rule.amount_satang,
            rule.category_id,
            rule.note,
            occurredOn(year, monthNum, rule.day_of_month),
            ts,
            ts,
            rule.id,
          );
      }),
    );
  }

  const covered = await linkedMonths(db, rule.user_id, rule.id);
  let watermark: string | null = null;
  for (const month of due) {
    if (!covered.has(month)) break;
    watermark = month;
  }
  if (watermark && watermark !== rule.last_generated_month) {
    await db
      .prepare("UPDATE recurring_rules SET last_generated_month = ? WHERE id = ? AND user_id = ?")
      .bind(watermark, rule.id, rule.user_id)
      .run();
  }

  let created = 0;
  for (const month of missing) if (covered.has(month)) created += 1;
  return created;
}

async function generateMany(db: Db, rules: RuleRow[], today: string): Promise<GenerateResult> {
  let created = 0;
  for (const rule of rules) created += await generateOne(db, rule, today);
  return { created };
}

export async function listRecurringRules(db: Db, userId: string, now: Date = new Date()): Promise<RecurringRule[]> {
  // เติมเดือนที่ขาดก่อนอ่าน เรียกซ้ำได้ ไม่สร้างรายการซ้ำ
  await generateDueForUser(db, userId, now);
  const { results } = await db
    .prepare(`${SELECT_RULE} WHERE r.user_id = ? ORDER BY r.active DESC, r.day_of_month, r.note, r.id`)
    .bind(userId)
    .all<RuleRow>();
  return results.map(toRule);
}

export async function createRecurringRule(db: Db, userId: string, input: RecurringInput, now: Date = new Date()): Promise<RecurringRule> {
  assertKind(input.kind);
  assertAmount(input.amountSatang);
  assertDay(input.dayOfMonth);
  assertMonth(input.startMonth, "เดือนเริ่ม");
  if (input.endMonth) assertMonth(input.endMonth, "เดือนสิ้นสุด");
  if (input.endMonth && input.endMonth < input.startMonth) {
    throw new ServiceError("invalid_input", "เดือนสิ้นสุดต้องไม่ก่อนเดือนเริ่ม");
  }
  const categoryId = await resolveCategory(db, userId, input.kind, input.category);
  const id = newId();
  const ts = nowIso();
  await db
    .prepare(
      `INSERT INTO recurring_rules (
         id, user_id, kind, amount_satang, category_id, note, day_of_month,
         start_month, end_month, active, last_generated_month, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`,
    )
    .bind(
      id,
      userId,
      input.kind,
      input.amountSatang,
      categoryId,
      (input.note ?? "").trim().slice(0, 200),
      input.dayOfMonth,
      input.startMonth,
      input.endMonth ?? null,
      ts,
      ts,
    )
    .run();
  const row = await getRow(db, userId, id);
  await generateOne(db, row, todayInBangkok(now));
  return toRule(await getRow(db, userId, id));
}

export async function updateRecurringRule(
  db: Db,
  userId: string,
  id: string,
  patch: RecurringPatch,
  now: Date = new Date(),
): Promise<RecurringRule> {
  const current = await getRow(db, userId, id);
  const nextKind = patch.kind ?? current.kind;
  assertKind(nextKind);
  const nextStart = patch.startMonth ?? current.start_month;
  const nextEnd = patch.endMonth === undefined ? current.end_month : patch.endMonth;
  if (patch.startMonth !== undefined) assertMonth(patch.startMonth, "เดือนเริ่ม");
  if (patch.endMonth) assertMonth(patch.endMonth, "เดือนสิ้นสุด");
  if (nextEnd && nextEnd < nextStart) throw new ServiceError("invalid_input", "เดือนสิ้นสุดต้องไม่ก่อนเดือนเริ่ม");
  if (patch.dayOfMonth !== undefined) assertDay(patch.dayOfMonth);
  if (patch.amountSatang !== undefined) assertAmount(patch.amountSatang);

  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.kind !== undefined) {
    sets.push("kind = ?");
    params.push(patch.kind);
  }
  if (patch.amountSatang !== undefined) {
    sets.push("amount_satang = ?");
    params.push(patch.amountSatang);
  }
  if (patch.note !== undefined) {
    sets.push("note = ?");
    params.push(patch.note.trim().slice(0, 200));
  }
  if (patch.dayOfMonth !== undefined) {
    sets.push("day_of_month = ?");
    params.push(patch.dayOfMonth);
  }
  if (patch.startMonth !== undefined) {
    sets.push("start_month = ?");
    params.push(patch.startMonth);
  }
  if (patch.endMonth !== undefined) {
    sets.push("end_month = ?");
    params.push(patch.endMonth);
  }
  if (patch.active !== undefined) {
    sets.push("active = ?");
    params.push(patch.active ? 1 : 0);
  }
  if (patch.category !== undefined || (patch.kind !== undefined && patch.kind !== current.kind)) {
    const ref = patch.category === undefined ? current.category_id : patch.category;
    sets.push("category_id = ?");
    params.push(await resolveCategory(db, userId, nextKind, ref));
  }
  if (sets.length > 0) {
    sets.push("updated_at = ?");
    params.push(nowIso());
    await db
      .prepare(`UPDATE recurring_rules SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`)
      .bind(...params, id, userId)
      .run();
  }

  const row = await getRow(db, userId, id);
  if (Number(row.active) === 1) await generateOne(db, row, todayInBangkok(now));
  return toRule(await getRow(db, userId, id));
}

/** ลบกฎ แต่คงธุรกรรมที่สร้างไปแล้ว (ตัดลิงก์อย่างเดียว) */
export async function deleteRecurringRule(db: Db, userId: string, id: string): Promise<void> {
  await getRow(db, userId, id);
  const ts = nowIso();
  await db.batch([
    db
      .prepare("UPDATE transactions SET recurring_id = NULL, updated_at = ? WHERE recurring_id = ? AND user_id = ?")
      .bind(ts, id, userId),
    db.prepare("DELETE FROM recurring_rules WHERE id = ? AND user_id = ?").bind(id, userId),
  ]);
}

/** เติมเดือนที่ขาดของผู้ใช้คนนี้ เรียกซ้ำได้ */
export async function generateDueForUser(db: Db, userId: string, now: Date = new Date()): Promise<GenerateResult> {
  const { results } = await db
    .prepare(`${SELECT_RULE} WHERE r.user_id = ? AND r.active = 1`)
    .bind(userId)
    .all<RuleRow>();
  return generateMany(db, results, todayInBangkok(now));
}

/** cron รายวัน: ทุกผู้ใช้ที่กฎยังเปิดอยู่ */
export async function generateAllDueRecurring(db: Db, now: Date = new Date()): Promise<GenerateResult> {
  const { results } = await db.prepare(`${SELECT_RULE} WHERE r.active = 1`).all<RuleRow>();
  return generateMany(db, results, todayInBangkok(now));
}
