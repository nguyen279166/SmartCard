# SmartCardBackend

API Express 5 + TypeScript. Lưu sinh viên, thẻ, thiết bị và sổ giao dịch trong MySQL 8.4; gọi
`card-service` (SmartCardClient) để thao tác trên thẻ. Bình thường chạy trong Docker qua
`./project up` ở thư mục gốc.

## Mã nguồn

| Thư mục | Nội dung |
| --- | --- |
| `migrations/` | SQL áp dụng lúc khởi động theo thứ tự `NNN_*.sql`, có khóa `GET_LOCK` để không chạy hai lần |
| `src/db/` | Pool `mysql2` (UTC), chạy migration, nhận diện lỗi MySQL |
| `src/auth/` | Băm mật khẩu scrypt, phiên trong bộ nhớ, giữ PIN dạng mã hóa AES-GCM, giới hạn số lần sai |
| `src/card/` | Client HTTP của card-service, dẫn xuất khóa admin từng thẻ, kiểm chữ ký giao dịch |
| `src/services/` | Cấp/gỡ/mở khóa thẻ; mượn/trả trong transaction có khóa dòng |
| `src/routes/` | `/api/admin/*`, `/api/student/*`, đăng nhập/đăng xuất |
| `src/mail/` | Hàng đợi thư thẻ (`card_mails`, PIN mã hóa bằng khóa dẫn xuất từ `CARD_MASTER_KEY`), job gửi định kỳ, nội dung thư, SMTP qua nodemailer |
| `src/seed/`, `seed/` | Nạp dữ liệu mẫu từ `seed/*.json` (`./project seed:*`); ngoài Docker: `npx tsx src/seed/seed-cli.ts students seed/students.json` |

## Bảo mật chính

- **Hai vai trò tách biệt.** Admin đăng nhập bằng mật khẩu (tạo từ `ADMIN_PASSWORD` khi bảng
  admin còn trống, buộc đổi lần đầu; sai 5 lần thì khóa 5 phút). Sinh viên đăng nhập bằng mã SV
  + PIN thẻ; máy chủ không lưu PIN, chỉ giữ bản mã hóa trong phiên 15 phút để ký giao dịch.
- **Chặn trước khi chạm thẻ.** Sai PIN 2 lần liên tiếp (lúc đăng nhập hoặc trong phiên) là mã SV
  bị dừng tới khi admin mở khóa thẻ; thẻ khóa ở lần sai thứ 3 nên không ai khóa được thẻ người khác
  qua web. Mỗi mã SV chỉ chạy một thao tác thẻ tại một thời điểm.
- **Giao dịch có chữ ký.** Mượn/trả khóa dòng thẻ rồi dòng thiết bị (`FOR UPDATE`), gọi thẻ, kiểm
  chữ ký ECDSA bằng public key đã lưu lúc cấp thẻ, kiểm payload và bộ đếm rồi mới ghi sổ.
- **Cookie** `HttpOnly`, `SameSite=Strict`, path `/api`; API kiểm `Host` và `Origin` (chống DNS
  rebinding/CSRF). Khóa admin từng thẻ = `HMAC-SHA256(CARD_MASTER_KEY, mã SV)[0..15]`.

## Chạy ngoài Docker

Cần Node.js 22+, MySQL 8.4 và card-service đang chạy. Chép `.env.example` thành `.env`, điền giá
trị, rồi:

```bash
npm ci
npm run dev        # tsx watch; hoặc: npm run build && npm start
```

Đặt `STATIC_DIR=../SmartCardWeb/dist` nếu muốn backend tự phục vụ giao diện đã build.

## Kiểm thử

Test chạy trên MySQL thật (mỗi file một database tạm) và một card gateway giả lập ở ranh giới HTTP:

```bash
docker run -d --name smartcard-mysql-test -e MYSQL_ROOT_PASSWORD=test-root-pw -p 127.0.0.1:3307:3306 mysql:8.4
npm test           # typecheck + node --test
```

Đổi địa chỉ MySQL thử bằng `TEST_DATABASE_ROOT_URL` (mặc định
`mysql://root:test-root-pw@127.0.0.1:3307`).
