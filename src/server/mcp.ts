// MCP server (Streamable HTTP แบบ stateless) — เรียก service layer ชุดเดียวกับหน้าเว็บ

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { Db } from "./db";
import { bahtToSatang } from "./money";
import { type Period, rangeForPeriod, todayInBangkok } from "./thai-date";
import {
  ServiceError,
  addTransactions,
  deleteTransaction,
  getSummary,
  listCategories,
  listTransactions,
  restoreTransaction,
  updateTransaction,
} from "./services/transactions";
import { getBudgetStatus, removeBudget, setBudget } from "./services/budgets";
import { createCategory, deleteCategory, updateCategory } from "./services/categories";
import {
  createRecurringRule,
  deleteRecurringRule,
  listRecurringRules,
  updateRecurringRule,
} from "./services/recurring";

const PERIODS = ["today", "this_week", "this_month", "last_month", "this_year", "last_7_days", "last_30_days"] as const;
const kindSchema = z.enum(["income", "expense"]);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "ใช้รูปแบบ YYYY-MM-DD");
const amountSchema = z.number().positive().describe("จำนวนเงินเป็นบาท เช่น 60 หรือ 65.50");
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "ใช้รูปแบบ YYYY-MM");

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function toSatang(amount: number): number {
  const satang = bahtToSatang(amount);
  if (satang === null) throw new ServiceError("invalid_input", `จำนวนเงินไม่ถูกต้อง: ${amount} (ทศนิยมได้ไม่เกิน 2 ตำแหน่ง)`);
  return satang;
}

async function run(fn: () => Promise<unknown>) {
  try {
    return ok(await fn());
  } catch (err) {
    if (err instanceof ServiceError) return { isError: true, content: [{ type: "text" as const, text: err.message }] };
    throw err;
  }
}

