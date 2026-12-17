# SmartCard

Hệ thống mượn/trả thiết bị phòng thí nghiệm bằng thẻ Java Card. Mỗi sinh viên có một thẻ (một
instance applet) ghi mã sinh viên; mọi lần mượn/trả được thẻ ký số ECDSA và máy chủ kiểm chữ ký
trước khi ghi sổ.

| Project | Vai trò |
| --- | --- |
| [SmartCardDemo](SmartCardDemo/README.md) | Applet Java Card: PIN, hồ sơ mã hóa, ký giao dịch, mở khóa bằng khóa admin |
| [SmartCardClient](SmartCardClient/README.md) | `card-service`: dịch vụ Java nói chuyện với simulator, xếp hàng lệnh APDU |
| [SmartCardBackend](SmartCardBackend/README.md) | API Express/TypeScript, MySQL, đăng nhập hai vai trò |
| [SmartCardWeb](SmartCardWeb/README.md) | Giao diện React: khu quản trị và khu sinh viên |

```text
Trình duyệt ── http://localhost:3456 ──► web (nginx: SPA + /api)
                                           │
                                           ▼
                                        backend (Express) ──► mysql
                                           │  └─ job gửi thư ──► mailpit (SMTP; hộp thư http://localhost:8025)
                                           │  X-Service-Token
                                           ▼
                                        card-service (Java)
                                           │  host.docker.internal:9025
───────────── Docker ──────────────────────┼───────────────────────────
Windows                                    ▼
                                        jcsw.exe (Oracle Java Card Simulator)
                                        thẻ lưu ở data/simulator/card.eeprom
```

Simulator của Oracle chỉ có bản Windows nên chạy trên máy host; mọi thứ còn lại chạy trong Docker.

## Chạy

Cần: Windows, Docker Desktop, bộ Java Card Development Kit **Simulator** và **Tools** của Oracle
(ví dụ `C:\JavaCard\jcdk-sim-26.0`, `C:\JavaCard\jcdk-tools-26.0`; script tự dò các thư mục
`C:\JavaCard\jcdk-sim-*` / `jcdk-tools-*`). Không cần cài JDK, Node hay MySQL trên máy.

```bash
./project up        # Git Bash; trong PowerShell: .\project.ps1 up
```

Lần đầu, `up` tạo file `.env` với mật khẩu, khóa ngẫu nhiên và đường dẫn SDK của máy, bật
simulator, build và chạy các container, chờ tới khi API và card-service sẵn sàng, rồi in **mật
khẩu admin đầu tiên (chỉ in một lần)**. Mở <http://localhost:3456>.

| Lệnh | Việc làm |
| --- | --- |
| `./project up` | Bật simulator + container, chờ sẵn sàng |
| `./project down` | Tắt container và simulator; dữ liệu được giữ |
| `./project status` | Trạng thái container, simulator, API |
| `./project logs [service]` | Xem log (`mysql`, `cap-builder`, `card-service`, `backend`, `web`) |
| `./project reset` | Xóa database và toàn bộ thẻ trên simulator (hỏi xác nhận; `--yes` để bỏ qua) |
| `./project seed:student` | Thêm sinh viên từ `SmartCardBackend/seed/students.json` |
| `./project seed:device` | Thêm thiết bị từ `SmartCardBackend/seed/devices.json` |
| `./project seed:all` | Chạy `seed:device` rồi `seed:student` |

Lệnh `seed:*` cần stack đang chạy (`./project up`).
- Cả file được kiểm tra theo đúng luật của API trước khi ghi: một dòng sai thì không ghi gì và
  báo số thứ tự các dòng sai.
- Mã đã có thì bỏ qua, không ghi đè tên hay tồn kho admin đã sửa, nên chạy lại nhiều lần vẫn an toàn.
- Sửa file JSON xong chạy lại lệnh là được, không cần build lại image.
- Seed chỉ tạo sinh viên, không cấp thẻ: thẻ vẫn cấp ở trang Sinh viên, vì PIN mặc định chỉ hiện
  một lần cho admin.

Bộ SDK Oracle không được đưa vào image (giấy phép không cho phân phối lại): nó chỉ được mount
chỉ-đọc vào container lúc build CAP và lúc chạy card-service.

### Tường lửa (nên làm một lần)

