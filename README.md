# จดเงิน (money-app)

เว็บแอปบันทึกรายรับรายจ่าย จดได้ทั้งผ่านหน้าเว็บและผ่าน Claude (MCP) ใช้ข้อมูลชุดเดียวกัน
สร้างตามคู่มือ keaykub.dev "คู่มือสร้างแอปจดเงิน + ต่อ Claude ผ่าน MCP"

- **หน้าเว็บ:** Next.js + shadcn/ui + lucide · พิมพ์ "กะเพราไข่ดาว 65 กาแฟ 55" แล้วกด Enter ระบบแยกรายการและเดาหมวดให้
- **Claude:** MCP ที่ `/mcp` ล็อกอินด้วย OAuth · รายการที่จดผ่าน Claude มีป้าย "จาก Claude"
- **ข้อมูล:** Cloudflare D1 · เงินเก็บเป็นสตางค์ · วันที่ตามเวลาไทย · ลบแล้วกู้คืนได้
- **ผู้ใช้คนเดียว:** บัญชีแรกที่สมัครเป็นเจ้าของ แล้วระบบปิดรับสมัคร

## โครงระบบ

```
เบราว์เซอร์ ─► หน้าเว็บ (Next.js ผ่าน OpenNext) ─► /api/*  ┐
Claude ─────► /mcp (ต้องมี OAuth token)                 ├─► src/server/services/* ─► D1
                                                          ┘
ทั้งหมดอยู่ใน Cloudflare Worker ตัวเดียว (worker.ts) · OAuth เก็บใน KV (OAUTH_KV)
```

