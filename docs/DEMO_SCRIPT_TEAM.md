# Kịch bản Demo & Hướng dẫn cho Thành viên Nhóm (Đề tài 12 — Shared KYC Registry)

Tài liệu này giúp cả nhóm hiểu nhanh **hệ thống đang làm gì**, **cách mở demo trong 1 phút** và **từng bước bấm nút + lời thoại khi thuyết trình trước giảng viên**.

---

## 1. Cách chạy demo trên máy bất kỳ (1 phút)

```bash
git clone https://github.com/Anvodich56/shared-kyc-registry.git
cd shared-kyc-registry
```

- **Trên Windows:** Nhấp đúp file **`run-demo.bat`** (tự động cài thư viện lần đầu nếu chưa có và mở server).
- **Trên macOS / Linux / Terminal:**
  ```bash
  npm --prefix backend install --omit=optional
  npm --prefix frontend install
  node scripts/dev.js
  ```
- Mở trình duyệt tới: **http://127.0.0.1:5173/**

---

## 2. Tóm tắt kiến trúc để cả nhóm giải thích trong 30 giây

- **Mục tiêu cốt lõi:** Tránh việc khách hàng sang ngân hàng mới phải xác minh eKYC lại từ đầu tốn kém, đồng thời cho phép ngân hàng tiếp nhận kiểm tra nhanh cảnh báo rủi ro/nợ xấu và kiểm toán bất biến.
- **3 vai trò độc lập:**
  1. **Ngân hàng A (`Org1MSP`):** Khởi tạo eKYC khớp CCCD/VNeID (QĐ 2345), mã hóa hồ sơ bằng **AES-256-GCM** lưu ngoài chuỗi trên **Private IPFS**, còn sổ cái **Hyperledger Fabric** chỉ giữ `kycId`, `customerHashId` (**HMAC-SHA256**), `ipfsCid`, `fileSha256` và trạng thái nhóm nợ.
  2. **Khách hàng (Ví trình duyệt WebCrypto):** Tự giữ cặp khóa **ECDSA P-256** và **RSA-OAEP** trong trình duyệt (server không giữ khóa khách hàng). Khách hàng tự ký số đồng ý chia sẻ, thu hồi quyền hoặc yêu cầu xóa dữ liệu (**Luật BVDLCN 91/2025/QH15**).
  3. **Ngân hàng B (`Org2MSP`):** Kiểm tra trạng thái nợ xấu (5 nhóm nợ **Thông tư 31/2024/TT-NHNN**) mà không thấy dữ liệu cá nhân thô; chỉ giải mã được hồ sơ IPFS sau khi khách hàng ký ECDSA cấp quyền và hệ thống đối chiếu khớp **SHA-256**.
  4. **Node Giám sát (`Org3MSP` / `NHNN_CIC_SUPERVISOR`):** Đại diện CIC/NHNN giám sát theo **NĐ 58/2021** & **NĐ 133/2024**, có quyền xác nhận tất toán liên ngân hàng.

---

## 3. Kịch bản Demo 4 phút (Bấm nút nào & Nói gì)

### Bước 0 — Nạp dữ liệu mẫu (`0:00 – 0:30`)
- **Thao tác:** Trên thanh tiêu đề trên cùng, bấm nút **`Stress Test: 5 Nhóm Nợ`** (hoặc **`VST: Nạp 2 Case Chuẩn`**).
- **Lời thoại gợi ý:**
  > *"Đây là giao diện điều phối liên ngân hàng ở chế độ mô phỏng cục bộ (`local-sim`). Khi bấm nạp danh mục 5 nhóm nợ, toàn bộ khóa ví ECDSA P-256 và RSA-OAEP của khách hàng được tạo ngay trên trình duyệt bằng WebCrypto — server không hề giữ khóa riêng của khách hàng. Hồ sơ PII được mã hóa AES-256-GCM trước khi đẩy lên IPFS."*
- **Chứng minh nhanh:** Chuyển sang tab **`Ngân hàng A • Phát hành KYC`**, bấm nút **`Ciphertext IPFS`** ở một hồ sơ bất kỳ để giảng viên thấy dữ liệu lưu ngoài chuỗi toàn bộ là bản mã đọc không được.

### Bước 1 — Case chặn Nợ xấu & Rủi ro Tức thì tại Ngân hàng B (`0:30 – 1:30`)
- **Thao tác:** Mở tab **`Ngân hàng B • Terminal Nợ xấu`**. Ở Watchlist bên trái, bấm vào **`KYC-2026-0002`** (*Trần V*** Hùng — Nhóm 4*). Sau đó bấm **`Batch Check`** ở góc trên Watchlist để sàng lọc cả 5 hồ sơ cùng lúc.
- **Lời thoại gợi ý:**
  > *"Khi khách hàng `KYC-2026-0002` sang Ngân hàng B đăng ký vay hoặc BNPL, Ngân hàng B truy vấn sổ cái theo mã băm HMAC-SHA256 mà không lộ PII. Hệ thống lập tức bật cảnh báo đỏ `REJECT_BAD_DEBT` vì khách đang ở Nhóm 4 quá hạn 210 ngày tại Ngân hàng A, khóa nút duyệt nhanh theo Điều 9 Thông tư 31/2024/TT-NHNN."*
  > *(Chỉ vào bảng Batch Check)*: *"Ngoài tra đơn lẻ, Ngân hàng B có thể sàng lọc hàng loạt danh sách hồ sơ cùng lúc, kèm bảng phân rã minh họa quy tắc để giải thích lý do từ chối."*

