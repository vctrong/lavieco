# 07 — LaviAgent (bản demo)

LaviAgent là trợ lý AI tái chế sáng tạo của LAVIECO: người dùng chụp món đồ sắp vứt, AI nhận diện chất liệu, gợi ý ý tưởng DIY theo độ khó, hướng dẫn từng bước, giới thiệu DIY KIT, và trò chuyện để hỏi thêm. Bản này phục vụ Business Challenge 2026: AI thật (Gemini) cho nhận diện ảnh và chat, nội dung ý tưởng/KIT cố định trong JSON. Quyết định kiến trúc: ADR-024.

> BR-01 vẫn áp dụng: LaviAgent phục vụ giáo dục, KIT là phương tiện học, không biến LAVIECO thành cửa hàng.

## 1. Bản đồ mã nguồn

| Ở đâu | Việc |
|---|---|
| `apps/web/src/app/(agent)/laviagent/page.tsx` + `(agent)/layout.tsx` | Trang chat `/laviagent`: navbar gọn (`compact`), không footer, không FAB, cao 100dvh |
| `apps/web/src/app/(site)/laviagent/y-tuong/[id]/page.tsx` | Chi tiết ý tưởng, URL chia sẻ được, dựng tĩnh |
| `apps/web/src/app/api/laviagent/{analyze,chat}/route.ts` | Hai Route Handler mỏng, gọi `server/*-handler.ts` |
| `apps/web/src/features/laviagent/` | Toàn bộ tính năng (cấu trúc bên dưới) |
| `apps/web/src/shared/components/illustrations/laviagent-mascot.tsx` | Linh vật (mầm cây + tia sáng), dùng chung cho navbar, FAB, màn LaviAgent |
| `apps/web/src/shared/components/illustrations/shell-icon.tsx` | Icon vỏ sò theo lưới Feather (Feather không có vỏ sò) |
| `apps/web/src/features/navigation/components/laviagent-link.tsx` | Pill trên navbar + thẻ đầu drawer mobile |
| `apps/web/public/images/laviagent/{samples,ideas,kits}/` | Ảnh minh hoạ (thay bằng ảnh thật, §5) |
| `packages/ui/src/styles/theme.css` | Token `animate-agent-shimmer`, `animate-scan-sweep`, `animate-typing-dot` (chat không còn dùng từ khi có dòng trạng thái), utility `agent-ring` |

```
features/laviagent/
  schemas.ts · types.ts · index.ts
  constants/{text,config,icons}.ts
  data/{materials,ideas,kits,fallback-answers}.json      ← nội dung demo
  server/
    ai/ai-provider.ts                 ← interface AIProvider
    ai/{gemini,offline,lavieco-model}-provider.ts · get-provider.ts · model-fallback.ts
    knowledge/knowledge-source.ts     ← interface KnowledgeSource
    knowledge/{static,handbook,composite}-knowledge-source.ts · catalog.ts
    prompts/{system-prompt,classify-prompt,build-chat-prompt}.ts
    analyze-handler.ts · chat-handler.ts · rate-limit.ts · log.ts
  hooks/use-conversation.ts          ← một cuộc trò chuyện: Chat + card do client tạo + phục hồi lỗi
  utils/chat-history-store.ts        ← type ChatHistoryStore (+ TODO ServerChatHistoryStore)
  utils/local-chat-history-store.ts  ← lưu localStorage
  utils/{group-by-date,conversation-title,infer-material,parse-card-tokens,mini-markdown,sniff-image,resize-image,normalize-search-text,keyword-passages}.ts
  components/laviagent-app.tsx       ← khung: sidebar lịch sử, cuộc trò chuyện, drawer
  components/chat/{conversation-view,composer,empty-state,message-bubble,markdown-text,status-line,analyzing-bubble,…}.tsx
  components/{cards,history,idea-*,kit-card,material-chips,sample-gallery,intro-section,laviagent-fab}.tsx
```

## 2. Ba lớp

```
UI (client) ──fetch──▶ /api/laviagent/analyze ─┐
            ──useChat─▶ /api/laviagent/chat ────┤
                                                ▼
                      handler ─▶ KnowledgeSource (ý tưởng, KIT, ngữ cảnh)
                              ─▶ prompt builder (system prompt + ngữ cảnh)
                              ─▶ AIProvider (Gemini | Offline | LAVIECO model)
```

