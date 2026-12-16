# SmartCardDemo — thẻ quản lý mượn/trả thiết bị

Prototype Java Card cho đề tài **Thẻ quản lý mượn–trả thiết bị phòng Lab / Kho vật tư**.

## Applet

Applet mới nằm tại:

`src/com/demo/smartcard/LabEquipmentApplet.java`

File cấu hình CAP đã trỏ tới applet này:

`configurations/SmartCardDemo.json`

## APDU prototype

Tất cả lệnh dùng `CLA = 00`. Dữ liệu nhiều byte dùng thứ tự byte như Java Card (`big-endian`).

| INS | Tên | Dữ liệu vào | Kết quả |
|---|---|---|---|
| `10` | Verify PIN | 4 byte PIN | Xác thực thẻ |
| `11` | Change PIN | PIN cũ 4 byte + PIN mới 4 byte | Đổi PIN, vẫn giới hạn 3 lần sai |
| `20` | Get profile | Không | User ID 4 byte, role 1 byte, số giao dịch 2 byte |
| `21` | Get encrypted profile | Không | Salt 16 + IV 16 + AES ciphertext 160 byte |
| `22` | Update profile | 160 byte hồ sơ | Mã hóa và lưu hồ sơ trên thẻ |
| `30` | Borrow | Equipment ID 4 byte | Thêm thiết bị vào danh sách đang giữ |
| `31` | Return | Equipment ID 4 byte | Xóa thiết bị khỏi danh sách đang giữ |
| `32` | Get holding | Không | Số lượng + danh sách Equipment ID |
| `33` | Get status | Không | Trạng thái 1 byte + số giao dịch 2 byte |
| `40` | Get public key | Không | Public key P-256 dạng uncompressed, 65 byte |

PIN demo của simulator là `1234`. PIN sai quá 3 lần sẽ làm `OwnerPIN` khóa thẻ theo cơ chế của Java Card. Các lệnh đọc hồ sơ và mượn/trả đều yêu cầu PIN đã xác thực.

## Dữ liệu đang lưu trên thẻ

- User ID demo: `U001`
- Quyền demo: borrower (`01`)
- Hồ sơ chủ thẻ gồm họ tên, ngày sinh, địa chỉ, mã bảo hiểm và vùng ảnh/thumbnail;
  dữ liệu được lưu dưới dạng AES-128-CBC ciphertext.
- Tối đa 8 thiết bị, mỗi mã thiết bị dài 4 byte
- Bộ đếm giao dịch 2 byte
- Trạng thái thẻ (`00` sẵn sàng, `01` đã phát sinh giao dịch offline)
- Cặp khóa ECDSA P-256 được sinh trên thẻ; private key không rời khỏi applet

Mỗi lệnh `BORROW`/`RETURN` trả về payload giao dịch và chữ ký ECDSA. Payload có
định dạng cố định:

```text
userId(4) + action(1) + equipmentId(4) + quantity(1) + counter(2)
```

Chữ ký được trả ở dạng DER trên simulator. Backend chuyển public key P-256 từ
định dạng uncompressed sang SPKI và xác minh chữ ký trước khi ghi giao dịch.

## Giới hạn hiện tại

- PIN ban đầu `1234`, user `U001` và mã thiết bị là dữ liệu demo. PIN có thể đổi
  bằng `INS 11`; khóa AES hồ sơ được dẫn xuất lại từ PIN mới.
- Simulator chỉ hỗ trợ mã thiết bị 4 byte; backend ánh xạ `OSC-001` thành `OSC1`.
- Cần bổ sung cơ chế cá thể hóa thẻ, secure messaging và quản lý nhiều thẻ trước
  khi triển khai production.