### Bước 2 — Luồng chuẩn: Xin quyền → Khách ký ECDSA → Giải mã & Đối chiếu Hash (`1:30 – 2:45`)
- **Thao tác:**
  1. Ở Watchlist bên trái, bấm chọn **`KYC-2026-0001`** (*Nguyễn M*** Anh — Nhóm 1 Sạch*).
  2. Ở khung **`Lệnh Thẩm định eKYC`** bên phải, bấm **`1. Gửi Yêu cầu Truy cập eKYC`**.
  3. Bấm **`Mở Ví Khách hàng để duyệt →`** (chuyển sang tab **`Khách hàng • Ví & Consent`**).
  4. Tại Ví Khách hàng, bấm **`Ký ECDSA & Đồng ý chia sẻ`**.
  5. Quay lại tab **`Ngân hàng B`**, chọn lại `KYC-2026-0001`, bấm **`2. Giải mã & Đối chiếu Hash`**.
- **Lời thoại gợi ý:**
  > *"Với khách sạch Nhóm 1, Ngân hàng B gửi yêu cầu truy cập có ghi rõ mục đích theo Luật 91/2025. Tại Ví Khách hàng, trình duyệt tự dùng khóa riêng ECDSA P-256 ký thông điệp kèm nonce chống phát lại (replay), đồng thời tự mở khóa AES và bọc lại bằng khóa công khai RSA của riêng Ngân hàng B, rồi ghi khóa bọc này vào Private Data Collection chứ không phơi lên world state chung."*
  > *"Khi Ngân hàng B tải file từ IPFS về, hệ thống kiểm tra SHA-256 khớp 100% mới giải mã ra hồ sơ đầy đủ của Nguyễn Minh Anh và tự động ghi nhận phí chia sẻ 15.000đ cho Ngân hàng A."*

### Bước 3 — Chứng minh Bảo mật: Tamper Test & Thu hồi / Xóa dữ liệu (`2:45 – 3:30`)
- **Thao tác:**
  1. Ngay tại Ngân hàng B, bấm **`Giả lập sửa 1 byte (Tamper Test)`** → thấy ngay cảnh báo đỏ `HASH_MISMATCH` và chặn giải mã.
  2. Sang tab **`Khách hàng • Ví & Consent`**, bấm **`Thu hồi quyền`** (và có thể thử nút **`Xóa hồ sơ (Crypto-Shredding)`** ở cuối hộp Consent).
- **Lời thoại gợi ý:**
  > *"Nếu kẻ tấn công sửa dù chỉ 1 byte trên file off-chain IPFS, đối chiếu SHA-256 lập tức phát hiện và khóa giải mã. Khi khách hàng thu hồi quyền hoặc yêu cầu xóa dữ liệu theo Điều 4 Luật 91/2025, hệ thống hủy khóa giải mã và unpin/xóa file trên IPFS (Crypto-Shredding), chỉ giữ lại dấu vết băm kiểm toán."*

### Bước 4 — Sổ cái Liên minh & Radar Rủi ro (`3:30 – 4:00`)
- **Thao tác:** Mở tab **`Consortium • Sổ cái & Radar`**.
- **Lời thoại gợi ý:**
  > *"Cuối cùng, tab Consortium Explorer hiển thị phân bố 5 nhóm nợ, Radar cảnh báo NPL/AML, độ trễ đo thực tế tính bằng mili-giây trên môi trường chạy hiện tại, và chuỗi block nối mã băm SHA-256 bất biến — mỗi giao dịch đều gắn đúng MSPID của tổ chức thực hiện (`Org1MSP` / `Org2MSP`)."*

---

## 4. Mẹo trả lời nhanh nếu giảng viên hỏi khó
1. **"Vì sao một ngân hàng khác không thể tự xóa nợ xấu giúp khách?"**
   → Chaincode không nhận tên ngân hàng do client tự gõ mà đọc trực tiếp từ `ctx.clientIdentity.getMSPID()`. Từng ngân hàng được lưu riêng trong `creditByBank`, luôn lấy nhóm cao nhất (Điều 9 TT 31/2024), và muốn hạ nhóm nợ bắt buộc phải có `settlementProofHash` (64 hex) từ đúng ngân hàng báo cáo hoặc node giám sát `NHNN_CIC_SUPERVISOR`.
2. **"Khách thu hồi quyền xong, Ngân hàng B đã tải bản rõ về máy rồi thì sao?"**
   → Blockchain không thể xóa file đã lưu offline trên máy Ngân hàng B, vì vậy hệ thống kết hợp giới hạn pháp lý (FATF R.17), xoay khóa (`RotateKey`) cho các lần chia sẻ sau, và đề xuất hướng phát triển dùng **Verifiable Credentials (tiết lộ chọn lọc)** / **zkKYC** để ngân hàng B không cần tải nguyên hồ sơ gốc.
3. **"Đã chạy thử trên Fabric thật chưa?"**
   → Nêu trung thực: Toàn bộ code chaincode (MSPID, ABAC, PDC, deterministic `getTxTimestamp`, `submitAsync`) và script dựng mạng 2 org (`network/start-network.sh`) đã viết đầy đủ, nhưng demo trình bày đang chạy ở chế độ `local-sim` (nhờ giữ nguyên lớp kiểm thử & mật mã thật) và nhóm sẽ chạy benchmark Hyperledger Caliper trên cụm Docker 2 org trước buổi bảo vệ chính thức.
