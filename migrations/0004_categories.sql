-- หมวดรายจ่ายเพิ่มสำหรับผู้ใช้ที่มีอยู่แล้ว และคำค้นบิลที่ยังไม่ครอบคลุมค่าบ้าน/ค่าเน็ต
-- รันซ้ำได้: ไม่สร้างหมวดที่ชื่อซ้ำ และไม่เลื่อน sort ถ้าไม่ได้แทรกแถวใหม่
-- หมวดใหม่จะแทรกก่อน "อื่นๆ" ของรายจ่าย เพื่อให้ลำดับตรงกับผู้ใช้ที่สมัครหลังจากนี้

UPDATE categories
SET keywords = CASE WHEN keywords = '' THEN 'ค่าบ้าน' ELSE keywords || ',ค่าบ้าน' END
WHERE name = 'บิล/ค่าน้ำไฟ' AND kind = 'expense'
  AND instr(',' || keywords || ',', ',ค่าบ้าน,') = 0;

UPDATE categories
SET keywords = CASE WHEN keywords = '' THEN 'ค่ามือถือ' ELSE keywords || ',ค่ามือถือ' END
WHERE name = 'บิล/ค่าน้ำไฟ' AND kind = 'expense'
  AND instr(',' || keywords || ',', ',ค่ามือถือ,') = 0;

UPDATE categories
SET keywords = CASE WHEN keywords = '' THEN 'อินเตอร์เน็ต' ELSE keywords || ',อินเตอร์เน็ต' END
WHERE name = 'บิล/ค่าน้ำไฟ' AND kind = 'expense'
  AND instr(',' || keywords || ',', ',อินเตอร์เน็ต,') = 0;

UPDATE categories
SET keywords = CASE WHEN keywords = '' THEN 'ค่าเน็ต' ELSE keywords || ',ค่าเน็ต' END
WHERE name = 'บิล/ค่าน้ำไฟ' AND kind = 'expense'
  AND instr(',' || keywords || ',', ',ค่าเน็ต,') = 0;

-- หนี้/ให้ยืม
INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort)
SELECT lower(hex(randomblob(16))), u.id, 'หนี้/ให้ยืม', 'expense', 'hand-coins', 'หนี้,จ่ายหนี้,คืนหนี้,ยืม,ให้ยืม',
  COALESCE(
    (SELECT c.sort FROM categories c WHERE c.user_id = u.id AND c.name = 'อื่นๆ' AND c.kind = 'expense'),
    (SELECT COALESCE(MAX(c.sort), -1) + 1 FROM categories c WHERE c.user_id = u.id)
  )
FROM users u
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.user_id = u.id AND c.name = 'หนี้/ให้ยืม');

UPDATE categories
SET sort = sort + 1
WHERE id IN (
  SELECT c.id
  FROM categories c
  JOIN categories n ON n.user_id = c.user_id AND n.name = 'หนี้/ให้ยืม' AND n.kind = 'expense'
  JOIN categories fb ON fb.user_id = c.user_id AND fb.name = 'อื่นๆ' AND fb.kind = 'expense' AND fb.sort = n.sort
  WHERE c.id != n.id AND c.sort >= n.sort
);

-- AI/ซอฟต์แวร์
INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort)
SELECT lower(hex(randomblob(16))), u.id, 'AI/ซอฟต์แวร์', 'expense', 'bot', 'ai,chatgpt,claude,grok,cursor,opencode,openai,ซอฟต์แวร์,subscription',
  COALESCE(
    (SELECT c.sort FROM categories c WHERE c.user_id = u.id AND c.name = 'อื่นๆ' AND c.kind = 'expense'),
    (SELECT COALESCE(MAX(c.sort), -1) + 1 FROM categories c WHERE c.user_id = u.id)
  )
FROM users u
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.user_id = u.id AND c.name = 'AI/ซอฟต์แวร์');

UPDATE categories
SET sort = sort + 1
WHERE id IN (
  SELECT c.id
  FROM categories c
  JOIN categories n ON n.user_id = c.user_id AND n.name = 'AI/ซอฟต์แวร์' AND n.kind = 'expense'
  JOIN categories fb ON fb.user_id = c.user_id AND fb.name = 'อื่นๆ' AND fb.kind = 'expense' AND fb.sort = n.sort
  WHERE c.id != n.id AND c.sort >= n.sort
);

-- ครอบครัว/ให้คนอื่น
INSERT INTO categories (id, user_id, name, kind, icon, keywords, sort)
SELECT lower(hex(randomblob(16))), u.id, 'ครอบครัว/ให้คนอื่น', 'expense', 'users', 'แม่,พ่อ,ม้ะ,ป๊า,ครอบครัว,ให้แม่,ให้พ่อ',
  COALESCE(
    (SELECT c.sort FROM categories c WHERE c.user_id = u.id AND c.name = 'อื่นๆ' AND c.kind = 'expense'),
    (SELECT COALESCE(MAX(c.sort), -1) + 1 FROM categories c WHERE c.user_id = u.id)
  )
FROM users u
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.user_id = u.id AND c.name = 'ครอบครัว/ให้คนอื่น');

UPDATE categories
SET sort = sort + 1
WHERE id IN (
  SELECT c.id
  FROM categories c
  JOIN categories n ON n.user_id = c.user_id AND n.name = 'ครอบครัว/ให้คนอื่น' AND n.kind = 'expense'
  JOIN categories fb ON fb.user_id = c.user_id AND fb.name = 'อื่นๆ' AND fb.kind = 'expense' AND fb.sort = n.sort
  WHERE c.id != n.id AND c.sort >= n.sort
);
