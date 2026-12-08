# Shared KYC & Bad-Debt Registry (Hyperledger Fabric + Private IPFS)

Hệ thống định danh số liên ngân hàng (**Shared KYC Registry**) sử dụng **Hyperledger Fabric** (MSPID + ABAC + Private Data Collections) và **Private IPFS** (mã hóa lai **AES-256-GCM + RSA-OAEP + HMAC-SHA256**), tích hợp mô-đun cảnh báo **5 nhóm nợ Thông tư 31/2024/TT-NHNN**, chữ ký số **ECDSA P-256** từ ví **WebCrypto** của khách hàng (**Luật BVDLCN 91/2025/QH15**), và **Crypto-Shredding** khi khách hàng yêu cầu xóa dữ liệu.

> - Tài liệu kiến trúc, pháp lý, STRIDE & hướng phát triển: [docs/ARCHITECTURE_AND_COMPLIANCE.md](docs/ARCHITECTURE_AND_COMPLIANCE.md)
> - **Kịch bản demo & hướng dẫn thuyết trình cho nhóm:** [docs/DEMO_SCRIPT_TEAM.md](docs/DEMO_SCRIPT_TEAM.md)

---

## 1. Cải tiến Bảo mật & Kiến trúc (Theo rà soát P0 + P1)
- **Xác thực MSPID & ABAC (`chaincode/lib/sharedKycContract.js`):** Không tin tham số `reportingBank` / `requesterBank` do client tự khai; chaincode đọc danh tính trực tiếp từ `ctx.clientIdentity.getMSPID()` (`Org1MSP` = `BANK_A`, `Org2MSP` = `BANK_B`, `Org3MSP` + `role=cic_supervisor` = `NHNN_CIC_SUPERVISOR`).
- **Chaincode tất định 100%:** Loại bỏ hoàn toàn `Date.now()` và `new Date()` khỏi chaincode; chỉ sử dụng `ctx.stub.getTxTimestamp()`.
- **Ví Khách hàng phía Trình duyệt (WebCrypto):** Khóa riêng **ECDSA P-256** và **RSA-OAEP** nằm hoàn toàn trong trình duyệt (`frontend/src/services/customerWalletCrypto.ts`), không lưu trên server. Mọi lệnh `GrantConsent`, `RevokeConsent`, `RequestErasure` đều kèm chữ ký số ECDSA + `nonce` chống replay.
- **Tách Keystore từng Ngân hàng & Xác thực API:** Mỗi tổ chức giữ keystore riêng (`bank_a.json`, `bank_b.json`, `nhnn_cic_supervisor.json`); mọi endpoint yêu cầu `Authorization: Bearer <orgToken>`.
- **Private Data Collections & Composite Audit:** Khóa AES bọc cho ngân hàng lưu trong `ConsortiumSensitivePDC` (`chaincode/collections_config.json`), nhật ký kiểm toán lưu theo composite key `AUDIT~kycId~timestamp~txId` tránh xung đột MVCC.
- **Không lộ bí mật trong Repo:** `network/swarm.key`, `.env`, `backend/data/` đã bị loại trừ qua `.gitignore`; `network/start-network.sh` tự sinh `swarm.key` lúc chạy.

---

## 2. Khởi chạy 1 bước (Chế độ `local-sim`)

```bash
# Cách 1 (Windows): nhấp đúp file run-demo.bat

# Cách 2 (macOS/Linux/Windows CLI):
npm --prefix backend install --omit=optional
npm --prefix frontend install
node scripts/dev.js
```

- **Frontend Terminal:** http://127.0.0.1:5173/
- **Backend API:** http://127.0.0.1:4000/api/health

### Chạy kiểm thử & benchmark
```bash
node --test chaincode/test/sharedKycContract.test.js
npm --prefix backend test
./backend/node_modules/.bin/tsx scripts/benchmark.js
```

---

## 3. Khai báo học thuật (AI Disclosure)

Dự án phục vụ môn học *Blockchain trong Thương mại điện tử* (Đề tài 12). Sinh viên khai báo trung thực các phần được AI hỗ trợ (thiết kế kiến trúc, sinh mã nguồn mẫu, kiểm thử tự động, rà soát bảo mật) theo đúng quy định môn học.
