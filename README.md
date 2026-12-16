# SmartCard

Demo quản lý mượn và trả thiết bị phòng lab bằng Java Card. Giao diện web gọi backend Express; backend dùng client Java để giao tiếp với applet qua Java Card Simulator.

| Project | Vai trò |
| --- | --- |
| [SmartCardDemo](SmartCardDemo/README.md) | Applet Java Card và cấu hình build CAP |
| [SmartCardClient](SmartCardClient/README.md) | Client Java để cài applet và gửi lệnh APDU |
| [SmartCardBackend](SmartCardBackend/README.md) | API Express/TypeScript, SQLite và giao diện web |

## Chạy cục bộ

Cần: Windows, JDK 17+, Node.js 22.13+, Java Card Development Kit Simulator và Tools
(ví dụ `C:\JavaCard\jcdk-sim-26.0`, `C:\JavaCard\jcdk-tools-26.0`). Script tự dò các thư mục này;
nếu để chỗ khác thì đặt `JAVA_HOME`, `JC_HOME_SIMULATOR`, `JC_HOME_TOOLS`. Không cần Eclipse.

```powershell
cd SmartCardBackend
# 1. Một lần: build CAP, build client Java, npm ci + build, tạo .env (có mật khẩu admin ngẫu nhiên)
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-local-environment.ps1
# 2. Mỗi lần chạy: bật simulator 9025 (cài applet nếu khe còn trống), thêm 9026 nếu cần thẻ thứ hai
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-simulator-slot.ps1 -Port 9025
# 3. Chạy backend
npm start
```

Mở <http://localhost:3456>. Mật khẩu quản trị nằm ở `CARD_ADMIN_PASSWORD` trong `SmartCardBackend/.env`;
PIN thẻ demo là `1234`. Không commit file `.env` hoặc dữ liệu SQLite/EEPROM.

Vẫn có thể build và chạy bằng Eclipse như trước; client và backend tìm file CAP theo đường dẫn
tương đối trong repo (ghi đè bằng `LABCARD_CAP_PATH` nếu cần).

Đây là demo dành cho môi trường cục bộ, không phải cấu hình production.
