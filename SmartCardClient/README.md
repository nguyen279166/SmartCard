# SmartCardClient — card-service

Dịch vụ Java 17 chạy liên tục, là cầu nối duy nhất giữa backend và Java Card Simulator. Giữ một kết
nối tới simulator, xếp mọi lệnh APDU vào một luồng duy nhất, nạp CAP lên simulator khi cần, và mở
API HTTP nội bộ (cổng 8085) cho backend.

## API

Mọi request phải có header `X-Service-Token` (từ `CARD_SERVICE_TOKEN`, tối thiểu 24 ký tự); body
dạng form-urlencoded; trả JSON.

| Route | Việc làm |
| --- | --- |
| `GET /health` | Simulator có kết nối được không |
| `POST /cards` | Cài instance applet cho một mã SV (`studentId`, `defaultPin`, `adminKey`) |
| `DELETE /cards/{id}` | Gỡ instance |
| `POST /cards/{id}/verify` · `change-pin` | Kiểm PIN, đổi PIN |
| `POST /cards/{id}/unblock` | Mở khóa bằng challenge–response với khóa admin, đặt PIN mặc định mới |
| `POST` / `PUT /cards/{id}/profile` | Đọc / ghi hồ sơ mã hóa trên thẻ |
| `POST /cards/{id}/borrow` · `return` | Mượn/trả, trả về payload và chữ ký của thẻ |

Lỗi trả mã ổn định (`PIN_INVALID`, `PIN_BLOCKED`, `PIN_CHANGE_REQUIRED`, `ALREADY_HOLDING`,
`SIMULATOR_DOWN`, `OUTCOME_UNKNOWN`, ...). `OUTCOME_UNKNOWN` (504) nghĩa là lệnh đã gửi tới thẻ
nhưng không chắc thẻ đã thực hiện: kết nối bị đặt lại và backend đối chiếu lại với thẻ.

## Cấu hình

| Biến | Mặc định |
| --- | --- |
| `SIMULATOR_HOST` / `SIMULATOR_PORT` | `host.docker.internal` / `9025` |
| `CARD_SERVICE_BIND` / `CARD_SERVICE_PORT` | `0.0.0.0` / `8085` |
| `CARD_SERVICE_TOKEN` | bắt buộc |
| `LABCARD_CAP_PATH` | `/cap/SmartCardDemo.cap` trong Docker |
| `LABCARD_CLIENT_PROPERTIES` | `client.config.properties` của SDK simulator |

Image Docker chỉ chứa class đã biên dịch; các JAR `amservice.jar` và `socketprovider.jar` của Oracle
được mount chỉ-đọc từ thư mục SDK trên máy.

## Kiểm thử

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-tests.ps1   # -UnitOnly để bỏ test tích hợp
```

Cần CAP đã build (`SmartCardDemo\scripts\build-cap.ps1`). Test tích hợp tự bật một simulator tạm
(cổng 9031, không ghi EEPROM) nên không đụng tới thẻ thật trong `data/simulator/`.
