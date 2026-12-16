# SmartCard

Demo quản lý mượn và trả thiết bị phòng lab bằng Java Card. Giao diện web gọi backend Express; backend dùng client Java để giao tiếp với applet qua Java Card Simulator.

| Project | Vai trò |
| --- | --- |
| [SmartCardDemo](SmartCardDemo/README.md) | Applet Java Card và cấu hình build CAP |
| [SmartCardClient](SmartCardClient/README.md) | Client Java để cài applet và gửi lệnh APDU |
| [SmartCardBackend](SmartCardBackend/README.md) | API Express/TypeScript, SQLite và giao diện web |

## Chạy cục bộ

1. Import applet vào Eclipse có Java Card Development Kit, build file CAP và chạy Java Card Simulator. File CAP được tạo khi build, không có sẵn trong repo.
2. Build `SmartCardClient` với các thư viện SDK theo hướng dẫn của client. Kiểm tra các đường dẫn tới SDK, Java và file CAP trước khi chạy trên máy khác.
3. Cài dependency và chạy backend bằng Node.js 22.13 trở lên:

   ```sh
   cd SmartCardBackend
   npm ci
   npm run build
   npm start
   ```

4. Mở <http://localhost:3456>. Để dùng chức năng quản trị, cấu hình `CARD_ADMIN_PASSWORD` trong `SmartCardBackend/.env` theo hướng dẫn của backend. Không commit file `.env` hoặc dữ liệu SQLite/EEPROM.

Đây là demo dành cho môi trường cục bộ, không phải cấu hình production.
