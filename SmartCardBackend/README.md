# SmartCardBackend

Backend Express kết nối giao diện web với applet Java Card đang chạy trên
Eclipse Java Card Simulator.

## Kiến trúc

```text
Browser (http://localhost:3456)
        ↓ REST
Express + TypeScript
        ↓ child process / JSON stdout
SmartCardClient (Java)
        ↓ SocketCardTerminalProvider :9025
Java Card Simulator
```

## Chạy demo

Yêu cầu Node.js 22.13+ (backend dùng `node:sqlite`), JDK 17+ và Java Card Development Kit
Simulator/Tools. Từ thư mục này:

1. Lần đầu: `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-local-environment.ps1`
   — build CAP từ `SmartCardDemo`, build `LabCardClient`, `npm ci`, `npm run build` và tạo `.env`
   nếu chưa có. Chạy lại được; `.env` có sẵn sẽ được giữ nguyên.
2. Bật simulator và cài applet nếu khe trống:
   `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-simulator-slot.ps1 -Port 9025`.
   Cách cũ (Eclipse **Java Card Project Run** + Run Configuration `LabCardClient`) vẫn dùng được.
3. `npm start` (hoặc `npm run dev` để tự reload).

4. Mở <http://localhost:3456>.

- **[Đăng nhập](http://localhost:3456/#dang-nhap)**: chọn **Người dùng** hoặc **Quản trị viên**. Backend xác định vai trò từ thông tin đăng nhập, không từ lựa chọn trên màn hình.
- **Người dùng**: đăng ký bằng mã, họ tên và mật khẩu; đăng nhập để xem trạng thái thẻ và lịch sử của mình. Sau khi thẻ được kích hoạt, nhập PIN thẻ để xem hồ sơ, đổi PIN hoặc mượn/trả thiết bị.
- **Quản trị viên**: xem người đã đăng ký, cấp thẻ, kích hoạt, vô hiệu hóa hoặc gỡ thẻ, đặt lại mật khẩu người dùng và xem giao dịch toàn hệ thống. Phiên quản trị không dùng để mở khóa thẻ thay người dùng.
- **[SQLite](http://localhost:3456/#sqlite)**: chỉ quản trị viên được xem các bảng `devices`, `cards`, `transactions` và `users`. Mỗi bảng có tìm kiếm, phân trang 25 dòng và kiểu dữ liệu từng cột. Mục này chỉ đọc và không cần chạy simulator. Bảng lưu mật khẩu đã băm không được đưa vào GUI.

PIN demo là `1234`. Nút mượn/trả sẽ gửi APDU thật tới applet. Mã thiết bị ở
giao diện được ánh xạ thành mã 4 byte trên thẻ:

```text
OSC-001 → OSC1
ARD-001 → ARD1
PSU-001 → PSU1
```

### Đăng ký và kích hoạt thẻ

1. Thêm `CARD_ADMIN_PASSWORD` vào `.env` với mật khẩu do bạn đặt (ít nhất 12 ký tự), rồi khởi động lại backend. Ví dụ cú pháp: `CARD_ADMIN_PASSWORD="<mật khẩu của bạn>"`. Không dùng PIN thẻ làm mật khẩu quản trị.
2. Người dùng nhập mã, họ tên và mật khẩu tài khoản (ít nhất 12 ký tự) trong mục **Đăng ký**. Bước này không tạo thẻ, không yêu cầu PIN và không cấp quyền mượn/trả.
3. Admin chọn **Quản trị viên** ở màn đăng nhập, dùng mật khẩu trong `.env`, rồi vào **Quản lý thẻ**. Chọn người đang chờ, khe mô phỏng và PIN của thẻ trong khe đó, rồi bấm **Cấp thẻ**. Backend nhận diện thẻ theo public key trên simulator.
4. Admin bấm **Kích hoạt**. Người dùng đăng nhập tài khoản của mình, rồi nhập PIN thẻ ở **Tổng quan**. **Vô hiệu hóa** hoặc **Gỡ thẻ** sẽ khóa phiên thẻ nhưng không xóa tài khoản. Gỡ không xóa lịch sử hay tự hoàn tồn kho.

Mỗi người chỉ có **một thẻ chưa gỡ**, kể cả khi thẻ bị vô hiệu hóa. Muốn cấp thẻ thay thế, admin phải gỡ thẻ cũ trước. Chỉ khôi phục thẻ đã gỡ khi người dùng chưa có thẻ khác.

Thẻ cũ và lịch sử không bị xóa khi nâng cấp. Với người dùng đã có hồ sơ nhưng chưa có mật khẩu, admin chọn **Đặt mật khẩu** ở danh sách người dùng; không đăng ký lại mã cũ. Màn **SQLite → cards** hiển thị `owner_id`, `owner_name`, `is_active` (`1` = đã kích hoạt, `0` = chưa kích hoạt/vô hiệu hóa) và `deleted_at` (`NULL` = chưa gỡ).
Đây là quản lý quyền ở backend, không cài/xóa applet hoặc khóa PIN trên thẻ.

### Mô phỏng thẻ cho nhiều người dùng

Mỗi khe simulator là một thẻ độc lập, có public key, PIN, counter và danh sách thiết bị giữ riêng. Backend mặc định cho chọn hai khe `9025` và `9026`.

1. Giữ simulator của thẻ cũ trên `9025`. Để mở thêm một khe, chạy từ thư mục backend:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-simulator-slot.ps1 -Port 9026
   ```

   Script biên dịch bridge Java và chỉ cài applet nếu khe chưa có applet. Nó không gỡ, cài đè thẻ hoặc gửi lệnh mượn/trả. Khe bổ sung có file EEPROM riêng trong `data/simulators/`; dùng lại cùng cổng và file ảnh đã lưu khi khởi động lại simulator. Không sao chép EEPROM của thẻ cũ để cấp thẻ mới vì bản sao giữ nguyên khóa.
2. Đăng ký một người dùng mới. Trong **Quản lý thẻ**, admin chọn người dùng đó, cổng `9026`, nhập đúng PIN của thẻ ở khe đó (`1234` nếu mới cài), rồi cấp và kích hoạt thẻ.
3. Người dùng đăng nhập và mở thẻ ở **Tổng quan**; backend sử dụng cổng đã được admin cấp. Demo giữ một phiên mở khóa thẻ tại một thời điểm.

Muốn có thêm khe, khởi động simulator ở cổng mới (ví dụ `9027`), đặt `CARD_SIMULATOR_PORTS=9025,9026,9027` trong `.env`, rồi khởi động lại backend. Chỉ dùng simulator demo này trên máy/mạng tin cậy.

## API chính

```text
GET  /health
POST /api/users/register    { "id": "SV001", "name": "Nguyễn An", "password": "..." }
POST /api/users/login       { "id": "SV001", "password": "..." }
POST /api/cards/login       { "password": "..." } (quản trị viên)
GET  /api/auth/me
POST /api/auth/logout
GET  /api/cards/users       (admin)
PUT  /api/cards/users/:id/password { "password": "..." } (admin)
POST /api/cards             { "ownerId": "SV001", "pin": "1234", "simulatorPort": 9026 } (admin)
GET  /api/card/profile
POST /api/card/verify-pin    { "pin": "1234" }
POST /api/card/logout
POST /api/card/change-pin    { "newPin": "5678" }
PUT  /api/card/profile       { "name": "...", "dateOfBirth": "dd/mm/yyyy", "address": "...", "insuranceNumber": "..." }
GET  /api/devices
GET  /api/transactions       (?recent=1 để chỉ lấy 100 giao dịch gần nhất)
POST /api/borrow             { "deviceId": "OSC-001", "quantity": 1 }
POST /api/return             { "deviceId": "OSC-001", "quantity": 1 }
GET  /api/db
GET  /api/db/:table           (?q=...&page=1)
```

Server chỉ lắng nghe trên loopback. Đăng nhập tạo cookie tài khoản (hiệu lực 15 phút).
`verify-pin` yêu cầu phiên người dùng và tạo thêm cookie mở khóa, chỉ dùng được cùng
phiên tài khoản đó và cho đúng thẻ được cấp. Nếu gọi API từ công cụ khác, giữ cả hai
cookie để mượn/trả. Thiết kế này dành cho demo cục bộ.

Mặc định backend dùng `java` trong `JAVA_HOME`, class client tại
`../SmartCardClient/target/classes` và SDK simulator tại `JC_HOME_SIMULATOR`
(mặc định `C:\JavaCard\simulator`). `setup-local-environment.ps1` ghi các giá trị của máy
hiện tại vào `.env`. Có thể ghi đè từng mục bằng `JAVA_BIN`, `SMARTCARD_CLIENT_CLASSES`,
`AMSERVICE_JAR`, `SOCKETPROVIDER_JAR`; client Java nhận thêm `LABCARD_CAP_PATH` và
`LABCARD_CLIENT_PROPERTIES`.

SQLite mặc định được lưu tại `data/smartcard.sqlite` (đổi bằng `DB_PATH`). Nếu
muốn mở bằng công cụ desktop như **DB Browser for SQLite**, chọn **Open Database**,
mở file này và vào **Browse Data**; ưu tiên chế độ chỉ đọc khi backend đang chạy.
Không sao chép riêng file `.sqlite` để backup trong lúc backend đang ghi WAL.

Backend lưu public key, counter cuối cùng, lịch sử giao dịch và trạng thái kho.
Nếu applet được cài lại và sinh cặp khóa mới, cần đăng ký và kích hoạt khóa mới;
backend không tự cấp quyền hoặc ghi đè đăng ký cũ. Không cần xóa DB khi restart
backend. `signatureValid` chỉ là `true` sau khi
chữ ký ECDSA do applet tạo được verify bằng public key của thẻ.
Backend kiểm tra counter trước khi gửi lệnh mượn/trả và ghi tồn kho, counter, lịch sử
trong một transaction SQLite. Applet và SQLite không dùng chung một transaction:
nếu thẻ đã xử lý lệnh mà SQLite chưa ghi nhận, cần đối chiếu hai bên thay vì thử lại liên tục.

Hồ sơ chủ thẻ được applet lưu bằng AES-128-CBC. Khóa AES được dẫn xuất từ
`SHA-256(PIN || salt)[0..15]`; plaintext hồ sơ không được lưu bền trên thẻ.