1. **`AIProvider`** — `classifyImage(image) → { material, shape, condition, confidence, safetyFlags }` và `chatStream(request) → ReadableStream<UIMessageChunk>`. UI chỉ biết route của mình và giao thức stream của AI SDK, không biết bên dưới là gì.
   - `GeminiProvider`: `generateText` + `Output.object` (Gemini chỉ được trả JSON đúng schema; `material` là enum 5 vật liệu + `unknown`), `streamText` cho chat. Ảnh gửi cho mô hình là `file` part có `mediaType: image/*` (kiểu `image` part đã bị AI SDK đánh dấu lỗi thời).
     - **Thinking:** chat dùng `GEMINI_THINKING`; phân tích ảnh luôn thử `minimal` (nhanh nhất). Model trả HTTP 400 với `minimal` (như `gemini-3.8-flash`) được nhớ trong process và gọi lại một lần với `GEMINI_THINKING`. Gemini 2.5 dùng `thinkingBudget`, đời sau dùng `thinkingLevel`.
     - **Stream mượt:** chat đi qua `smoothStream({ chunking: "word", delayInMs: 30 })` (~30 từ/giây). Gemini Flash nghĩ xong thì xả cả câu trả lời trong khoảng 1 giây; nhả theo từ để chữ chạy ra đọc kịp, câu 150 từ hiện hết trong khoảng 5 giây.
     - **Tốc độ chữ đầu tiên** phụ thuộc chủ yếu vào thinking: đo ngày 28/11/2026, `gemini-3.5-flash` với `low` mất 5–15 giây (thường quá mốc 8 giây nên model dự phòng trả lời), với `minimal` chỉ 1,4–1,7 giây; `gemini-3.5-flash-lite` với `minimal` 0,8–1,1 giây. Nên dùng `GEMINI_THINKING=minimal` với các model chấp nhận mức này.
     - **Chạm trần token** (`finishReason: "length"`): log `outcome: truncated` (warn), gửi `metadata.truncated`; bong bóng hiện dòng nhỏ "Câu trả lời hơi dài nên bị cắt bớt…".
     - **Model dự phòng `GEMINI_FALLBACK_MODEL`** (`server/ai/model-fallback.ts`, hàm thuần có test): chat chuyển sang model dự phòng **một lần** khi model chính lỗi 429/5xx hoặc chưa có chữ đầu sau 8 giây (`CHAT_PRIMARY_FIRST_CHUNK_MS`, nằm trong 15 giây chờ chữ đầu); sau chữ đầu tiên không bao giờ chuyển. Phân tích ảnh chuyển khi lỗi 429/5xx hoặc quá 5 giây (`ANALYZE_PRIMARY_DEADLINE_MS`, trong 8 giây). Lỗi 400/404 không chuyển. Có model dự phòng thì model chính không tự thử lại (`maxRetries: 0`). Log `laviagent … switching to the fallback model` kèm lý do; dòng kết quả ghi `model` thật đã trả lời và `fallback: true`.
   - `OfflineProvider`: không mạng. Ảnh thật → client chuyển thẳng sang bộ chọn chất liệu với câu "Chế độ demo offline — chọn chất liệu để xem ý tưởng". Chat → câu trả lời viết sẵn của chip, câu khác nhận câu mặc định.
   - `LaviecoModelProvider`: stub, `TODO(laviagent-own-model)`.
   - Chọn bằng `get-provider.ts`: `LAVIAGENT_DEMO_MODE=offline` → offline; `LAVIAGENT_AI_PROVIDER=lavieco` → mô hình riêng; có `GEMINI_API_KEY` → Gemini; thiếu key → offline (demo không bao giờ vỡ vì thiếu bí mật).
