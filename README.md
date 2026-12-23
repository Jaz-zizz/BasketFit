# BasketFit

BasketFit ช่วยตอบคำถาม “อยากกินเมนูนี้ งบเท่านี้ ซื้อที่ไหน” ผู้ใช้เลือกเมนู ใส่งบ แล้วได้รายการวัตถุดิบที่ต้องซื้อ แพ็กที่ต้องจ่ายจริง ร้าน และวันที่เก็บราคา

## ขอบเขตเวอร์ชันแรก

- มี 40 เมนู แบ่งเป็นเมนูไทย 20 เมนูและเมนูต่างชาติ 20 เมนู
- เลือกทีละ 1 เมนู ค้นหาด้วยชื่อและชื่อเรียกอื่นได้
- พิมพ์งบและเลือกจำนวนจานเอง
- คิดยอดจากราคาแพ็กที่ต้องซื้อจริง
- เปรียบเทียบ 3 ร้าน: Lotus's, Big C และ Tops (ตัด Makro ออก)
- ไม่ใช้ AI แชท ไม่จัดเมนูอัตโนมัติ และไม่ทำ affiliate

## สถานะ

Backlog หลักคือ `docs/BasketFit_Sprint_Plan_v4.xlsx`. ข้อมูลเมนู, variants, สูตร และราคาจาก QA อยู่ใน `data/`; บางสูตรและ product rows ยังมีจุดรอ QA ตรวจ `check-data` จะรายงาน gap โดยไม่แก้ CSV มี seed สำหรับทดสอบใน D1 ในเครื่องเท่านั้น และยังไม่มี Worker/API endpoint

## ลำดับงาน

- Sprint 1: D1, check-data, Spike ราคา, เลือกเมนู, งบ, จำนวนจาน และคำนวณจำนวนแพ็ก
- Sprint 2: เลือกร้านที่ถูกที่สุด, tier ตามงบ, ยอดรวม, รายการที่มีแล้ว และของเหลือ
- Sprint 3: อัปเดตราคาตามรอบเฉพาะร้านที่ Spike อนุมัติ, เตือนราคาเก่า, มือถือ และ UAT

ให้ดู `docs/BasketFit_Sprint_Plan_v4.xlsx` สำหรับ backlog และ test cases ฉบับเต็ม และดู `AGENTS.md` สำหรับกติกา repo

## โครงสร้าง

```text
api/                  Worker, D1, schema และ scripts
  scripts/            check-data แบบอ่านอย่างเดียว; build-seed สำหรับ D1 ในเครื่อง
  src/                Worker API
data/                 CSV ต้นฉบับที่ทีมข้อมูลเป็นเจ้าของ
  raw/                ไฟล์ราคาแยกตามร้าน
scraper/              เอกสาร Spike และงาน Sprint 3 หลัง Go เท่านั้น
web/                  หน้าเว็บ
.github/              PR template และ workflow เมื่อถึง Sprint 3
  workflows/
docs/                 Backlog และหลักฐาน Spike
test-cases/           แผนทดสอบ QA
```

## Git workflow

แตก branch จาก `dev` เสมอ ตั้งชื่อ `feature/<เรื่อง>`, `fix/<เรื่อง>`, `data/<เรื่อง>`, `spike/<เรื่อง>` หรือ `docs/<เรื่อง>` แล้วเปิด PR เข้า `dev` เท่านั้น `main` ใช้สำหรับ production

ดูข้อกำหนดทั้งหมดใน `AGENTS.md` ก่อนเริ่มงาน
