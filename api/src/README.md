# Worker API

Sprint 1 จะเพิ่ม Worker endpoint สำหรับอ่านเมนูและคำนวณรายการซื้อจากข้อมูล D1

`shopping-list.js` คำนวณจำนวนแพ็ก ราคาที่จ่ายจริง และของเหลือของ 1 เมนู (1 จาน) เป็น pure function: เครื่องปรุงพื้นฐานแยกอยู่ใน `pantryItems` และถ้าวัตถุดิบใดไม่มีราคา `totalSatang` เป็น `null`

ยังไม่มี endpoint ดูขอบเขตและกติกาการตรวจ input ใน `AGENTS.md` ก่อนลงมือ