2. **`KnowledgeSource`** — `getIdeasByMaterial`, `getIdea`, `getKits`, `getKit`, `searchContext(query, material)`. `StaticKnowledgeSource` (JSON, so khớp từ khoá không dấu) và `HandbookKnowledgeSource` (Cẩm nang, RAG, §6 mục 2). `CompositeKnowledgeSource` gộp các nguồn: tra theo id lấy nguồn đầu tiên có, ngữ cảnh nối theo thứ tự, mỗi nguồn một trần riêng (tĩnh 4, Cẩm nang 4); trang Cẩm nang đang đọc đứng đầu, không lặp lại trong kết quả tìm.
3. **Prompt builder** — `prompts/system-prompt.ts` (giọng "mình – bạn", phạm vi, an toàn, chỉ giới thiệu KIT có trong danh sách, không bịa giá/địa chỉ, chỉ dùng thông tin Cẩm nang có trong ngữ cảnh và nêu trang nguồn, cú pháp thẻ `[[idea:<id>]]`/`[[kit:<id>]]`/`[[trang:<mã>]]`, tối đa 3 thẻ); `build-chat-prompt.ts` đặt **phần cố định lên đầu** (system prompt + danh sách KIT sắp theo id) để Gemini cache ngầm được, rồi mới tới **phần thay đổi**: vật liệu đang xem, ý tưởng đang mở, ý tưởng liên quan, tư liệu từ `searchContext` (đoạn Cẩm nang kèm thẻ trang). Log ghi `cachedInputTokens` để biết cache có trúng (phần đầu cần đủ dài, khoảng 1–2 nghìn token tuỳ model). Lịch sử chat đi riêng dạng messages, **chỉ 10 tin gần nhất**. Client thay ảnh bằng chữ `[Ảnh món đồ]` trước khi gửi; card kết quả (data part) được server đổi thành một dòng tóm tắt ("đã nhận diện chất liệu: …"), các lượt liên tiếp cùng vai được gộp. Chất liệu: `context.material` (card mới nhất) hoặc suy ra từ lời người dùng bằng `keywords` trong `materials.json` (`infer-material.ts`, ví dụ "lon bia" → lon nhôm); prompt nói rõ chất liệu đã biết thì không hỏi lại.

## 3. API

| Route | Vào | Ra |
|---|---|---|
| `POST /api/laviagent/analyze` | multipart, trường `image` (JPEG/PNG/WebP theo magic bytes, ≤ 3 MB sau khi client thu nhỏ) | `{status:"ok", result}` · `{status:"offline"}` · `{status:"error", reason: invalid_image \| too_large \| rate_limited \| timeout \| unavailable}` |
| `POST /api/laviagent/chat` | Giao thức `useChat` (`messages`, gồm cả data part `data-analysis`/`data-hazard`) + `context: { material?, ideaId?, handbookPage? }` (`handbookPage` = mã 8 ký tự của trang Cẩm nang, server tự lấy chữ trang đã xuất bản từ `content-service` và đưa vào "Tư liệu tham khảo", ADR-0029); tin cuối ≤ 500 ký tự | UI message stream (SSE). Ngay sau `start`: data part `data-sources` `{ pages: [{ key, number, title }] }` (các trang Cẩm nang đã đưa cho model; chỉ chúng thành chip `[[trang:…]]`). `finish` mang `metadata.truncated` khi chạm trần token. Lỗi: JSON `{status:"error", reason}` (400/429); lỗi model giữa stream là chunk `error` cùng dạng JSON |

