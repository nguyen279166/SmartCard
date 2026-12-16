# SmartCardClient

Client Java dùng SDK Java Card để deploy `SmartCardDemo.cap` vào Eclipse Java Card Simulator và gửi APDU cho `LabEquipmentApplet`.

## Điều kiện

- Simulator đang chạy và lắng nghe ở `127.0.0.1:9025`.
- File CAP đã được build.
- PIN ban đầu của applet là `1234`; có thể đổi qua giao diện hoặc `INS 11`.

## Chạy trong Eclipse

Import thư mục `SmartCardClient` như một Maven project, sau đó chạy class:

```text
vn.lab.smartcard.LabCardClient
```

Client sẽ deploy CAP, chọn applet, xác thực PIN, đọc hồ sơ AES, mượn/trả `OSC1`
và in response APDU. Backend bridge hỗ trợ `change-pin`, `update-profile` và
`encrypted-profile` ngoài các lệnh nghiệp vụ.

Launch configuration `LabCardClient` đã được cấu hình module-path cho:

```text
C:\JavaCard\simulator\client\AMService\amservice.jar
C:\JavaCard\simulator\client\COMService\socketprovider.jar
```

Client cũng tự đăng ký socket provider và có fallback cho AMService khi Eclipse
chạy các JAR SDK trên classpath thay vì module-path. Vì vậy không cần thêm thủ
 công provider bằng tay trong source.
