# LAVIECO: Thiết kế cơ sở dữ liệu

| | |
|---|---|
| **Phiên bản** | v0.4 (bản nháp, chờ duyệt) |
| **Cập nhật** | 17/10/2026 |
| **Phụ trách** | Võ Chí Trọng (CTO) |
| **Đối tượng đọc** | Đội phát triển, CISO |
| **Tài liệu liên quan** | `01-nghiep-vu.md` · `02-kien-truc.md` (đầu vào) · `04-cau-truc-ma-nguon.md` |

> **Phạm vi:** tài liệu mô tả **thiết kế dữ liệu**: chia database và collection thế nào, chỗ nào nhúng, chỗ nào tham chiếu, các trường chính, index, vòng đời và quyền riêng tư. **Nguồn sự thật cho từng trường và kiểu dữ liệu là Zod schema trong `packages/shared`**; tài liệu này không lặp lại toàn bộ trường để tránh lệch code. Khi hai bên khác nhau, Zod schema thắng và tài liệu này cần được sửa.
>
> Phạm vi chi tiết: **Giai đoạn 1** (3 database: identity, content, lead). Giai đoạn 2–3 chỉ nêu định hướng ở mục 9.

## Mục lục

1. [Nguyên tắc & quy ước](#1-nguyên-tắc--quy-ước)
2. [Tổng quan](#2-tổng-quan)
3. [Mẫu tài liệu có thể xuất bản (publishable)](#3-mẫu-tài-liệu-có-thể-xuất-bản-publishable)
4. [Database `lavieco_identity`](#4-database-lavieco_identity)
5. [Database `lavieco_content`](#5-database-lavieco_content)
6. [Database `lavieco_lead`](#6-database-lavieco_lead)
7. [Tham chiếu chéo, giao dịch & nhất quán](#7-tham-chiếu-chéo-giao-dịch--nhất-quán)
8. [Vòng đời dữ liệu, quyền riêng tư & sao lưu](#8-vòng-đời-dữ-liệu-quyền-riêng-tư--sao-lưu)
9. [Định hướng Giai đoạn 2–3](#9-định-hướng-giai-đoạn-23)
10. [Vận hành: migration, index, quyền truy cập](#10-vận-hành-migration-index-quyền-truy-cập)
11. [Truy vết use case → collection](#11-truy-vết-use-case--collection)
12. [Giả định & câu hỏi mở](#12-giả-định--câu-hỏi-mở)
13. [Lịch sử phiên bản](#13-lịch-sử-phiên-bản)

---

## 1. Nguyên tắc & quy ước

### 1.1 Nguyên tắc thiết kế

| # | Nguyên tắc | Nghĩa là |
|---|---|---|
| N1 | **Mỗi service một database** (từ P3 ở `02`) | Không service nào đọc/ghi database của service khác. Không có `$lookup` chéo database. |
| N2 | **Thiết kế theo cách truy cập** | Nhúng những gì luôn đọc cùng nhau; tách những gì phát triển không giới hạn hoặc có vòng đời riêng. |
| N3 | **Nhúng có giới hạn** | Mảng nhúng luôn có trần (ghi rõ ở từng collection), tránh tài liệu phình vô hạn và giới hạn 16 MB. |
| N4 | **Tham chiếu chéo service = ID + bản chụp (snapshot)** | Không có khóa ngoại. Dữ liệu lịch sử (lead) lưu bản chụp thứ khách đã thấy (tên tác phẩm, khoảng giá lúc gửi). |
| N5 | **Xóa mềm, lưu trữ thay vì xóa** (BR-04) | Chỉ xóa thật khi xử lý yêu cầu xóa dữ liệu cá nhân, hoặc dữ liệu tạm có TTL. |
| N6 | **Dữ liệu cá nhân tối thiểu** (BR-06, BR-08) | Không có trường nào chứa dữ liệu học sinh. Log/outbox không chứa PII. |
| N7 | **Bất biến ở những chỗ cần tin cậy** | Nhật ký hoạt động chỉ thêm; mã QR không đổi; phiên bản nội dung đã xuất bản không sửa. |

### 1.2 Quy ước đặt tên & kiểu

| Chủ đề | Quy ước |
|---|---|
| **Database** | `lavieco_<service>`: `lavieco_identity`, `lavieco_content`, `lavieco_lead`. Mỗi môi trường một cụm/instance riêng (không dùng hậu tố tên database để tách môi trường). |
| **Collection** | `snake_case`, số nhiều: `handbook_versions`, `qr_codes`. |
| **Trường** | `camelCase`. Trường khóa ngoại kết thúc bằng `Id`: `leadId`, `assigneeId`. |
| **`_id`** | `ObjectId`. Ngoại lệ có chủ đích: `site_settings` (`_id` cố định `"public"`/`"system"`). |
| **Thời gian** | `Date` (UTC). Riêng trường phân nhóm theo ngày (`day`) là chuỗi `YYYY-MM-DD` tính theo **Asia/Ho_Chi_Minh** để báo cáo khớp lịch của đội. |
| **Tiền** | Số nguyên **đồng VND** (`{ min, max }`), không dùng số thực. Chưa có giao dịch ở GĐ1. |
| **Văn bản đa ngôn ngữ** | `LocalizedText = { vi: string, en?: string }`. Văn bản có định dạng dùng `LocalizedRichText = { vi: Span[], en?: Span[] }` (mảng span có dấu định dạng, **không phải HTML**). |
| **Tham chiếu người thao tác** | `ActorRef = { userId: ObjectId, name: string }` (tên là bản chụp lúc thao tác). |
| **Enum** | Chuỗi tiếng Anh `snake_case`, định nghĩa một lần trong `packages/shared`. Nhãn tiếng Việt do FE ánh xạ. |
| **Phiên bản tài liệu** | `schemaVersion: int` trên mọi tài liệu để nâng cấp dần khi đổi cấu trúc (mục 10.1). |
| **Khóa lạc quan** | Trường `revision: int` trên tài liệu có nhiều người sửa. Cập nhật kèm điều kiện `{ _id, revision: n }` và `$inc: { revision: 1 }`; không khớp thì trả `409 Conflict`. |
| **Mốc chung** | `createdAt`, `updatedAt` trên mọi collection nghiệp vụ. |
| **Chuẩn hóa để so khớp** | Email: bỏ khoảng trắng, chữ thường → `emailNormalized`. SĐT: chuẩn E.164 (mặc định VN) → `phoneNormalized`. Giữ cả giá trị gốc để hiển thị. |

## 2. Tổng quan

### 2.1 Danh sách collection Giai đoạn 1

| Database | Collection | Vai trò | Ước lượng quy mô* |
|---|---|---|---|
| **identity** | `users` | Tài khoản (GĐ1: staff + member) | chục staff, nghìn member |
| | `otp_codes` | Mã OTP email dùng chung (chỉ lưu HMAC) | tạm thời (TTL) |
| | `rate_limit_buckets` | Bộ đếm giới hạn gửi OTP (khóa là HMAC) | tạm thời (TTL) |
| | `outbox` | Email thông báo (đổi mật khẩu), sự kiện sang service khác | tạm thời (TTL) |
| | `sessions` | Refresh token (xoay vòng) | chục–trăm (có TTL) |
| | `invitations` | Lời mời admin | ít (có TTL) |
| | `audit_events` | Nhật ký hoạt động, chỉ thêm | chục nghìn/năm |
| | `signing_keys` | Siêu dữ liệu khóa ký JWT (khóa công khai) | ít |
| | `push_subscriptions` | Thiết bị staff nhận thông báo đẩy (ADR-0027) | ≤ 10 / staff |
| | `push_preferences` | Chủ đề thông báo staff đã chọn | ≤ 1 / staff |
| | `push_deliveries` | Mã thông báo đã gửi (chống gửi trùng khi outbox thử lại) | tạm thời (TTL 7 ngày) |
| **content** | `handbooks` | Cẩm nang (GĐ1: một cuốn) và con trỏ phiên bản (ADR-0029) | 1 |
| | `handbook_versions` | Mỗi phiên bản là bản chụp đầy đủ chương + trang ảnh + chữ + điểm bấm | chục |
| | `handbook_uploads` | Upload theo khúc đang chờ nhập (tệp trên đĩa) | tạm thời (TTL 2 ngày) |
| | `handbook_import_jobs` | Job nhập PDF/ảnh, tiến độ, cảnh báo | tạm thời (TTL 30 ngày) |
| | `handbook_preview_tokens` | Băm token xem trước bản nháp | tạm thời (TTL 10 phút) |
| | `handbook_chunks` | Đoạn văn của bản Cẩm nang đang xuất bản + vector embedding, cho LaviAgent (ADR-0031). Dữ liệu dẫn xuất, dựng lại được bất cứ lúc nào | trăm–nghìn |
| | `works` | Tác phẩm, kèm story card nhúng | chục–trăm |
| | `work_categories` | Nhóm sản phẩm | 3 |
| | `program_pages` | Mô tả công khai chương trình | 4 |
| | `pages` | Trang tĩnh do CMS quản trị (Trang chủ, Câu chuyện, Tác động, Hợp tác) | vài |
| | `qr_codes` | Mã QR và ánh xạ đích đến | trăm |
| | `qr_scan_daily` | Bộ đếm lượt quét theo mã × ngày | vài chục nghìn/năm |
| | `handbook_stats_daily` | Bộ đếm mở/đọc hết chương theo ngày | nghìn/năm |
| | `media` | Siêu dữ liệu ảnh tải lên (tệp ở Cloudinary, ADR-020) | trăm–nghìn |
| | `content_revisions` | Bản chụp bất biến mỗi lần xuất bản | trăm–nghìn |
| | `site_settings` | Cấu hình site (2 tài liệu cố định) | 2 |
| | `consent_texts` | Các phiên bản nội dung đồng ý (bất biến) | ít |
| | `outbox` | Việc cần làm bất đồng bộ (audit, làm mới cache) | tạm thời (có TTL) |
| **lead** | `leads` | Lead (liên hệ hợp tác) | nghìn/năm |
| | `lead_notes` | Ghi chú nội bộ theo lead | nghìn/năm |
| | `gift_requests` | Yêu cầu quà tặng | trăm–nghìn/năm |
| | `waitlist_subscribers` | Danh sách chờ ra mắt | trăm–nghìn |
| | `outbox` | Việc cần làm bất đồng bộ (email, audit) | tạm thời (có TTL) |
| | `idempotency_keys` | Khóa chống gửi trùng | tạm thời (TTL 48 giờ) |
| | `counters` | Bộ đếm tuần tự (mã lead) | 1 |
| **program** | `event_types` | Loại chương trình do admin quản lý | vài |
| | `events` | Chương trình (workshop, talkshow, triển lãm), kèm form đăng ký nhúng | chục–trăm/năm |
| | `ticket_types` | Loại vé theo chương trình, bộ đếm `sold`/`held` | ≤ 10 mỗi chương trình |
| | `preview_tokens` | Token xem trước 10 phút (chỉ lưu băm) | tạm thời (TTL) |
| | `outbox` | Làm mới cache `web`; sau này email vé | tạm thời (TTL) |

\* Ước lượng giả định (AR1 ở `02`), chưa phải số đo. Với quy mô này **không cần sharding**; thiết kế tập trung vào đúng đắn và bảo mật, không phải cực đại hóa thông lượng.

### 2.2 Sơ đồ quan hệ theo database

**identity**

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : "co"
  USERS ||--o{ INVITATIONS : "moi"
  USERS ||--o{ AUDIT_EVENTS : "thuc hien"
  USERS {
    ObjectId _id PK
    string emailNormalized UK
    string type
    string status
  }
  SESSIONS {
    ObjectId userId FK
    string tokenHash UK
    string familyId
    date expiresAt
  }
  AUDIT_EVENTS {
    date at
    string action
    string result
  }
```

**content**

```mermaid
erDiagram
  WORK_CATEGORIES ||--o{ WORKS : "gom"
  WORKS ||--o{ CONTENT_REVISIONS : "lich su"
  HANDBOOKS ||--o{ HANDBOOK_VERSIONS : "phien ban"
  PROGRAM_PAGES ||--o{ CONTENT_REVISIONS : "lich su"
  PAGES ||--o{ CONTENT_REVISIONS : "lich su"
  QR_CODES ||--o{ QR_SCAN_DAILY : "dem"
  HANDBOOKS ||--o{ HANDBOOK_STATS_DAILY : "dem"
  QR_CODES }o--o| WORKS : "tro toi"
  QR_CODES }o--o| HANDBOOKS : "tro toi"
  WORKS }o--o{ MEDIA : "thu vien anh"
  WORKS {
    ObjectId _id PK
    int number UK
    string slug UK
    string status
    bool live
  }
  QR_CODES {
    string code UK
    string status
    object target
  }
```

**lead**

```mermaid
erDiagram
  LEADS ||--o{ LEAD_NOTES : "co"
  LEADS ||--o{ GIFT_REQUESTS : "sinh ra"
  LEADS {
    ObjectId _id PK
    string ref UK
    string type
    string status
    ObjectId assigneeId
  }
  WAITLIST_SUBSCRIBERS {
    string emailNormalized UK
    string status
  }
```

## 3. Mẫu tài liệu có thể xuất bản (publishable)

Áp dụng cho `works`, `program_pages`, `pages`. (Cẩm nang có mô hình phiên bản riêng, §5.1, ADR-0029.) Thay vì hai collection (nháp và xuất bản), mỗi tài liệu chứa **cả bản nháp lẫn bản đang chạy**:

```jsonc
{
  "_id": "ObjectId",
  "schemaVersion": 1,
  // --- trường ổn định (không cần duyệt theo nội dung) ---
  "slug": "vo-so-den-tu-dau",
  "slugHistory": ["ten-cu"],           // để chuyển hướng khi đổi slug
  "order": 2,
  // --- trạng thái quy trình của bản NHÁP ---
  "status": "draft",                    // draft | in_review | published | archived
  "live": true,                         // = có bản published VÀ chưa archived (để đánh index)
  "revision": 14,                       // khóa lạc quan
  // --- nội dung ---
  "draft":     { /* các trường nội dung */ "editorIds": ["ObjectId"], "updatedAt": "Date" },
  "published": { /* CÙNG hình dạng với draft */ "version": 3, "publishedAt": "Date", "publishedBy": { "userId": "ObjectId", "name": "..." } },
  "review": {                           // lần gửi duyệt gần nhất
    "submittedBy": { "userId": "ObjectId", "name": "..." }, "submittedAt": "Date",
    "decidedBy": null, "decidedAt": null, "decision": null, "comment": null
  },
  "archivedAt": null,
  "createdAt": "Date", "updatedAt": "Date"
}
```

**Vì sao thiết kế này (khớp `01` §8.3 và BR-05):**

| Nhu cầu | Cách đáp ứng |
|---|---|
| Chỉnh sửa mục đã xuất bản mà **bản đang chạy không đổi** | Sửa `draft`; `published` giữ nguyên tới khi duyệt. `status` quay về `draft` nhưng `live` vẫn `true`. |
| Xuất bản **nguyên tử** | Sao chép `draft` → `published` và tăng `version` trong **một** cập nhật (một tài liệu = một thao tác nguyên tử). |
| Người duyệt khác người soạn (BR-05) | `draft.editorIds` ghi mọi người đã sửa bản nháp hiện tại; `content-service` từ chối duyệt nếu người duyệt nằm trong `editorIds` hoặc là `review.submittedBy`. |
| Lịch sử, quay lui | Mỗi lần xuất bản ghi một bản chụp bất biến vào `content_revisions`. Quay lui = tạo `draft` mới từ một revision. |
| Đọc công khai nhanh | Truy vấn công khai chỉ lọc `live: true` và **chỉ lấy `published`**. |

**Quy tắc bắt buộc:**

1. **Không rò rỉ bản nháp.** Mọi endpoint công khai dùng phương thức repository riêng, projection rõ ràng chỉ lấy `published`, và có test hợp đồng khẳng định phản hồi công khai **không chứa** `draft`, `review`, `editorIds`.
2. `order`, `slug` của mục đang `live` chỉ đổi bởi người có `content:publish`, ghi audit (vì ảnh hưởng trực tiếp lên trang công khai).
3. Lưu trữ (`archived`) một mục **đang có mã QR hoạt động trỏ tới** phải cảnh báo và yêu cầu xác nhận. Người quét khi đó thấy trang thân thiện (BR-02).
4. Mục nhúng có trần: tối đa **50 trang/chương**, mỗi trang tối đa **200 khối** (đề xuất). Cảnh báo khi tài liệu vượt ~1 MB.

## 4. Database `lavieco_identity`

### 4.1 `users`

| Trường chính | Ghi chú |
|---|---|
| `email`, `emailNormalized` | `emailNormalized` **unique**. |
| `displayName` | Hiển thị trong audit, giao diện. |
| `type` | `staff`, `member` (GĐ1, ADR-016). GĐ2+: `partner`; GĐ3: `supplier`. |
| `roles` | Mảng khóa vai trò: `super_admin`, `content_editor`, `coordinator`, `auditor`. Member không có vai trò. |
| `googleSub` | Định danh Google (chỉ Member). Unique khi có. |
| `emailVerifiedAt` | Thời điểm email được xác thực (OTP, Google, hoặc kích hoạt lời mời). |
| `consent` | `{ version, at }`: phiên bản nội dung đồng ý và thời điểm (BR-06), cho Member. |
| `status` | `invited` · `active` · `locked` · `disabled`. |
| `passwordHash` | **Argon2id**. Không bao giờ trả ra API. |
| `mfa.totp` | `{ secretEnc, enabledAt, lastUsedStep }`. `secretEnc` là bí mật TOTP **mã hóa cấp ứng dụng** (khóa nằm ở kho bí mật, không ở DB). `lastUsedStep` chống dùng lại cùng một mã. |
| `mfa.recoveryCodes` | `[{ hash, usedAt }]`. Chỉ lưu băm; dùng một lần. |
| `failedLoginCount`, `lockedUntil`, `lastLoginAt` | Chống dò mật khẩu. |
| `createdBy`, `createdAt`, `updatedAt`, `revision` | |

**Vai trò và permission nằm trong code (`packages/shared`), không nằm trong DB.** Lý do: ở GĐ1 chỉ có 4 vai trò cố định, thay đổi phải qua review code và được audit qua lịch sử git; giảm bề mặt tấn công (không thể nâng quyền bằng cách sửa dữ liệu). Nếu sau này cần vai trò tùy biến, thêm collection `roles`.

**Index:** `idx_users_email_normalized_uq` · `idx_users_status` · `idx_users_google_sub_uq` (unique, partial `googleSub: { $type: "string" }`).

### 4.2 `sessions` (refresh token)

| Trường chính | Ghi chú |
|---|---|
| `userId`, `userType`, `familyId` | `familyId` gom các token xoay vòng cùng một phiên đăng nhập. `userType` để `web` chỉ refresh phiên member, `admin` chỉ phiên staff. |
| `tokenHash` | Băm của refresh token; **không lưu token gốc**. |
| `createdAt`, `lastUsedAt`, `expiresAt` | |
| `rotatedAt`, `revokedAt`, `revokedReason` | Dùng lại token đã xoay vòng ⇒ nghi ngờ bị đánh cắp ⇒ **thu hồi cả `familyId`**. |
| `userAgentShort`, `ipTruncated` | Rút gọn, phục vụ hiển thị "thiết bị đăng nhập"; không lưu IP đầy đủ. |

**Index:** `{ tokenHash: 1 }` unique · `{ userId: 1, revokedAt: 1 }` · `{ familyId: 1 }` · **TTL** `{ expiresAt: 1 }` (`expireAfterSeconds: 0`).

### 4.3 `invitations`

Email mời gửi **trực tiếp** qua `NotifyModule` (`@lavieco/service-kit`), không qua outbox, vì đi kèm thao tác của người dùng ngay lúc đó; lỗi gửi hiển thị để admin gửi lại.

`email`/`emailNormalized`, `roles`, `tokenHash`, `invitedBy`, `expiresAt`, `acceptedAt`, `revokedAt`, `purgeAt`.
**Index:** `{ tokenHash: 1 }` unique · `{ emailNormalized: 1 }` · **TTL** `{ purgeAt: 1 }` (đặt `purgeAt` = hết hạn hoặc chấp nhận + 30 ngày).

### 4.4 `audit_events` (chỉ thêm)

```jsonc
{
  "_id": "ObjectId", "schemaVersion": 1,
  "at": "Date",
  "service": "lead-service",                 // nơi phát sinh
  "action": "lead.export",                   // <đối_tượng>.<hành_động>
  "actor": { "userId": "ObjectId", "email": "...", "roles": ["coordinator"] },
  "target": { "type": "lead_export", "id": "..." },
  "result": "success",                       // success | failure
  "context": { "requestId": "...", "ipTruncated": "...", "userAgentShort": "..." },
  "meta": { }                                // nhỏ, KHÔNG chứa PII (ví dụ số lượng bản ghi xuất)
}
```

- **Không sửa, không xóa** từ ứng dụng. Thực thi bằng **vai trò DB riêng** cho collection này chỉ có `find` + `insert` (mục 10.3).
- Ghi qua endpoint nội bộ của `identity-service` (`POST /internal/v1/audit-events`, ADR-021); các service khác đưa vào **outbox cục bộ** trước (mục 7.2) để không mất audit khi `identity-service` tạm ngưng. Sự kiện từ service khác có `sourceEventId` = `<service>:<eventId>` (unique, partial) để outbox gửi lại không ghi hai lần; email người thực hiện do identity điền từ `userId`.
- Danh sách hành động cần ghi: `02` §9.7.
- **Index:** `{ at: -1 }` · `{ "actor.userId": 1, at: -1 }` · `{ action: 1, at: -1 }` · `{ "target.type": 1, "target.id": 1, at: -1 }` · `idx_audit_events_source_event_id_uq` (`sourceEventId`, partial).
- **Thời hạn lưu giữ:** chưa chốt (DQ2).

### 4.4b `otp_codes` và `rate_limit_buckets` (OTP email dùng chung, ADR-016)

`otp_codes`:

- Trường: `challengeId` (ngẫu nhiên 128 bit, trả cho BFF), `emailNormalized`, `purpose` (`signup` · `reset_password` · `checkout` · `ticket_lookup`), `codeHash` (HMAC-SHA256 với pepper, không lưu mã), `expiresAt` (5 phút), `attempts` (tối đa 5), `verifiedAt`, `consumedAt` (bằng chứng xác thực chỉ dùng một lần), `purgeAt`.
- **Không lưu IP.**
- **Index:** `idx_otp_codes_challenge_id_uq` · TTL `idx_otp_codes_purge_at` (`purgeAt` = hết hạn + 1 ngày).

`rate_limit_buckets`:

- Trường: `{ key, count, expiresAt }`. `key` là HMAC của `otp:email:<email>` / `otp:ip:<ip>` / `otp:cooldown:<mục đích>:<email>`.
- Cửa sổ cố định, cập nhật nguyên tử bằng upsert dạng pipeline.
- **Index:** `idx_rate_limit_buckets_key_uq` · TTL `idx_rate_limit_buckets_expires_at`.

### 4.4c `push_subscriptions`, `push_preferences`, `push_deliveries` (thông báo đẩy cho staff, ADR-0027)

`push_subscriptions`:

- Trường: `userId`, `endpoint` (URL dịch vụ đẩy của trình duyệt: là quyền gửi, **không log, không trả về**), `endpointHash` (SHA-256), `keys { p256dh, auth }` (khoá công khai của trình duyệt để mã hoá nội dung), `deviceLabel` ("iPhone · Safari", suy từ user agent), `lastDeliveredAt`, `schemaVersion`, `createdAt`, `updatedAt`.
- Mỗi staff tối đa 10 thiết bị (xoá bản cũ nhất). Dịch vụ đẩy trả 404/410 thì xoá ngay.
- **Index:** `idx_push_subscriptions_endpoint_hash_uq` · `idx_push_subscriptions_user_id_created_at`.

`push_preferences`: `{ userId, topics[] }` (chủ đề ∈ `PUSH_TOPICS` của `shared`, trần = số chủ đề). Chưa có bản ghi = nhận mọi chủ đề quyền cho phép; khi gửi luôn cắt theo permission hiện tại. **Index:** `idx_push_preferences_user_id_uq`.

`push_deliveries`: `{ notificationId, createdAt }`. **Index:** `idx_push_deliveries_notification_id_uq` · TTL `idx_push_deliveries_created_at` (7 ngày).

Không chứa PII của khách: nội dung thông báo không lưu ở đây.

### 4.5 `signing_keys`

`kid` (`_id`), `publicJwk`, `status` (`active` · `retiring` · `retired`), `createdAt`, `activateAt`, `retireAt`. **Khóa riêng không nằm trong DB**; nằm ở kho bí mật. Khóa `retiring` vẫn xuất hiện trên JWKS để token cũ còn xác minh được trong thời gian sống tối đa của chúng.

## 5. Database `lavieco_content`

### 5.1 Cẩm nang: `handbooks`, `handbook_versions` (ADR-0029)

Trang Cẩm nang là **ảnh** do nhóm đồ hoạ thiết kế (A5 dọc) kèm **chữ** của trang. Bản cũ (chương có khối nội dung) đã bỏ. Không theo mẫu publishable §3: **cả cuốn có phiên bản**, mỗi phiên bản là một tài liệu bất biến sau khi xuất bản.

**`handbooks`**: `slug` (unique, GĐ1 `cam-nang-xanh-so`), `accessLevel` (`free`·`member`·`premium`, BR-03), `publishedVersionId`, `draftVersionId`, `lastNumber` (số phiên bản lớn nhất đã cấp), `revision` (khoá lạc quan cho con trỏ). Index `idx_handbooks_slug_uq`.

**`handbook_versions`**: `handbookId`, `number` (1, 2, 3…), `status` (`draft`·`published`·`archived`; archived mà `publishedAt = null` là bản nháp đã bỏ), `title`, `description`, `note` (ghi chú phiên bản, bắt buộc khi xuất bản, BR-26), `basedOnNumber`, `revision`, `createdBy`/`publishedBy` (`{ userId, name }` bản chụp), `publishedAt`, và:

| Trường | Ghi chú |
|---|---|
| `covers` | `{ front, back }`, mỗi bên `{ mediaId, publicId, width, height }` hoặc `null`. Bìa không thuộc chương, không đánh số trang (ADR-0029 §11). Thiếu trường (bản cũ) đọc là `{ front: null, back: null }`. |
| `chapters[]` | `{ id (UUID ổn định), slug, title, tint, kind }`. `kind` ∈ `front_matter`·`content`·`appendix` (mặc định `content`; mảng luôn xếp Mở đầu → Nội dung → Phụ lục). `tint` ∈ `mint`·`canary`·`paper`·`emerald`·`deep-blue` (màu tab mép sổ). ≤ 30. Slug giữ nguyên khi đổi tên (sản phẩm liên kết theo slug chương). |
| `pages[]` | `{ id (UUID ổn định), key (8 ký tự Crockford ngẫu nhiên, địa chỉ `/cam-nang/trang/<key>`), chapterId, title, alt, image { mediaId, publicId, width, height }, text (≤ 8 000 ký tự), textSource (`pdf`·`manual`·`none`), hotspots[] }`. ≤ 300. Trang của một chương liền nhau, thứ tự mảng là thứ tự đọc. |
| `pages[].hotspots[]` | `{ id, x, y, w, h (% của trang), label, target }`; `target` theo `type`: `product { productId, slug, title }` (bản chụp từ program-service), `page { pageId }`, `video { url }` (chỉ YouTube/TikTok), `url { url }` (https), `laviagent { prompt }`. ≤ 20/trang. |

**Quy tắc:** một bản nháp mỗi cuốn (`idx_handbook_versions_draft_uq`, partial `{ status: "draft" }`); `idx_handbook_versions_handbook_id_number_uq`. Sửa bản nháp kèm `revision` (409 khi lệch). Xuất bản trong một giao dịch: nháp → `published`, bản đang chạy → `archived`, dời con trỏ, outbox `handbook.published` (làm mới cache web + thông báo đẩy) + `handbook.index` (đoạn văn cho LaviAgent, ADR-0031) + `audit.record`. Khôi phục = tài liệu mới chép nội dung bản cũ, xuất bản ngay. Endpoint công khai chỉ đọc bản `published` qua con trỏ và trả hình dạng công khai (không `note`, `mediaId`, `revision`, người soạn).

**Ảnh:** `media` purpose `handbook_page` (JPEG đã làm sạch, ≤ 25 MB khi tải lên), gắn `attachedTo { service: "content-service", kind: "handbook" }` ngay khi lưu. Ảnh trùng SHA-256 dùng lại (`idx_media_purpose_sha256`, partial `live`). Giữ ảnh của bản đang xuất bản, bản nháp và 3 bản đã xuất bản gần nhất; job dọn 6 giờ/lần giải phóng ảnh mồ côi cũ hơn 24 giờ.

**`handbook_uploads`** (TTL 2 ngày): `kind` (`pdf`·`image`), `fileName`, `size`, `chunkBytes` (6 MB), `chunks`, `receivedChunks`, `consumed`, `createdBy`. Tệp nằm ở `HANDBOOK_UPLOAD_DIR`, xoá khi nhập xong, muộn nhất sau 24 giờ.

**`handbook_import_jobs`** (TTL 30 ngày): `draftVersionId`, `uploadIds`, `mode` (`append`·`replace_all`·`replace_page`), `pageId`, `chapterId`, `status` (`queued`·`running`·`done`·`failed`), `total`, `done`, `warnings[] { code, page }`, `error`, `leaseUntil`. Index `{ status, createdAt }` (hàng đợi), `{ handbookId, createdAt: -1 }`.

**`handbook_preview_tokens`**: `tokenHash` (unique), `versionId`, `createdBy`, `expiresAt` (TTL).

**`handbook_chunks`** (ADR-0031, LaviAgent): `pageKey`, `chunkIndex` (0, 1… khi trang dài được cắt), `pageNumber` (vị trí trong cuốn), `chapterId`, `chapterTitle`, `pageTitle`, `revision` (= `number` của phiên bản đang xuất bản), `accessLevel` (của cuốn, BR-03), `text` (một trang ≤ 1.200 ký tự là một đoạn; trang dài cắt 800–1.200 ký tự theo câu, chồng lấn ~150), `textHash` (sha256 của chữ + tiêu đề + model + số chiều), `embeddingModel`, `dimensions` (768, cố định trong code), `embedding` (768 số, `select: false`). Chỉ chứa chữ công khai, không PII. Index `idx_handbook_chunks_page_key_chunk_index_uq`, `idx_handbook_chunks_revision`, và index **Atlas Vector Search** `idx_handbook_chunks_embedding_vector` (cosine, filter `accessLevel`; định nghĩa ở `services/content-service/migrations/search-indexes/handbook-chunks.json`). Mỗi lần xuất bản/khôi phục, outbox `handbook.index` (cùng giao dịch, tách khỏi `handbook.published`) dựng lại: chỉ nhúng đoạn có hash đổi, đoạn còn lại giữ vector và nhận số trang/`revision` mới, rồi xoá đoạn của phiên bản khác (trang bị gỡ). Cuốn chưa xuất bản thì xoá hết. MongoDB local không có Vector Search: tìm kiếm trả 503 và `web` dùng từ khoá.

### 5.2 `works` (tác phẩm, kèm story card nhúng)

Dùng mẫu publishable. Nội dung (`draft`/`published`):

| Trường | Ghi chú |
|---|---|
| `title`, `description`, `material` | `LocalizedText`. |
| `categoryKey` | Tham chiếu `work_categories.key`. |
| `priceRange` | `{ min, max }` đồng VND; `priceNote` (ví dụ "kèm story card"). Đây là **khoảng giá niêm yết** (BR-10). |
| `boxContents[]` | "Trong hộp có gì": `{ key, title, description }` (sản phẩm chính, story card, bao bì kraft, mã QR số hóa, ...). |
| `gallery[]` | `{ mediaId, alt, order, isPrimary }`. |
| `storyCard` | **Nhúng 1:1**: `{ story, year, origin, project }`. |
| `handbookLinks[]` | Danh sách `{ chapterId, pageId? }` dẫn về Cẩm nang. |
| `relatedWorkIds[]` | Tác phẩm liên quan. |

Trường gốc: `number` (N°, số nguyên, **unique**; ý nghĩa xem DQ5), `slug`, `categoryKey` (bản sao ở gốc để lập chỉ mục).

**Vì sao nhúng story card?** Quan hệ 1:1, luôn đọc cùng tác phẩm, xuất bản nguyên tử cùng nhau. Nếu sau này story card trở thành bộ sưu tập theo chủ đề độc lập (Giai đoạn 2 trong tài liệu định vị), sẽ tách ra collection riêng bằng một migration.

**Kiểm tra khi xuất bản (BR-01):** tác phẩm phải có `storyCard` đầy đủ và ít nhất một `handbookLinks`. Thiếu thì từ chối xuất bản.

**Index:** `{ slug: 1 }` unique · `{ number: 1 }` unique · `{ live: 1, categoryKey: 1, number: 1 }` (danh sách theo nhóm) · `{ status: 1, updatedAt: -1 }`.

### 5.3 `work_categories`

`key` (`keychain` · `decor` · `gift_combo`), `name: LocalizedText`, `order`, `createdAt`, `updatedAt`. Ba tài liệu, nạp bằng migration. Sửa cần `content:publish`. **Index:** `{ key: 1 }` unique.

### 5.4 `program_pages`

Dùng mẫu publishable. **Đây là mô tả công khai** (khác `programs` vận hành ở GĐ2 của `program-service`).

Gốc: `key` (slug, dùng làm mã chương trình liên kết), `tier` (1–4, thứ tự "bốn nấc thang"). Nội dung: `title`, `tagline`, `duration` (`LocalizedText`), `audience`, `sections[]` (`{ key, title, body }`, dạng thẻ mở rộng), `pricePolicy` (`contact` hoặc `listed`; xem Q8 ở `01`).
**Index:** `{ key: 1 }` unique · `{ live: 1, tier: 1 }`.

### 5.5 `pages`

Dùng mẫu publishable. Trang tĩnh: `key` ∈ `home`, `story`, `impact`, `contact`. Nội dung: `seo { title, description, ogMediaId }` và `sections[]` (`{ key, blocks[] }`, dùng lại các loại khối ở 5.1).

> **Đội ngũ không thuộc `pages`.** Thông tin và ảnh sáu thành viên là **dữ liệu tĩnh trong mã nguồn** của `web` (`features/team/constants`, ảnh ở `public/images/team/`; `04` §5.1), đổi bằng Pull Request.

> **Bố cục do code quyết định, chữ và ảnh do dữ liệu quyết định.** Landing page có nhiều phần bố cục cố định; `pages` chỉ chứa nội dung điền vào các phần đó, không phải trình dựng trang tự do.

**Index:** `{ key: 1 }` unique.

### 5.6 `qr_codes`

```jsonc
{
  "_id": "ObjectId", "schemaVersion": 1,
  "code": "k7m2q9xw4t",                       // BẤT BIẾN, ngẫu nhiên, 10 ký tự Crockford Base32
  "label": "Combo Sage Elements, lô 1",       // ghi chú nội bộ
  "workId": "ObjectId",                        // sản phẩm mà QR được in lên (không bắt buộc)
  "target": { "type": "work", "refId": "ObjectId", "pageId": null },   // work | chapter | page
  "status": "active",                          // active | revoked
  "targetHistory": [ { "at": "Date", "by": { "userId": "...", "name": "..." }, "from": { }, "to": { } } ],   // tối đa 20 gần nhất
  "revokedAt": null, "revokedBy": null, "revokeReason": null,
  "createdBy": { "userId": "ObjectId", "name": "..." },
  "createdAt": "Date", "updatedAt": "Date", "revision": 3
}
```

- **`code` không bao giờ được cập nhật** (chặn ở tầng ứng dụng và có thể thêm `$jsonSchema` validator). 10 ký tự Crockford Base32 ≈ 50 bit; với vài trăm mã, việc dò đoán toàn bộ là không khả thi. Không dùng ký tự dễ nhầm (`I`, `L`, `O`, `U`).
- **Không denormalize đường dẫn đích** vào tài liệu QR (dễ cũ khi đổi slug/gỡ nội dung). Phân giải làm hai truy vấn theo index (QR → đối tượng đích) và trả `{ status, canonicalPath }` với `status` ∈ `ok` · `not_published` · `revoked` · `not_found`.
- **Bản chụp ánh xạ** ra một nơi lưu ngoài MongoDB sau mỗi thay đổi (tạo, đổi đích, thu hồi): xem 7.3. Ảnh QR (SVG/PNG để in) **không lưu**, luôn sinh từ `code` khi cần (ADR-020).

**Index:** `{ code: 1 }` unique · `{ "target.type": 1, "target.refId": 1 }` (tìm mọi QR trỏ tới một đối tượng, dùng cho cảnh báo khi lưu trữ) · `{ status: 1 }`.

### 5.7 Bộ đếm

**`qr_scan_daily`**: `{ code, day, count }`. Cập nhật nguyên tử, không ghi từng sự kiện:

```js
db.qr_scan_daily.updateOne(
  { code, day },                               // day = 'YYYY-MM-DD' theo Asia/Ho_Chi_Minh
  { $inc: { count: 1 }, $setOnInsert: { createdAt: now } },
  { upsert: true }
)
```

- **Không lưu IP, không lưu định danh cá nhân** (theo `02` §7.1).
- Nếu một mã quét cực dày gây tranh chấp trên một tài liệu, chia thêm chiều `bucket` (giờ hoặc số ngẫu nhiên 0–N) rồi cộng khi báo cáo. Chưa cần ở quy mô hiện tại.
- **Index:** `{ code: 1, day: 1 }` unique · `{ day: 1 }`. Giữ vô thời hạn (rất nhỏ).

**`handbook_stats_daily`**: `{ chapterId, day, opens, completions }`. Phục vụ chỉ số "tỷ lệ quét → đọc hết chương" (`01` §1.4). Do đếm ẩn danh, **đây là tỷ lệ gần đúng theo ngày**, không nối được từng lượt quét với từng lượt đọc. Đánh đổi có chủ đích để không cần định danh người dùng.
**Index:** `{ chapterId: 1, day: 1 }` unique.

### 5.8 `media`

> Ảnh **tải lên qua `admin` hoặc `web`** (ảnh chương trình, avatar member; sau này ảnh cẩm nang, tác phẩm). Tệp ảnh nằm ở Cloudinary (ADR-020), collection này chỉ giữ siêu dữ liệu. Ảnh tĩnh cứng trong mã nguồn (logo, ảnh thành viên đội ngũ, hình trang trí) nằm ở `apps/web/public/images/` và **không** có bản ghi trong `media`. **Ảnh QR không bao giờ được lưu** (sinh từ mã khi cần).

| Trường | Ghi chú |
|---|---|
| `kind` | `image` (GĐ1). Chỉ JPEG/PNG/WebP sau khi kiểm tra magic bytes. **Không nhận SVG, HEIC/HEIF, AVIF.** |
| `purpose` | `event_cover` · `event_gallery` · `avatar`. Quyết định giới hạn dung lượng (avatar ≤ 2 MB, chương trình ≤ 8 MB) và folder. |
| `status` | `pending` (vừa tải, chưa gắn) · `attached` (đang được dùng) · `deleted` (đã giải phóng). |
| `publicId` | Định danh ở Cloudinary, ví dụ `lavieco/prod/events/<ObjectId>`. Folder gốc theo môi trường. Không bao giờ đổi. |
| `width`, `height`, `bytes`, `format` | Của ảnh **đã làm sạch** (sau khi xoay theo EXIF và mã hoá lại). `format` ∈ `jpeg` · `png` · `webp`. |
| `sha256` | Băm của ảnh đã làm sạch, để đối soát; **không** unique (cùng một ảnh có thể dùng cho hai chương trình, mỗi lần là một bản ghi). |
| `exifStripped` | Luôn `true`. |
| `owner` | `{ kind: "member", userId }` cho avatar; `null` cho ảnh do staff tải. |
| `attachedTo` | `{ service: "program-service", kind: "event", id }` khi `attached`; `null` khi `pending`. Avatar: `null` (sở hữu thể hiện qua `owner`). |
| `uploadedBy` | `{ kind: "staff" \| "member", userId }`. |
| `deletedAt`, `storageDeletedAt` | Lúc giải phóng; lúc đã xoá tệp ở Cloudinary (do outbox `media.destroy`). |
| `schemaVersion`, `createdAt`, `updatedAt` | Như mọi tài liệu. |

- **`alt` không nằm ở đây:** nơi dùng ảnh giữ bản chụp `{ mediaId, publicId, width, height, alt }` (ví dụ `events.cover`, `events.gallery` ở 9.2). Avatar dùng alt sinh tự động ở giao diện.
- **Vòng đời:** `pending` → `attached` → `deleted`; `pending` → `deleted` khi quá 24 giờ chưa gắn (job dọn). Chuyển sang `deleted` luôn kèm outbox `media.destroy` trong cùng giao dịch; handler xoá tệp ở Cloudinary rồi ghi `storageDeletedAt`. Bản ghi `deleted` giữ lại làm vết (không có PII ngoài `owner.userId`); khi xử lý yêu cầu xoá dữ liệu (UC-29) thì xoá hẳn bản ghi avatar của member đó.
- **Gắn/giải phóng ảnh chương trình:** `program-service` gọi `attach` khi lưu chương trình (đồng bộ, trước giao dịch) và ghi outbox `media.release` khi ảnh bị thay hoặc bản nháp bị xoá. `attach` lặp lại với cùng `attachedTo` là thao tác rỗng; gắn ảnh đã thuộc nơi khác hoặc đã `deleted` → `409 media.unavailable`.
- **Avatar:** mỗi member tối đa một avatar `attached`. Thay/xoá avatar giải phóng ảnh cũ trong cùng giao dịch.
- **Index:** `idx_media_status_created_at` (`{ status: 1, createdAt: 1 }`, job dọn `pending`) · `idx_media_owner_avatar_uq` (`{ "owner.userId": 1 }` unique, partial `{ purpose: "avatar", live: true }`; `live` = `status: attached`, vì partial index không dùng `$ne`) · `idx_media_attached_to` (`{ "attachedTo.id": 1 }`).

### 5.9 `content_revisions`

Bản chụp bất biến khi xuất bản: `{ entityType, entityId, version, snapshot, publishedAt, publishedBy, reason? }`.
**Index:** `{ entityType: 1, entityId: 1, version: -1 }` unique. Giữ vô thời hạn (dung lượng nhỏ). Không có API sửa/xóa.

### 5.10 `site_settings`

Hai tài liệu cố định, tách theo **mức quyền**:

| `_id` | Nội dung | Quyền ghi |
|---|---|---|
| `"public"` | `contact` (email, điện thoại, địa chỉ, giờ mở cửa), `social`, `banner`, thương hiệu phụ | `site:write` |
| `"system"` | `comingSoon { enabled, headline, message, expectedLaunch? }`, cờ hệ thống | `site:system` |

Tách thành hai tài liệu để **quyền được kiểm tra ở mức tài liệu**, không phải ở mức từng trường. Có `revision` chống ghi đè; mọi thay đổi ghi audit.

### 5.11 `consent_texts`

Các phiên bản nội dung đồng ý xử lý dữ liệu, **bất biến**: `{ key, version, text: LocalizedText, publishedAt, publishedBy }`. Ví dụ `key: "lead_form"`, `"waitlist"`. Mỗi lead/đăng ký lưu `{ key, version }` mình đã đồng ý; muốn đổi nội dung thì tạo **phiên bản mới**, không sửa bản cũ. Ghi cần `site:system` (nội dung mang tính pháp lý).
**Index:** `{ key: 1, version: -1 }` unique.

### 5.12 `outbox` (content)

Việc bất đồng bộ **ghi cùng giao dịch** với thay đổi dữ liệu, xem 7.2.

## 6. Database `lavieco_lead`

### 6.1 `leads`

```jsonc
{
  "_id": "ObjectId", "schemaVersion": 1,
  "ref": "LD-000123",                          // mã dễ đọc để nói qua điện thoại (từ counters)
  "source": { "channel": "web_form", "formKey": "collab", "path": "/hop-tac",
              "utm": { "source": null, "medium": null, "campaign": null } },
  "groupSubmitted": "school",                  // nhóm khách chọn trên form (giữ nguyên để truy vết)
  "type": "partner",                           // partner | supplier | general (khớp 01 §4.3)
  "partnerType": "school",                     // school | enterprise | tourism | null
  "contact": {
    "name": "...", "organization": "...",
    "phone": "0901 234 567", "phoneNormalized": "+84901234567",
    "email": "A@Example.com", "emailNormalized": "a@example.com"
  },
  "search": { "key": "nguyen van a truong thpt ..." },   // chữ thường, bỏ dấu, đ → d
  "message": "...",
  "interest": {                                // thứ khách quan tâm, kèm BẢN CHỤP
    "programKey": "workshop-trai-nghiem", "programSnapshot": { "title": "Workshop trải nghiệm" },
    "workId": null, "workSnapshot": null
  },
  "status": "new",                             // new | contacted | negotiating | won | lost | archived
  "outcome": null,                             // won | lost (giữ lại khi archived)
  "assigneeId": null,
  "firstContactedAt": null, "lastActivityAt": "Date", "nextFollowUpAt": null,
  "statusHistory": [ { "from": null, "to": "new", "at": "Date", "by": null, "note": null } ],   // tối đa 100
  "submissions": [ { "at": "Date", "formKey": "collab", "message": "...", "interest": { } } ],   // tối đa 20; các lần gửi sau (BR-07)
  "submissionCount": 1,
  "consent": { "key": "lead_form", "version": 2, "acceptedAt": "Date" },
  "mergedIntoId": null,
  "redaction": null,                           // { at, reason: 'retention' | 'subject_request' }
  "createdBy": null,                           // null = từ form; ActorRef nếu Coordinator tạo tay
  "createdAt": "Date", "updatedAt": "Date", "archivedAt": null, "revision": 1
}
```

**Quyết định thiết kế**

| Chủ đề | Quyết định |
|---|---|
| **Phân loại** | `groupSubmitted` (khách chọn) tách khỏi `type`/`partnerType` (đội phân loại). Coordinator đổi lại `type` khi xử lý mà không mất thông tin gốc. Bảng ánh xạ ở `01` §4.3. |
| **Lịch sử trạng thái** | Nhúng (`statusHistory`, tối đa 100): ít và luôn cần cùng lead. Cho phép tính "thời gian từ khi nhận đến lần liên hệ đầu tiên" (`01` §1.4). |
| **Gửi lại nhiều lần (BR-07)** | Trùng SĐT hoặc email chuẩn hóa trong **cửa sổ thời gian** (cấu hình, mặc định đề xuất 30 ngày; DQ6) thì **thêm vào `submissions`** của lead cũ và cập nhật `lastActivityAt`, không tạo lead mới. |
| **Lưu trữ** | `status: archived` + `outcome` giữ kết quả cuối (`won`/`lost`). Không xóa cứng. |
| **Gộp lead thủ công** | Lead phụ: `status: archived`, `mergedIntoId` trỏ lead chính. |
| **Bản chụp** | `programSnapshot`, `workSnapshot` lưu thứ khách thấy lúc gửi (tên, N°, khoảng giá), để hồ sơ lịch sử không đổi khi nội dung sau này thay đổi. |
| **Đồng ý** | Chỉ lưu `{ key, version, acceptedAt }`; **không lưu IP/User-Agent**. |
| **Ẩn danh hóa** | `redaction` đánh dấu đã xóa PII (mục 8.2). Cấu trúc và số liệu tổng hợp vẫn giữ. |

**Trần nhúng:** `statusHistory` ≤ 100, `submissions` ≤ 20 (vượt: chỉ tăng `submissionCount`, giữ bản mới nhất).

**Index**

| Index | Phục vụ |
|---|---|
| `{ ref: 1 }` unique | Tra theo mã |
| `{ status: 1, type: 1, createdAt: -1 }` | Danh sách lọc theo trạng thái và loại (màn hình chính của Coordinator) |
| `{ assigneeId: 1, status: 1, createdAt: -1 }` | "Lead của tôi" |
| `{ "contact.phoneNormalized": 1, createdAt: -1 }` (partial: có trường) | Phát hiện trùng, tìm khi xử lý yêu cầu xóa dữ liệu |
| `{ "contact.emailNormalized": 1, createdAt: -1 }` (partial: có trường) | Như trên |
| `{ "search.key": 1 }` | Tìm theo tiền tố tên/đơn vị **không dấu** |
| `{ createdAt: -1 }` | Danh sách mặc định |
| `{ lastActivityAt: 1 }` (partial: `status` chưa kết thúc) | Cảnh báo lead lâu chưa xử lý (UC-21) |

> **Tìm kiếm tiếng Việt:** index text của MongoDB gộp được dấu (ví dụ `ă`, `ê`, `ô`) nhưng **không gộp `đ` thành `d`**, nên "Đà Nẵng" không khớp "Da Nang". Vì vậy dùng trường `search.key` đã chuẩn hóa ở tầng ứng dụng (chữ thường, bỏ dấu, `đ` → `d`) rồi tìm theo tiền tố. Khi cần tìm toàn văn tốt hơn, cân nhắc Atlas Search sau.

### 6.2 `lead_notes`

`{ leadId, authorId, body, createdAt, editedAt? }`. Tách collection vì số ghi chú không giới hạn và do nhiều người viết.
**Index:** `{ leadId: 1, createdAt: -1 }`. Ghi chú **không** chứa PII ngoài những gì người viết tự nhập; hướng dẫn nhập ghi chú ở giao diện admin.

### 6.3 `gift_requests`

| Trường chính | Ghi chú |
|---|---|
| `leadId` | Mọi yêu cầu gắn với một lead. |
| `kind` | `personal` ("Chọn quà này") · `bulk` ("Đặt số lượng lớn"). |
| `workId`, `workSnapshot` | Tác phẩm quan tâm, kèm bản chụp (N°, tên, nhóm, khoảng giá). |
| `quantity`, `occasion`, `neededBy?`, `notes` | |
| `status` | `open` · `closed` (kèm `closedReason`). GĐ2: `order-service` nhận và chuyển thành đơn. |

**Index:** `{ leadId: 1 }` · `{ status: 1, createdAt: -1 }`.

### 6.4 `waitlist_subscribers`

| Trường chính | Ghi chú |
|---|---|
| `email`, `emailNormalized` | `emailNormalized` **unique**. Gửi lại email đã có: không tạo mới, phản hồi giống nhau (`01` UC-07). |
| `status` | `subscribed` · `unsubscribed`. |
| `consent` | `{ key: "waitlist", version, acceptedAt }`. |
| `subscribedAt`, `confirmedAt?`, `unsubscribedAt?`, `notifiedAt?` | `confirmedAt` chỉ dùng nếu bật xác nhận 2 bước (DQ3). |
| `source` | `{ path }`. |

- **Đường hủy đăng ký** dùng liên kết có **chữ ký HMAC** (không cần lưu token).
- Khi hủy: giữ `emailNormalized` dạng **băm** trong danh sách loại trừ để không gửi lại nhầm (quyền của chủ thể vẫn được tôn trọng: không giữ email gốc).
- **Index:** `{ emailNormalized: 1 }` unique · `{ status: 1, subscribedAt: -1 }`.

### 6.5 `outbox`, `idempotency_keys`, `counters`

| Collection | Thiết kế |
|---|---|
| **`outbox`** | `{ type, payload, status, attempts, nextAttemptAt, lockedUntil, lastError, dedupeKey?, createdAt, sentAt?, purgeAt? }`. `type`: `notify.email`, `audit.record`. **`payload` chỉ chứa ID, không chứa PII**; tiến trình gửi nạp lead từ DB lúc gửi. Trạng thái: `pending` → `processing` → `sent` hoặc `failed` (thử lại theo backoff) → `dead` (quá số lần thử, **báo động**). Index: `{ status: 1, nextAttemptAt: 1 }`; **TTL** `{ purgeAt: 1 }` (đặt khi `sent`, giữ ~30 ngày). |
| **`idempotency_keys`** | `{ _id: "<scope>:<key>", requestHash, result: { leadId, statusCode }, createdAt, expiresAt }`. **TTL** `{ expiresAt: 1 }` (≈ 48 giờ). Cùng khóa khác nội dung yêu cầu ⇒ từ chối `422`. |
| **`counters`** | `{ _id: "lead", seq }`, cập nhật bằng `$inc` **trong cùng giao dịch** tạo lead. |

## 7. Tham chiếu chéo, giao dịch & nhất quán

### 7.1 Bản đồ tham chiếu chéo service

```mermaid
flowchart LR
  subgraph identity["lavieco_identity"]
    users[("users")]
    audit[("audit_events")]
  end
  subgraph content["lavieco_content"]
    works[("works")]
    prog[("program_pages")]
    chap[("handbook_versions")]
  end
  subgraph lead["lavieco_lead"]
    leads[("leads")]
    gifts[("gift_requests")]
    notes[("lead_notes")]
  end

  leads -. "assigneeId" .-> users
  notes -. "authorId" .-> users
  leads -. "interest.programKey + snapshot" .-> prog
  leads -. "interest.workId + snapshot" .-> works
  gifts -. "workId + snapshot" .-> works
  works -. "handbookLinks" .-> chap
  works -. "createdBy, publishedBy (ActorRef)" .-> users
  audit -. "actor.userId, target.id" .-> users
```

Nét đứt = **tham chiếu logic, không ràng buộc ở DB**. Hệ quả và xử lý:

| Tình huống | Xử lý |
|---|---|
| Tác phẩm bị gỡ sau khi có lead trỏ tới | Lead giữ `workSnapshot`, hồ sơ vẫn nguyên nghĩa. Giao diện admin hiển thị "tác phẩm không còn xuất bản". |
| Người dùng admin bị khóa/rời đội khi đang được gán lead | Có báo cáo "lead của người không còn hoạt động" để gán lại. Không tự động gán. |
| Cần tên người phụ trách khi hiển thị danh sách lead | `admin` gọi `lead-service` rồi gọi `identity-service` một lần cho cả trang để lấy tên (API composition), không truy vấn chéo DB. |
| `ActorRef.name` (bản chụp tên) lỗi thời | Chấp nhận: đó là tên **tại thời điểm thao tác**, đúng ý nghĩa lịch sử. |

### 7.2 Giao dịch (chỉ trong một service)

Yêu cầu **replica set** (`02` §8.1). Các thao tác dùng giao dịch nhiều tài liệu:

| Thao tác | Nằm trong cùng một giao dịch |
|---|---|
| Tạo lead | `leads` + `counters` + `idempotency_keys` + `outbox` (`notify.email`, `audit.record`) |
| Gộp lead trùng | cập nhật `leads` + `outbox` |
| Xuất bản nội dung | cập nhật thực thể + `content_revisions` + `outbox` (`audit.record`, `web.revalidate`) |
| Tạo/đổi đích/thu hồi QR | `qr_codes` + `outbox` (`audit.record`, `qr.snapshot`) |

**Xuyên service = nhất quán cuối cùng** qua outbox (ví dụ lead ghi xong, audit tới `identity-service` sau vài giây). Không dùng giao dịch phân tán.

### 7.3 Outbox và bản chụp ánh xạ QR

- `outbox` của `content-service` và `lead-service` có cùng cấu trúc (dùng `OutboxModule` của `@lavieco/service-kit`), tiến trình xử lý nằm trong chính service (thăm dò theo chu kỳ ngắn, khóa việc bằng `findOneAndUpdate` để nhiều instance không xử lý trùng).
- `type: qr.snapshot`: sau mỗi thay đổi QR, ghi bản chụp toàn bộ ánh xạ `{ code, status, target, updatedAt }` thành **tệp JSON bất biến có phiên bản** (`qr-mapping/<thời điểm>-<số thứ tự>.json`) ở một nơi lưu ngoài MongoDB, thử lại tới khi thành công. Đây là bảo hiểm cho BR-02 khi database hỏng (`02` §7.1); **bắt buộc**, nơi lưu chọn khi dựng module `qr` (`TODO(qr-snapshot)`, ADR-020).
- `type: media.destroy` (`{ mediaId }`): xoá tệp ở Cloudinary của media đã `deleted`, ghi `storageDeletedAt`; tệp đã không còn thì coi là xong.
- `type: web.revalidate`: gọi webhook làm mới cache của `web`; thất bại thì thử lại vài lần rồi bỏ (ISR có chu kỳ làm mới làm lưới an toàn).

## 8. Vòng đời dữ liệu, quyền riêng tư & sao lưu

### 8.1 Bảng lưu giữ

| Dữ liệu | Lưu bao lâu | Cơ chế |
|---|---|---|
| `sessions` | Tới `expiresAt` | TTL |
| `invitations` | Hết hạn/chấp nhận + 30 ngày | TTL `purgeAt` |
| `idempotency_keys` | ≈ 48 giờ | TTL |
| `outbox` (đã gửi) | ≈ 30 ngày | TTL `purgeAt` |
| `outbox` (`dead`) | Tới khi xử lý tay | Giữ để điều tra, có cảnh báo |
| `audit_events` | Chưa chốt (DQ2) | Chỉ thêm |
| `leads` | Chưa chốt (AQ3 ở `02`) | Ẩn danh hóa sau thời hạn (8.2) |
| `waitlist_subscribers` | Tới khi hủy hoặc sau khi thông báo ra mắt + thời hạn đội quy định | Xóa, giữ băm vào danh sách loại trừ nếu đã hủy |
| `qr_scan_daily`, `handbook_stats_daily` | Vô thời hạn | Tổng hợp ẩn danh, rất nhỏ |
| `content_revisions`, `qr_codes` | Vô thời hạn | Bất biến / lưu trữ |
| `otp_codes` | Hết hạn + 1 ngày | TTL `purgeAt` |
| `rate_limit_buckets` | Hết cửa sổ (tối đa 10 phút) | TTL `expiresAt` |
| `preview_tokens` | 10 phút | TTL `expiresAt`; truy vấn còn kiểm tra hạn |
| `events` nháp bị xoá (`discarded`) | Vô thời hạn | Xoá mềm, không lộ ra ngoài, nhả `slug` |
| `users` (member) | Tới khi người dùng yêu cầu xóa tài khoản | Xóa/ẩn danh hóa theo 8.2 |
| Dữ liệu cá nhân của đơn/vé (`lavieco_program`): họ tên, email, SĐT người đặt, câu trả lời form (`order_answers`), ghi chú | **24 tháng kể từ khi chương trình kết thúc** (DQ8, đã chốt) | **Ẩn danh hóa** bằng job định kỳ (làm ở phase có đơn hàng). Đơn và vé vẫn còn, chỉ mất PII. |
| Dữ liệu tài chính không chứa PII: `orderCode`, `amount`, `paidAt`, mã đối soát payOS, trạng thái hoàn tiền, `refundedAt` (`orders`, `payment_events`) | **Tối thiểu 10 năm** (DQ8, đã chốt) | Giữ nguyên, không xóa. Cần xác nhận lại với kế toán khi LAVIECO có pháp nhân. |

### 8.2 Ẩn danh hóa & yêu cầu xóa dữ liệu (BR-06, UC-29)

Quy trình một hàm dùng chung cho **hết thời hạn lưu giữ** và **yêu cầu của chủ thể dữ liệu**:

1. Tìm bản ghi theo `phoneNormalized`/`emailNormalized` (đã có index) trong `leads`, `waitlist_subscribers`.
2. Với `leads`: xóa/đặt `null` `contact.*`, `search.key`, `message`, nội dung trong `submissions[]`; giữ `type`, `status`, `outcome`, mốc thời gian, `interest` (không chứa PII) để thống kê. Ghi `redaction { at, reason }`.
3. `lead_notes` của lead đó: **xóa nội dung** hoặc xem xét thủ công (ghi chú do người viết tự nhập, có thể chứa PII).
4. `gift_requests`: xóa `notes` chứa dữ liệu cá nhân.
5. Ghi `audit_events` (`privacy.redact`), **không ghi PII** vào `meta`.
6. Lưu ý: dữ liệu vẫn còn trong **bản sao lưu** tới khi bản sao lưu đó luân chuyển hết chu kỳ; ghi rõ điều này trong chính sách quyền riêng tư.

### 8.3 Bí mật lưu ở DB

| Dữ liệu | Cách bảo vệ |
|---|---|
| Mật khẩu | Argon2id, chỉ lưu băm |
| Bí mật TOTP | Mã hóa cấp ứng dụng, khóa ở kho bí mật |
| Mã khôi phục 2FA, refresh token, token mời | Chỉ lưu **băm**; không thể khôi phục giá trị gốc |
| Khóa ký JWT | **Không** ở DB (chỉ khóa công khai) |
| PII trong `leads` (tên, SĐT, email) | Dạng rõ trong DB, dựa vào mã hóa lưu trữ của dịch vụ/đĩa + kiểm soát truy cập + audit. Cân nhắc mã hóa cấp trường (CSFLE) khi quy mô hoặc yêu cầu tuân thủ tăng. |

### 8.4 Sao lưu

Theo `02` §8.3 (sao lưu hàng ngày, diễn tập khôi phục). Bổ sung ở mức dữ liệu:

- **Thứ tự ưu tiên khôi phục:** `qr_codes` và `content` trước (để QR phục vụ lại được), rồi `lead`, rồi `identity`.
- Sau khôi phục, chạy kiểm tra tính nhất quán nhẹ: mọi QR `active` trỏ tới đối tượng tồn tại; chỉ số `live` khớp `published`.

## 9. Định hướng Giai đoạn 2–3

Chưa thiết kế chi tiết; nêu để đảm bảo thiết kế GĐ1 không cản đường.

| GĐ | Service | Collection dự kiến | Nguyên tắc khi thiết kế |
|---|---|---|---|
| 1 | `program-service` (ADR-014) | Xem 9.2 | Thiết kế chi tiết ở Phase 2 |
| 2 | `program-service` | thêm `sessions`, `impact_records`, `impact_reports` | Chỉ lưu **số lượng** học sinh (BR-08). Báo cáo tác động có trạng thái duyệt (BR-09) và nguồn dẫn chứng. |
| 2 | `order-service` | `orders`, `quotes`, `payments` | Tiền = số nguyên VND; đơn giữ **bản chụp** giá và sản phẩm; nhận `gift_request` đã chuyển. |
| 2 | `notification-service` | `templates`, `deliveries`, `preferences` | Tiêu thụ sự kiện từ outbox; log gửi không chứa PII. |
| 2 | `identity-service` | liên kết Partner | `type` mở rộng; kiểm tra quyền theo `ownerId`. (Member đã có từ GĐ1.) |
| 3 | `rewards-service` | `point_ledger`, `entitlements` | **Sổ cái chỉ thêm**; số dư được tính từ sổ cái (hoặc bản cache có kiểm tra lại). |
| 3 | `collection-service` | `suppliers`, `pickups`, `volumes` | Khối lượng vỏ đưa vào số liệu tác động qua sự kiện. |

### 9.1 Đồng bộ ghi chú/đánh dấu của người đọc (GĐ2)

Đề xuất: collection **`reader_states`** thuộc `content-service` (không thuộc `identity`), khóa theo `userId`, chứa ghi chú, đánh dấu, tiến độ. Lý do: dữ liệu neo vào `pageId`/`blockId` của cẩm nang mà `content-service` hiểu; quyền riêng tư (BR-11) thực thi bằng `ownerId` ở service. Mỗi bản ghi có **ID sinh phía client (UUID)**, `updatedAt`, cờ xóa mềm để gộp từ IndexedDB theo *last-write-wins* từng bản ghi. Điều này đã được phản ánh ở `02` §4.2.

### 9.2 Database `lavieco_program` (GĐ1; Phase 2 đã chốt 4 collection đầu)

Theo `05-programs-module.md` và các quyết định 17–18/10/2026. Tiền là số nguyên VND; mọi tài liệu có `schemaVersion`, `createdAt`, `updatedAt`; tài liệu nhiều người sửa có `revision` (khóa lạc quan, sai → `409`). Hợp đồng Zod ở `packages/shared/src/events`.

**Đã dựng (Phase 2):**

| Collection | Trường chính | Index |
|---|---|---|
| `event_types` | `key` (sinh từ tên tiếng Việt, không đổi), `name: LocalizedText`, `sortOrder`, `archivedAt` (lưu trữ thay vì xoá), `revision`. Seed bằng migration: `workshop`, `talkshow`, `trien-lam`. | `idx_event_types_key_uq`, `idx_event_types_sort_order` |
| `events` | `kind` (`standard` \| `past`), `slug`, `status` (`draft` · `published` · `closed` · `ended` · `cancelled`), `title`, `searchKey`, `typeId`, `format` (`online` \| `offline`), `startAt`, `endAt`, `venue { name, address, mapUrl }` \| null, `onlineUrl` \| null, `summary`, `description` (văn bản thuần, TODO PQ5), `safetyNotes` (không bắt buộc), `cancellationPolicy` (ghi chú), `cancellationRules` ≤ 10 `{ condition, result }`, `minAge` \| null, `benefits` ≤ 8 `{ icon, title, description }` (`icon` thuộc `BENEFIT_ICONS`), `speakers` ≤ 10 `{ name, role, bio, avatar }`, `agenda` ≤ 30 `{ time, title, description }`, `faq` ≤ 20, `cover` (poster) \| null, `posterRatio` (`4:5` \| `1:1`, mặc định `4:5`), `capacity` \| null (sức chứa chung, tính theo người), `postEvent { enabled, delayHours, audience, surveyId, mode }`, `postEventCampaignId` \| null, `seatAlerts { fewLeftAt, soldOutAt }` (thời điểm đã báo staff "sắp hết chỗ"/"hết chỗ", mỗi loại một lần, ADR-0027; thiếu = `null`), `seatsSold`/`seatsHeld` (số người, chỉ đổi cùng đơn), `banner` (21:9) \| null và `gallery` ≤ 12 (`cover`, `banner`, `speakers[].avatar` và ảnh thư viện), mỗi phần tử là bản chụp `{ mediaId, publicId, width, height, alt }` của `media` ở `lavieco_content` (ADR-020), `form.questions` ≤ 30, `pricing { isFree, priceFrom }`, `attendance { count, approvedAt, approvedBy }` (chỉ `kind: past`), `cancellation { reason, at, by }` \| null, `publishedAt`, `firstPublishedAt`, `statusHistory` ≤ 100, `discarded`/`discardedAt`, `revision`, `createdBy`/`updatedBy` (`{ userId }`) | `idx_events_slug_uq` (partial `discarded: false`), `idx_events_status_start_at`, `idx_events_type_id_status` |
| `ticket_types` | `eventId`, `name`, `description`, `price`, `quantity` (`null` = không giới hạn), `saleStartAt`/`saleEndAt`, `maxPerOrder` ≤ 20, `sortOrder`, `hidden`, `sold`, `held`, `revision` | `idx_ticket_types_event_id_sort_order` |
| `preview_tokens` | `tokenHash` (SHA-256), `eventId`, `createdBy`, `expiresAt` (+10 phút) | `idx_preview_tokens_token_hash_uq`, `idx_preview_tokens_expires_at` (TTL) |
| `outbox` | Job `web.revalidate_event` `{ slug }`; `media.release` `{ mediaId }` (ảnh bị thay, bỏ khỏi thư viện, hoặc bản nháp bị xoá) | như các service khác |

Quy tắc dữ liệu:

- **Miễn phí** = **mọi** loại vé đang hiện đều giá 0 (đổi 22/10/2026, trước đó là "ít nhất một"; migration `202610220001-event-page-fields` tính lại dữ liệu cũ). Khoảng giá `{ min, max }` cho nhãn "Từ X" tính lúc đọc từ `ticket_types`. `pricing.isFree` và `pricing.priceFrom` (giá thấp nhất của vé đang hiện) **được tính từ `ticket_types` và lưu sẵn** trên `events` trong cùng giao dịch mỗi khi loại vé đổi, để trang công khai lọc được. Trường này không tăng `revision`.
- **"Đã có người đăng ký"** = tổng `sold + held > 0` trên các loại vé. Khi đó: không gỡ xuất bản; form chỉ thêm/ẩn/sửa chữ/sắp xếp câu hỏi và thêm lựa chọn (BR-17); giá vé cố định, `quantity` không dưới `sold + held`, vé chỉ ẩn chứ không xoá.
- **Trường cố định của form** không lưu trong `form.questions`: họ tên, email, SĐT, đồng ý dữ liệu; ô "đã đọc lưu ý an toàn" chỉ có khi `safetyNotes` khác rỗng.
- **`slug`** sinh từ tiêu đề nếu không nhập; khoá lại sau lần xuất bản đầu (`firstPublishedAt`).
- **`kind: past`** (sự kiện đã diễn ra trước khi có hệ thống): không loại vé, không form; xuất bản thẳng vào `ended`, chỉ hiện ở mục "Chương trình đã diễn ra".
- `onlineUrl` **không bao giờ** có trong phản hồi công khai (truy vấn công khai chỉ suy ra `hasOnlineLink`). Phản hồi công khai cũng không có `form`, tác giả, lịch sử, `revision`, `attendance` chưa duyệt, người huỷ, bộ đếm thô (chỉ "Còn X chỗ" khi còn ≤ 20% sức chứa hoặc ≤ 5 chỗ, và "hết chỗ"). Sức chứa = tổng `quantity` các loại vé đang hiện, không lưu riêng.
- **Trạng thái hiển thị** (`state`: `upcoming_sale` · `open` · `few_left` · `sold_out` · `closed` · `online_link_pending` · `ended` · `cancelled`) do `program-service` tính lúc đọc, không lưu. Chương trình `published`/`closed` đã qua `endAt` được coi là đã diễn ra: rời danh sách "sắp tới", vào "Đã diễn ra".
- **`cancelled`** (cuối, chỉ `kind: standard` chưa kết thúc): trong một giao dịch, đơn `pending` → `cancelled` (trả chỗ đang giữ, huỷ link payOS qua outbox), đơn `paid` giữ nguyên nhưng vé → `void` và đơn có tiền gắn `flags.refundRequired`; tiền tới sau đó ghi nhận `paid` + `refundRequired`, không giữ chỗ. Lý do huỷ công khai; audit `event.cancel`.
- **Số người tham gia** (chỉ khi đã diễn ra): số vé `used`; với `kind: past` là `attendance.count` nhập tay, chỉ công khai khi `approvedAt` khác null (BR-09, `impact:approve`, audit `event.attendance_approve`); sửa số thì mất duyệt.
- `createdBy`/`updatedBy` chỉ lưu `userId`: token staff không mang tên hiển thị để chụp lại.

**Đã dựng (Phase 3, nhánh `feat/phase3-registration-payos`, migration `202610190001-orders-tickets`):**

| Collection | Trường chính | Index |
|---|---|---|
| `orders` | `subtotal`, `discount { voucherId, code, amount }` \| null (PR4), `orderCode` (số nguyên 10 chữ số ngẫu nhiên, payOS), `eventId`, `userId` \| null (member đặt), `verificationId` (`sub` của bằng chứng email, một bằng chứng một đơn), `buyer { fullName, email, emailNormalized, phone, phoneNormalized, isGuardian }` (**PII**), `items` (bản chụp `{ ticketTypeId, name, unitPrice, quantity }`), `amount` (server tính), `status` (`pending` · `paid` · `expired` · `cancelled` · `refunded`), `seatState` (`held` · `sold` · `released`), `expiresAt` (+15 phút), `paidAt`, `cancelledAt`, `expiredAt`, `refundedAt`, `refundNote`, `note` (**PII**), `consent { version, at }`, `safetyAcknowledgedAt`, `flags { refundRequired, amountMismatch, latePayment }`, `payment { paymentLinkId, checkoutUrl, qrCode, bin, accountNumber, accountName, description, expiresAt }` \| null, `lastReconciledAt`, `anonymizedAt`, `revision` | `idx_orders_order_code_uq`, `idx_orders_verification_id_uq`, `idx_orders_status_expires_at`, `idx_orders_event_id_status_created_at`, `idx_orders_buyer_email_created_at`, `idx_orders_created_at` |
| `order_answers` | `orderId`, `eventId`, `answers [{ questionId, value: string \| string[] }]` (**PII**), theo đơn | `idx_order_answers_order_id_uq` |
| `vouchers` | `code` (viết hoa, duy nhất), `name`, `description`, `status` (`active` · `paused` · `archived`), `scope` (`event` · `global`), `eventId` \| null, `ticketTypeIds`, `excludedEventIds`, `eventTypeIds`, `discountType` (`percent` · `fixed`), `value`, `maxDiscount` \| null, `minSeats`, `minSubtotal`, `eligibility`, `minPaidOrders`, `allowlist` ≤ 500 (email chuẩn hoá, dữ liệu cá nhân), `totalUses` \| null, `perCustomer`, `startAt`, `endAt`, `visibility`, `used`, `held`, `revision` | `idx_vouchers_code_uq`, `idx_vouchers_scope_status_created_at`, `idx_vouchers_event_id_status` |
| `voucher_redemptions` | `voucherId`, `orderId`, `customerKey` (userId, không có thì email chuẩn hoá), `emailNormalized`, `slot`, `state` (`held` · `redeemed` · `released`), `active`, các mốc thời gian. PII: ẩn danh cùng đơn (DQ8) | `idx_voucher_redemptions_voucher_customer_slot_uq` (partial `active: true`), `idx_voucher_redemptions_order_id_uq`, `idx_voucher_redemptions_voucher_email_active` |
| `rate_limit_buckets` | `key` (HMAC, không có IP/email thô), `count`, `expiresAt` | `idx_rate_limit_buckets_key_uq`, `idx_rate_limit_buckets_expires_at` (TTL) |
| `surveys` | `kind` (`standalone` · `event_feedback`), `eventId` \| null, `slug`, `title`, `intro`, `thankYouMessage`, `questions` ≤ 60, `settings { anonymous, collectEmail, collectName, access, onePer, opensAt, closesAt, maxResponses, consentText }`, `status` (`draft` · `open` · `closed`), `responseCount`, `revision` | `idx_surveys_slug_uq`, `idx_surveys_kind_status_created_at`, `idx_surveys_event_id_status` |
| `survey_responses` | `surveyId`, `dedupeKey` (HMAC), `answers`, `name`, `email`, `ticketId`, `orderId` (đều null nếu ẩn danh), `consentAt`, `submittedAt`. Lưu giữ: theo DQ8 khi có dữ liệu cá nhân | `idx_survey_responses_survey_id_dedupe_key_uq`, `idx_survey_responses_survey_id_submitted_at` |
| `campaigns` | `name`, `type`, `audience`, `subject`, `preheader`, `body`, `cta`, `eventId`, `surveyId`, `scheduledAt`, `status` (`draft` · `scheduled` · `sending` · `paused` · `done` · `cancelled`), `source` (`manual` · `post_event`), `counters { total, sent, failed, skipped }`, `revision`. `audience` kiểu danh sách tay chứa PII | `idx_campaigns_status_scheduled_at`, `idx_campaigns_created_at` |
| `campaign_recipients` | `campaignId`, `email`, `emailNormalized`, `name`, `orderIds`, `ticketIds`, `status` (`queued` · `sending` · `sent` · `failed` · `skipped`), `attempts`, `error` (mã, không có văn bản của nhà cung cấp), `nextAttemptAt`, `claimedAt`, `sentAt`. PII: lưu giữ theo DQ8 | `idx_campaign_recipients_campaign_id_email_uq`, `idx_campaign_recipients_campaign_id_status_next_attempt`, `idx_campaign_recipients_status_claimed_at` |
| `email_suppressions` | `emailNormalized`, `reason`, `at`. Giữ để tôn trọng lựa chọn huỷ nhận | `idx_email_suppressions_email_uq` |
| `campaign_daily_usage` | `day` (`YYYY-MM-DD` theo Asia/Ho_Chi_Minh), `sent`. Không có PII | `idx_campaign_daily_usage_day_uq` |
| `tickets` | `code` (`LVC-` + 6 ký tự Crockford ngẫu nhiên), `qrToken` (32 byte ngẫu nhiên, base64url; ảnh QR sinh khi cần, không lưu), `orderId`, `eventId`, `ticketTypeId`, `ticketTypeName`, `status` (`valid` · `used` · `void`), `checkedInAt`, `checkedInBy`, `voidedAt` | `idx_tickets_code_uq`, `idx_tickets_qr_token_uq`, `idx_tickets_order_id`, `idx_tickets_event_id_status` |
| `payment_events` | `orderCode`, `source` (`webhook` · `reconcile`), `amount`, `reference`, `paymentLinkId`, `transactionAt`, `outcome` (`paid` · `duplicate` · `amount_mismatch` · `refund_required` · `unknown_order`). Chỉ thanh toán đã xác minh; **không** tên/số tài khoản người chuyển | `idx_payment_events_order_code_created_at` |
| `outbox` (thêm) | `order.send_tickets` `{ orderId }`, `payment.cancel_link` `{ orderId }` | |

Quy tắc dữ liệu:

- **Giữ chỗ** (BR-14): `ticket_types.held`/`sold` chỉ đổi bằng `$inc` có điều kiện `sold + held + n ≤ quantity` (luôn đúng khi `quantity = null`) trong giao dịch tạo đơn; một loại vé thất bại thì cả giao dịch huỷ. Hết hạn/huỷ/hoàn tiền trả chỗ bằng update có điều kiện trên trạng thái đơn, nên chạy nhiều instance hay đua với webhook vẫn chỉ trả một lần.
- **Miễn phí**: đơn `paid`, `amount = 0`, `seatState = sold`, phát hành vé ngay.
- Idempotency của checkout dựa trên `verificationId` (unique): gửi lại cùng bằng chứng trả về đơn đã tạo. Không dùng `idempotency_keys` riêng.
- `events.forChildren` (mặc định `false`): checkout bắt buộc tick "Tôi là phụ huynh/người giám hộ", lưu `buyer.isGuardian`. Không thu gì về trẻ (BR-08).
- Sự kiện online đã bán vé (`sold > 0`): chỉ được đổi `onlineUrl` sang link khác, không được xoá hay chuyển sang offline (`event.online_url_locked`).

**Lưu giữ (DQ8, 8.1).** Thiết kế schema sao cho PII (khối `buyer`, `order_answers`, ghi chú) **tách khỏi** trường tài chính. Job ẩn danh chỉ cần xóa/ghi đè các trường PII: đặt `buyer`, `note` và `order_answers` của đơn về giá trị ẩn danh, thêm `anonymizedAt` (`TODO(dq8-anonymize)`, hoãn theo quyết định 6 của kế hoạch Phase 3; lần chạy đầu sớm nhất 24 tháng sau sự kiện đầu tiên). `orderCode`, `amount`, `paidAt`, mã đối soát, trạng thái hoàn tiền giữ ≥ 10 năm. Mốc tính 24 tháng là `endAt` của sự kiện. Job làm ở phase có đơn hàng.

### 9.3 Cửa hàng trong `lavieco_program` (ADR-0028)

Chi tiết trường ở `08-cua-hang-ke-hoach.md` §4; bảng dưới là phần chốt. Quy ước chung như §1.2 (`revision`, `schemaVersion`, tiền VND số nguyên, `LocalizedText`, xoá mềm).

| Collection | Nội dung chính | Index |
|---|---|---|
| `product_categories` | `key` (bất biến), `name`, `sortOrder`, `archivedAt`. Seed: `phu-kien-vo-nguyen-ban`, `gom-bot-vo-so`, `combo-qua-tang-xanh`, `doi-tac-xanh` | `idx_product_categories_key_uq`, `idx_product_categories_sort_order` |
| `partner_brands` | `slug`, `name`, `story`, `logo` (bản chụp media), `website`, `commissionRate` (phần nghìn, chỉ admin), `active`, `archivedAt`. Không lưu liên hệ cá nhân | `idx_partner_brands_slug_uq` |
| `products` | `slug` (+ `slugHistory` ≤20), `title`, `summary`, `categoryId`, `partnerBrandId`, `story { message, story, lesson }`, `handbookLink` (bản chụp chương), `materials`, `care`, `impact { items ≤6, status, approvedBy, approvedAt }`, `options` (≤3, mỗi cái ≤20 giá trị), `images` (≤10, bản chụp media + `alt` + `variantKeys`), `coverMediaId`, `priceMin`/`priceMax`, `status` (`draft`·`published`·`hidden`·`archived`), `live`, `seo`, `badges`, `sortOrder`, `search.key`, `publishedAt` | `idx_products_slug_uq`, `idx_products_live_category_id_sort_order`, `idx_products_live_price_min`, `idx_products_partner_brand_id`, `idx_products_search_key` |
| `product_variants` | `productId`, `sku` (unique), `optionKey` (chuỗi chuẩn hoá của tổ hợp), `optionValues`, `price`, `compareAtPrice`, `stock { onHand, held, sold }`, `lowStockThreshold`, `weightGrams`, `status` (`active`·`archived`), `sortOrder` | `idx_product_variants_sku_uq`, `idx_product_variants_product_id_sort_order`, `idx_product_variants_product_id_option_key_uq` |
| `stock_movements` | Chỉ thêm: `variantId`, `productId`, `type` (`receive`·`adjust`·`sell`·`return`·`import`), `delta`, `orderId`, `importJobId`, `actor`, `reason`, `at` | `idx_stock_movements_variant_id_at` |
| `carts` | `tokenHash` (băm của cookie `lv_cart`), `userId` (khi Member đăng nhập, giỏ của máy đó được gộp với giỏ cũ), `items` (≤50, chỉ `variantId` + `quantity`, không lưu giá), `expiresAt` (khách 30 ngày, Member 180 ngày) | `idx_carts_token_hash_uq`, `idx_carts_user_id` (partial), TTL `idx_carts_expires_at_ttl` |
| `shop_orders` | `orderCode` (payOS), `publicCode` (`LVS-` + 6 ký tự Crockford), `userId`, `verificationId`, `buyer` và `shipping` (**PII, tách riêng**), `items` (≤50, bản chụp giá/tên/biến thể/ảnh/hoa hồng), `subtotal`, `discount`, `shippingFee`, `amount`, `paymentMethod` (`payos`·`cod`), `status`, `stockState` (`held`·`committed`·`released`), các mốc thời gian, `tracking`, `statusHistory` (≤100), `consent`, `flags`, `payment`, `anonymizedAt` | `idx_shop_orders_order_code_uq`, `idx_shop_orders_public_code_uq`, `idx_shop_orders_verification_id_uq`, `idx_shop_orders_status_expires_at`, `idx_shop_orders_buyer_email_normalized_created_at`, `idx_shop_orders_user_id_created_at`, `idx_shop_orders_status_created_at` |
| *(không dùng `payment_refs`)* | Đơn hàng dùng dải `orderCode` 11 chữ số, đơn vé 10 chữ số: webhook payOS định tuyến theo dải mã (ADR-0028) | — |
| `product_reviews` | `productId`, `productSlug`, `productTitle`, `variantId`, `optionLabel`, `orderId`, `userId`, `displayName`, `rating` (1–5), `body` (chữ thuần ≤1.000), `status` (`pending`·`published`·`hidden`), `moderatedBy` | `idx_product_reviews_order_id_variant_id_uq`, `idx_product_reviews_product_id_status_created_at`, `idx_product_reviews_status_created_at` |
| `import_jobs` | Job import: chế độ, tên file, trạng thái, `rows` nhúng (≤ 2.000; `raw`, `issues`, `action`, `skipped`, `result`), ảnh đã tải (`imageFiles`), ảnh cũ bỏ đi theo sản phẩm (`removedImages`). Không có PII. Hết hạn sau 20 giờ (trước khi ảnh `pending` bị dọn) | TTL `idx_import_jobs_expires_at_ttl` |
| `shop_settings` | Một tài liệu: phí giao, mức miễn phí, nhận tại chỗ, `holdMinutes`, COD, ngưỡng sắp hết | — |

Quy tắc dữ liệu:

- **Giữ hàng** (BR-22): `stock.held` chỉ tăng bằng `$inc` có điều kiện `onHand − held ≥ n` trong giao dịch tạo đơn; một biến thể thiếu thì cả giao dịch huỷ. Thanh toán chuyển `held → sold` và trừ `onHand`; hết hạn/huỷ trả `held` bằng update có điều kiện trên `stockState`, nên đua với webhook vẫn chỉ trả một lần.
- **`orderCode` không trùng giữa vé và đơn hàng** vì hai dải mã tách biệt.
- **Lưu giữ (DQ8)**: như đơn vé; `buyer`, `shipping` là PII (24 tháng sau khi đơn hoàn tất rồi ẩn danh), phần tài chính giữ 10 năm. `TODO(dq8-anonymize)` dùng chung job.
- Ảnh sản phẩm: `media.purpose = product_image` (≤8 MB), `attachedTo = { kind: product }` (ADR-0020).

### 9.4 Danh mục hành chính (`@lavieco/shared/geo`)

Không phải collection: ảnh chụp 34 tỉnh/thành và 3.321 phường/xã/đặc khu sau 01/07/2025 (mã GSO, nguồn provinces.open-api.vn v2, tải 20/11/2026) trong `packages/shared/src/geo/vn-admin-units.data.ts`. Địa chỉ lưu **mã kèm tên** lúc chọn (`provinceCode`, `provinceName`, `wardCode`, `wardName`, `detail`, `full`) nên đọc lại được dù danh mục đổi. `shop_orders.shipping.address` có thêm `provinceCode`, `wardCode` (đơn cũ không có). `shop_settings.freeShippingWardCodes` (mặc định 4 phường Ninh Kiều cũ) và `products.leadTimeDays`, `product_variants.madeToOrder` (§9.3, biến thể làm theo đơn chỉ đếm `stock.sold`).

### 9.5 Sổ đơn hàng trong `lavieco_program` (ADR-0030)

| Collection | Nội dung chính | Index |
|---|---|---|
| `sales_orders` | `code` (`LV-0001` đơn tay, `LVS-…` đơn website), `legacyCode` (mã Sheet cũ), `source` `manual`·`web`, `shopOrderId`, `orderType`, `customer { name, phone, phoneNormalized, address }` (**PII**), `channel`, `items[] { priceItemId, name, unitPrice, quantity }` ≤ 50 (bản chụp), `subtotal`, `shippingFee`, `discount`, `total` (tính ở service), `paymentMethod`, `paymentStatus`, `status`, `orderDay`, `dueDay` (`YYYY-MM-DD` giờ Việt Nam), `assignee { id, name }`, `note`, `search.key`, `createdBy`, `updatedBy`, `deletedAt` (xoá mềm), `revision` | `idx_sales_orders_code_uq`, `_legacy_code_uq` và `_shop_order_id_uq` (partial theo `$type: string`), `_deleted_at_status`, `_due_day`, `_payment_status`, `_assignee_id`, `_order_day`, `_customer_phone_normalized_order_day` |
| `price_list_items` | `name`, `nameKey` (không dấu), `price`, `active`, `note`, `sortOrder`, `revision`. Không xoá, chỉ tắt | `idx_price_list_items_sort_order`, `idx_price_list_items_name_key` |
| `counters` | `{ _id: "sales_order", seq }`, tăng bằng `$inc` trong giao dịch tạo đơn | (chỉ `_id`) |

Migration: `202611200001-sales-orders.cjs` (index), `202611200002-shop-pickup-free-wards.cjs` (dữ liệu: điểm nhận ĐH FPT Cần Thơ nếu vẫn là "Cần Thơ", thêm `freeShippingWardCodes` nếu chưa có). Lưu giữ PII: theo DQ8 khi job ẩn danh được làm (`TODO(dq8-anonymize)`).

## 10. Vận hành: migration, index, quyền truy cập

### 10.1 Migration

- Mỗi service có thư mục `migrations/`, file `YYYYMMDDHHmm-mo-ta.cjs` export `up(db)`. Lệnh `npm run db:migrate` (`src/cli/migrate.ts`) áp dụng theo thứ tự tên và ghi vào `migrations_applied` (ADR-019). Mỗi migration **idempotent** (chạy lại an toàn).
- Chạy ở pipeline triển khai **trước** khi phát hành ứng dụng mới (`02` §12.4), bởi tài khoản `migrator`.
- **Mẫu mở rộng – co lại (expand/contract)** cho thay đổi phá vỡ, để quay lui được một phiên bản: (1) thêm trường/collection mới; (2) ghi cả hai; (3) đọc từ mới; (4) backfill; (5) ở lần phát hành sau mới xóa trường cũ.
- `schemaVersion` trên tài liệu cho phép nâng cấp **lười** (khi đọc/ghi) với các thay đổi nhỏ, hoặc backfill hàng loạt bằng migration.
- **Dữ liệu khởi tạo (seed):** `work_categories` (3), `site_settings` (mặc định, `comingSoon.enabled = true`), `consent_texts` (phiên bản 1). **Tài khoản Super Admin đầu tiên tạo bằng lệnh một lần** `npm run admin:create -- --email ... --name "..."`. Lệnh tạo tài khoản `invited` kèm một liên kết kích hoạt dùng một lần (48 giờ). Tài khoản chỉ hoạt động sau khi đặt mật khẩu **và** cài 2FA. Tuyệt đối không có mật khẩu mặc định trong seed.

### 10.2 Index

- Khai báo trong schema code, **tắt `autoIndex` ở production**; index tạo/đổi qua migration để kiểm soát thời điểm và tải.
- Đặt tên có hệ thống: `idx_<collection>_<các_trường>`; index unique thêm hậu tố `_uq`.
- Thiết kế theo quy tắc **Bằng – Sắp xếp – Khoảng (ESR)**. Mọi truy vấn danh sách trong ứng dụng phải có index phục vụ; kiểm tra bằng `explain` ở CI với dữ liệu mẫu cho các truy vấn chính.
- Index partial dùng điều kiện được hỗ trợ (bằng nhau, `$exists: true`, so sánh khoảng). Vì `$ne` không dùng được trong điều kiện partial, mẫu publishable có trường boolean `live` để lọc.
- Email: dùng trường chuẩn hóa `emailNormalized` unique thay vì collation, đơn giản và dễ kiểm chứng.

### 10.3 Tài khoản & quyền truy cập DB

| Tài khoản | Database | Quyền |
|---|---|---|
| `svc_identity` | `lavieco_identity` | Vai trò tùy biến: `find`, `insert`, `update`, `remove` trên các collection; **riêng `audit_events` chỉ `find` + `insert`**; `push_deliveries` chỉ `find` + `insert` (TTL tự xoá) |
| `svc_content` | `lavieco_content` | Vai trò tùy biến: `find`, `insert`, `update`, `remove` |
| `svc_lead` | `lavieco_lead` | Vai trò tùy biến: `find`, `insert`, `update`, `remove` |
| `svc_program` | `lavieco_program` | Vai trò tùy biến: `find`, `insert`, `update`, `remove`; gồm cả collection Cửa hàng (§9.3), **riêng `stock_movements` chỉ `find` + `insert`** |
| `migrator` | cả bốn | Tạo/sửa index và collection; **chỉ dùng trong pipeline**, thông tin xác thực không nằm ở service chạy |
| `backup` | cả bốn | Chỉ đọc |

Môi trường thật: **một cụm MongoDB Atlas (Singapore, replica set)** chứa 4 database logic. Các tài khoản trên tạo bằng custom role của Atlas, mỗi tài khoản chỉ có quyền trên database của mình. Local: replica set một nút trong `infra/compose/compose.dev.yml`, không bật xác thực.

Không dùng vai trò `readWrite` dựng sẵn cho ứng dụng vì nó gồm cả quyền quản lý index và xóa collection; ứng dụng không cần quyền đó khi chạy. Mọi tài khoản dùng mật khẩu/khóa riêng, lưu ở kho bí mật, giới hạn địa chỉ mạng được phép kết nối.

### 10.4 Truy cập dữ liệu trong code

- Tầng **repository** duy nhất chạm DB; không trả tài liệu Mongoose ra ngoài, luôn ánh xạ sang DTO đã kiểm tra bằng Zod.
- Truy vấn công khai đi qua repository riêng với projection rõ ràng (mục 3, quy tắc 1).
- Mọi truy vấn danh sách phân trang theo **con trỏ** (`_id` hoặc `createdAt` kèm `_id` để ổn định), không dùng `skip` cho dữ liệu lớn.
- Cập nhật nhiều người sửa: dùng `revision` (mục 1.2).

## 11. Truy vết use case → collection

| Use case | Collection đọc/ghi |
|---|---|
| UC-01 Quét QR | đọc `qr_codes`, `works`/`handbooks`; ghi `qr_scan_daily` |
| UC-02 Đọc cẩm nang | đọc `handbooks`, `handbook_versions` (bản xuất bản); đánh dấu ở trình duyệt |
| UC-03 Bộ sưu tập | đọc `works`, `work_categories`, `media` |
| UC-04 Yêu cầu quà tặng | ghi `leads`, `gift_requests`, `idempotency_keys`, `outbox`, `counters`; đọc `consent_texts` (qua `web`) |
| UC-05 / 06 Form hợp tác, đăng ký khóa học | ghi `leads`, `idempotency_keys`, `outbox`, `counters`; đọc `program_pages` (qua `web`) |
| UC-07 Nhận tin khi ra mắt | ghi `waitlist_subscribers`; đọc `consent_texts` |
| UC-08 Trang giới thiệu | đọc `pages`, `media` |
| UC-21 Quản lý lead | đọc/ghi `leads`, `lead_notes`, `gift_requests`; ghi `outbox`; đọc `users` (qua `identity-service`) |
| UC-22 Soạn & xuất bản cẩm nang | đọc/ghi `handbooks`, `handbook_versions`, `handbook_uploads`, `handbook_import_jobs`, `handbook_preview_tokens`, `handbook_chunks` (job nền), `media`, `outbox` |
| UC-23 Tác phẩm, story card, QR | đọc/ghi `works`, `qr_codes`, `content_revisions`, `media`, `outbox`; ghi bản chụp ánh xạ QR (`TODO(qr-snapshot)`) |
| UC-27 Người dùng & phân quyền | đọc/ghi `users`, `invitations`, `sessions`, `audit_events` |
| UC-28 Cấu hình site | đọc/ghi `site_settings`, `consent_texts`, `outbox` |
| UC-09 Đăng ký, đăng nhập Member | đọc/ghi `users`, `otp_codes`, `rate_limit_buckets`, `sessions`, `outbox`; ghi `audit_events` (đặt lại mật khẩu) |
| UC-30 → 34 Phân hệ Chương trình | `lavieco_program` (9.2); OTP qua `identity-service` |

## 12. Giả định & câu hỏi mở

### 12.1 Giả định

| Mã | Giả định |
|---|---|
| **AD1** | Khối lượng dữ liệu nhỏ (mục 2.1), không cần sharding; cụm MongoDB là replica set. |
| **AD2** | Zod schema trong `packages/shared` là nguồn sự thật; tài liệu này chỉ mô tả thiết kế. |
| **AD3** | Vai trò và permission nằm trong code (4 vai trò cố định ở GĐ1). |
| **AD4** | `N°` là mã số bộ sưu tập, duy nhất (A4 ở `01`). |
| **AD5** | Ghi chú/đánh dấu người đọc chưa có ở DB trong GĐ1 (lưu ở trình duyệt). |

### 12.2 Câu hỏi mở

| Mã | Câu hỏi | Ảnh hưởng |
|---|---|---|
| **DQ1** | Thời hạn lưu giữ lead trước khi ẩn danh hóa (trùng AQ3 ở `02`)? | 8.1, 8.2 |
| **DQ2** | Thời hạn lưu giữ `audit_events`? (Đề xuất tối thiểu vài năm; hỏi CISO.) | 4.4 |
| **DQ3** | Đăng ký nhận tin có **xác nhận 2 bước** (gửi email xác nhận) để tránh người khác đăng ký hộ email không? Có thêm ma sát nhưng an toàn hơn. | 6.4, UC-07 |
| **DQ4** | Bộ nhóm đối tác cuối cùng (Q4 ở `01`) quyết định enum `groupSubmitted`. | 6.1 |
| **DQ5** | Ý nghĩa của `N°` (Q5 ở `01`): mã bộ sưu tập hay số thứ tự từng tác phẩm độc bản? Nếu là hàng độc bản, cần mô hình tồn kho/đơn vị bán. | 5.2 |
| **DQ6** | Độ dài **cửa sổ phát hiện trùng lead** (BR-07)? Đề xuất mặc định 30 ngày, cấu hình được. | 6.1 |
| **DQ7** | Có nhập/xuất dữ liệu lead hàng loạt (CSV) không, và ai được phép? (Ảnh hưởng permission `lead:export` và audit.) | 6.1, `02` §9.3 |
| ~~**DQ8**~~ | **Đã chốt (17/10/2026):** PII của đơn/vé giữ 24 tháng kể từ khi chương trình kết thúc rồi ẩn danh bằng job định kỳ; dữ liệu tài chính không chứa PII giữ tối thiểu 10 năm. Còn mở: xác nhận với kế toán khi có pháp nhân. | 8.1, 9.2 |

### 12.3 Đồng bộ với tài liệu khác

Các điều chỉnh mà bản v0.1 của tài liệu này đề xuất cho `02` (module `outbox` của `content-service`, ghi chú người đọc thuộc `content-service`, permission cho `consent_texts`, đổi mã câu hỏi `Q` → `AQ`/`DQ`) **đã được áp dụng** ở `02` v0.2.

## 13. Lịch sử phiên bản

| Phiên bản | Ngày | Nội dung | Thực hiện |
|---|---|---|---|
| v0.1 | 20/09/2026 | Bản nháp đầu: 3 database Giai đoạn 1, mẫu publishable, index, vòng đời và quyền riêng tư, định hướng GĐ2–3 | V.C. Trọng |
| v0.2 | 20/09/2026 | Đồng bộ với `02`, `04`: `OutboxModule`/`NotifyModule` ở `service-kit`, email mời gửi trực tiếp, đổi tham chiếu câu hỏi sang `AQ`, bỏ mục "cần cập nhật" đã áp dụng | V.C. Trọng |
| v0.4 | 17/10/2026 | Member + OTP: `users` (`googleSub`, `emailVerifiedAt`, `consent`), `otp_codes`, `rate_limit_buckets`, `outbox` của identity; phác thảo `lavieco_program` (9.2); tài khoản DB `svc_program`; Atlas; migration runner; DQ8 chốt (PII đơn/vé 24 tháng sau khi chương trình kết thúc rồi ẩn danh; dữ liệu tài chính không PII ≥ 10 năm) | V.C. Trọng |
| v0.5 | 18/10/2026 | Phase 2: chốt `event_types`, `events`, `ticket_types`, `preview_tokens` của `lavieco_program` (9.2), định nghĩa "miễn phí" và "đã có người đăng ký", sự kiện lưu trữ `kind: past`, bảng lưu giữ cho token xem trước và nháp bị xoá | V.C. Trọng |
| v0.6 | 18/10/2026 | Phase 2b: `media` (5.8) theo ADR-020: Cloudinary, `purpose`, `pending → attached → deleted`, avatar member, không lưu ảnh QR; `events.cover`/`gallery` là bản chụp media; outbox `media.release`, `media.destroy`; bản chụp ánh xạ QR chờ chọn nơi lưu | V.C. Trọng |
| v0.7 | 22/10/2026 | `events`: `cancelled`, `banner`, `minAge`, `benefits`, `cancellationRules`, `speakers[].bio/avatar`, `agenda[].description`, `attendance`, `cancellation`; `isFree` = mọi vé 0đ; trạng thái hiển thị tính lúc đọc; migration `202610220001-event-page-fields` | V.C. Trọng |
| v0.3 | 20/09/2026 | Bỏ khóa `team` và khối `team_members` khỏi `pages` (Đội ngũ là dữ liệu tĩnh); ghi chú ranh giới `media` và `public/` | V.C. Trọng |
| v0.9 | 17/11/2026 | Cửa hàng (ADR-0028): §9.3 collection `product_categories`, `partner_brands`, `products`, `product_variants`, `stock_movements`, `carts`, `shop_orders`, `payment_refs`, `product_reviews`, `import_jobs`, `import_job_rows`, `shop_settings`; quyền `svc_program` | V.C. Trọng |
| v0.8 | 17/11/2026 | Thông báo đẩy cho staff (ADR-0027): `push_subscriptions`, `push_preferences`, `push_deliveries` ở `lavieco_identity` (4.4c, migration `202611170001-push`); `events.seatAlerts` | V.C. Trọng |
| v1.1 | 19/11/2026 | Cẩm nang: `handbook_versions.covers { front, back }` (bìa riêng, không đánh số) và `chapters[].kind` (`front_matter`·`content`·`appendix`); không cần migration (giá trị mặc định khi đọc) | V.C. Trọng |
| v1.2 | 20/11/2026 | §9.4 danh mục hành chính, địa chỉ có mã; §9.5 sổ đơn hàng (`sales_orders`, `price_list_items`, `counters`, ADR-0030); `product_variants.madeToOrder`, `products.leadTimeDays`, `shop_settings.freeShippingWardCodes` | V.C. Trọng |
| v1.0 | 19/11/2026 | Cẩm nang trang ảnh có phiên bản (ADR-0029): §5.1 thay `handbook_chapters` (khối) bằng `handbooks` + `handbook_versions` + `handbook_uploads` + `handbook_import_jobs` + `handbook_preview_tokens`; `media` purpose `handbook_page`, index `idx_media_purpose_sha256`; migration `202611190001-handbook` | V.C. Trọng |
