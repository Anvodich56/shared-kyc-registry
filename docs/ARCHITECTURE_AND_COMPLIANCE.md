# Kiến trúc, Cơ sở Pháp lý, Mô hình Đe dọa STRIDE & Hướng phát triển (Đề tài 12)

## 1. Định vị Phạm vi & Cơ sở Pháp lý tại Việt Nam
- **Trọng tâm đề tài (Shared KYC Registry):** Mạng liên minh định danh số **Hyperledger Fabric + Private IPFS** gồm 3 vai trò chính: Ngân hàng khởi tạo (`Org1MSP`), Ngân hàng tiếp nhận (`Org2MSP`), và Khách hàng (sở hữu cặp khóa ECDSA P-256 & RSA-OAEP trên ví trình duyệt).
- **Định vị mô-đun Nợ xấu (Thông tư 31/2024/TT-NHNN):** Tại Việt Nam, hoạt động thông tin tín dụng tập trung do **CIC** và các công ty thông tin tín dụng được NHNN cấp phép thực hiện theo **Nghị định 58/2021/NĐ-CP** (sửa đổi bởi **Nghị định 133/2024/NĐ-CP**). Do đó, trong mô hình kiến trúc liên minh, **NHNN / CIC (`Org3MSP` với thuộc tính ABAC `role=cic_supervisor`)** đóng vai trò node giám sát/điều phối đối với các nghiệp vụ cảnh báo nợ xấu liên ngân hàng; phần tra cứu 5 nhóm nợ đóng vai trò mô-đun giá trị gia tăng tích hợp vào quy trình thẩm định eKYC.
- **Các văn bản pháp lý áp dụng:**
  - **Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15** (hiệu lực 01/01/2026) & **Nghị định 356/2025/NĐ-CP**: quyền được biết, đồng ý (`GrantConsent` kèm chữ ký ECDSA), rút đồng ý (`RevokeConsent` + xoay khóa) và quyền xóa (`RequestErasure` — Crypto-shredding + unpin/GC IPFS).
  - **Luật Phòng, chống rửa tiền 2022** & **Thông tư 09/2023/TT-NHNN**: khung chuẩn cho kiểm tra AML/CDD/PEP (cờ AML trên prototype hiện là mô phỏng tối giản).
  - **Quyết định 2345/QĐ-NHNN**: đối chiếu sinh trắc học khớp CCCD gắn chip / VNeID (C06).
  - **Thông tư 31/2024/TT-NHNN**: phân loại 5 nhóm nợ (ngưỡng 10 / 90 / 180 / 360 ngày) và Điều 9 (xếp vào nhóm nợ có mức rủi ro cao nhất qua `creditByBank`).
  - **FATF Recommendations 10 & 17**: thẩm định khách hàng (CDD) và quy định dựa vào bên thứ ba (*reliance on third parties*).

---

## 2. Bài học Quản trị từ Thực tế (Invidem — Nordic KYC Utility)
- **Invidem** (do 6 ngân hàng lớn Bắc Âu thành lập năm 2019) đã phải giải thể vì **trở ngại quản trị, phân bổ trách nhiệm pháp lý khi KYC sai sót (FATF R.17), và bài toán mô hình phí**, chứ không phải vì công nghệ blockchain không chạy được.
- **Cách hệ thống này giải quyết trong mô hình đề xuất:**
  1. Lưu dấu vết kiểm toán bất biến ai là ngân hàng khởi tạo (`issuerMspId`) để quy trách nhiệm pháp lý rõ ràng.
  2. Tách bạch trách nhiệm theo từng MSPID (`ctx.clientIdentity.getMSPID()`).
  3. Cơ chế chia sẻ chi phí minh bạch trên sổ cái (`costSharing`: 15.000 VNĐ/lượt tái sử dụng), giúp ngân hàng khởi tạo thu hồi chi phí eKYC ban đầu.

---

## 3. Mô hình Đe dọa STRIDE & Giới hạn Thực tế

