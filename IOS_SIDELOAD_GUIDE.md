# Hướng Dẫn Build & Cài App iOS Không Cần Tài Khoản Apple Developer ($99)

Project đã được cấu hình GitHub Actions (`macos-15`) để tự động xuất file **`ShrimpMate-unsigned.ipa`** (đã trỏ sẵn về API Cloud `https://api.34.87.11.123.nip.io`) mà không cần máy Mac cá nhân hay tài khoản Apple Developer trả phí.

---

## Bước 1: Tải file `.ipa` từ GitHub Actions
1. Mở repository `lanhuong111204/ShrimpMate_Mobile` trên GitHub → chọn tab **Actions**.
2. Mở workflow **Build iOS Unsigned IPA** (lần chạy mới nhất có tick xanh; mất khoảng 10–15 phút để Xcode biên dịch).
3. Cuộn xuống mục **Artifacts** ở cuối trang → tải **`ShrimpMate-iOS-unsigned-ipa`** và giải nén để lấy file `ShrimpMate-unsigned.ipa`.

*(Nếu muốn đổi URL API khi build, vào tab **Actions → Build iOS Unsigned IPA → Run workflow** và nhập `api_url`).*

---

## Bước 2: Ký & Cài lên iPhone bằng Sideloadly (Miễn phí)
1. Tải và cài đặt **Sideloadly** (miễn phí cho Windows / macOS) tại `https://sideloadly.io/` *(trên Windows cần cài bản iTunes non-Store nếu chưa có driver iPhone)*.
2. Cắm iPhone vào máy tính bằng cáp USB và bấm **Tin cậy máy tính này (Trust)** trên iPhone.
3. Mở Sideloadly:
   - Kéo thả file **`ShrimpMate-unsigned.ipa`** vào biểu tượng IPA.
   - Nhập **Apple ID (iCloud)** bình thường của bạn vào ô *Apple Account*.
   - Bấm **Start** và nhập mật khẩu Apple ID / mã OTP 2FA nếu được hỏi.
4. Chờ vài chục giây đến khi Sideloadly báo **Done** — app **ShrimpMate** sẽ xuất hiện trên màn hình chính của iPhone.

---

## Bước 3: Tin cậy chứng chỉ & Bật Developer Mode trên iPhone
1. Vào **Cài đặt (Settings) → Cài đặt chung (General) → Quản lý VPN & Thiết bị (VPN & Device Management)**.
2. Chọn dòng Apple ID của bạn → bấm **Tin cậy (Trust)**.
3. Nếu iPhone chạy **iOS 16 trở lên**, vào **Cài đặt → Quyền riêng tư & Bảo mật (Privacy & Security) → Chế độ nhà phát triển (Developer Mode)** → bật **ON** và khởi động lại máy theo hướng dẫn trên màn hình.

---

## Lưu ý về chứng chỉ Apple ID miễn phí
- Apple giới hạn ứng dụng ký bằng Apple ID miễn phí có hiệu lực **7 ngày**, tối đa 3 app sideload hoạt động đồng thời trên 1 iPhone, và không hỗ trợ Push Notification từ xa (APNs) khi app tắt hẳn — tuy nhiên cảnh báo thời gian thực qua Socket.IO (`wss://`) vẫn hoạt động đầy đủ khi mở ứng dụng.
- Sau 7 ngày, chỉ cần mở lại Sideloadly (hoặc bật chế độ tự làm mới qua Wi-Fi trong Sideloadly) để gia hạn thêm 7 ngày mà không mất dữ liệu đăng nhập.
