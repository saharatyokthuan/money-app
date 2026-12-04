// เดือนและวันที่ของรายการประจำ คิดบนปฏิทิน ไม่ใช่โซนเวลา
// วันที่จะเกิดรายการอิงปฏิทินเกรกอเรียน แล้วผู้เรียกส่ง "วันนี้" ที่คิดตาม Asia/Bangkok เข้ามา

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** สร้างได้ไม่เกินเท่านี้ต่อกฎต่อการรันหนึ่งครั้ง ที่เหลือไปต่อรอบหน้า */
export const MAX_MONTHS_PER_RUN = 36;

export function isYearMonth(value: string): boolean {
  return MONTH_RE.test(value);
}

/** จำนวนวันของเดือน (month เริ่มที่ 1) รองรับปีอธิกสุรทิน */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** วันที่เกิดรายการ: วันที่ 29–31 จะเลื่อนมาวันสุดท้ายของเดือนที่สั้นกว่า */
export function occurredOn(year: number, month: number, dayOfMonth: number): string {
  const day = Math.min(dayOfMonth, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** เดือนตั้งแต่ from ถึง to รวมปลายทั้งสองด้าน ถ้าย้อนกลับคืนอาร์เรย์ว่าง */
export function listMonths(from: string, to: string): string[] {
  if (from > to) return [];
  const out: string[] = [];
  let cur = from;
  while (cur <= to && out.length < 600) {
    out.push(cur);
    cur = addMonths(cur, 1);
  }
  return out;
}

export interface DueInput {
  startMonth: string;
  endMonth: string | null;
  dayOfMonth: number;
  today: string; // YYYY-MM-DD ตามเวลาไทย
}

/**
 * เดือนที่ถึงกำหนดสร้างแล้ว
 * เดือนที่ผ่านมาสร้างทั้งเดือน เดือนปัจจุบันสร้างเมื่อวันนี้เลยวันที่กำหนด (หลังclamp) แล้ว
 * เดือนในอนาคตและเดือนหลัง endMonth ไม่สร้าง
 */
export function dueMonths(input: DueInput): string[] {
  const currentMonth = input.today.slice(0, 7);
  const todayDay = Number(input.today.slice(8, 10));
  const end = input.endMonth && input.endMonth < currentMonth ? input.endMonth : currentMonth;
  if (input.startMonth > end) return [];
  return listMonths(input.startMonth, end).filter((month) => {
    if (month < currentMonth) return true;
    const [y, m] = month.split("-").map(Number);
    const scheduledDay = Number(occurredOn(y, m, input.dayOfMonth).slice(8, 10));
    return todayDay >= scheduledDay;
  });
}

/** id คงที่ต่อกฎต่อเดือน ใช้กับ INSERT OR IGNORE */
export function recurringTransactionId(ruleId: string, month: string): string {
  return `rec_${ruleId}_${month}`;
}