- `confidence < 0.55` → `unknown` (trừ khi `hazardous`). Đồ nguy hại (pin, bóng đèn, thủy tinh vỡ, rác y tế, hoá chất) → `safetyFlags.hazardous = true`, UI từ chối lịch sự + mẹo chung.
- Hết 8 giây → `timeout`; client cũng tự huỷ ở 8 giây và đưa ra bộ chọn thủ công + ảnh mẫu.
- Giới hạn trong bộ nhớ: chat 20 tin/phiên/ngày và 60 tin/IP/giờ; phân tích 15 ảnh/phiên và 40 ảnh/IP mỗi 10 phút. Phiên = cookie `lv_agent` (UUID ngẫu nhiên, httpOnly, `Path=/api/laviagent`). Chặn POST từ origin khác (không cho trang khác tiêu hạn mức).
- **Thời gian chờ chat:** 15 giây cho chunk chữ đầu tiên (model kẹt thì bỏ sớm) và 30 giây cho cả câu trả lời, đặt trong `chat-handler.ts`. Hết giờ, server đổi chunk `abort` thành chunk `error` có `reason: "timeout"` để trình duyệt hiện câu "LaviAgent nghĩ hơi lâu…"; người dùng bấm Dừng thì không coi là lỗi.
- **Log mỗi request** (`server/log.ts`, `stream-outcome.ts`): `operation`, `provider`, `model` (đọc từ env lúc chạy), `firstChunkMs`, `totalMs`, `outcome` ∈ `completed` · `truncated` · `first_chunk_timeout` · `total_timeout` · `provider_error` · `empty` (`completed` info, `provider_error` error, còn lại warn), thêm `fallback: true` khi model dự phòng trả lời và `cachedInputTokens`. Lỗi provider log thêm `statusCode` và gợi ý: 400 (tuỳ chọn model không hỗ trợ, ví dụ `GEMINI_THINKING`), 404 (model đã ngừng), 429 (hạn mức), 503 (model quá tải phía Google). Người dùng bấm Dừng: không log.
- **Lúc khởi động** (`src/instrumentation.ts`): log info khi `GEMINI_MODEL` khác mặc định (biết ngay `.env.local` có đè hay không), cảnh báo khi `LAVIAGENT_DEMO_VO_SO` bật, info khi chạy offline.
- **Không lưu ảnh, không log ảnh, nội dung chat hay key.** Log chỉ có tên, mã trạng thái và thời gian.

## 4. Màn hình và dự phòng khi demo

### 4.1 Chat-first

`/laviagent` là một khung chat kiểu ChatGPT/Gemini: vào là chat được ngay, không bắt buộc chụp ảnh. Ô nhập cố định ở đáy (chọn ảnh, chụp ảnh `capture="environment"`, gửi), có `safe-area`; khung chính bám theo `visualViewport` (iOS) và `interactiveWidget: resizes-content` (Android) để bàn phím ảo không che ô nhập.

- **Trạng thái trống** (chưa có tin, `empty-state.tsx`): một cột hẹp (`max-w-xl`) ở giữa khung, vừa một màn hình điện thoại 360px kể cả ô nhập. Thứ tự: linh vật + một câu chào ngắn; câu hỏi chính "Bạn định bỏ đi món đồ nào?" và một câu dẫn; hai nút **Chụp ảnh** (chính) / **Chọn ảnh** (một hàng trên điện thoại), desktop thêm chữ "hoặc kéo thả ảnh vào đây" và cả vùng nhận ảnh thả vào (viền đứt Emerald khi đang kéo); một hàng 5 ảnh mẫu nhỏ; 3 câu hỏi gợi ý dạng danh sách; câu quyền riêng tư. Bỏ hẳn khung kéo-thả lớn, chip chất liệu (trùng với ảnh mẫu, vẫn có trong card chọn chất liệu) và nhãn chữ in hoa, vì ô nhập ở dưới đã có nút ảnh và camera.
- **Luồng chữ:** chỉ tự cuộn khi người dùng ở gần đáy (≤ 80 px); cuộn lên đọc lại thì không bị kéo xuống mà có nút nổi "Tin mới" (`FiArrowDown`). Người dùng vừa gửi tin thì luôn cuộn xuống. `aria-busy` trên `role="log"` khi đang stream (trình đọc màn hình đợi trọn câu).
- **Trong lúc chờ và stream:** dòng trạng thái có chữ (`StatusLine`: "đang đọc câu hỏi…", sau 3 giây "đang tìm ý tưởng phù hợp…", sau 8 giây "mạng hơi chậm…"); con trỏ nhấp nháy ở cuối câu đang viết (tĩnh khi `prefers-reduced-motion`); các khối đã xong được `memo`, chỉ khối cuối render lại.
- **Thử lại:** câu trả lời lỗi hoặc rỗng (`timeout`, `network`, `unavailable`) để lại dòng "Câu trả lời chưa tới được." và nút **Thử lại** (`chat.regenerate()`, hỏi lại đúng câu đó). Không có cho `rate_limited`, `too_long`, `invalid_image`.
- **Bong bóng:** người dùng nền `mint-mist`, chữ `charcoal`, avatar `deep-blue`; chữ cả hai bong bóng 15 px trên điện thoại, 14 px từ `sm`. Đoạn Cẩm nang được dẫn hiện chip "Cẩm nang · Trang N" mở `/cam-nang/trang/<mã>`.
- **Ảnh** chọn/chụp/kéo-thả nằm chờ trong ô nhập (bước "xem lại"), gửi kèm câu hỏi tuỳ ý. Gửi đi: tin của người dùng chỉ hiện thumbnail ~96px; ảnh ~1024px chỉ tới `/analyze`; trả lời là **card kết quả** do client tạo (data part `data-analysis`; ADR-024 mục 7: client tạo card, không dùng tool calling): chất liệu, độ tin cậy, "Không đúng? Sửa lại" (chọn lại ngay trong card), lưu ý an toàn, tiềm năng tái chế, ý tưởng có lọc độ khó ngay trong tin, KIT, workshop. Câu hỏi gõ kèm ảnh được hỏi ngay sau card, khi đã biết chất liệu.
- **Chip chất liệu / ảnh mẫu** = gửi một tin (không gọi API, dữ liệu cố định).
- **Đồ nguy hại** → card `data-hazard`; **không nhận diện được / lỗi / timeout / offline / vượt giới hạn** → card `data-picker` (chọn chất liệu hoặc ảnh mẫu ngay trong tin; offline hiện như thông tin, không như lỗi).
- **Chat tự do** không cần ảnh: server suy ra chất liệu từ câu hỏi (§2).
- Card ý tưởng mở `/laviagent/y-tuong/[id]?hoi-thoai=<id>`; trang ý tưởng không còn chat riêng: "Hỏi LaviAgent về ý tưởng này" và "Ý tưởng khác" quay về đúng cuộc trò chuyện (`?hoi-thoai=`), vào thẳng thì mở cuộc mới về ý tưởng (`?y-tuong=<id>`).

