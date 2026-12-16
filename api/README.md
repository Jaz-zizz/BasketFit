# API และฐานข้อมูล

API ใช้ Cloudflare Workers กับ D1 ตาม Sprint Plan v3 ไม่มี dependency ตอนรัน

Sprint 1 จะเพิ่ม schema สำหรับเมนู สูตร วัตถุดิบ และสินค้า, สคริปต์ตรวจ CSV, seed ที่รันซ้ำได้ และ endpoint ที่จำเป็น ขณะนี้ยังไม่มี implementation หรือข้อมูลจริง

ก่อนเพิ่มคำสั่ง ให้ตรวจ `package.json` และปรับรายการคำสั่งใน `AGENTS.md` ให้ตรงกันใน PR เดียวกัน ห้ามรันคำสั่งที่เขียนฐานข้อมูล Cloudflare หรือ deploy โดยไม่ได้รับอนุญาตตาม `AGENTS.md`
