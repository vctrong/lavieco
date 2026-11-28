# ADR-0031: LaviAgent đọc Cẩm nang bằng tìm kiếm theo nghĩa (RAG) trong content-service

**Trạng thái:** Chấp nhận · **Ngày:** 28/11/2026 · **Liên quan:** ADR-0018, ADR-0024, ADR-0029, `docs/03` §5.1, `docs/06`, `docs/07` §6, `docs/runbooks/handbook-rag.md`

## Bối cảnh

LaviAgent (ADR-0024) mới chỉ biết dữ liệu cố định trong JSON và trang Cẩm nang người dùng đang đọc. Cẩm nang đã có chữ theo trang và phiên bản cả cuốn (ADR-0029). Để LaviAgent trả lời theo Cẩm nang và dẫn về đúng trang, cần tìm các đoạn liên quan tới câu hỏi. `docs/07` §6 trước đây dự kiến tách `laviagent-service` ở bước này.

## Quyết định

1. **Lập chỉ mục và tìm kiếm nằm trong `content-service`**, cạnh dữ liệu Cẩm nang, không thêm service. Cùng một model embedding cho đoạn văn và câu hỏi. `web` chỉ gọi `POST /internal/v1/published-handbook/passages/search` qua `contentClient` (service token `web`, `@AllowServices("web")`), không chạm MongoDB. Phần trên của `docs/07` §6 về `laviagent-service` không còn áp dụng; tách service chỉ khi đủ điều kiện `docs/02` §14.1.
2. **Collection `handbook_chunks`** (dữ liệu dẫn xuất, `docs/03` §5.1): mỗi trang một đoạn; trang dài hơn 1.200 ký tự cắt 800–1.200 ký tự theo câu, chồng lấn ~150 ký tự. Chỉ bản đang xuất bản (S3), chỉ chữ công khai.
3. **Embedding Gemini `gemini-embedding-2`** (đổi bằng `HANDBOOK_EMBEDDING_MODEL`), 768 chiều, cố định trong code (`HANDBOOK_RAG.dimensions`) vì nằm trong định nghĩa index. Model này **không nhận `task_type`**; tác vụ ghi vào chữ: câu hỏi `task: search result | query: …`, đoạn văn `title: <tiêu đề trang> | text: …`. Với `gemini-embedding-001` (ngừng khoảng 05/2028) vẫn dùng `taskType`. Gọi `batchEmbedContents` bằng `fetch` (không thêm thư viện), 50 đoạn mỗi lần; khoá `GEMINI_API_KEY` riêng của content-service (project riêng, khác khoá chat của `web`).
4. **Lập chỉ mục lại theo outbox `handbook.index`**, ghi cùng giao dịch xuất bản/khôi phục, tách khỏi `handbook.published` để lỗi embedding không chặn làm mới cache và thông báo. Chỉ nhúng đoạn có `textHash` đổi (chữ, tiêu đề, model, số chiều); xoá đoạn của trang bị gỡ. Lỗi (429, 5xx) để outbox thử lại. Có lệnh `npm run handbook:rag -- reindex [--force]` (backfill) và nút **"Lập chỉ mục lại"** ở `/handbook/history` (cần `handbook:publish`, ghi audit `handbook.reindex`).
5. **Atlas Vector Search** trên `embedding` (cosine, filter `accessLevel`; tìm với `accessLevel: "free"`, BR-03). Định nghĩa index nằm trong repo (`migrations/search-indexes/handbook-chunks.json`), migration tạo nếu được, lệnh `setup-index` tạo/kiểm tra. Gói M0 cho tối đa **3 index search/vector mỗi cluster** (Flex: 10); hiện dùng 1 cho mỗi database (prod + `_dev` chung cluster là 2/3).
6. **Tìm kiếm:** nhúng câu hỏi (kèm tên chất liệu), `numCandidates` = 20 × số kết quả, giữ đoạn có điểm ≥ `HANDBOOK_RAG_MIN_SCORE` (mặc định 0,8: Atlas báo cosine dạng (1 + cos)/2 nên điểm dồn cao; trên sách mẫu câu ngoài lề 0,75–0,77, trang đúng ≥ 0,82; chỉnh lại theo eval trên sách thật), mỗi trang một đoạn, tối đa 5. Mọi lỗi embedding/Atlas là `handbook.search_unavailable` (503).
7. **Phía `web`:** chờ tối đa 1,5 giây; lỗi hoặc 503 thì chấm điểm từ khoá (âm tiết nguyên vẹn + cặp âm tiết liền nhau, `normalizeSearchText`) trên `getHandbookText` đã cache (tag `content:handbook`); vẫn lỗi thì chat chạy không có Cẩm nang và log warn. Kết quả rỗng của tìm theo nghĩa là câu trả lời (không liên quan), không chuyển sang từ khoá. Trang đang đọc đứng đầu, không lặp. Mỗi nguồn có trần riêng (tĩnh 4, Cẩm nang 4).
8. **Dẫn nguồn:** prompt ghi "Cẩm nang xanh số, trang N" và thẻ `[[trang:<mã>]]`; luật hệ thống: chỉ dùng thông tin trong ngữ cảnh, không bịa, nêu trang nguồn. Server gửi data part `data-sources` (các trang đã đưa cho model); client chỉ hiện chip cho mã nằm trong danh sách đó.
9. **Chất lượng:** `src/test/eval/handbook-rag.eval.json` (câu hỏi → `pageKey` kỳ vọng) và `npm run handbook:rag -- eval` in recall@5, MRR và điểm thấp nhất của đoạn đúng (để chọn ngưỡng).

## Hệ quả

- `content-service` gọi ra Internet (Gemini) từ job nền và mỗi câu hỏi của LaviAgent; chỉ gửi chữ công khai của Cẩm nang và câu hỏi, không PII trong log (chỉ số đếm, điểm, mã trang).
- Ở gói miễn phí, Google có thể dùng nội dung gửi lên (câu hỏi của người dùng) để cải thiện sản phẩm; như `docs/07` §7, cân nhắc gói trả phí trước khi mở rộng.
- Dev với MongoDB local không có Vector Search: vẫn chạy được nhờ tìm từ khoá; kiểm tra vector thật trên Atlas `_dev`.
- Đổi model hay số chiều cần lập chỉ mục lại toàn bộ (và đổi index nếu đổi số chiều).
- Chi phí: một lần lập chỉ mục cả cuốn tối đa ~0,6–0,8 triệu token (300 trang × 8.000 ký tự, trần schema) ≈ 0,13 USD với giá 0,20 USD/triệu token; một câu hỏi ~30–60 token.