### 4.2 Dự phòng

**Ảnh mẫu** trả kết quả cố định không gọi API; analyze lỗi/timeout → card chọn chất liệu + ảnh mẫu; **chip gợi ý** luôn có, chat lỗi (kể cả lỗi giữa stream, mất kết nối, câu trả lời rỗng) thì câu trùng chip được trả bằng câu viết sẵn (`fallback-answers.json`, ghi "Câu trả lời soạn sẵn"), câu khác hiện thông báo thân thiện trên ô nhập; `LAVIAGENT_DEMO_MODE=offline` chạy hoàn toàn không mạng.

### 4.4 Chế độ diễn demo vỏ sò (`LAVIAGENT_DEMO_VO_SO`)

**Chỉ dùng khi thuyết trình, nhớ tắt khi deploy thật.** Khi `true`, `/api/laviagent/analyze` vẫn kiểm tra ảnh (định dạng, dung lượng) nhưng không gọi Gemini, trả kết quả cố định (`server/demo-shell.ts`): vỏ sò, "Vỏ sò nguyên vẹn, đã làm sạch", độ tin cậy 96%. Client vẫn chạy hiệu ứng quét trên ảnh của người dùng ít nhất 2,5–3,5 giây (áp dụng cho mọi lần phân tích, `ANALYZE_MIN_DISPLAY_MS`), card hiện như kết quả nhận diện bình thường (không có nhãn "Kết quả mẫu") kèm thumbnail ảnh của người dùng. Sau đó ngữ cảnh là vỏ sò và chat tiếp với Gemini thật. Độc lập với `LAVIAGENT_DEMO_MODE=offline`: nếu bật cả hai, phân tích ảnh vẫn ra vỏ sò, chat trả lời bằng câu viết sẵn. Server log cảnh báo một lần lúc khởi động khi chế độ này bật.

Vỏ sò có **bước chuẩn bị chung** "Làm sạch vỏ sò" (`materials.json` → `preparation`): xịt nước, luộc, ngâm javel pha loãng 3–4 tiếng, chà, xả hết mùi, phơi nắng 1 ngày; hiện trên mọi trang ý tưởng vỏ sò và được đưa vào ngữ cảnh chat. Ý tưởng: móc khóa / phone charm / dây chuyền (dễ), tranh ghép (trung bình), gốm từ bột vỏ sò (nâng cao, KIT Gốm vỏ sò).

### 4.5 Chụp ảnh

