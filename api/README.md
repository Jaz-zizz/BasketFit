# API และฐานข้อมูล

API ใช้ Cloudflare Workers กับ D1 ตาม Sprint Plan v4 ไม่มี dependency ตอนรัน

ตอนนี้มี schema และตัวตรวจ CSV แบบอ่านอย่างเดียวแล้ว ไฟล์ข้อมูลต้นฉบับอยู่ที่ `../data/` แต่ยังไม่ถูก seed ลง D1 และยังไม่มี Worker/API endpoint จึงไม่มีการเขียนฐานข้อมูล

คำสั่ง `npm run check-data` ตรวจไฟล์ต้นฉบับใน `../data/` แบบอ่านอย่างเดียว และ `npm test` ใช้ synthetic test fixtures เท่านั้น การสร้าง seed จะทำหลัง QA ตรวจสูตร/ราคาและ PO อนุมัติแล้ว ห้ามรันคำสั่งที่เขียนฐานข้อมูล Cloudflare หรือ deploy โดยไม่ได้รับอนุญาตตาม `AGENTS.md`
