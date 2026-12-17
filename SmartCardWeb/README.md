# SmartCardWeb

Giao diện React 19 + Vite + React Router. Trong Docker được build rồi phục vụ bằng nginx
(`nginx.conf`), nginx cũng chuyển `/api` sang backend và giới hạn tần suất đăng nhập.

| Khu | Màn hình |
| --- | --- |
| Đăng nhập | Một form chung: nhập mã SV (CT/DT/AT + 6 số) thì đăng nhập bằng PIN thẻ, nhập tên khác thì đăng nhập quản trị bằng mật khẩu |
| `/admin` | Tổng quan (mã SV đang bị dừng, đối chiếu tồn kho, trạng thái simulator), Sinh viên, Thẻ, Thiết bị, Giao dịch |
| `/student` | Thẻ của tôi, Mượn / trả, Hồ sơ trên thẻ, Lịch sử |

Khi còn dùng mật khẩu khởi tạo (admin) hoặc PIN mặc định (sinh viên), mọi màn khác bị khóa cho tới
khi đổi xong. PIN mặc định do admin cấp chỉ hiện một lần trong hộp thoại và bị xóa khỏi bộ nhớ khi
đóng. Mỗi vai trò chỉ vào được khu của mình (backend cũng kiểm lại mọi request).

Giao diện: font Plus Jakarta Sans (có tiếng Việt) và JetBrains Mono cho mã SV/mã thẻ, đóng gói
cùng app (không tải từ Google Fonts nên chạy được offline và hợp với CSP `self`); icon Lucide.
Màu (xanh dương, kiểu tonal: nút và mục đang chọn có nền nhạt, chữ màu chủ đạo), font, bo góc, bóng đổ
nằm trong `src/styles/tokens.css`; các file CSS khác chỉ dùng các biến này.

```bash
npm ci
npm run dev     # http://localhost:5173, /api chuyển tới http://127.0.0.1:3456 (stack đang chạy)
npm test        # Vitest + Testing Library
npm run build   # tsc + vite build vào dist/
```