Hai input riêng: "Chọn ảnh từ máy" (`accept="image/*"`, không `capture`) và "Chụp ảnh" (`capture="environment"`). Chọn cách chụp theo khả năng, không theo user agent (`utils/camera.ts`): thiết bị cảm ứng (`pointer: coarse`) hoặc trình duyệt không có `getUserMedia` dùng input `capture` (mở thẳng camera sau); laptop dùng hộp thoại webcam (`webcam-dialog.tsx`: xem trước, chụp, chụp lại, dùng ảnh này; đóng là dừng stream). Bị từ chối quyền hoặc không có camera thì báo thân thiện và chuyển sang chọn file. Vì vậy header `Permissions-Policy` là `camera=(self)` (ADR-024 mục 9).

### 4.3 Lịch sử trò chuyện

- Desktop: sidebar trái (thu gọn được) với "Cuộc trò chuyện mới", nhóm Hôm nay / 7 ngày qua / Cũ hơn, xoá từng cuộc. Mobile/tablet: nút lịch sử ở header khung chat mở drawer.
- Tiêu đề tự đặt theo chất liệu của card đầu tiên hoặc câu hỏi đầu (`conversation-title.ts`). URL `?hoi-thoai=<id>`; mở lại cuộc cũ thì nạp lại tin và chất liệu, chat tiếp với ngữ cảnh cũ.
- Lưu qua `ChatHistoryStore` (async). Bản demo: `LocalChatHistoryStore`, `localStorage` key `lavieco.laviagent.history.v1`, đọc qua Zod (hỏng → coi như trống), tối đa **30 cuộc** và **60 tin/cuộc**, mọi truy cập bọc `try/catch`, đầy bộ nhớ thì bỏ cuộc cũ nhất. Chỉ lưu phần tin biết trước (chữ, card, thumbnail).
- **Ảnh:** không lưu ảnh gốc ở đâu cả; trên máy người dùng chỉ có thumbnail ~96px (JPEG vẽ lại bằng canvas, không EXIF, ≤ 24 KB) hoặc đường dẫn ảnh mẫu. Câu hiển thị: "Ảnh không được lưu trên máy chủ. Lịch sử chỉ lưu trên thiết bị của bạn."
- `TODO(laviagent-server-history)`: `ServerChatHistoryStore` đồng bộ theo tài khoản member (MongoDB, qua service) khi LaviAgent có đăng nhập; cần đồng ý và chính sách lưu giữ.

Trên toàn site: pill "LaviAgent · AI" trên navbar (cạnh nút Hợp tác, viền gradient Emerald → Canary chạy nhẹ), thẻ đầu drawer mobile, FAB "Hỏi LaviAgent" góc phải dưới (không có trên trang chat; ẩn ở trang ý tưởng, thanh toán, vé, đăng nhập/đăng ký), section ngay sau Hero trên trang chủ (có dải "Bốn bước"). Mọi chuyển động tắt khi `prefers-reduced-motion`.

Mini card "Gợi ý từ LaviAgent" trên trang sản phẩm/KIT: **chưa làm** vì chưa có trang sản phẩm (`/bo-suu-tap` đang "sắp ra mắt"). `productUrl` của KIT tạm trỏ `/bo-suu-tap` (`TODO(laviagent-kit-page)`).

## 5. Thay nội dung demo

Mọi tệp ở `apps/web/src/features/laviagent/data/` đều được kiểm tra bằng Zod lúc build và bằng test `catalog.spec.ts` (`npx turbo run test --filter=@lavieco/web`). Sửa sai định dạng thì build/test báo lỗi, không lọt ra người xem.

- `materials.json`: 5 vật liệu cố định (`plastic_bottle`, `aluminum_can`, `paper_box`, `glass_jar`, `shell`). Thêm vật liệu mới cần sửa `MATERIAL_IDS` trong `schemas.ts` và prompt phân loại. `sample.listed: false` ẩn ảnh mẫu của một vật liệu khỏi các hàng ảnh mẫu (vật liệu vẫn được nhận diện): thủy tinh đang ẩn từ 28/11/2026 vì thủy tinh vỡ là đồ nguy hại.
- `ideas.json`: `id` là slug URL (không đổi sau khi đã chia sẻ), `difficulty` ∈ `easy|medium|advanced`, `kitId` phải có trong `kits.json`. Mỗi vật liệu 2–3 ý tưởng (test kiểm tra).
- `kits.json`: giá là số nguyên VND, hiển thị kèm "Giá tham khảo; giá chốt do đội LAVIECO xác nhận" (BR-10).
- `fallback-answers.json`: chip gợi ý + câu trả lời viết sẵn; được dùng thẻ `[[idea:<id>]]`, `[[kit:<id>]]` (test kiểm tra id có thật).

