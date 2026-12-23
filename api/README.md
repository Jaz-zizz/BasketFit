# API และฐานข้อมูล

API ใช้ Cloudflare Workers กับ D1 ตาม Sprint Plan v4 ไม่มี dependency ตอนรัน

ตอนนี้มี schema และตัวตรวจ CSV แบบอ่านอย่างเดียวแล้ว ไฟล์ข้อมูลต้นฉบับอยู่ที่ `../data/` มี endpoint ลิสต์ซื้อที่รันในเครื่องได้ (ดู `src/README.md`) ยังไม่ deploy และยังไม่มีการเขียนฐานข้อมูลบน Cloudflare

คำสั่ง `npm run check-data` ตรวจไฟล์ต้นฉบับใน `../data/` แบบอ่านอย่างเดียว และ `npm test` ใช้ synthetic test fixtures เท่านั้น การ seed ขึ้น Cloudflare จะทำหลัง QA ตรวจสูตร/ราคาและ PO อนุมัติแล้ว ห้ามรันคำสั่งที่เขียนฐานข้อมูล Cloudflare หรือ deploy โดยไม่ได้รับอนุญาตตาม `AGENTS.md`

## D1 ในเครื่อง

`npm run db:local` สร้าง `.wrangler/seed.local.sql` จาก CSV แล้วล้างและใส่ข้อมูลใหม่ในฐาน `basketfit-local` บนเครื่องเท่านั้น รันซ้ำได้ ถ้า `check-data` มี `ERROR` จะหยุดก่อนแตะฐานข้อมูล

ข้อมูลนี้ใช้ทดสอบเท่านั้น เพราะ QA ยังตรวจสูตรไม่ครบ ใส่เฉพาะราคาที่คำนวณเป็นแพ็กได้ ครั้งแรก `npx` จะดาวน์โหลด Wrangler (ไม่เพิ่มใน dependency)