export function buildMcpServer(db: Db, userId: string): McpServer {
  const today = todayInBangkok();
  const server = new McpServer(
    { name: "money", version: "1.0.0" },
    {
      instructions:
        `แอปจดรายรับรายจ่ายส่วนตัว (สกุลเงินบาท) วันนี้ตามเวลาไทยคือ ${today}. ` +
        `เมื่อผู้ใช้พิมพ์รายการ เช่น "ข้าวมันไก่ 60 กาแฟ 55" ให้แยกเป็นหลายรายการแล้วเรียก add_transactions ครั้งเดียว. ` +
        `"เมื่อวาน" ให้คำนวณวันที่จากวันนี้. ถ้าไม่ระบุหมวด ระบบจะเดาให้. ` +
        `ถ้าจะแก้หรือลบรายการ ให้เรียก list_transactions หา id ก่อน. ` +
        `รายการที่เกิดทุกเดือน เช่น เงินเดือนหรือค่าเช่า ให้ใช้ create_recurring_rule ไม่ต้องจดซ้ำเอง. ` +
        `ถ้าผู้ใช้ต้องการหมวดใหม่ ให้เรียก add_category แล้วใช้ชื่อนั้นตอนจดรายการ.`,
    },
  );

  server.registerTool(
    "add_transactions",
    {
      title: "จดรายการ",
      description: "บันทึกรายรับ/รายจ่ายหนึ่งหรือหลายรายการในครั้งเดียว รายการจะมีป้าย 'จาก Claude' บนหน้าเว็บ",
      inputSchema: {
        items: z
          .array(
            z.object({
              note: z.string().describe("ชื่อรายการ เช่น ข้าวมันไก่"),
              amount: amountSchema,
              kind: kindSchema.optional().describe("income = รายรับ, expense = รายจ่าย ถ้าไม่ระบุระบบเดาจากชื่อ"),
              category: z.string().optional().describe("ชื่อหมวดจาก list_categories ถ้าไม่ระบุระบบเดาให้"),
              date: dateSchema.optional().describe("วันที่ YYYY-MM-DD ตามเวลาไทย ถ้าไม่ระบุใช้วันนี้"),
            }),
          )
          .min(1)
          .max(50),
      },
    },
    ({ items }) =>
      run(() =>
        addTransactions(
          db,
          userId,
          items.map((i) => ({ note: i.note, amountSatang: toSatang(i.amount), kind: i.kind, category: i.category, occurredOn: i.date })),
          "claude",
        ),
      ),
  );

  server.registerTool(
    "list_transactions",
    {
      title: "ดูรายการ",
      description: "ค้นรายการตามช่วงเวลา หมวด ประเภท หรือคำค้น เรียงจากล่าสุด",
      inputSchema: {
        period: z.enum(PERIODS).optional().describe("ช่วงเวลาสำเร็จรูป ใช้แทน from/to"),
        from: dateSchema.optional(),
        to: dateSchema.optional(),
        category: z.string().optional(),
        kind: kindSchema.optional(),
        query: z.string().optional().describe("คำที่อยู่ในชื่อรายการ"),
        deleted: z.boolean().optional().describe("true = ดูรายการที่ลบแล้ว (ไว้กู้คืน)"),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      run(() => {
        const range = args.period ? rangeForPeriod(args.period as Period) : { from: args.from, to: args.to };
        return listTransactions(db, userId, { ...range, category: args.category, kind: args.kind, query: args.query, deleted: args.deleted, limit: args.limit });
      }),
  );

  server.registerTool(
    "update_transaction",
    {
      title: "แก้รายการ",
      description: "แก้ยอด ชื่อ หมวด ประเภท หรือวันที่ของรายการ (หา id จาก list_transactions)",
      inputSchema: {
        id: z.string(),
        note: z.string().optional(),
        amount: amountSchema.optional(),
        kind: kindSchema.optional(),
        category: z.string().optional(),
        date: dateSchema.optional(),
      },
    },
    (args) =>
      run(() =>
        updateTransaction(db, userId, args.id, {
          note: args.note,
          amountSatang: args.amount === undefined ? undefined : toSatang(args.amount),
          kind: args.kind,
          category: args.category,
          occurredOn: args.date,
        }),
      ),
  );

  server.registerTool(
    "delete_transaction",
    {
      title: "ลบรายการ",
      description: "ลบรายการ (กู้คืนได้ด้วย restore_transaction)",
      inputSchema: { id: z.string() },
      annotations: { destructiveHint: true },
    },
    ({ id }) => run(() => deleteTransaction(db, userId, id)),
  );

  server.registerTool(
    "restore_transaction",
    { title: "กู้คืนรายการ", description: "กู้คืนรายการที่ลบไปแล้ว", inputSchema: { id: z.string() } },
    ({ id }) => run(() => restoreTransaction(db, userId, id)),
  );

  server.registerTool(
    "get_summary",
    {
      title: "สรุปรายรับรายจ่าย",
      description: "ยอดรวมรายรับ รายจ่าย คงเหลือ แยกตามหมวด พร้อมเทียบกับช่วงก่อนหน้าที่ยาวเท่ากัน",
      inputSchema: {
        period: z.enum(PERIODS).optional().describe("ค่าเริ่มต้น this_month"),
        from: dateSchema.optional(),
        to: dateSchema.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      run(() => {
        const range =
          args.from && args.to ? { from: args.from, to: args.to } : rangeForPeriod((args.period ?? "this_month") as Period);
        return getSummary(db, userId, range);
      }),
  );

  server.registerTool(
    "list_categories",
    { title: "ดูหมวด", description: "รายชื่อหมวดรายรับและรายจ่าย", inputSchema: {}, annotations: { readOnlyHint: true } },
    () => run(async () => (await listCategories(db, userId)).map(({ id, name, kind, keywords }) => ({ id, name, kind, keywords }))),
  );

  server.registerTool(
    "add_category",
    {
      title: "เพิ่มหมวด",
      description: "สร้างหมวดรายรับหรือรายจ่ายใหม่ คำค้นใช้เดาหมวดอัตโนมัติ (คั่นด้วยจุลภาค) ชื่อซ้ำจะถูกปฏิเสธ",
      inputSchema: {
        name: z.string().describe("ชื่อหมวด"),
        kind: kindSchema.describe("income = รายรับ, expense = รายจ่าย"),
        keywords: z.string().optional().describe("คำค้นคั่นด้วยจุลภาค เช่น ทราย,อาหารแมว"),
      },
    },
    ({ name, kind, keywords }) => run(() => createCategory(db, userId, { name, kind, keywords })),
  );

  server.registerTool(
    "update_category",
    {
      title: "แก้หมวด",
      description: "แก้ชื่อหรือคำค้นของหมวด (หา id จาก list_categories) เปลี่ยนชื่อหมวดสำรองไม่ได้",
      inputSchema: {
        id: z.string().describe("id จาก list_categories"),
        name: z.string().optional().describe("ชื่อใหม่"),
        keywords: z.string().optional().describe("คำค้นใหม่ทั้งชุด คั่นด้วยจุลภาค ใส่ค่าว่างเพื่อล้างคำค้น"),
      },
    },
    ({ id, name, keywords }) => run(() => updateCategory(db, userId, id, { name, keywords })),
  );

  server.registerTool(
    "delete_category",
    {
      title: "ลบหมวด",
      description:
        "ลบหมวดที่สร้างเอง หรือหมวดเริ่มต้นที่ยังไม่มีรายการ งบ และรายการประจำ รายการจะย้ายไปหมวดอื่นๆ หรือรายรับอื่นๆ ลบหมวดสำรองไม่ได้",
      inputSchema: { id: z.string().describe("id จาก list_categories") },
      annotations: { destructiveHint: true },
    },
    ({ id }) => run(() => deleteCategory(db, userId, id)),
  );

  server.registerTool(
    "set_budget",
    {
      title: "ตั้งงบประมาณ",
      description: "ตั้งหรือแก้งบต่อเดือนของหมวดรายจ่าย (ตั้งซ้ำหมวดเดิมจะแก้ค่าเดิม)",
      inputSchema: {
        category: z.string().describe("ชื่อหมวดรายจ่ายจาก list_categories"),
        amount: amountSchema.describe("งบต่อเดือนเป็นบาท"),
      },
    },
    ({ category, amount }) => run(() => setBudget(db, userId, { category, amountSatang: toSatang(amount) })),
  );

  server.registerTool(
    "remove_budget",
    {
      title: "ลบงบประมาณ",
      description: "ลบงบของหมวดรายจ่าย",
      inputSchema: { category: z.string().describe("ชื่อหมวดรายจ่าย") },
      annotations: { destructiveHint: true },
    },
    ({ category }) => run(() => removeBudget(db, userId, category)),
  );

  server.registerTool(
    "get_budget_status",
    {
      title: "ดูสถานะงบประมาณ",
      description: "งบแต่ละหมวดกับยอดใช้จริงของเดือนนั้น คงเหลือ กี่ % และสถานะ (green <80% / yellow 80–100% / red >100%)",
      inputSchema: { month: monthSchema.optional().describe("เดือน YYYY-MM ถ้าไม่ระบุใช้เดือนนี้") },
      annotations: { readOnlyHint: true },
    },
    ({ month }) => run(() => getBudgetStatus(db, userId, month ?? today.slice(0, 7))),
  );

  server.registerTool(
    "list_recurring_rules",
    {
      title: "ดูรายการประจำ",
      description: "ดูกฎรายรับรายจ่ายที่บันทึกอัตโนมัติทุกเดือน เช่น เงินเดือนหรือค่าเช่า พร้อมวันที่และช่วงเดือน",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => run(() => listRecurringRules(db, userId)),
  );

  server.registerTool(
    "create_recurring_rule",
    {
      title: "สร้างรายการประจำ",
      description:
        "สร้างกฎที่บันทึกรายการให้อัตโนมัติทุกเดือน ถ้าเดือนเริ่มอยู่ในอดีตจะเติมย้อนหลังทันที ไม่เกิน 36 เดือนต่อครั้ง " +
        "วันที่ 29–31 จะเลื่อนเป็นวันสุดท้ายของเดือนที่สั้นกว่า เช่น 31 ในกุมภาพันธ์เป็น 28 หรือ 29",
      inputSchema: {
        note: z.string().describe("ชื่อรายการ เช่น เงินเดือน หรือ ค่าเช่า"),
        amount: amountSchema.describe("จำนวนเงินต่อเดือนเป็นบาท"),
        kind: kindSchema.describe("income = รายรับ, expense = รายจ่าย"),
        category: z.string().optional().describe("ชื่อหมวดจาก list_categories ต้องตรงกับประเภทรายรับหรือรายจ่าย"),
        day_of_month: z.number().int().min(1).max(31).describe("วันที่ของทุกเดือน 1–31"),
        start_month: monthSchema.describe("เดือนแรกที่ให้เริ่มสร้าง YYYY-MM"),
        end_month: monthSchema.optional().describe("เดือนสุดท้าย YYYY-MM ถ้าไม่ระบุจะสร้างต่อไปเรื่อยๆ"),
      },
    },
    (args) =>
      run(() =>
        createRecurringRule(db, userId, {
          note: args.note,
          amountSatang: toSatang(args.amount),
          kind: args.kind,
          category: args.category,
          dayOfMonth: args.day_of_month,
          startMonth: args.start_month,
          endMonth: args.end_month,
        }),
      ),
  );

  server.registerTool(
    "update_recurring_rule",
    {
      title: "แก้รายการประจำ",
      description: "แก้ยอด ชื่อ หมวด วันที่ หรือช่วงเดือน หรือหยุดชั่วคราวด้วย active=false รายการที่สร้างไปแล้วจะไม่ถูกลบหรือถูกเขียนทับ",
      inputSchema: {
        id: z.string().describe("id จาก list_recurring_rules"),
        note: z.string().optional(),
        amount: amountSchema.optional(),
        kind: kindSchema.optional(),
        category: z.string().nullable().optional().describe("ชื่อหมวด หรือ null ถ้าไม่ระบุหมวด"),
        day_of_month: z.number().int().min(1).max(31).optional(),
        start_month: monthSchema.optional(),
        end_month: monthSchema.nullable().optional().describe("เดือนสุดท้าย หรือ null ถ้าไม่มีกำหนด"),
        active: z.boolean().optional().describe("false = หยุดสร้างรายการใหม่ชั่วคราว"),
      },
    },
    (args) =>
      run(() =>
        updateRecurringRule(db, userId, args.id, {
          note: args.note,
          amountSatang: args.amount === undefined ? undefined : toSatang(args.amount),
          kind: args.kind,
          category: args.category,
          dayOfMonth: args.day_of_month,
          startMonth: args.start_month,
          endMonth: args.end_month,
          active: args.active,
        }),
      ),
  );

  server.registerTool(
    "delete_recurring_rule",
    {
      title: "ลบรายการประจำ",
      description: "ลบกฎรายการประจำ รายการที่สร้างไปแล้วจะยังอยู่ในสมุดบัญชี",
      inputSchema: { id: z.string().describe("id จาก list_recurring_rules") },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      run(async () => {
        await deleteRecurringRule(db, userId, id);
        return { ok: true };
      }),
  );

  return server;
}

/** จัดการคำขอ /mcp หนึ่งครั้ง (stateless: สร้าง server ใหม่ทุกคำขอ) */
export async function handleMcpRequest(request: Request, db: Db, userId: string): Promise<Response> {
  const server = buildMcpServer(db, userId);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
