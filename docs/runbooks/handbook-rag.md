# Runbook: LaviAgent đọc Cẩm nang (RAG, ADR-0031)

Các lệnh chạy trong `services/content-service` (hoặc từ gốc repo với `-w @lavieco/content-service`), đọc `.env.local` của content-service. Production: chạy trong container content-service với env của máy chủ.

## 1. Bật lần đầu trên Atlas

1. Tạo khoá Gemini ở Google AI Studio, **project riêng** cho content-service (dev và prod hai project). Đặt `GEMINI_API_KEY` trong `.env.local` (dev) hoặc `/opt/lavieco/env/content-service.env` (prod). Không gửi khoá qua chat.
2. Chạy migration: `npm run db:migrate -w @lavieco/content-service`. Migration tạo index thường của `handbook_chunks` và thử tạo index vector.
3. Tạo/kiểm tra index vector:
   ```bash
   npm run handbook:rag -w @lavieco/content-service -- setup-index
   ```
   Chờ tới khi dòng in ra có `READY (queryable: true)` (Atlas dựng trong vài phút). Không có Atlas Search (MongoDB local) thì lệnh báo lỗi: bình thường, LaviAgent dùng tìm từ khoá.
   - Làm tay trên Atlas: Database → Collection `handbook_chunks` → Atlas Search → Create Search Index → **JSON Editor**, loại **Vector Search**, tên `idx_handbook_chunks_embedding_vector`, dán `definition` trong `migrations/search-indexes/handbook-chunks.json`.
   - Gói M0: tối đa 3 index search/vector trên cả cluster (prod + `_dev` cùng cluster dùng 2).
4. Lập chỉ mục bản đang xuất bản (backfill):
   ```bash
   npm run handbook:rag -w @lavieco/content-service -- reindex
   ```
   Từ đây mỗi lần xuất bản/khôi phục tự lập chỉ mục (outbox `handbook.index`).

## 2. Kiểm tra

- `npm run handbook:rag -w @lavieco/content-service -- stats`: số trang, số ký tự, số đoạn, phiên bản đã lập chỉ mục, ước lượng token.
- Admin → Cẩm nang → Lịch sử: khối "LaviAgent đọc Cẩm nang" (phiên bản, số trang, số đoạn, lần cập nhật cuối) và nút **Lập chỉ mục lại** (`handbook:publish`, có audit).
- Log content-service: `handbook index indexed` kèm `versionNumber`, `chunks`, `embedded`, `removed`. Log web: `laviagent handbook semantic search failed` (đang dùng từ khoá).

## 3. Đo chất lượng (eval)

1. Điền `expected` (mã trang) cho các câu trong `src/test/eval/handbook-rag.eval.json`. Mã trang là phần cuối URL `/cam-nang/trang/<mã>`.
2. Đặt tạm `HANDBOOK_RAG_MIN_SCORE=0` để thấy cả đoạn điểm thấp, rồi chạy:
   ```bash
   npm run handbook:rag -w @lavieco/content-service -- eval
   ```
   Kết quả: từng câu `HIT`/`MISS` với 5 trang đầu và điểm, `recall@5`, `MRR`, điểm thấp nhất của đoạn đúng.
3. Đặt `HANDBOOK_RAG_MIN_SCORE` thấp hơn một chút so với điểm thấp nhất của đoạn đúng (vd 0,02), khởi động lại content-service.

## 4. Đổi model embedding

Đổi `HANDBOOK_EMBEDDING_MODEL`, khởi động lại, rồi `reindex --force` (hai model có không gian vector khác nhau). Số chiều (768) cố định trong code; đổi nó cần index mới và migration mới.

## 5. Sự cố

| Dấu hiệu | Nguyên nhân thường gặp | Làm gì |
|---|---|---|
| Outbox `handbook.index` thử lại liên tục, log 429 | Hết hạn mức embedding | Chờ, hoặc nâng gói ở AI Studio; outbox tự thử lại |
| Search luôn 503 trên Atlas | Index chưa `READY`, sai tên, hoặc thiếu `GEMINI_API_KEY` | `setup-index`; kiểm tra env |
| Kết quả không liên quan | Ngưỡng thấp / chữ trang thiếu | Chạy eval, chỉnh `HANDBOOK_RAG_MIN_SCORE`; bổ sung chữ trang trong admin |
| Chỉ mục cũ hơn bản xuất bản | Job chưa chạy xong hoặc lỗi | Nút "Lập chỉ mục lại" hoặc `reindex` |