| Nhóm đe dọa (STRIDE) | Kịch bản tấn công | Biện pháp đã cài đặt trong mã nguồn | Giới hạn còn lại (nêu trung thực khi bảo vệ) |
| :--- | :--- | :--- | :--- |
| **Spoofing (Giả danh)** | Ngân hàng khác tự xưng là `BANK_A` hoặc `NHNN_CIC_SUPERVISOR` để hạ nhóm nợ | Chaincode lấy danh tính từ `ctx.clientIdentity.getMSPID()` & ABAC `role=cic_supervisor`; Backend chặn `401` nếu thiếu token org | Ở chế độ `local-sim`, token org là mô phỏng; triển khai thật bắt buộc dùng chứng chỉ X.509 từ Fabric CA + mTLS |
| **Tampering (Giả mạo)** | Sửa 1 byte file mã hóa trên IPFS hoặc giả chữ ký đồng ý | Đối chiếu `SHA-256` + `AES-GCM authTag`; xác minh chữ ký **ECDSA P-256** + `usedNonces` chống replay; hạ nhóm nợ cần 64-hex `settlementProofHash` | Dữ liệu giải mã xong nếu ngân hàng B tự lưu offline thì không ngăn được sao chép ngoài hệ thống |
| **Repudiation (Chối bỏ)** | Chối đã tra cứu hoặc đã duyệt/thu hồi consent | Ghi `AUDIT~kycId~timestamp~txId` (composite key) + Fabric Events | Chế độ `local-sim` lưu chuỗi block JSON cục bộ; cần chạy trên Fabric nhiều org thật để có endorsement đa bên |
| **Information Disclosure** | Lộ PII hoặc vết consent trên kênh công khai | PII mã hóa AES-256-GCM trên Private IPFS; `customerHashId` dùng **HMAC-SHA256**; `encryptedAesKey` đưa vào **PDC (`ConsortiumSensitivePDC`)** | PDC vẫn để lộ metadata (hash, thời điểm ghi) theo bài báo *arXiv:2109.03574*; CCCD 12 số nếu lộ HMAC secret vẫn có thể dò |
| **Denial of Service** | Nhiều ngân hàng tra cứu đồng thời gây xung đột MVCC trên key KYC | `CheckBadDebtStatus` chỉ ghi composite key riêng biệt (`AUDIT~...`), không ghi đè key `KYCRecord` | Cần đo TPS thực tế bằng Hyperledger Caliper trên cụm Fabric thật |
| **Elevation of Privilege** | Ngân hàng B tự hạ nhóm nợ xấu hoặc dùng khóa riêng khách hàng | Tách `keystores/bank_a.json`, `bank_b.json`; khóa riêng khách hàng giữ bằng **WebCrypto** ở trình duyệt | Khi khách hàng thu hồi quyền, dữ liệu đã giải mã trước đó cần chính sách **xoay khóa (`RotateKey`)** & ràng buộc pháp lý |

---

## 4. Lưu ý về Mô hình Điểm tín dụng & Đo lường Hiệu năng
- **Chấm điểm tín dụng (`creditScoring.ts`):** Công thức tính điểm `300–850` và `PD%` chỉ mang tính **minh họa quy tắc nghiệp vụ** theo Thông tư 31/2024/TT-NHNN, **không** phải mô hình thống kê PD/LGD đã hiệu chỉnh trên dữ liệu thật.
- **Hiệu năng:**
  - Chế độ `local-sim` đo độ trễ API + mã hóa thực tế (hiển thị bằng `ms` trên giao diện) và có script `scripts/benchmark.js`.
  - Khi triển khai trên cụm Hyperledger Fabric thật (Docker 2–4 org), sử dụng **Hyperledger Caliper** để đo TPS/latency chuẩn thay cho kết quả mô phỏng cục bộ.

---

## 5. Tài liệu Tham khảo Học thuật & Mã nguồn mở
1. Drăgan & Manulis, *KYChain: User-Controlled KYC Data Sharing and Certification* ([arXiv:2001.01659](https://arxiv.org/pdf/2001.01659)).
2. Norvill et al., *Technical System Paper: P2P KYC Sharing* (BSCI 2020).
3. *On the Security and Privacy of Hyperledger Fabric* ([arXiv:2109.03574](https://arxiv.org/pdf/2109.03574)).
4. *hyperledger/fabric-samples*: `asset-transfer-private-data`, `asset-transfer-abac`.
5. *Nas2020/eKYC*, *kausthubtm/E-KYC*, *x-chain/hlf-ipfs*, *NicholasMamo/dwarna*.

---

## 6. Hướng phát triển (P2)
- **Verifiable Credentials & Tiết lộ chọn lọc (AnonCreds / BBS+):** Ngân hàng A cấp VC "đã KYC mức 2", ngân hàng B xác minh mà không cần tải toàn bộ hồ sơ.
- **zkKYC (Circom / SnarkJS):** Chứng minh "đủ tuổi & không thuộc nhóm nợ xấu" mà không lộ nhóm nợ cụ thể hay PII.
- **Proxy Re-encryption (Umbral):** Cấp quyền giải mã không qua trung gian.
- **Kết nối VNeID / C06** làm gốc định danh quốc gia và tích hợp **Endorsement Policy** `AND('Org1MSP.peer','Org2MSP.peer')` cho giao dịch ghi trọng yếu.
