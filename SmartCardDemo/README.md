# SmartCardDemo — thẻ quản lý mượn/trả thiết bị

Prototype Java Card cho đề tài **Thẻ quản lý mượn–trả thiết bị phòng Lab / Kho vật tư**.

## Applet

Applet mới nằm tại:

`src/com/demo/smartcard/LabEquipmentApplet.java`

File cấu hình CAP đã trỏ tới applet này:

`configurations/SmartCardDemo.json`

## Cá thể hóa: mỗi sinh viên một instance

Gói được nạp một lần; mỗi thẻ là một instance riêng của `LabEquipmentApplet`:

- Instance AID = `01020304050202` + ASCII mã SV (ví dụ `CT050123`), 14 byte.
- Install parameters (applet data, 30 byte): `mã SV (8 ASCII) | PIN mặc định (6 chữ số ASCII) | khóa admin (16 byte)`.
- Sau khi cài và sau mỗi lần admin unblock, thẻ ở trạng thái **phải đổi PIN**: chỉ cho VERIFY, CHANGE PIN, GET STATUS, GET PUBLIC KEY, GET CHALLENGE, ADMIN UNBLOCK.

## APDU

Tất cả lệnh dùng `CLA = 00`, `P1 = P2 = 00`. Dữ liệu nhiều byte theo thứ tự big-endian.

| INS | Tên | Dữ liệu vào | Kết quả / lỗi |
|---|---|---|---|
| `10` | Verify PIN | PIN 6 byte | sai: `63Cx` (x = số lần thử còn lại), đã khóa: `6983` |
| `11` | Change PIN | PIN cũ 6 + PIN mới 6 | PIN mới trùng PIN cũ hoặc không phải chữ số: `6A80`; xong thì hết trạng thái phải đổi PIN |
| `20` | Get profile | — | mã SV 8 byte, role 1 byte, số giao dịch 2 byte |
| `21` | Get encrypted profile | — | salt 16 + IV 16 + AES ciphertext 160 |
| `22` | Update profile | 160 byte hồ sơ | mã hóa và lưu; byte 0..7 luôn là mã SV |
| `30` / `31` | Borrow / Return | mã thiết bị 4 byte | payload 16 byte + chữ ký ECDSA; đã giữ: `6A89`, không giữ: `6A83`, đầy: `6A84`, hết bộ đếm: `6A8A` |
| `32` | Get holding | — | số lượng + danh sách mã thiết bị |
| `33` | Get status | — (không cần PIN) | trạng thái 1, số giao dịch 2, phải đổi PIN 1, số lần thử PIN còn lại 1 |
| `40` | Get public key | — (không cần PIN) | public key P-256 uncompressed, 65 byte |
| `50` | Get challenge | — | 16 byte ngẫu nhiên, dùng một lần |
| `51` | Admin unblock | `AES-128-ECB(khóa admin, challenge XOR (PIN mới ‖ 0…))` 16 + PIN mặc định mới 6 | sai: `6300`. Cryptogram gắn với PIN mới nên không đánh tráo PIN được |

Khi được SELECT, applet trả 2 byte `4C 43` ("LC") để phía máy chủ phân biệt với card manager.
Đổi PIN, unblock và mượn/trả (kể cả bước ký) đều chạy trong một transaction của Java Card: mất nguồn giữa chừng thì thẻ giữ nguyên trạng thái cũ.

Khi thẻ đang ở trạng thái phải đổi PIN, các lệnh `20`–`32` trả `6985`. PIN sai 3 lần sẽ khóa thẻ (`OwnerPIN`), chỉ mở được bằng lệnh `51`. Unblock đặt lại hồ sơ về rỗng, vì khóa hồ sơ được dẫn xuất từ PIN cũ.

Payload ký có định dạng cố định:

```text
mã SV(8) + action(1) + equipmentId(4) + quantity(1) + counter(2)
```

Chữ ký trả về ở dạng DER trên simulator. Hồ sơ (160 byte) gồm: mã SV 8, họ tên 32, ngày sinh 10, địa chỉ 48, mã BHYT 16, ảnh 44, dự phòng 2. Khóa AES hồ sơ = `SHA-256(PIN || salt)[0..15]`, chỉ nằm trong bộ nhớ transient. Vì PIN chỉ có 6 số và không kéo giãn khóa, hồ sơ chống được việc đọc lướt, không chống được người dump toàn bộ thẻ.

Build CAP không cần Eclipse: `powershell -File scripts\build-cap.ps1` trên Windows, hoặc container
`cap-builder` (`docker/build-cap.sh`) mỗi lần `./project up`; card-service tự nạp CAP lên simulator.

## Giới hạn hiện tại

- Khóa admin từng thẻ do backend dẫn xuất từ khóa chủ; lộ khóa chủ thì phải cấp lại toàn bộ thẻ.
- Mã thiết bị trên thẻ dài đúng 4 ký tự `A-Z0-9` (ví dụ `OSC1`); admin đặt mã này khi tạo thiết bị.
- Chưa có secure messaging giữa máy chủ và thẻ; chỉ dùng trên máy/mạng tin cậy.
