-- รายการประจำ (เช่น เงินเดือน ค่าเช่า) สร้างธุรกรรมให้อัตโนมัติเดือนละครั้ง
-- id ของธุรกรรมที่สร้างเป็น rec_{ruleId}_{YYYY-MM} จึงรันซ้ำได้โดยไม่เกิดแถวซ้ำ
--
-- ไม่ขยาย CHECK ของ transactions.source (ยังเป็นได้แค่ 'web' กับ 'claude')
-- การขยายค่าต้องสร้างตาราง transactions ใหม่ทั้งก้อน ซึ่งเสี่ยงกับข้อมูลจริง
-- รายการที่ระบบสร้างจึงใช้ source = 'web' และผูกกับกฎผ่าน recurring_id
-- หน้าเว็บและไฟล์ส่งออกใช้ recurring_id เป็นเครื่องหมาย "ประจำ"
-- แก้หรือหยุดกฎไม่ลบธุรกรรมที่สร้างแล้ว ลบกฎจะปล่อย recurring_id เป็น NULL

CREATE TABLE recurring_rules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  amount_satang INTEGER NOT NULL CHECK (amount_satang > 0),
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  day_of_month INTEGER NOT NULL CHECK (day_of_month BETWEEN 1 AND 31),
  start_month TEXT NOT NULL CHECK (length(start_month) = 7), -- YYYY-MM รวมเดือนนี้
  end_month TEXT CHECK (end_month IS NULL OR length(end_month) = 7), -- YYYY-MM รวมเดือนนี้, NULL = ไม่มีกำหนด
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  last_generated_month TEXT, -- YYYY-MM ล่าสุดที่สร้างครบติดต่อกันแล้ว
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (end_month IS NULL OR end_month >= start_month)
);

CREATE INDEX recurring_rules_user_active ON recurring_rules(user_id, active);

ALTER TABLE transactions ADD COLUMN recurring_id TEXT REFERENCES recurring_rules(id) ON DELETE SET NULL;

CREATE INDEX transactions_recurring ON transactions(recurring_id);
