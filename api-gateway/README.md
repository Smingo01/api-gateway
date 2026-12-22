# API Gateway & Usage Metering

## ติดตั้งบนเซิร์ฟเวอร์
ต้องมี: เซิร์ฟเวอร์ Linux ที่ลง Docker, โดเมนที่ชี้มายังเซิร์ฟเวอร์, เปิดพอร์ต 80 และ 443

1. `cp .env.example .env`
2. แก้ `.env`: DOMAIN, UPSTREAM_URL (API จริงของคุณ) และ ADMIN_TOKEN (สร้างด้วย `openssl rand -hex 32`)
3. `docker compose up -d --build`
4. เปิด https://โดเมนของคุณ แล้วใส่ ADMIN_TOKEN

ลูกค้าเรียก `https://โดเมน/v1/...` พร้อม header `X-API-Key` ระบบส่งต่อไปที่ UPSTREAM_URL โดยเพิ่ม `X-Tenant-ID`
ห้ามเปิด API ปลายทางสู่อินเทอร์เน็ตโดยตรง

## สำรองข้อมูล
    docker compose exec gateway node -e "new (require('node:sqlite').DatabaseSync)('/data/gateway.db').exec(\"VACUUM INTO '/data/backup-'||strftime('%Y%m%d%H%M%S')||'.db'\")"
    docker compose cp gateway:/data ./backup

## ข้อจำกัด
- รองรับเซิร์ฟเวอร์เครื่องเดียว (SQLite) หากต้องการหลายเครื่องต้องย้ายไป Redis และ PostgreSQL
- ราคาและโควตาอยู่ใน `service.js` ต้องแก้เป็นของคุณ
- วันและเดือนคิดตามเวลา UTC, ค่าแพ็กเกจคิดเต็มเดือนตามแพ็กเกจปัจจุบัน
- ไม่รองรับ WebSocket
