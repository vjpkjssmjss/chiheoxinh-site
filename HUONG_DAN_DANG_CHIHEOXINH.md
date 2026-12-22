# Hướng Dẫn Đưa Website Lên Tên Miền `chiheoxinh.com` (Miễn Phí 100%)

Thư mục dự án: `D:\STORE\chiheoxinh_site`

Website được thiết kế theo mô hình **Web tĩnh siêu nhẹ + Tự động đồng bộ YouTube (không tốn tiền thuê VPS/hosting, giống hệ thống `n2tvn.com` hiện tại của bạn)**.

---

## 1. Xem Thử Ngay Trên Máy Tính
- Bấm đúp file **`MO_WEB_XEM_THU.bat`** → Trình duyệt tự mở `http://127.0.0.1:8765/`.
- Mở trang quản trị thêm tập mới tại: `http://127.0.0.1:8765/admin.html`.

---

## 2. Đưa Lên Tên Miền `https://chiheoxinh.com/` (GitHub Pages — Miễn Phí Trọn Đời)

### Bước A — Tạo Repository Trên GitHub
1. Truy cập `https://github.com/new` bằng tài khoản `vjpkjssmjss`.
2. Đặt tên repository: **`chiheoxinh-site`** (chọn **Public**), bấm **Create repository**.
3. Chạy các lệnh sau trong PowerShell tại `D:\STORE\chiheoxinh_site`:
   ```powershell
   cd D:\STORE\chiheoxinh_site
   git init -b main
   git add .
   git commit -m "Khởi tạo website chiheoxinh.com"
   git remote add origin git@github.com:vjpkjssmjss/chiheoxinh-site.git
   git push -u origin main
   ```

### Bước B — Bật GitHub Pages & Tên Miền Riêng
1. Vào repository `chiheoxinh-site` → **Settings** → **Pages**.
2. Ở mục **Build and deployment**:
   - Source: **Deploy from a branch**
   - Branch: **`main`** / **`(root)`** → bấm **Save**.
3. Ở mục **Custom domain**: file `CNAME` (`chiheoxinh.com`) đã được tạo sẵn; sau khi DNS cập nhật, tick chọn **Enforce HTTPS**.

### Bước C — Trỏ DNS Cho Tên Miền `chiheoxinh.com`
Đăng nhập nơi quản lý tên miền `chiheoxinh.com` (GoDaddy / Cloudflare / nhà cung cấp DNS), xóa 2 bản ghi A parking cũ (`15.197.225.128`, `3.33.251.168`) và thêm đúng 5 bản ghi sau:

| Loại (Type) | Tên (Host / Name) | Giá trị (Value / Points to) |
| :--- | :--- | :--- |
| `A` | `@` | `185.199.108.153` |
| `A` | `@` | `185.199.109.153` |
| `A` | `@` | `185.199.110.153` |
| `A` | `@` | `185.199.111.153` |
| `CNAME` | `www` | `vjpkjssmjss.github.io` |

> Chờ khoảng 5–15 phút là `https://chiheoxinh.com/` và `https://www.chiheoxinh.com/` hoạt động mượt mà với chứng chỉ bảo mật SSL xanh!

---

## 3. Cách Cập Nhật Tập Phim Mới Mỗi Ngày (3 Cách Cực Nhanh)

1. **Hoàn toàn tự động (Không cần đụng tay):**
   - File `.github/workflows/sync-youtube.yml` đã cấu hình sẵn để GitHub Actions **tự động quét toàn bộ 8 kênh YouTube mỗi 6 tiếng một lần** và đẩy tập mới thẳng lên `chiheoxinh.com`.
   - Bạn cũng có thể bấm chạy ngay bất cứ lúc nào tại tab **Actions** trên GitHub → **Run workflow**.
2. **Quản lý trực tiếp trên Web (`https://chiheoxinh.com/admin.html`):**
   - Dán link YouTube bất kỳ → bấm **Lấy thông tin** → chọn kênh / ghim lên Hero Banner → tải `catalog.json` hoặc nhập GitHub Token để xuất bản 1 chạm ngay từ điện thoại!
3. **Chạy 1 chạm trên máy tính:**
   - Bấm đúp file **`CAP_NHAT_TAP_MOI.bat`** để đồng bộ toàn bộ 8 kênh ngay lập tức.