| ไฟล์ | หน้าที่ |
|---|---|
| `worker.ts` | จุดเข้า: แยกเส้นทาง /mcp, /authorize, /oauth/*, /api/*, หน้าเว็บ |
| `src/server/services/` | service layer ที่หน้าเว็บและ MCP ใช้ร่วมกัน |
| `src/server/mcp.ts` | เครื่องมือ MCP |
| `src/server/authorize.ts` | หน้าอนุญาตให้ Claude เข้าถึง |
| `src/server/api.ts` | JSON API ของหน้าเว็บ |
| `migrations/` | schema ของ D1 |

เครื่องมือ MCP: `add_transactions`, `list_transactions`, `update_transaction`, `delete_transaction`,
`restore_transaction`, `get_summary`, `list_categories`

## รันบนเครื่อง

```sh
npm install
npm test                      # เทสต์ service layer
npm run db:migrate:local      # สร้างตารางใน D1 จำลองบนเครื่อง
npm run preview               # build แล้วรันที่ http://localhost:8787
```

## Deploy ขึ้น Cloudflare

โปรดักชันอยู่บัญชี `d00e93910ed786c19396effd08796cfb` worker ชื่อ `money-app` D1 id กับ KV id อยู่ใน `wrangler.jsonc`

KV ของ OAuth คือ namespace `money-app-OAUTH_KV` id `0e9821ae62fe4d9abc8a28cca2fd7e35` ผูกชื่อ `OAUTH_KV` หน้าเว็บกับ cron ใช้ D1 การเชื่อม Claude ที่ `/mcp` ใช้ KV นี้

migration `0001`–`0003` ถูก apply และบันทึกใน `d1_migrations` แล้ว `wrangler d1 migrations apply` ข้ามไฟล์ที่บันทึกไว้ จึงรันซ้ำได้ มันจะ apply เฉพาะไฟล์ที่ยังไม่มีในตารางนั้น

### อัตโนมัติเมื่อ merge เข้า main

`.github/workflows/deploy.yml` รันเมื่อ push เข้า `main` (รวม PR ที่ merge แล้ว) และเมื่อกด Run workflow เอง งานไม่ซ้อนกัน

ลำดับในเวิร์กโฟลว์ ใช้ Node 22:

1. `npm ci`
2. `npm test`
3. `npx wrangler d1 migrations apply money-app --remote` ก่อน deploy เพื่อไม่ให้โค้ดใหม่ชน schema เก่า
4. `npm run deploy` (`opennextjs-cloudflare build` แล้ว `wrangler deploy`)

PR ถูกตรวจโดย `.github/workflows/ci.yml` ด้วย `npm ci`, `npm test` และ `npm run cf:build` ไม่ deploy และไม่ใช้ secret

Workers Builds เชื่อมกับ repo นี้อยู่แล้ว Preview ของ branch อื่นถูกปิด เพราะ `npx wrangler preview` ต้องมีบล็อก `previews` ใน `wrangler.jsonc` พร้อม D1 และ KV คนละชุดกับโปรดักชัน

บน `main` คำสั่งยังเป็น `npm run build` แล้ว `npx wrangler deploy` ซึ่งจบด้วย "Could not find compiled Open Next config" เพราะ OpenNext ต้อง build ด้วย `npm run cf:build` ก่อน เวิร์กโฟลว์ GitHub Actions ใช้ `npm run deploy` (รวมขั้นนั้น) และ apply migration ก่อน deploy

ถ้าจะให้ Workers Builds เป็นตัว deploy `main` ให้ตั้ง build command เป็น `npm run cf:build` แล้วปิดเวิร์กโฟลว์ GitHub Actions นี้ ถ้าจะใช้เวิร์กโฟลว์นี้เป็นตัวเดียว ให้ปิด Workers Builds บน `main` การเปิดทั้งคู่จะขึ้นโปรดักชันสองรอบ

#### Repository secrets

ตั้งที่ GitHub → Settings → Secrets and variables → Actions อย่าใส่ค่าลงใน git

| Secret | ค่า |
|---|---|
| `CLOUDFLARE_API_TOKEN` | API token ตามสิทธิ์ด้านล่าง สร้างในบัญชีนี้ |
| `CLOUDFLARE_ACCOUNT_ID` | `d00e93910ed786c19396effd08796cfb` ให้ตรงกับ `account_id` ใน `wrangler.jsonc` |

สองค่านี้เป็น credential ของ CI ไม่ใช่ secret ที่ Worker อ่านตอนรัน

#### สิทธิ์ของ API token

สร้าง Custom token ของบัญชี (Account API tokens) จำกัดที่บัญชี `d00e93910ed786c19396effd08796cfb` อย่าเริ่มจากเทมเพลต Edit Cloudflare Workers เพราะเทมเพลตนั้นไม่มี D1 และให้สิทธิ์กว้างกว่าที่ deploy นี้ใช้

| สิทธิ์ | ใช้เมื่อ |
|---|---|
| Account → Workers Scripts → Edit | `wrangler deploy` อัปโหลดสคริปต์, static assets และ cron ใน `triggers.crons` |
| Account → D1 → Edit | `wrangler d1 migrations apply --remote` เขียน schema โดยตรง การผูก binding D1 อย่างเดียวไม่ต้องใช้สิทธิ์นี้ |
| Account → Workers KV Storage → Edit | config ผูก namespace `OAUTH_KV` เอกสาร Cloudflare บอกว่าการ deploy ที่แค่ผูก binding ที่มีอยู่แล้วไม่เรียก API ของ KV แต่ใส่สิทธิ์นี้ไว้เพื่อให้ token ครอบคลุมทรัพยากรใน `wrangler.jsonc` |
| Account → Account Settings → Read | wrangler ตรวจบัญชีจาก `CLOUDFLARE_ACCOUNT_ID` |

`wrangler.jsonc` ไม่มี `routes` และไม่ได้ประกาศ custom domain การ deploy ปัจจุบันจึงไม่ต้องใช้ Zone → Workers Routes → Edit ถ้าภายหลังเพิ่ม เปลี่ยน หรือลบ route หรือ custom domain ในขั้น deploy ให้เพิ่ม Workers Routes → Edit เฉพาะโซนนั้น ([Routes and Custom Domains](https://developers.cloudflare.com/workers/authorization/workers/))

ชื่อสิทธิ์ด้านบนเป็นชื่อเดิมในหน้า API token และยังใช้ได้ ชื่อใหม่ของ Workers Scripts Edit คือบทบาท Workers **Editor** บน worker `money-app` ที่มีอยู่แล้ว (หรือที่ระดับ product) Editor deploy worker ที่มีอยู่ได้ แต่สร้าง worker ใหม่ทั้งก้อนต้องใช้ Admin ไม่ต้องเพิ่ม Workers R2 Storage เพราะไม่ได้ใช้ R2 และปิด incremental cache ของ OpenNext ไว้ cron กับ `observability.enabled` อยู่ในสิทธิ์ Workers Scripts Edit

อ้างอิง: [GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) · [API token permissions](https://developers.cloudflare.com/fundamentals/api/reference/permissions/) · [Workers roles](https://developers.cloudflare.com/workers/authorization/workers/)

#### Secret ตอนรันของ Worker

Worker ไม่ต้องมี wrangler secret หรือ env สำหรับ session และ OAuth

- `wrangler.jsonc` ไม่มี `vars` และไม่มี secret
- session ของหน้าเว็บเป็นโทเคนสุ่ม เก็บเฉพาะ SHA-256 ใน D1 รหัสผ่านเป็น PBKDF2 ไม่มี signing secret
- OAuth ของ `/mcp` ใช้ binding `OAUTH_KV` ไลบรารีสร้าง client secret ตอนลงทะเบียนแล้วเก็บใน KV โค้ดนี้ไม่ได้เปิด remember-consent จึงไม่ใช้ `remember.secret`
- `PUBLIC_URL` เป็น URL สาธารณะ ไม่ใช่ความลับ ถ้าไม่ตั้ง ระบบใช้ origin ของคำขอ ดู `.dev.vars.example` ค่านี้เป็นของเครื่อง dev ไม่ถูกอัปโหลดตอน deploy

### ทำเองบนเครื่อง

1. ล็อกอินบัญชีนี้: `npx wrangler login`
2. ถ้าจะตั้งบัญชีใหม่ทั้งก้อน สร้างฐานข้อมูลและ KV แล้วนำ id ที่ได้ไปใส่ใน `wrangler.jsonc`
   ```sh
   npx wrangler d1 create money-app
   npx wrangler kv namespace create OAUTH_KV
   ```
3. สร้างตารางเฉพาะฐานที่ยังไม่เคย migrate: `npm run db:migrate:remote`
4. Deploy: `npm run deploy`
5. **เปิดเว็บแล้วสมัครบัญชีเจ้าของทันที** (ก่อนมีบัญชี ใครเปิดลิงก์ได้ก่อนจะได้เป็นเจ้าของ)

> เรื่องค่าใช้จ่าย: Workers และ D1 มีแผนฟรีแต่มีขีดจำกัดขนาดโค้ดและปริมาณการใช้ เช็กหน้าราคาของ Cloudflare ก่อนใช้จริง

## ต่อเข้า Claude

**แอป Claude (เว็บ/เดสก์ท็อป):** Customize → Connectors → + Add → Add custom connector
ตั้งชื่อ `money` วาง URL `https://<โดเมนของคุณ>/mcp` กด Connect แล้วล็อกอินและกด "อนุญาต"

**Claude Code:**
```sh
claude mcp add --transport http money https://<โดเมนของคุณ>/mcp
```
แล้วพิมพ์ `/mcp` เลือก money กด Authenticate

ต้อง deploy ขึ้นอินเทอร์เน็ตก่อน เพราะ Claude เชื่อมจากคลาวด์ ใช้ localhost ไม่ได้

## เช็กลิสต์ก่อนใช้จริง

- [ ] `.dev.vars` / `.env` อยู่ใน `.gitignore` และไม่ขึ้น GitHub
- [ ] repo เป็น Private
- [ ] `curl -i -X POST https://<โดเมน>/mcp` ต้องได้ 401
- [ ] สมัครบัญชีเจ้าของแล้ว ลองสมัครอีกบัญชี ต้องถูกปฏิเสธ
- [ ] จดผ่าน Claude แล้วเปิดเว็บ ต้องเห็นป้าย "จาก Claude"