`jcsw.exe` không có tùy chọn chỉ nghe trên `127.0.0.1`, nên máy khác trong cùng mạng có thể gửi
lệnh thẳng tới thẻ (ví dụ thử sai PIN cho tới khi thẻ khóa), bỏ qua mọi kiểm tra của web. Docker
Desktop đi vào simulator qua `127.0.0.1`, nên chặn hết kết nối mạng tới `jcsw.exe` không ảnh hưởng
tới hệ thống. Chạy trong PowerShell **với quyền Administrator** (sửa đường dẫn nếu SDK để chỗ khác):

```powershell
New-NetFirewallRule -DisplayName "Java Card Simulator - chan ket noi mang" -Direction Inbound `
  -Program "C:\JavaCard\jcdk-sim-26.0\runtime\bin\jcsw.exe" -Action Block
```

Rồi `./project down` và `./project up` để kiểm tra card-service vẫn kết nối được.

`./project down` tắt mọi `jcsw` đang nghe ở cổng `SIMULATOR_PORT`, kể cả simulator bạn tự bật để
phát triển. Sau khi khởi động lại Windows, Docker Desktop có thể tự bật lại các container nhưng
simulator thì không: chạy `./project up`.

## Luồng sử dụng

1. **Quản trị viên** đăng nhập bằng `admin` + mật khẩu in ra lúc `up`, bị buộc đổi mật khẩu ngay.
2. Thêm sinh viên với mã đúng dạng `CT`/`DT`/`AT` + 6 chữ số (ví dụ `CT050123`; kiểm ở cả API và
   ràng buộc `CHECK` của MySQL), bấm **Cấp thẻ**: applet được cài lên simulator kèm mã SV, một
   **PIN mặc định 6 số** (hiện một lần cho admin) và khóa admin riêng của thẻ.
   Thẻ dùng được ngay; trang **Thẻ** có nút **Vô hiệu hóa** / **Bật lại** khi sinh viên báo mất thẻ.
   Một job chạy nền trong backend (5 giây một lần) gửi thư tới `<mã SV viết thường>@actvn.edu.vn`,
   kèm mã SV, mã thẻ, ngày cấp và PIN mặc định; mở khóa thẻ cũng gửi thư với PIN mới.
   - Cấp thẻ chỉ ghi thư vào hàng đợi (bảng `card_mails`), không chờ máy chủ thư.
   - PIN trong hàng đợi được mã hóa AES-256-GCM, và bị xóa ngay khi thư gửi xong hoặc bị bỏ.
   - Gửi không được thì chỉ là **cảnh báo**: cột **Email** ở trang Thẻ ghi lý do, log backend có
     dòng cảnh báo, thẻ vẫn cấp bình thường. Lỗi 5xx (ví dụ hộp thư không tồn tại) dừng ngay; lỗi
     tạm thời được thử lại tối đa 5 lần, lùi dần.
   - Mặc định thư rơi vào **Mailpit** (http://localhost:8025), không ra ngoài. Muốn gửi thật thì
     đặt `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` trong `.env` (xem
     `.env.example`) rồi chạy `./project up`.
3. **Sinh viên** đăng nhập bằng mã SV + PIN mặc định, bị buộc đổi PIN (thẻ cũng tự chặn mọi
   thao tác tới khi đổi). Sau đó mượn/trả thiết bị, xem và sửa hồ sơ mã hóa trên thẻ, xem lịch sử.
4. Nhập sai PIN **2 lần liên tiếp** thì mã SV bị dừng đăng nhập (thẻ khóa ở lần sai thứ 3, nên
   backend dừng trước để không ai cố tình khóa thẻ người khác). Quản trị viên bấm **Mở khóa** ở
   trang Thẻ: thẻ nhận PIN mặc định mới qua challenge–response AES bằng khóa admin của thẻ.

Quản trị viên còn quản lý thiết bị (thêm, đổi tên, số lượng, ngừng cho mượn), vô hiệu hóa/gỡ thẻ và
xem giao dịch kèm kết quả kiểm chữ ký.

## Phát triển và kiểm thử

| Phần | Lệnh |
| --- | --- |
| Applet → CAP | `powershell -File SmartCardDemo\scripts\build-cap.ps1` |
| card-service | `powershell -File SmartCardClient\scripts\run-tests.ps1` (tự bật simulator tạm trên cổng 9031) |
| Backend | `cd SmartCardBackend; npm test` (cần MySQL thử, xem README của backend) |
| Web | `cd SmartCardWeb; npm test; npm run dev` (Vite proxy `/api` tới `localhost:3456`) |

Không commit `.env`, `data/` hay file EEPROM. Đây là hệ thống chạy trên một máy (chỉ mở
`127.0.0.1:3456`), không phải cấu hình production: chưa có HTTPS và secure messaging với thẻ.
