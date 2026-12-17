-- เอาคำค้น claude ออกจากหมวดรายจ่าย AI/ซอฟต์แวร์
-- รันได้ทั้งก่อนและหลัง 0004: ถ้ายังไม่มีหมวดนี้จะไม่แก้แถวใด
-- รันซ้ำได้ และตัดคำค้นที่ซ้ำติดกันได้มากกว่าหนึ่งครั้ง

UPDATE categories
SET keywords = trim(replace(',' || keywords || ',', ',claude,', ','), ',')
WHERE name = 'AI/ซอฟต์แวร์'
  AND kind = 'expense'
  AND instr(',' || keywords || ',', ',claude,') > 0;

UPDATE categories
SET keywords = trim(replace(',' || keywords || ',', ',claude,', ','), ',')
WHERE name = 'AI/ซอฟต์แวร์'
  AND kind = 'expense'
  AND instr(',' || keywords || ',', ',claude,') > 0;