**Ảnh thật thay ảnh minh hoạ** — giữ đúng tên tệp, JPEG, nền gọn, món đồ ở giữa, không có người/khuôn mặt:

| Tệp | Tỉ lệ | Kích thước khuyến nghị |
|---|---|---|
| `public/images/laviagent/samples/*-photo.jpg` (ảnh chụp thật của chai nhựa, lon nhôm, hộp giấy, vỏ sò, từ 28/11/2026; bản minh hoạ cũ không đuôi `-photo` được giữ cho lịch sử trò chuyện đã lưu, và `glass-jar.jpg` đang ẩn) | 4:5 dọc | 800 × 1000 px, ≤ 200 KB; hiển thị cắt vuông ở màn mở đầu nên đặt món đồ ở giữa |
| `public/images/laviagent/ideas/<id ý tưởng>.jpg` (13 tệp, tên = `id` trong `ideas.json`, riêng `ong-but-chu-heo.jpg`) | 4:3 | 1200 × 900 px, ≤ 250 KB |
| `public/images/laviagent/kits/<id KIT>.jpg` (4 tệp) | 16:10 | 1200 × 750 px, ≤ 250 KB |
| Ảnh từng bước (tuỳ chọn, trường `steps[].image`) | 16:10 | 1200 × 750 px |

Đổi ảnh thì nên đổi tên tệp (cache của `next/image`) và cập nhật đường dẫn trong JSON.

## 6. Lộ trình nâng cấp

1. **Cẩm nang xanh số (nội dung)** — **đã làm** (ADR-0029): trang ảnh có chữ, phiên bản cả cuốn. "Hỏi LaviAgent về trang này" mở `/laviagent?cam-nang=<mã trang>` (điểm bấm có thể thêm `&goi-y=<câu gợi ý>`, chỉ điền sẵn vào ô nhập, không tự gửi); chat gửi `context.handbookPage`, `handbookPagePassage` lấy chữ trang (tối đa 2 500 ký tự) qua `contentClient().getPublishedHandbookPage`. Toàn bộ chữ đã xuất bản có sẵn theo trang ở `GET /internal/v1/published-handbook/text` (`getHandbookText`) cho bước RAG dưới.
2. **RAG trên Cẩm nang** — **đã làm** (ADR-0031, vận hành: `docs/runbooks/handbook-rag.md`). Lập chỉ mục và tìm kiếm ở `content-service`, không tách `laviagent-service`:
   - `handbook_chunks` (`docs/03` §5.1): mỗi trang một đoạn, trang dài cắt 800–1.200 ký tự có chồng lấn; embedding `gemini-embedding-2` 768 chiều (tác vụ ghi trong chữ vì model này không nhận `task_type`), gọi theo batch, bỏ qua đoạn có `textHash` không đổi.
   - Outbox `handbook.index` sau mỗi lần xuất bản/khôi phục; xoá đoạn của trang bị gỡ. Backfill `npm run handbook:rag -w @lavieco/content-service -- reindex`; admin `/handbook/history` có nút "Lập chỉ mục lại" (`handbook:publish`, audit).
   - Atlas Vector Search (cosine, filter `accessLevel`), định nghĩa ở `services/content-service/migrations/search-indexes/`. `POST /internal/v1/published-handbook/passages/search { query, material?, limit }` trả tối đa 5 đoạn có điểm ≥ `HANDBOOK_RAG_MIN_SCORE`, mỗi trang một đoạn, kèm mã trang, số trang, chương.
   - `web` (`HandbookKnowledgeSource`): chờ tối đa 1,5 giây; lỗi hoặc 503 (MongoDB local, chưa có khoá) thì chấm điểm từ khoá trên chữ đã cache (`utils/keyword-passages.ts`, tag `content:handbook`); vẫn lỗi thì chat chạy bình thường và log warn.
   - Eval: `services/content-service/src/test/eval/handbook-rag.eval.json` + `npm run handbook:rag -w @lavieco/content-service -- eval` (recall@5, MRR).
   - Còn mở: thẻ vật liệu cho đoạn văn (hiện tên chất liệu được ghép vào câu hỏi); `accessLevel` member/premium khi LaviAgent có đăng nhập.
3. **Mô hình riêng của LAVIECO** (`TODO(laviagent-own-model)`, `lavieco-model-provider.ts`):
   - Phân loại ảnh: fine-tune trên ảnh đội gán nhãn (5 vật liệu + đồ nguy hại); có thể giữ Gemini làm dự phòng.
   - Chat: mô hình nhỏ đã tinh chỉnh theo giọng LaviAgent, phục vụ qua endpoint tương thích OpenAI (vLLM/llama.cpp/Ollama) trên mạng riêng; `streamText` + `@ai-sdk/openai-compatible` + `toUIMessageStream` như `GeminiProvider`.
   - Đặt `LAVIAGENT_AI_PROVIDER=lavieco`. Không sửa UI hay route.
4. **Lịch sử theo tài khoản & tác động cá nhân** (`TODO(laviagent-server-history)`, đã có thiết kế Stitch) — lịch sử hiện chỉ trên thiết bị (§4.3); đồng bộ theo tài khoản cần member, đồng ý, DB; không thu thông tin học sinh (BR-08).

## 7. Cấu hình Gemini

1. Vào **Google AI Studio** (`https://aistudio.google.com`), đăng nhập tài khoản Google của đội.
2. Chọn **Get API key** → **Create API key** (chọn hoặc tạo một Google Cloud project riêng cho LAVIECO; dev và prod nên là hai project/khoá khác nhau).
3. Dán vào `apps/web/.env.local`: `GEMINI_API_KEY=...` (không commit, không gửi qua chat). Production: `/opt/lavieco/env/web.env`.
4. `GEMINI_MODEL` mặc định `gemini-3.8-flash`. Đo ngày 25/10/2026 với key của đội: `gemini-3.8-flash` và `gemini-3.7-flash` không trả lời trong 45 giây (quá tải phía Google), `gemini-3.5-flash` ~4 giây tới chữ đầu, `gemini-3.5-flash-lite` ~1,3 giây; `gemini-3.8-flash` từ chối `GEMINI_THINKING=minimal` (HTTP 400). Model nào cũng có thể quá tải theo giờ: trước buổi demo hãy thử và đặt `GEMINI_MODEL` cho phù hợp. **Bị giới hạn tần suất (lỗi 429, LaviAgent báo "đang bận") thì đổi `GEMINI_MODEL` sang bản Flash-Lite** rồi khởi động lại `web`.
5. **Tên model Gemini thay đổi theo thời gian.** Model cũ có thể bị ngừng cho người dùng mới (API trả **404**; server ghi log `laviagent model not found` kèm tên model). Xem danh sách model mà key của bạn dùng được:
   ```bash
   curl -s -H "x-goog-api-key: $GEMINI_API_KEY" "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200" | grep '"name"'
   ```
   Chọn một model có `generateContent` trong `supportedGenerationMethods`, bỏ tiền tố `models/`, rồi đặt vào `GEMINI_MODEL`. Lưu ý `.env.local` đã có dòng `GEMINI_MODEL=` thì giá trị đó thắng giá trị mặc định trong code.
6. **Model dự phòng:** đặt `GEMINI_FALLBACK_MODEL` (vd `gemini-3.5-flash-lite`): model chính bị 429/5xx hoặc chậm thì model này trả lời (§2). Để trống là tắt.
7. Không có mạng khi thuyết trình: `LAVIAGENT_DEMO_MODE=offline`.

**Lưu ý dữ liệu:** ở gói miễn phí, Google có thể dùng nội dung gửi lên (ảnh, câu hỏi) để cải thiện sản phẩm của họ. Với người dùng thật (nhất là học sinh), cân nhắc gói trả phí hoặc mô hình riêng trước khi mở rộng; trang đã ghi rõ ảnh không được LAVIECO lưu lại.
