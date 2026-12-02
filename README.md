# GeoVideo Maps

Ứng dụng web tạo video marketing bất động sản (thị trường Việt Nam) nhanh bằng AI: hiệu ứng bản đồ/địa lý (zoom từ quả địa cầu vào vị trí dự án, tuyến kết nối tiện ích, v.v.), ảnh dự án và giọng đọc.

Hợp đồng trung tâm giữa trình soạn thảo, AI và MCP server là một file JSON gọi là **VideoSpec** (xem `packages/scene-spec`).

## Cấu trúc thư mục

```
GEO-VIDEO-MAPS/
├─ apps/
│  ├─ api/                # @geovideo/api: Cloudflare Worker (REST + D1 + R2 + Queues), điều phối giọng đọc + render, adapter Remotion Lambda / render local; wrangler.toml, migrations/, scripts/ (e2e:local, e2e:lambda-emulated)
│  ├─ tts-lambda/         # @geovideo/tts-lambda: Lambda Node 22 tạo giọng đọc + SRT (Piper / FPT.AI), server local, scripts/package.mjs
│  ├─ render-worker/      # @geovideo/render-worker: VideoSpec -> MP4 (CLI + API + chế độ `serve` HTTP cho Worker, Node)
│  ├─ mcp-server/         # @geovideo/mcp-server: MCP server (stdio) để Claude viết/xem trước/render video; src/ (tools, hàng đợi, an toàn đường dẫn), scripts/smoke.mjs
│  ├─ web/                # @geovideo/web: trình soạn thảo web (Vite + React 19 + Remotion Player + MapLibre), tĩnh, deploy bằng Workers static assets
│  └─ studio/             # @geovideo/studio: dự án Remotion (Studio xem trước + render still)
│     ├─ public/sample/   # tài nguyên mẫu (SVG tự vẽ + nhạc nền .m4a), phục vụ qua staticFile
│     ├─ scripts/         # copy-maplibre-worker.mjs, make-sample-music.mjs (sinh nhạc nền mẫu)
│     ├─ src/             # index.ts (registerRoot), Root.tsx (RealEstateVideo, GlobeZoomOnly, LocationOnly, ConnectivityOnly)
│     └─ remotion.config.ts
├─ packages/
│  ├─ cloud-contract/     # @geovideo/cloud-contract: hợp đồng HTTP (zod) giữa Worker, TTS Lambda và dịch vụ render local
│  ├─ geo/                # @geovideo/geo: toán địa lý thuần TS (Mercator, haversine, flyTo, sampleCamera, tiện ích đường line)
│  │  ├─ src/             # mercator, distance, line (cắt/đơn giản hoá/cung cong), easing, flyto, camera-path
│  │  └─ test/            # vitest
│  ├─ templates/          # @geovideo/templates: component React/Remotion (VideoComposition, scene)
│  │  ├─ src/             # metadata, transitions, globe-camera, location-camera, connectivity-camera, camera-fit (khớp khung dùng chung), connectivity-layout, map/ (useFrameMap, MapPin, MapAttribution, CategoryIcon), scenes/ (cả 8 scene đều là bản thật), assets, audio, icons/, qr, các module thời gian/bố cục thuần
│  │  └─ test/            # vitest (logic thuần, không chạy MapLibre)
│  ├─ geo-services/       # @geovideo/geo-services: client mạng (Nominatim geocoding + OSRM định tuyến, fetch tiêm được, test bằng fake fetch)
│  ├─ voiceover/          # @geovideo/voiceover: chuẩn hoá chữ TTS, TtsProvider (Piper), loudnorm, addVoiceover, phụ đề/SRT
│  ├─ ai-script/          # @geovideo/ai-script: brief -> VideoSpec bằng Claude (draft, build, generate, CLI, examples/)
│  └─ scene-spec/         # @geovideo/scene-spec: schema zod, kiểu TS, tiện ích cho VideoSpec
│     ├─ src/             # schema, parseVideoSpec, getSceneTimeline, resolveDimensions...
│     │  └─ examples/     # can-ho-mau.json: VideoSpec mẫu (export thành exampleSpec)
│     └─ test/            # vitest
├─ tools/piper/           # setup-piper.mjs (tải/kiểm tra/giải nén Piper + giọng vi_VN-vais1000); file nhị phân/giọng không commit
├─ turbo.json             # pipeline Turborepo
├─ tsconfig.base.json     # cấu hình TypeScript dùng chung
└─ eslint.config.js       # ESLint flat config (typescript-eslint)
```

## Chạy lệnh

Yêu cầu Node.js >= 22. Dùng npm workspaces (không cần pnpm).

```bash
npm install          # cài dependency cho toàn bộ workspace
npm run build        # build tất cả package (tsc -> dist)
npm run typecheck    # kiểm tra kiểu
npm run lint         # ESLint
npm test             # vitest
npm run format       # prettier --write
```

Các lệnh trên chạy qua Turborepo (`turbo run ...`).

## Remotion Studio (xem trước) và render still

Studio dùng các package đã build (`dist`), nên chạy `npm run build` trước (và sau mỗi lần sửa `packages/*`).

```bash
npm run build
npm run dev -w @geovideo/studio     # mở Remotion Studio (http://localhost:3000)

# render một ảnh tĩnh (cần Internet để tải tile bản đồ + font Google; lần đầu Remotion tải Chrome Headless Shell)
cd apps/studio
npx remotion still src/index.ts GlobeZoomOnly out/globe-f239.png --frame=239
npx remotion still src/index.ts LocationOnly out/location-f269.png --frame=269
npx remotion still src/index.ts ConnectivityOnly out/connectivity-f359.png --frame=359
npx remotion still src/index.ts RealEstateVideo out/full-f650.png --frame=650
# hoặc: npm run still -w @geovideo/studio -- GlobeZoomOnly out/x.png --frame=0
```

- Composition: `RealEstateVideo` (toàn bộ video từ `exampleSpec`, 53 giây), `GlobeZoomOnly` (chỉ scene địa cầu, 8 giây), `LocationOnly` (chỉ scene `location_highlight` của ví dụ, 9 giây) và `ConnectivityOnly` (chỉ scene `connectivity` của ví dụ, 12 giây).
- WebGL trong Chrome headless trên Windows: `remotion.config.ts` đặt `Config.setChromiumOpenGlRenderer('angle')` (đã kiểm chứng chạy tốt).
- Bản đồ nền mặc định: OpenFreeMap (`https://tiles.openfreemap.org/styles/liberty`, không cần API key), cấu hình ở `packages/templates/src/map-config.ts`. Dòng ghi nguồn "© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors" được vẽ thành overlay và bắt buộc phải giữ.
- Cả 8 loại scene đều là bản thật (không còn placeholder): `globe_zoom_in`, `location_highlight`, `connectivity` (bản đồ, cần Internet cho tile) và `amenities_grid`, `photo_kenburns`, `floorplan_reveal`, `progress_timeline`, `price_cta` (đồ hoạ + ảnh, không cần mạng). Xem các mục "Scene ảnh và đồ hoạ" và "Tài nguyên mẫu, nhạc nền" bên dưới.
- Scene `location_highlight` ("dự án nằm ở đâu"): bản đồ Mercator nghiêng ~48° xoay chậm quanh dự án; đầu cảnh (~27%) ghim + nhãn rơi xuống, ranh giới `boundary` (nếu có) hiện dần; sau đó mỗi vòng bán kính trong `showRadiusKm` (đã sắp xếp tăng dần) mở rộng từ 0 tới bán kính với ease-out, camera zoom ra mượt để vòng đang lớn luôn nằm trọn khung hình (không bao giờ zoom gần hơn `zoom` của scene), nhãn "1 km", "1,5 km" hiện khi vòng hoàn tất; ~15% cuối giữ khung. Toàn bộ logic camera/thời gian là hàm thuần ở `packages/templates/src/location-camera.ts` (có test), phần MapLibre dùng chung với scene địa cầu qua hook `useFrameMap`. Kích thước ghim/nhãn tỉ lệ theo `min(rộng, cao)/1080` nên 9:16 vẫn đúng.
- Scene `connectivity` ("kết nối tiện ích"): bản đồ Mercator nghiêng ~42° (giảm dần về ~36°), xoay chậm; ~12% đầu ghim dự án rơi xuống, sau đó các tiện ích được vẽ lần lượt, **gần nhất trước** (sắp theo `travelMinutes` tăng dần; thiếu thì ước lượng từ khoảng cách và `mode`), các đoạn chồng lên nhau: tuyến đường vẽ dần từ dự án tới đích (easeInOut, viền trắng + màu `brand.secondaryColor`, đi bộ là nét chấm) với chấm đầu di chuyển; tới nơi thì huy hiệu tròn có icon theo `category` (trường, bệnh viện, TTTM, sân bay, metro, cao tốc, công viên, khác — SVG tự vẽ) bật ra và chip thông tin hiện lên: tên + "5 phút · đi bộ" / "20 phút · ô tô" / "… · metro" (thiếu `travelMinutes` thì hiện khoảng cách "6,2 km"); ~15% cuối giữ khung. Camera bắt đầu ôm dự án + tiện ích đầu tiên rồi zoom ra và dịch tâm mượt để mọi thứ đã hiện (kể cả đầu tuyến đang vẽ) luôn nằm trong khung (khớp khung chính xác theo góc nghiêng/xoay, trung bình trước ~2 giây để không bị giật). Chip tự chọn bên (trái/phải/trên/dưới) để không đè nhau, không đè huy hiệu/ghim và không ra ngoài khung (`connectivity-layout.ts`, hàm thuần có test). Logic thuần ở `connectivity-camera.ts` + `camera-fit.ts` (dùng chung với camera của scene vị trí). Nếu đích **không có `route`** thì vẽ cung cong (fallback).
- Đường đi (`destinations[].route`): mảng toạ độ `[lng, lat]` (tối thiểu 2 điểm) từ dự án tới đích. Không kiểm tra ràng buộc "bắt đầu gần origin / kết thúc gần location" vì engine định tuyến gắn điểm vào đường gần nhất nên lệch 10-300 m là bình thường; renderer vẽ đúng như được cho.

## Scene ảnh và đồ hoạ

Cả năm scene dưới đây vẽ bằng React/CSS/SVG thuần (không cần Internet), tất định theo khung hình, đúng ở 16:9, 9:16 và 1:1 (kích thước nhân với `unit = min(rộng, cao)/1080`, số cột/bố cục đổi theo tỉ lệ). Logic thời gian/bố cục là hàm thuần có test trong `packages/templates/src/*.ts`.

- `amenities_grid` ("tiện ích"): nền gradient màu thương hiệu, tiêu đề + lưới thẻ trắng (viền trên màu `secondaryColor`), mỗi thẻ có icon nét vẽ dần và tên tiếng Việt, xuất hiện lần lượt bằng spring (`amenities-layout.ts`). Số cột: ngang 3 (5-6 mục) hoặc 4 (4, 7-8 mục), dọc 2 (3 khi > 9 mục), vuông 2-3. Bộ icon ở `src/icons/` (hồ bơi, phòng gym, công viên/cây, trường học, siêu thị/TTTM, an ninh, bãi xe, sân chơi, BBQ, spa, sân vườn, wifi, thang máy, cà phê, bệnh viện + sao/dấu tích). `items[].icon` nhận tên chuẩn hoặc từ đồng nghĩa (`gym`, `park`, `mall`, `security`, "Thang máy", "Bãi đỗ xe"...; bỏ dấu, không phân biệt hoa thường); không nhận ra hoặc thiếu thì dùng ngôi sao chung. Nếu thiếu `icon`, thử đoán từ `name`.
- `photo_kenburns` ("hình ảnh"): các ảnh chuyển mờ (0,9 giây) nối tiếp nhau, mỗi ảnh zoom 1,08 ↔ 1,2 và pan nhẹ (hướng luân phiên theo thứ tự ảnh, không bao giờ lộ mép), phủ kín khung (`object-fit: cover`) với mọi tỉ lệ ảnh; thanh chú thích ở dưới (`captions[i]`) trượt vào sau khi ảnh đã hiện rõ và mờ đi trước ảnh kế; chấm tiến trình nhỏ ở góc. Lưu ý: ảnh ngang đưa vào video 9:16 sẽ bị cắt lấy phần giữa, nên với video dọc hãy dùng ảnh dọc.
- `floorplan_reveal` ("mặt bằng"): ảnh mặt bằng (vừa khung, `object-fit: contain`, không cắt) trên thẻ giấy, nền giấy/lưới blueprint sáng; lộ ra bằng wipe trái sang phải kèm vạch quét màu amber và scale 0,94 → 1; tiêu đề trượt vào, huy hiệu diện tích (`areaText`, ví dụ "68 m²") bật ra bằng spring khi wipe gần xong.
- `progress_timeline` ("tiến độ"): ngang ở 16:9/1:1, dọc ở 9:16. Đường vẽ dần: màu amber đặc tới mốc hoàn thành cuối cùng, nét đứt trắng phần còn lại; mỗi nút bật ra đúng lúc đường chạm tới. Hoàn thành = nút amber đặc có dấu tích + thẻ "Hoàn thành"; chưa xong = nút viền trắng + thẻ "Dự kiến" (mốc kế tiếp có vòng xung nhịp). Ngày hiển thị dạng **`T3/2025`** (tháng không có số 0 đầu + năm; ngày bị bỏ vì mốc xây dựng tính theo tháng; `formatMilestoneDate`). Các mốc được sắp theo ngày.
- `price_cta` ("liên hệ"): logo, tiêu đề, giá lớn (`priceText`, thiếu thì lấy `project.priceText`), hotline với icon điện thoại và vòng xung nhịp (`hotline`, thiếu thì lấy `project.hotline`), mã QR của `qrUrl` (vẽ thành một `<path>` SVG bằng thư viện MIT `qrcode-generator`, có vùng yên tĩnh 2 module, mức sửa lỗi M) và địa chỉ `project.address`. Các khối vào lần lượt, sau đó thẻ giá và hotline nhấp nháy tuần hoàn (sóng cosin theo khung hình).
- Logo thương hiệu (`brand.logoAssetId`) hiện ở góc trên phải (trong chip trắng bo góc) trên mọi scene trừ scene CTA: mờ dần vào sau phần địa cầu và mờ dần ra khi scene `price_cta` vào (`watermark.ts`). Không có logo hoặc id không tồn tại thì không vẽ gì.

## Tài nguyên mẫu, nhạc nền, âm thanh

`assets[].url` có thể là: URL `http(s)://` hoặc `data:` (dùng nguyên), hoặc **đường dẫn tương đối** so với thư mục `public/` của host (Studio/worker: `apps/studio/public`), được chuyển qua Remotion `staticFile` (`resolveAssetUrl` trong `packages/templates/src/assets.ts`). Ví dụ `"url": "sample/phong-khach.svg"` -> `apps/studio/public/sample/phong-khach.svg`.

- Id tài nguyên không tồn tại: scene vẫn render, hiện khung "Thiếu tài nguyên + id" (ảnh/mặt bằng), không vẽ logo, không có âm thanh. URL **có** trong spec mà tải lỗi (sai đường dẫn, 404, mạng) thì **làm hỏng render và báo lỗi rõ ràng** (hành vi mặc định của `<Img>` trong Remotion: thử lại rồi báo lỗi kèm URL), không im lặng bỏ qua.
- Tài nguyên mẫu trong `apps/studio/public/sample/` (do ta tự vẽ, không lấy từ Internet, dùng thoải mái): `phong-khach.svg` (phòng khách hiện đại có cửa sổ lớn), `ho-boi.svg` (hồ bơi tầng thượng nhìn ra sông và đường chân trời thành phố), `mat-bang-2pn.svg` (mặt bằng căn hộ 2 phòng ngủ: tường, cửa, cửa sổ, nội thất, ghi chú Phòng khách/Bếp/PN1/PN2/WC/Ban công và kích thước), `logo.svg` (logo hư cấu "Sakura Riverside", navy + amber, hoa anh đào), `nhac-nen.m4a`. Mỗi SVG < 15 KB.
- Thay bằng tài nguyên thật: chép ảnh/logo/nhạc vào `apps/studio/public/<thư mục>/` rồi sửa `assets[].url` trong spec (ví dụ `"url": "du-an/phong-khach.jpg"`), hoặc dùng URL `https://` công khai. Định dạng ảnh bất kỳ trình duyệt hiển thị được (JPG/PNG/WebP/SVG); âm thanh mp3/m4a/wav.
- Nhạc nền mẫu `nhac-nen.m4a` (60 giây, AAC 128 kbps stereo, ~0,95 MB, khoảng -18 LUFS) là tổng hợp 100 % bằng ffmpeg (pad hợp âm Cmaj7 - Am7 - Fmaj7 - G6 hai vòng + chuông thưa, lọc thông thấp, echo, fade) nên không dính bản quyền. Tạo lại đúng y hệt (cần ffmpeg trên PATH): `node apps/studio/scripts/make-sample-music.mjs [đường dẫn file ra]`.
- Âm thanh trong `VideoComposition` (`audio.ts`): `audio.musicAssetId` phát bằng `Html5Audio` của Remotion (`Audio` là bí danh cũ của nó ở 4.0.548), lặp để phủ cả video (`loop`), âm lượng = `musicVolume` nhân đường cong fade (vào 1 giây, ra 2 giây theo khung hình); nếu có `audio.voiceoverAssetId` thì giọng đọc phát đủ âm lượng từ khung 0 và nhạc nền hạ còn 40 % (`musicVolume` x 0,4). Id không tồn tại thì bỏ track đó, không lỗi. Ví dụ dùng `musicVolume: 0.6` (nhạc mẫu đã chuẩn hoá khoảng -18 LUFS nên nếu để 0,25 sẽ quá nhỏ); ví dụ hiện chưa có giọng đọc (schema vẫn hỗ trợ, sẽ làm ở bước sau).

## Quy tắc timeline (VideoSpec)

Các scene phát nối tiếp nhau. `transition` của một scene chồng lên phần cuối của scene **liền trước** đúng `transition.durationSec` giây: `start[i] = end[i-1] - transition.durationSec`. Transition của scene đầu tiên bị bỏ qua; `type: "none"` là cắt thẳng (không chồng). Tổng thời lượng = tổng `durationSec` trừ tổng phần chồng.

## Web editor

`apps/web` (`@geovideo/web`) là web app tĩnh (Vite + React 19 + TypeScript) dành cho nhân viên không rành kỹ thuật. Giao diện tiếng Việt, gọi thẳng REST API của `apps/api` từ trình duyệt.

**Các màn hình**

| Màn hình        | Việc làm                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Kết nối         | Nhập địa chỉ API (mặc định `VITE_API_BASE`) + khoá API; kiểm tra `/health` và một lệnh có khoá; khoá nằm trong `sessionStorage`, tuỳ chọn "Nhớ trên máy này" dùng `localStorage`; "Đăng xuất" xoá khoá ở cả hai nơi và các bản nháp. Khi API thiếu bí mật, hiện rõ thông báo `misconfigured`.                                                                                                                                                    |
| Dự án           | Danh sách (tên, cập nhật, trạng thái render gần nhất), tạo mới từ video mẫu (tên, địa chỉ, giá, hotline, vị trí) hoặc nhập VideoSpec JSON (dán hoặc chọn file; lỗi hiện theo từng đường dẫn).                                                                                                                                                                                                                                                    |
| Trình chỉnh sửa | Trái: danh sách cảnh dạng "tuyến đường" (kéo thả, thêm, nhân đôi, xoá). Giữa: xem trước `VideoComposition` trực tiếp bằng `@remotion/player` + dòng thời gian bấm để nhảy tới cảnh. Phải: tab Cảnh (form theo từng loại cảnh, gợi ý từ/giây của lời đọc), Dự án (thương hiệu, tỉ lệ khung hình, nhạc, giọng, phụ đề, vị trí), Tài nguyên (tải ảnh/nhạc có thanh tiến độ), Render (chất lượng, giọng, tiến độ, huỷ, xem và tải MP4/SRT, lịch sử). |

Còn có: hoàn tác/làm lại (Ctrl+Z / Ctrl+Y), lưu rõ ràng (Ctrl+S, `PUT /projects/:id`), cảnh báo khi rời trang chưa lưu, bản nháp tự lưu trong `localStorage` theo từng dự án, kiểm tra hợp lệ trực tiếp bằng `parseVideoSpec` (chặn lưu/render khi sai; xem trước dùng bản hợp lệ gần nhất), chọn vị trí bằng bản đồ MapLibre (OpenFreeMap) và tìm địa chỉ qua API, nút "Lấy đường đi".

### Chạy trên máy (3 cửa sổ terminal)

```powershell
# 0) một lần: npm install; npm run build; npm run setup:piper
# 1) dịch vụ render + giọng đọc local (2 terminal, hoặc bỏ qua nếu chỉ muốn sửa và xem trước)
$env:RENDER_SERVICE_SECRET = "dev-local-render-secret-0123456789"; npm run serve -w @geovideo/render-worker   # 127.0.0.1:8791
$env:TTS_SECRET = "dev-tts-secret-0123456789abcdef";               npm run serve -w @geovideo/tts-lambda      # 127.0.0.1:8792

# 2) API (apps/api): tạo .dev.vars từ mẫu, áp migration D1 cục bộ, chạy wrangler dev
cd apps/api; copy .dev.vars.example .dev.vars; npx wrangler d1 migrations apply geovideo --local
npx wrangler dev --var TTS_STORE:inline --var TTS_URL:http://127.0.0.1:8792/ --var LOCAL_RENDER_URL:http://127.0.0.1:8791 --var RENDER_BACKEND:local --var PUBLIC_BASE_URL:http://127.0.0.1:8787 --var CORS_ALLOWED_ORIGINS:http://localhost:5173,http://127.0.0.1:5173

# 3) web editor (từ thư mục gốc)
npm run dev -w @geovideo/web     # http://localhost:5173, API mặc định http://127.0.0.1:8787
```

Mở `http://localhost:5173`, nhập khoá API (`API_KEY` trong `.dev.vars`, mẫu là `dev-api-key-0123456789abcdef0123`). `predev`/`prebuild` copy `maplibre-gl-worker.mjs` và `sample/` (từ `apps/studio/public`) vào `apps/web/public/` (đã `.gitignore`).

### Biến môi trường (build time)

| Tên             | Ý nghĩa                                                                                                                                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_BASE` | Địa chỉ API mặc định điền sẵn ở màn hình Kết nối. Dev mặc định `http://127.0.0.1:8787`. Chỉ biến `VITE_*` vào trình duyệt: **không bao giờ** đặt khoá API ở đây. Mẫu: `apps/web/env.example` (chép thành `.env.local`). |

### Build và deploy (Cloudflare Workers static assets)

`npm run build -w @geovideo/web` tạo `apps/web/dist`. `apps/web/wrangler.toml` (tên `geo-video-maps-web`) phục vụ thư mục đó với `not_found_handling = "single-page-application"`. **Chưa deploy**. Khi deploy bằng Workers Builds:

- Root directory: `/`
- Build command: `npx turbo run build --filter=@geovideo/web...`
- Deploy command: `npm run deploy -w @geovideo/web`
- Biến build: `VITE_API_BASE` = địa chỉ Worker API thật.

Kích thước build (gzip): trang chính khoảng 120 KB; Remotion Player (khoảng 156 KB) và MapLibre (khoảng 299 KB) tải riêng khi mở dự án / mở bản đồ.

### CORS của API

Trình duyệt gọi thẳng API nên **`CORS_ALLOWED_ORIGINS` của API phải có origin của web app**: `https://geo-video-maps-web.<tài-khoản>.workers.dev` (hoặc tên miền riêng) và `http://localhost:5173` khi chạy dev. `apps/api/wrangler.toml` đã ghi sẵn hai giá trị này; sửa nếu tên miền khác rồi deploy lại API. Đúng từng origin (scheme + host + port), `*` bị bỏ qua. Nếu thiếu, màn hình Kết nối báo "Không kết nối được tới API" kèm hướng dẫn thêm origin.

### API bổ sung ở bước 8

| Đường dẫn                                       | Việc làm                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /`                                         | Công khai: JSON thông tin dịch vụ (tên, phiên bản, liên kết `/health` và tài liệu).                                                                                                                                                                                                                                                                                                              |
| `GET /geo/search?q=&near=lng,lat&radiusKm=`     | Tìm địa chỉ qua Nominatim (dùng chung `Geocoder` của `geo-services`): User-Agent `geovideo-maps/0.1 (+https://github.com/phamthanhloc92vn/GEO-VIDEO-MAPS)`, tối đa 1 yêu cầu/giây mỗi isolate (đặt chỗ theo khe thời gian), lưu đệm bằng Cache API (và LRU trong isolate vì Cache API không hoạt động trên `*.workers.dev`). Chỉ chữ người dùng gõ đi ra ngoài, không chuyển tiếp header hay IP. |
| `POST /geo/routes` `{ spec, force?, sceneId? }` | Điền `route` và `travelMinutes` (còn thiếu) cho cảnh kết nối qua OSRM, trả `{ spec, resolved, skipped, warnings, details }`. Tối đa 10 đường mỗi lần, 1 yêu cầu OSRM/giây. Đã chạy được trong workerd.                                                                                                                                                                                           |
| `GET /projects`                                 | Mỗi dự án có thêm `lastRender` (id, state, progress, updatedAt).                                                                                                                                                                                                                                                                                                                                 |

### Bảo mật

Khoá API nằm trong trình duyệt nên **chỉ phù hợp dùng nội bộ cho nhân viên tin cậy**: ai có khoá là dùng được toàn bộ API. Bước tiếp theo nên làm là đăng nhập thật nhiều người dùng, khuyến nghị **Cloudflare Access** đặt trước cả web app lẫn API (API khi đó kiểm tra JWT của Access thay cho khoá chung).

### Giấy phép Remotion

Nhúng `@remotion/player` vào sản phẩm thuộc phạm vi giấy phép công ty của Remotion: **công ty có từ 4 người trở lên cần Company License** (xem mục "Giấy phép Remotion" ở trên). Player in một dòng nhắc trong console cho tới khi bạn đặt `acknowledgeRemotionLicense`; code không tự đặt cờ này.

### Kiểm thử

`npm test -w @geovideo/web` (vitest + Testing Library + jsdom, không dùng mạng): reducer chỉnh sửa spec (sắp xếp/thêm/xoá giữ spec hợp lệ), form -> spec theo từng loại cảnh, gợi ý từ/giây, API client (header, ánh xạ lỗi, polling lùi cấp số nhân bằng fake timer), lưu khoá (session/local, đăng xuất), kiểm tra khi nhập JSON, panel render.

## Lộ trình giai đoạn 1

- [x] **Bước 1 - `scene-spec`**: schema VideoSpec (zod v4), validate, timeline, JSON Schema, ví dụ.
- [x] **Bước 2 - `geo`**: Web Mercator, khoảng cách/vòng bán kính, easing, flyTo (van Wijk & Nuij) và nội suy đường đi camera.
- [x] **Bước 3 - Template globe-zoom**: `@geovideo/templates` + `apps/studio` (Remotion 4, MapLibre GL JS 6, globe projection, nền OpenFreeMap). Xem trước bằng Remotion Studio.
- [x] **Bước 4 - Render worker local**: `apps/render-worker` xuất MP4 từ VideoSpec bằng `@remotion/bundler` + `@remotion/renderer` (headless Chrome + ffmpeg). Xem mục "Render MP4" bên dưới.

## Lộ trình giai đoạn 2

- [x] **Giai đoạn 2, bước 1 - Scene `location_highlight`**: ghim + ranh giới + các vòng bán kính 1/3/5 km, camera nghiêng xoay và zoom ra theo vòng; composition `LocationOnly`; ví dụ nâng scene này từ 6 lên 9 giây (tổng video 48 -> 51 giây).
- [x] **Giai đoạn 2, bước 2 - Scene `connectivity`**: tuyến đường vẽ dần từ dự án tới từng tiện ích (nhà ga metro, bệnh viện, TTTM, sân bay) kèm thời gian di chuyển; thêm `destinations[].route` (tuỳ chọn) vào schema, tiện ích đường line ở `@geovideo/geo`, lấy đường thật từ OSRM lúc build (`resolveRoutes`); composition `ConnectivityOnly`; ví dụ nâng scene này từ 10 lên 12 giây (tổng video 51 -> 53 giây).
- [x] **Giai đoạn 2, bước 3 - Hoàn thiện mọi scene, tài nguyên và nhạc nền**: 5 scene còn lại thành bản thật (`amenities_grid`, `photo_kenburns`, `floorplan_reveal`, `progress_timeline`, `price_cta`), bộ icon tiện ích, QR code, logo watermark, phân giải tài nguyên (`resolveAssetUrl` qua `staticFile`), tài nguyên mẫu SVG + nhạc nền ffmpeg, nhạc nền lặp/fade/ducking trong `VideoComposition`; đã xoá placeholder. Video mẫu vẫn 53 giây, có âm thanh AAC; e2e kiểm tra có audio và xuất khung giữa mỗi scene.
- [x] **Giai đoạn 2, bước 4 - AI viết kịch bản**: từ brief ngắn của sales, Claude (`claude-opus-5-5`) soạn bản nháp kịch bản; toạ độ dự án/tiện ích tra bằng Nominatim (OpenStreetMap), đường đi và thời gian di chuyển thật từ OSRM, rồi dựng + kiểm tra thành VideoSpec hợp lệ. Package mới `@geovideo/geo-services` (routes chuyển từ render-worker sang, thêm geocode + duration) và `@geovideo/ai-script`. Xem mục "AI viết kịch bản" bên dưới.
- [x] **Giai đoạn 2, bước 5 - Giọng đọc tiếng Việt (Piper TTS) + phụ đề**: `@geovideo/voiceover` chuẩn hoá chữ cho TTS (số, ngày, điện thoại, m², %, từ viết tắt, từ điển phát âm), tạo giọng đọc từng scene bằng Piper (cache theo hash), kéo dài scene cho vừa lời đọc, tạo phụ đề (SRT + chữ cứng trên video), hạ nhạc nền chỉ khi có người nói, ghi công giọng (CC BY 4.0) ở scene cuối. Xem mục "Giọng đọc và phụ đề".
- [x] **Giai đoạn 2, bước 6 - MCP server**: `apps/mcp-server` cho Claude Desktop / Claude Code (`.mcp.json`): Claude tự viết brief + kịch bản, server kiểm tra spec, tra toạ độ, lấy đường đi, xem trước khung hình (trả ảnh), render nền (hàng đợi) kèm giọng đọc và phụ đề. Xem mục "MCP server — để Claude dựng video".
- [x] **Giai đoạn 2, bước 7, phần A - Backend đám mây (build + test trên máy này)**: Cloudflare Worker `apps/api` (REST, D1, R2, Queues, ký URL, máy trạng thái hàng đợi), adapter Remotion Lambda (`gl: swangle`, ghi thẳng R2) và adapter `local`, TTS Lambda `apps/tts-lambda`, chế độ `serve` của `render-worker`. Chạy trọn luồng bằng `wrangler dev` + Piper + Remotion (`npm run e2e:local -w @geovideo/api`). Xem mục "Triển khai Cloudflare + Remotion Lambda".
- [ ] **Giai đoạn 2, bước 7, phần B - Triển khai thật**: tạo tài nguyên Cloudflare/AWS, deploy Worker, Remotion Lambda và TTS Lambda (checklist trong mục trên; cần tài khoản của bạn).
- [x] **Giai đoạn 2, bước 8 - Web editor**: `apps/web` cho nhân viên bất động sản (giao diện tiếng Việt): kết nối API, danh sách dự án, tạo từ mẫu hoặc nhập VideoSpec JSON, trình chỉnh sửa (danh sách cảnh kéo thả, xem trước Remotion Player, form theo từng loại cảnh, chọn vị trí trên bản đồ, tìm địa chỉ, lấy đường đi, tải ảnh), render và tải MP4/SRT. API thêm `GET /`, `GET /geo/search`, `POST /geo/routes`. Xem mục "Web editor".

## Giọng đọc và phụ đề (Piper TTS)

Giọng đọc dùng **Piper** (rhasspy/piper 2023.11.14-2, MIT, chạy offline) với giọng tiếng Việt `vi_VN-vais1000-medium` (bộ dữ liệu VAIS-1000, **CC BY 4.0: dùng thương mại được nhưng phải ghi công**). Provider được thiết kế qua interface `TtsProvider` (`packages/voiceover/src/provider.ts`) và schema đã có sẵn `audio.voice.provider: "piper" | "fptai"`; **FPT.AI** (giọng chuyên nghiệp hơn, trả phí/có hạn mức theo gói của bạn) đã có sẵn làm provider thứ hai: xem mục "Giọng FPT.AI (tuỳ chọn)" ngay dưới mục này. **Piper vẫn là mặc định** (miễn phí, chạy hoàn toàn trên máy).

```bash
npm run setup:piper                      # lần đầu: kiểm tra (kích thước + sha256) / giải nén / tạo cấu hình tương thích
npm run build
npm run render -w @geovideo/render-worker -- --spec example --out out/real-estate-voice.mp4 --voiceover
```

- `setup:piper` (`tools/piper/setup-piper.mjs`) idempotent: file đã có và đúng sha256 thì **không tải lại**; thiếu thì tải từ GitHub release / Hugging Face (đã ghim URL, `--no-download` để cấm mạng). File cấu hình `*.onnx.json` của Hugging Face là bản piper 1.5 có 5 khoá nhiều ký tự (`aɪ aʊ ɔɪ eɪ oʊ`) mà bản 2023.11.14-2 từ chối, nên script sinh lại `vi_VN-vais1000-medium.compat.onnx.json` (bỏ 5 khoá đó; đã nằm trong `.gitignore`). Đã chạy thật chỉ trên Windows x64; tên asset Linux/macOS (`piper_linux_x86_64.tar.gz`, `piper_macos_aarch64.tar.gz`...) có trong code nhưng **chưa kiểm thử** và không ghim sha256.
- Đường dẫn Piper lấy từ tuỳ chọn > biến môi trường `PIPER_PATH`, `PIPER_MODEL`, `PIPER_CONFIG` > `tools/piper/...`. Thiếu file: lỗi "chạy `npm run setup:piper`".
- Quy trình mỗi scene có `narration`: `normalizeForTts` (đọc số "68" thành "sáu mươi tám", "2,8 tỷ" thành "hai phẩy tám tỷ", "30/09/2027", "T3/2025", "0900 123 456" đọc từng số, "m²", "km", "%", "24/7", "TP.", "Q.1", "&", bỏ emoji...) -> từ điển phát âm (`audio.pronunciations`, không phân biệt hoa thường, nguyên từ; ví dụ `"Sakura Riverside": "Sa cu ra Ri vơ sai"`) -> Piper (UTF-8 qua stdin, không qua shell) -> ffmpeg cắt khoảng lặng hai đầu + chuẩn hoá độ lớn 2 lượt (loudnorm) -> `.m4a` -> đo thời lượng.
- **Khớp thời lượng**: giọng bắt đầu sau scene 0,3 s, phải kết thúc trước hết scene 0,4 s và trước phần chuyển cảnh của scene kế tiếp chồng lên: `đủ chỗ = durationSec - 0,3 - 0,4 - transition(scene kế)`. Nếu lời đọc dài hơn thì `durationSec` của scene được kéo dài (làm tròn lên 0,1 s) và in ra; scene không bao giờ bị rút ngắn. `addVoiceover` trả về spec **mới** (không sửa spec cũ), danh sách thay đổi và các cue phụ đề. Schema thêm (tương thích ngược): `scene.narrationAudio { assetId, offsetSec, durationSec }`, `audio.voice { provider, voice, lengthScale (0,5-2, Piper), speed (-3..3, FPT.AI) }`, `audio.subtitles` (mặc định bật khi có giọng), `audio.pronunciations`, `audio.credits[]` (dòng ghi công hiện ở scene cuối; nằm trong `audio` vì gắn với nguồn âm thanh, và để provider khác như FPT.AI không phải ghi CC BY). `audio.voiceoverAssetId` (một file giọng đọc toàn video) vẫn chạy như cũ.
- **Cache**: clip nằm ở `apps/studio/public/generated/vo-<hash>.m4a` (+ `.json` thời lượng); hash của `provider.cacheKey` (engine, phiên bản chuỗi xử lý, giọng, `lengthScale`, chữ đã chuẩn hoá). Render lại không gọi Piper nữa.
- **Phục vụ file lúc render** (điểm dễ sai): `bundle.ts` giữ một bundle mỗi process và Remotion chỉ sao chép `public/` lúc bundle. Giải pháp: clip được ghi vào `apps/studio/public/generated/` (gitignore) **trước** khi bundle (Studio và bundle mới thấy ngay), và sau khi có bundle, `copyClipsIntoBundle` chép các clip của lần render hiện tại vào `<bundle>/public/generated/` nên bundle cũ trong cùng process cũng phát được. Không dùng data URI (làm phình `inputProps` gửi tới mọi tab Chrome) và không cần server tĩnh riêng.
- **Âm thanh trong video**: mỗi scene phát `narrationAudio` tại `bắt đầu scene + offset` (từ `getSceneTimeline`, đã tính chồng chuyển cảnh); nhạc nền hạ còn 40 % chỉ **trong lúc có tiếng nói**, dốc 0,25 s (đã hạ xong trước từ đầu tiên, trả lại sau từ cuối), hàm thuần `getDuckEnvelope(frame, speechWindows, fps)`. Mỗi clip chuẩn hoá -15 LUFS (không phải -16, vì giữa các câu chỉ có nhạc nhỏ hơn; đo trên ví dụ: clip -16 cho cả video -17,2 LUFS, -15 cho -16,3 LUFS, true peak -3,5 dBTP).
- **Phụ đề**: chữ cứng dưới giữa khung, tối đa 2 dòng (mỗi dòng <= 42 ký tự), Be Vietnam Pro 600 trắng trên nền tối trong suốt bo góc, nhân theo `unit`. Cắt cue theo dấu câu / ranh giới từ, **thời gian chia theo tỉ lệ số ký tự trong thời lượng clip (không căn chỉnh từng từ - forced alignment)**, nên lệch vài phần mười giây so với tiếng thật là bình thường. Vị trí: trên attribution bản đồ (góc dưới phải) và không trùm lên nó; trên scene ảnh thì nâng lên trên thanh chú thích; `amenities_grid` và `floorplan_reveal` chừa thêm lề dưới (`getSubtitleInset`) để không bị che; **scene `price_cta` không hiện phụ đề** (nội dung giá/hotline/QR/địa chỉ chiếm gần hết khung, phụ đề chỉ cách địa chỉ ~18 px) nhưng cue vẫn nằm trong file SRT. 9:16: lề 40 px hai bên, cách đáy 230 px.
- **Ghi công**: khi dùng Piper, spec ra có `audio.credits = ["Giọng đọc: Piper TTS – VAIS-1000 (CC BY 4.0)"]`, dòng này hiện nhỏ ở giữa đáy scene cuối (`price_cta`) và là cue cuối của file `.srt`. Dòng ghi nguồn bản đồ giữ nguyên.
- CLI: `--voiceover` (render-worker; thêm `--voice-provider piper|fptai`, `--voice <id>`, `--voice-speed <n>` để đổi giọng cho lần render đó), `renderVideo({ voiceover: true })` hoặc `{ voiceover: { piperPath, modelPath, configPath, outDir, provider, voice, fptai } }`; ghi `<out>.srt` cạnh MP4 và in các scene bị kéo dài. `npm run generate -w @geovideo/ai-script -- ... --render out.mp4` **mặc định có giọng đọc**, tắt bằng `--no-voiceover`.
- Chưa kiểm chứng bằng tai: cách đọc tên riêng. "Sakura Riverside" được viết lại "Sa cu ra Ri vơ sai" vì espeak-ng tiếng Việt đọc đúng các âm tiết này (đã so sánh phoneme; để nguyên chữ Latin thì espeak chuyển sang âm tiếng Anh mà giọng tiếng Việt không có), nhưng chưa ai nghe thử. Thêm từ khác vào `audio.pronunciations` của spec.

### Giọng FPT.AI (tuỳ chọn, `--voice-provider fptai`)

Provider `fptai` (`packages/voiceover/src/fptai.ts`) gọi API Text-to-Speech v5 của FPT.AI (`POST https://api.fpt.ai/hmi/tts/v5`; tài liệu: https://docs.fpt.ai/docs/en/speech/api/text-to-speech/). **Chưa chạy thử với API thật** (máy phát triển không có key); toàn bộ hành vi dưới đây được kiểm thử bằng `fetch` giả theo đúng tài liệu.

```powershell
# 1. Lấy API key ở https://console.fpt.ai (đăng nhập, bật dịch vụ Text-to-Speech)
# 2. Đặt key thành biến môi trường của terminal đang chạy (KHÔNG ghi vào file, spec hay commit)
$env:FPT_AI_API_KEY = "<key của bạn>"
# 3. Render với giọng FPT.AI
npm run render -w @geovideo/render-worker -- --spec example --voiceover --voice-provider fptai --voice banmai --out out/video-fpt.mp4
# chậm hơn một chút: tốc độ -1 (số âm phải viết liền bằng dấu =)
npm run render -w @geovideo/render-worker -- --spec example --voiceover --voice-provider fptai --voice lannhi --voice-speed=-1 --out out/video-fpt.mp4
# từ ai-script (cùng các cờ, chỉ có tác dụng khi có --render)
npm run generate -w @geovideo/ai-script -- --brief brief.json --out spec.json --render out/v.mp4 --voice-provider fptai --voice banmai
```

Bash: `export FPT_AI_API_KEY=<key>`. Cũng có thể ghi sẵn trong spec: `"audio": { "voice": { "provider": "fptai", "voice": "banmai", "speed": 0 } }`; các cờ `--voice-provider`, `--voice`, `--voice-speed` chỉ **ghi đè cho lần render đó** (đổi provider thì bỏ tên giọng cũ của provider kia; `--voice-speed` chỉ dùng được với FPT.AI; các cờ này cần `--voiceover`). Lệnh in giọng đang dùng và, với FPT.AI, dòng nhắc rằng lời đọc được gửi lên máy chủ FPT.AI. Thiếu key thì báo lỗi hướng dẫn đặt `FPT_AI_API_KEY` ngay, **trước** khi gọi mạng hay mở trình duyệt.

| Giọng (`--voice`)             | Giới tính | Vùng  |
| ----------------------------- | --------- | ----- |
| `banmai` (mặc định của dự án) | nữ        | Bắc   |
| `thuminh`                     | nữ        | Bắc   |
| `lannhi`                      | nữ        | Nam   |
| `linhsan`                     | nữ        | Nam   |
| `myan`                        | nữ        | Trung |
| `leminh`                      | nam       | Bắc   |
| `giahuy`                      | nam       | Trung |

- **Quyền riêng tư**: với FPT.AI, **văn bản lời đọc (sau khi chuẩn hoá) được gửi tới máy chủ FPT.AI**. Piper chạy hoàn toàn trên máy, không gửi gì ra ngoài. Đừng đưa thông tin nhạy cảm vào `narration` khi dùng FPT.AI. API key chỉ nằm trong bộ nhớ process: không in ra log/lỗi, không ghi vào file, không nằm trong khoá cache hay spec.
- **Cách hoạt động**: gửi chữ (UTF-8, header `api_key`, `voice`, `speed`, `format: mp3`) -> FPT.AI trả JSON `{ error, async, request_id, message }` -> file mp3 ở URL `async` **chưa chắc có ngay** (tài liệu: 5 giây tới 2 phút), nên code poll bằng GET (không gửi api_key; chỉ nhận URL `https:`) với khoảng chờ 1,5 s tăng dần tới 5 s, tối đa 180 s rồi báo lỗi hết giờ kèm `request_id` -> cắt khoảng lặng + chuẩn hoá độ lớn (cùng chuỗi ffmpeg và cùng mục tiêu -15 LUFS như Piper) -> `.m4a`. Lời đọc dài hơn 5.000 ký tự (giới hạn của API; tối thiểu 3 ký tự) được tách theo ranh giới câu, đọc từng phần rồi ghép lại bằng ffmpeg. Clip lưu cache theo hash của (provider, giọng, tốc độ, chữ đã chuẩn hoá, phiên bản chuỗi xử lý) nên render lại không gọi API nữa và không tốn thêm hạn mức.
- **Lỗi**: HTTP 401/403 = FPT.AI từ chối key; 429 = vượt giới hạn (các đoạn đã tạo vẫn nằm trong cache, chạy lại sẽ tiếp tục); `error` khác 0 = in nguyên `message` của FPT.AI; lỗi mạng và hết giờ chờ có thông báo riêng.
- **Không ghi công CC BY**: giọng FPT.AI không thêm dòng ghi công vào video (`audio.credits` không có dòng Piper).
- **Tài liệu FPT.AI không nêu (cần tự kiểm tra, code không giả định)**: tần số lấy mẫu của file, giới hạn số yêu cầu mỗi phút, hạn mức và giá, thời hạn sống của đường dẫn file `async`, mã lỗi cụ thể (chỉ có `error` khác 0 và `message`), và **điều khoản dùng thương mại** của giọng đọc: hãy xem hợp đồng/console FPT.AI của bạn trước khi phát hành video. Chi phí phụ thuộc gói dịch vụ của bạn; một lần render ví dụ gọi API khoảng một lần cho mỗi scene có lời đọc (lần sau lấy từ cache).

## Render MP4 (render worker)

`apps/render-worker` (`@geovideo/render-worker`) là app Node (không phải trình duyệt): validate VideoSpec bằng `parseVideoSpec`, bundle `apps/studio` một lần (cache trong process), rồi `selectComposition` + `renderMedia`. Cần `npm run build` trước, ffmpeg/ffprobe trên PATH và Internet (tile bản đồ, font; lần đầu Remotion tải Chrome Headless Shell ~130 MB).

```bash
npm run build
# render từ file JSON hoặc từ spec mẫu ("example")
npm run render -w @geovideo/render-worker -- --spec example --out out/video.mp4
npm run render -w @geovideo/render-worker -- --spec path/to/spec.json --out out/video.mp4 --concurrency 2 --crf 20
# chỉ scene địa cầu 8 giây / chỉ scene vị trí 9 giây / chỉ scene kết nối 12 giây
npm run render -w @geovideo/render-worker -- --spec example --composition GlobeZoomOnly --out out/globe.mp4
npm run render -w @geovideo/render-worker -- --spec example --composition LocationOnly --out out/location.mp4
npm run render -w @geovideo/render-worker -- --spec example --composition ConnectivityOnly --out out/connectivity.mp4
```

- Đường dẫn `--out` tương đối được tính từ thư mục `apps/render-worker` (npm chạy script trong workspace); `out/` và `*.mp4` đã nằm trong `.gitignore`.
- Spec sai: in danh sách lỗi theo đường dẫn dạng `scenes.2.target.0: ...` và thoát với mã 1, không mở trình duyệt.
- Cài đặt trong `remotion.config.ts` không áp dụng cho Node API, nên worker truyền tường minh: `chromiumOptions: { gl: 'angle' }`, `imageFormat: 'jpeg'`, timeout 90 giây, `overwrite: true`. `mapWorkerUrl` mặc định (từ `defaultProps` của composition) vẫn được giữ khi `inputProps` chỉ có `spec` (Remotion gộp nông defaultProps với inputProps), đã kiểm chứng bằng khung hình có bản đồ thật.
- Concurrency mặc định: `max(1, min(4, nhân_CPU / 2))` (mỗi tab Chrome chạy một map WebGL riêng, nặng GPU/mạng/RAM). Ghi đè bằng `--concurrency`.
- API: `renderVideo({ spec, outPath, compositionId, concurrency, onProgress, signal, crf, codec, mapStyleUrl })`, `probeVideo(path)` (ffprobe), `SpecValidationError`.
- Thời gian đo được (máy 28 luồng, concurrency 4, 1920x1080@30fps, chưa tính thời gian bundle ~20 giây và tải Chrome lần đầu): `GlobeZoomOnly` 8 giây (240 khung) khoảng 28 giây, MP4 ~19 MB; `LocationOnly` 9 giây (270 khung) khoảng 20 giây, MP4 ~26 MB; `ConnectivityOnly` 12 giây (360 khung) khoảng 21 giây, MP4 ~34 MB; `RealEstateVideo` mẫu 53 giây (1590 khung, đủ 8 scene thật + nhạc nền AAC) khoảng 86 giây, MP4 ~77 MB. Các scene ảnh/đồ hoạ không tải tile nên nhẹ hơn scene bản đồ. Chất lượng mặc định CRF 23 cho h264 (số nhỏ hơn = nét hơn, file nặng hơn; đổi bằng `--crf`).

Kiểm tra end-to-end (không nằm trong `npm test`; render `GlobeZoomOnly`, `RealEstateVideo`, `LocationOnly` và `ConnectivityOnly`, ffprobe (video mẫu phải có luồng audio: `hasAudio === true`) và trích khung hình vào `apps/render-worker/out/frames/`: **một khung giữa mỗi scene của video mẫu** (thời điểm tính bằng `getSceneTimeline`) -> `scene-<id>.png`, scene vị trí ở 10%/40%/70%/99%, scene kết nối ở 10%/35%/60%/85%/99% -> `connectivity-NNpct.png`; tiếp theo **render `RealEstateVideo` có giọng đọc Piper** (cần `npm run setup:piper`): kiểm tra thời lượng = tổng mới sau khi kéo dài scene, có luồng audio, file `real-estate-voice.srt` đọc được và có dòng ghi công CC BY, độ lớn tổng thể khoảng -16 LUFS (cho phép -18..-14) với true peak <= -1 dBTP, rồi trích khung hình có phụ đề `voice-<scene>.png`; cuối cùng in bảng tóm tắt số khung/thời gian render/dung lượng/thời lượng/audio):

```bash
npm run e2e -w @geovideo/render-worker
```

### Đường đi thật cho scene `connectivity` (resolve routes)

Render phải tất định và không phụ thuộc server định tuyến, nên đường đi được lấy **một lần lúc build** rồi ghi thẳng vào JSON (`destinations[].route`); lúc render chỉ đọc `route`, nếu thiếu thì vẽ cung cong.

```bash
# điền route còn thiếu bằng OSRM demo (https://router.project-osrm.org), cần Internet; chỉ gửi toạ độ origin/đích
npm run resolve-routes -w @geovideo/render-worker -- --spec path/in.json --out path/out.json
npx prettier --write path/out.json     # tuỳ chọn: định dạng gọn lại
# hoặc làm ngay trước khi render (mặc định tắt):
npm run render -w @geovideo/render-worker -- --spec path/in.json --out out/video.mp4 --resolve-routes
```

- `resolveRoutes(spec, { fetch?, baseUrl? })` (`packages/geo-services/src/routes.ts`, render-worker re-export lại) trả về spec mới (không sửa spec cũ) + danh sách cảnh báo; đích nào lỗi mạng/không có đường thì để nguyên (scene vẽ cung) và in cảnh báo (mã thoát 2 với script). Đi bộ (`walk`) dùng profile `foot`, còn lại `driving`; hình học được đơn giản hoá (~15 m), làm tròn 5 chữ số thập phân và nối chính xác vào điểm đầu/cuối.
- Lưu ý: server demo công cộng của OSRM thực tế chỉ có dữ liệu ô tô, nên tuyến `walk` vẫn là đường ô tô (có thể vòng hơn đường đi bộ thật). Có thể trỏ `baseUrl` sang server tự host có profile foot.
- `packages/scene-spec/src/examples/can-ho-mau.json` đã được "nướng" sẵn route thật cho 4 tiện ích (86 điểm, JSON ~9,6 KB), nên ví dụ render ra đường thật mà không cần Internet cho việc định tuyến (tile bản đồ vẫn cần Internet).

## AI viết kịch bản

Từ một brief ngắn (tên, địa chỉ, mô tả, giá, hotline, tiện ích, ảnh, mặt bằng, tiến độ...), `@geovideo/ai-script` tạo ra **VideoSpec hợp lệ** với toạ độ và đường đi thật:

1. Tra toạ độ dự án từ địa chỉ (Nominatim), trừ khi brief có sẵn `location: [kinh độ, vĩ độ]`.
2. Claude soạn **bản nháp** kịch bản: scene nào, dài bao lâu, lời đọc tiếng Việt, 3-5 địa điểm lân cận có thật (ga metro, TTTM, bệnh viện, trường, sân bay...). Claude chỉ nhận một schema nháp đơn giản (phẳng, mọi trường bắt buộc, cho phép `null`), **không** nhận toàn bộ schema VideoSpec.
3. Các địa điểm đó được tra toạ độ quanh dự án (hộp 25 km), lấy tuyến đường + thời gian từ OSRM (lái xe: làm tròn lên phút; đi bộ: quãng đường / 4,8 km/h; đi bộ quá 1,5 km thì chuyển thành lái xe).
4. `buildVideoSpec` (hàm thuần, có test kỹ) dựng VideoSpec: giá, hotline, QR, mặt bằng, mốc tiến độ, ảnh lấy **chỉ từ brief**, không bao giờ từ AI; bỏ scene ảnh/mặt bằng/tiến độ nếu brief không có dữ liệu; bỏ địa điểm không tra được; kẹp thời lượng từng scene, co giãn về gần `targetDurationSec`, rút ngắn transition để luôn thoả quy tắc timeline.
5. Nếu spec vẫn sai: **một** vòng sửa, gửi danh sách lỗi lại cho Claude kèm bản nháp trước.

```bash
npm run build
# PowerShell: đặt khoá trong phiên làm việc (KHÔNG ghi vào file, KHÔNG commit)
$env:ANTHROPIC_API_KEY = "sk-ant-..."
# brief -> spec (+ render MP4 nếu thêm --render)
npm run generate -w @geovideo/ai-script -- --brief examples/brief-sakura.json --out out/spec-sakura.json
npm run generate -w @geovideo/ai-script -- --brief examples/brief-sakura.json --out out/spec-sakura.json --render out/ai-sakura.mp4 --verbose
```

- Đường dẫn tương đối của `--brief`/`--out` tính từ `packages/ai-script` (npm chạy script trong workspace); dùng đường dẫn tuyệt đối nếu muốn ghi nơi khác. `--render` gọi `renderVideo` của render-worker (cần ffmpeg, Internet cho tile bản đồ). Video thật cần ảnh/logo/nhạc nằm trong `apps/studio/public/` hoặc là URL `https://`.
- Tuỳ chọn: `--model <id>` (mặc định `claude-opus-5-5`), `--verbose` (in từng bước, token vào/ra/cache, cảnh báo), `--draft <file>` (bỏ qua Claude, dùng bản nháp có sẵn: chạy offline, không cần khoá API; ví dụ `examples/draft-sakura.json`).
- Mã thoát: 0 thành công; 1 brief/bản nháp/spec không hợp lệ hoặc không tìm được toạ độ địa chỉ; 2 thiếu hoặc sai thông tin đăng nhập Anthropic; 3 lỗi API, bị từ chối (`refusal`) hoặc bị cắt do `max_tokens`.
- Brief (`ProjectBriefSchema`, `packages/ai-script/src/brief.ts`): bắt buộc `name`, `address`, `description`; còn lại tuỳ chọn (`developer`, `priceText`, `hotline`, `qrUrl`/`website`, `highlights`, `amenities`, `nearby[]` gợi ý, `photos[]`, `floorplans[]`, `milestones[]`, `logoUrl`, `brand`, `aspectRatio` mặc định `16:9`, `targetDurationSec` 20-120 mặc định 45, `tone`, `musicUrl`, `location`). Mẫu: `packages/ai-script/examples/brief-sakura.json`.

### Gửi gì tới dịch vụ nào

| Dịch vụ                                                  | Dữ liệu gửi đi                                                                                                                                                                                                                                                             |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic API (Claude)                                   | Nội dung brief dạng chữ (tên, địa chỉ, mô tả, giá, hotline, tiện ích, chú thích ảnh, tên mặt bằng, mốc tiến độ) và prompt hệ thống. **Không** gửi URL ảnh/logo/nhạc hay file.                                                                                              |
| Nominatim (OpenStreetMap, `nominatim.openstreetmap.org`) | Chỉ chuỗi địa chỉ / tên địa điểm và hộp giới hạn quanh dự án. User-Agent mô tả `geovideo-maps/0.1 (+https://github.com/phamthanhloc92vn/GEO-VIDEO-MAPS)`, không có email hay dữ liệu cá nhân; tối đa 1 request/giây (client tự giãn cách 1,1 giây), có cache trong bộ nhớ. |
| OSRM demo (`router.project-osrm.org`)                    | Chỉ toạ độ dự án và địa điểm.                                                                                                                                                                                                                                              |

Ghi chú: khoá API chỉ đọc từ biến môi trường (`new Anthropic()`), không bao giờ nằm trong code/file; `.env*` đã nằm trong `.gitignore`. Server OSRM demo chỉ có dữ liệu ô tô và Nominatim công cộng chỉ phù hợp dùng nhẹ (vài request mỗi video); dùng nhiều thì nên tự dựng hoặc dùng dịch vụ trả phí.

### Chi phí (ước lượng)

Một lần tạo kịch bản trên `claude-opus-5-5` (giá $4 / $20 mỗi triệu token vào / ra): prompt hệ thống ~6.000 ký tự (~1.600 token) + schema nháp ~1.600 ký tự (~500 token) + brief mẫu ~1.400 ký tự (~600 token) => khoảng 3.000 token vào (~$0,012); đầu ra gồm bản nháp ~3.300 ký tự JSON (~1.500 token) cộng phần suy nghĩ ở `effort: high` (thường vài nghìn token) => khoảng 3.000-8.000 token ra (~$0,06-0,16). Tổng thường **dưới ~$0,20 mỗi video**, gấp đôi nếu cần vòng sửa lỗi. Đây là ước tính từ kích thước prompt, chưa đo bằng lệnh gọi thật (`--verbose` in số token thật). Prompt hệ thống được đánh dấu `cache_control` nhưng ngắn hơn ngưỡng tối thiểu để cache, nên có thể chưa có lần đọc cache nào.

### Chi tiết kỹ thuật

- Gọi Claude: `client.beta.messages.parse` với `output_config: { format: zodOutputFormat(ScriptDraftSchema), effort: 'high' }`, `max_tokens: 16000`, `betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'` (nếu mô hình từ chối, máy chủ thử lại bằng mô hình thay thế). Không gửi `thinking` (Opus 5.5 luôn bật), không prefill, không ép `tool_choice`. Luôn kiểm tra `stop_reason` trước khi đọc nội dung: `refusal` -> `RefusalError` (kèm `stop_details.category`), `max_tokens` -> `MaxTokensError`, `parsed_output` rỗng -> `DraftParseError`. Lỗi SDK bắt từ cụ thể tới chung: `AuthenticationError` -> hướng dẫn đặt `ANTHROPIC_API_KEY`, `RateLimitError`, `APIError` (SDK đã tự thử lại 429/5xx 2 lần).
- Test không chạm mạng và không cần khoá: Anthropic, Nominatim, OSRM đều là fake; geocoder nhận `sleep`/`now` tiêm được nên giãn cách 1 giây chạy tức thì trong test.
- Chạy offline với bản nháp có sẵn (không cần khoá, vẫn gọi Nominatim/OSRM thật): `npm run generate -w @geovideo/ai-script -- --brief examples/brief-sakura.json --draft examples/draft-sakura.json --out out/spec-sakura.json`.

## MCP server — để Claude dựng video

`apps/mcp-server` (`@geovideo/mcp-server`) là một **MCP server** (stdio) để Claude Desktop / Claude Code dựng video cho người dùng. Ý tưởng chính: qua MCP, **chính Claude ở phía client là người viết kịch bản**, nên server **không cần khoá Anthropic**. Claude đọc hướng dẫn + schema, tự viết brief và bản nháp kịch bản; server làm phần tất định: kiểm tra spec, tra toạ độ (Nominatim), lấy đường đi (OSRM), tạo giọng đọc (Piper / FPT.AI), xem trước từng khung hình (trả về dạng ảnh để Claude **nhìn thấy** kết quả) và render MP4 chạy nền.

### Cài đặt

```bash
npm install
npm run build                 # bắt buộc: client chạy apps/mcp-server/dist/index.js
npm run setup:piper           # một lần, nếu muốn giọng đọc Piper (miễn phí, offline)
npm run smoke -w @geovideo/mcp-server   # (tuỳ chọn) chạy thử server đã build qua stdio, render thật ~2 phút
```

Cần Internet khi xem trước / render (tile bản đồ, font), `ffmpeg`/`ffprobe` trong PATH (đã cần cho giọng đọc), lần đầu Remotion tải Chrome Headless Shell.

### Dùng với Claude Code

Cách 1: file `.mcp.json` ở thư mục gốc repo (đã có sẵn). Mở Claude Code **tại thư mục gốc repo** là nhận server tên `geovideo` (Claude Code sẽ hỏi tin cậy server dự án ở lần đầu):

```json
{
  "mcpServers": {
    "geovideo": { "command": "node", "args": ["apps/mcp-server/dist/index.js"] }
  }
}
```

Cách 2: đăng ký bằng lệnh (đường dẫn tuyệt đối, dùng được từ thư mục bất kỳ):

```bash
claude mcp add geovideo --scope user -- node /đường/dẫn/tới/GEO-VIDEO-MAPS/apps/mcp-server/dist/index.js
# thêm biến môi trường nếu cần:
claude mcp add geovideo -e GEOVIDEO_WORKSPACE=/đường/dẫn/workspace -- node /đường/dẫn/tới/GEO-VIDEO-MAPS/apps/mcp-server/dist/index.js
```

Trong Claude Code gõ `/mcp` để xem trạng thái; prompt `make_real_estate_video` hiện trong menu `/` (dạng `/mcp__geovideo__make_real_estate_video`).

### Dùng với Claude Desktop (Windows)

Mở `%APPDATA%\Claude\claude_desktop_config.json` (Settings → Developer → Edit Config), thêm khối `geovideo` rồi **thoát hẳn và mở lại** Claude Desktop. Dùng đường dẫn **tuyệt đối** tới `node.exe` (xem bằng `where node`) và tới `dist/index.js`; dấu `\` trong JSON phải viết đôi `\\`:

```json
{
  "mcpServers": {
    "geovideo": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["E:\\GEO-VIDEO-MAPS\\apps\\mcp-server\\dist\\index.js"],
      "env": {
        "GEOVIDEO_WORKSPACE": "E:\\GEO-VIDEO-MAPS\\workspace",
        "FPT_AI_API_KEY": "chỉ điền nếu muốn dùng giọng FPT.AI"
      }
    }
  }
}
```

Claude Desktop thường không kế thừa PATH của terminal: nếu `ffmpeg`/`ffprobe` không nằm trong PATH hệ thống, thêm `"PATH"` vào `env` hoặc đặt biến `PIPER_*` tương ứng. **Chưa kiểm chứng trong chính Claude Desktop** (chỉ kiểm chứng bằng SDK client qua stdio, xem dưới).

### Biến môi trường

| Biến                                        | Ý nghĩa                                                                                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GEOVIDEO_WORKSPACE`                        | Thư mục làm việc duy nhất server được ghi vào (mặc định `<repo>/workspace`, đã `.gitignore`). Đường dẫn tương đối được tính từ thư mục gốc repo.             |
| `FPT_AI_API_KEY`                            | Tuỳ chọn. Chỉ cần khi chọn giọng `fptai`; khi đó **văn bản lời đọc được gửi tới máy chủ FPT.AI**. Đặt trong khối `env` của cấu hình MCP, không ghi vào file. |
| `PIPER_PATH`, `PIPER_MODEL`, `PIPER_CONFIG` | Tuỳ chọn, ghi đè vị trí Piper / giọng (mặc định `tools/piper`, xem mục Giọng đọc).                                                                           |
| `GEOVIDEO_CONCURRENCY`                      | Số tab Chrome render song song (mặc định `min(4, nhân CPU / 2)`).                                                                                            |

Server không dùng `ANTHROPIC_API_KEY`.

### Ví dụ hội thoại

> **Bạn:** Làm video cho dự án Sakura Riverside ở Xa lộ Hà Nội, phường Linh Trung, TP. Thủ Đức. Căn hộ ven sông, gần ga Metro số 1, giá từ 2,8 tỷ, hotline 0900 123 456, tiện ích: hồ bơi tầng thượng, phòng gym, công viên ven sông. Video dọc 9:16 cho TikTok, khoảng 40 giây.
>
> **Claude:** _(đọc `get_authoring_guide`, `get_example`; viết brief + kịch bản; gọi `build_spec_from_brief`, báo "bỏ 1 địa điểm vì không tìm thấy toạ độ", dùng `geocode` sửa lại; `preview_frame` các scene và nhìn ảnh; `update_spec` sửa chữ bị tràn; `render_video` bản `preview720` rồi bản `full`; hỏi `get_render_status` mỗi 15-20 giây)_ Video đã xong: `workspace/projects/sakura-riverside/renders/<job>/sakura-riverside.mp4` (kèm `.srt` và bản 720p).

Ảnh/logo/mặt bằng của dự án: chép vào `workspace/projects/<id>/assets/` rồi bảo Claude dùng đường dẫn `projects/<id>/assets/<tên file>` (hoặc đưa URL `https://`).

### Các tool

| Tool                           | Việc làm                                                                                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_authoring_guide`          | Hướng dẫn viết kịch bản (quy trình, loại scene, mạch kể, quy tắc thời gian/chuyển cảnh, giọng văn tiếng Việt, icon, giọng đọc nào dùng được). Dùng lại đúng system prompt của `@geovideo/ai-script`. |
| `get_example`                  | VideoSpec, brief và bản nháp mẫu (Sakura Riverside).                                                                                                                                                 |
| `validate_spec`                | Kiểm tra VideoSpec: danh sách lỗi theo đường dẫn, timeline (thời điểm bắt đầu/kết thúc từng scene, tổng thời lượng), cảnh báo lời đọc dài, tài nguyên không dùng được.                               |
| `geocode`                      | Tra địa điểm bằng Nominatim (tối đa 5 ứng viên; giãn cách 1 yêu cầu/giây và cache, dùng chung cho mọi tool).                                                                                         |
| `build_spec_from_brief`        | Brief + bản nháp do Claude viết → VideoSpec hợp lệ (tra toạ độ, đường đi OSRM, thời gian di chuyển), trả `notes` (địa điểm bị bỏ, điều chỉnh), lưu thành project.                                    |
| `resolve_routes`               | Điền đường đi OSRM + `travelMinutes` còn thiếu của scene kết nối.                                                                                                                                    |
| `update_spec`                  | Sửa spec của project bằng JSON patch (hoặc thay cả spec), kiểm tra trước khi lưu.                                                                                                                    |
| `preview_frame`                | Render một khung hình (theo `atSec` hoặc `sceneId` + `fraction`) và trả về **ảnh** (JPEG/PNG, tối đa 1280 px) để Claude nhìn kết quả.                                                                |
| `render_video`                 | Bắt đầu render nền, trả `jobId` ngay. `quality: preview720 \| full`, `voiceover`, `voiceProvider`, `voice`, `voiceSpeed`, `outputName`.                                                              |
| `get_render_status`            | Trạng thái job (`queued/bundling/rendering/encoding/done/failed/cancelled`), %, ETA, đường dẫn mp4/srt/bản 720p, dung lượng, thời lượng, lỗi.                                                        |
| `cancel_render`                | Huỷ job đang chờ hoặc đang chạy.                                                                                                                                                                     |
| `list_projects`, `get_project` | Các project đã lưu (spec, brief, thư mục assets) và các lần render.                                                                                                                                  |

Ngoài ra: resource `geovideo://schema/video-spec`, `geovideo://schema/project-brief`, `geovideo://schema/script-draft`, `geovideo://example/spec`, `geovideo://guide`; prompt `make_real_estate_video` (tham số: tên dự án, địa chỉ, mô tả) chỉ dẫn quy trình từng bước: đọc hướng dẫn → viết brief → viết bản nháp → `build_spec_from_brief` → `preview_frame` vài scene → sửa → `render_video` → hỏi trạng thái.

### Thiết kế

- **Workspace**: mọi thứ server ghi nằm dưới một thư mục: `projects/<id>/{project.json, spec.json, brief.json, draft.json, assets/, renders/<jobId>/{<tên>.mp4, <tên>.srt, <tên>-720p.mp4, spec.json}}`, `jobs/<jobId>.json` (trạng thái job, còn sau khi khởi động lại; job đang chạy dở được đánh dấu `failed`), `cache/voiceover/` (clip giọng đọc theo hash). Ngoại lệ (do thư viện): bundle Remotion nằm ở thư mục tạm của hệ điều hành và Chrome Headless Shell ở thư mục cache của Remotion.
- **An toàn đường dẫn** (`src/safe-path.ts`): `specPath`, `outputName`, đường dẫn tài nguyên phải nằm trong workspace. Từ chối `..`, đường dẫn tuyệt đối ngoài workspace, ký tự ổ đĩa (`C:foo`, `D:\...` ngoài workspace), UNC / `\\?\`, ký tự NUL, và symlink/junction trỏ ra ngoài (kiểm tra bằng `realpath` của thư mục tổ tiên gần nhất đang tồn tại). `projectId` là slug `a-z0-9-`; `outputName` chỉ gồm chữ, số, `.`, `_`, `-`.
- **Tài nguyên trong spec** (`src/assets.ts`): cho phép `http(s):` và `data:`; từ chối `file:` và mọi kiểu URL khác; đường dẫn tương đối được tìm trong workspace trước, rồi trong `apps/studio/public`. File trong workspace được **chép vào bundle** (`<bundle>/public/ws/<hash>/<tên an toàn>`) và URL trong spec được viết lại thành `ws/<hash>/<tên>` — cùng cách `copyClipsIntoBundle` đưa clip giọng đọc vào bundle đã dựng sẵn (`copyPublicFilesIntoBundle`, tuỳ chọn `publicFiles` của `renderVideo`/`renderStillFrame`). Kiểm tra xong **trước khi** xếp hàng nên lỗi trả về ngay.
- **Hàng đợi render** (`src/jobs.ts`): FIFO, mỗi lần một job (render ngốn CPU/GPU/mạng). Trạng thái chỉ đi tới: `queued → bundling → rendering → encoding → done`, hoặc `failed` / `cancelled` từ bất kỳ trạng thái chưa kết thúc. Giọng đọc được tạo trong giai đoạn `bundling` (kèm thông điệp "Tạo giọng đọc k/n"). `quality: "preview720"` đặt `meta.resolution = "720p"`; `full` giữ độ phân giải của spec và tạo thêm bản 720p bằng ffmpeg. Xem trước (`preview_frame`) chạy riêng (không chờ hàng đợi render, nhưng các lần xem trước xếp hàng với nhau) và dùng chung bundle.
- **stdout là kênh MCP**: server chỉ log ra stderr; `guardStdout()` giao stdout thật cho transport rồi chuyển hướng `process.stdout.write` và `console.log` sang stderr, nên log tải Chrome / Remotion không làm hỏng giao thức. Lỗi trong tool luôn trả về dạng `isError` với thông báo cách sửa, `uncaughtException` / `unhandledRejection` chỉ được log.
- **Giới hạn đã biết**: `preview_frame` hiển thị spec đúng như viết (chưa kéo dài scene theo giọng đọc, chưa có phụ đề); chưa kiểm chứng cách từng ứng dụng khách hiển thị ảnh trong kết quả tool; OSRM demo chỉ có dữ liệu ô tô; Nominatim giới hạn ~1 yêu cầu/giây nên `build_spec_from_brief` mất ~10-40 giây.

### Kiểm thử

`npm test -w @geovideo/mcp-server` (không mạng, không render thật): dùng cặp client/server trong bộ nhớ (`InMemoryTransport`) để liệt kê tool, gọi `get_authoring_guide`, `get_example`, `validate_spec` (hợp lệ/không hợp lệ), an toàn đường dẫn (`..`, tuyệt đối ngoài workspace, ổ đĩa, UNC, junction), máy trạng thái hàng đợi với renderer giả, `preview_frame` với renderer ảnh giả (kiểm tra khối ảnh), `build_spec_from_brief` với Nominatim/OSRM giả. `npm run smoke -w @geovideo/mcp-server` chạy server **đã build** qua stdio thật với `StdioClientTransport`: liệt kê tool, `get_authoring_guide`, `validate_spec`, `preview_frame` thật một khung hình scene kết nối, `render_video` `preview720` + giọng Piper, hỏi `get_render_status` tới khi xong, `ffprobe` file mp4.

## Triển khai Cloudflare + Remotion Lambda

> **Trạng thái**: Giai đoạn 2, bước 7, **phần A** (backend đám mây build + test **trên máy này**) đã xong. **Phần B** (tạo tài khoản/hạ tầng thật và deploy) **chưa làm**: máy phát triển không có tài khoản AWS hay Cloudflare, nên mọi hành vi thật của AWS/Cloudflare (Lambda, R2 qua S3 API, Queues, D1 trên máy chủ Cloudflare, giá, hiệu năng bản đồ WebGL trên `swangle`) **chưa được kiểm chứng**. Những gì đã chạy thật được liệt kê ở mục "Đã kiểm chứng / chưa kiểm chứng" bên dưới.

### Kiến trúc

```
                         ┌─────────────────── Cloudflare ────────────────────┐
 Web app / MCP / curl ──▶│  Worker API  (apps/api)                            │
   Authorization: Bearer │   REST + auth + CORS + upload + link ký            │
                         │        │ D1 (projects, assets, renders)            │
                         │        │ R2 (ảnh tải lên, clip giọng, SRT, MP4)    │
                         │        ▼                                           │
                         │   Queue "geovideo-render" ──▶ consumer (cùng Worker)│
                         │      máy trạng thái: voiceover ─▶ render ─▶ done   │
                         └───────┬───────────────────────────┬────────────────┘
                                 │ HTTPS (x-api-key)         │ SDK Remotion (SigV4)
                                 ▼                           ▼
                  TTS Lambda (apps/tts-lambda)      Remotion Lambda (ap-southeast-1)
                  Piper / FPT.AI + ffmpeg           renderMediaOnLambda, gl: swangle
                  clip .m4a + SRT ──▶ R2 (S3 API)   MP4 ──▶ R2 (S3 API, privacy no-acl)
```

Hai nhánh render dùng chung một giao diện `RenderBackend` (`apps/api/src/backends/`):

| Backend  | Dùng khi                           | Cách chạy                                                                                                                               |
| -------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `lambda` | Production                         | Worker gọi `renderMediaOnLambda` / `getRenderProgress` / `cancelRenderOnLambda` của `@remotion/lambda/client` (bundle thẳng vào Worker) |
| `local`  | Phát triển, dự phòng, chạy trên PC | Worker gọi HTTP tới `render-worker serve` (Node + Chrome + Piper trên máy này), rồi kéo MP4 vào R2                                      |

Giọng đọc (`TtsBackend`) luôn qua một hàm HTTP: **TTS Lambda** (production, `apps/tts-lambda`) hoặc **TTS local** (`npm run serve -w @geovideo/tts-lambda`, cùng mã handler, chạy Piper Windows).

#### Cái gì chạy ở đâu (workerd / Node / Lambda)

| Thành phần                                                                                         | Chạy ở                                         | Ghi chú                                                                                                                                     |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| API REST, auth, CORS, ký URL, upload R2, D1, máy trạng thái hàng đợi, adapter `lambda`/`local`/TTS | **workerd** (Cloudflare Worker)                | Toàn bộ chỉ dùng `fetch`, Web Crypto, D1, R2, Queues. Đã chạy thật trong `wrangler dev` (workerd).                                          |
| `@remotion/lambda/client` (gọi Lambda)                                                             | **workerd** với `nodejs_compat`                | Bundle được và chạy được (đã kiểm chứng với Lambda **giả** trên máy này, xem dưới). Cần `[define] "import.meta.url"` trong `wrangler.toml`. |
| Piper, ffmpeg (loudnorm), FPT.AI + loudnorm, tạo SRT                                               | **Node 22** (TTS Lambda / `serve`)             | workerd không có `child_process`/ffmpeg.                                                                                                    |
| Remotion render (Chrome + ffmpeg)                                                                  | **Remotion Lambda** hoặc `render-worker serve` | —                                                                                                                                           |

**Vì sao FPT.AI cũng đi qua TTS Lambda** (không gọi thẳng từ Worker): lớp gọi FPT.AI có sẵn (`packages/voiceover/src/fptai.ts`) chỉ dùng `fetch` nhưng nằm trong cùng gói với `child_process`/`fs`; quan trọng hơn, mp3 của FPT.AI phải qua **loudnorm bằng ffmpeg** (cắt khoảng lặng, -15 LUFS) để âm lượng đều như Piper, mà workerd không có ffmpeg. Gọi thẳng từ Worker sẽ trả mp3 **chưa chuẩn hoá** (to nhỏ khác Piper, lệch công thức hạ nhạc nền). Nên chọn: một đường duy nhất qua TTS Lambda, key `FPT_AI_API_KEY` chỉ nằm trong biến môi trường của Lambda, Worker không bao giờ giữ key đó. Đánh đổi: thêm một bước HTTP và Lambda phải chờ FPT.AI (tối đa 180 s mỗi đoạn, Lambda cho tới 15 phút).

#### Kết quả kiểm tra khả năng chạy `@remotion/lambda/client` trong workerd

- `wrangler deploy --dry-run` bundle thành công (compatibility_date `2026-06-01`, cờ `nodejs_compat`).
- Lần đầu chạy lỗi `Incorrect type for 'path'... createRequire (import.meta.url)`: esbuild chèn `createRequire(import.meta.url)` mà workerd không có `import.meta.url`. **Cách sửa đã kiểm chứng**: `[define] "import.meta.url" = "\"file:///geovideo-api.js\""` trong `wrangler.toml` (đã có sẵn).
- Sau đó, trong `wrangler dev` (workerd thật), `renderMediaOnLambda` gửi được yêu cầu `Invoke` ký SigV4 tới một Lambda **giả** (biến `AWS_ENDPOINT_URL_LAMBDA` trỏ về `127.0.0.1`), `getRenderProgress` đọc đúng JSON trạng thái, `process.env` được nạp từ secret của Worker, `Buffer`/`TextDecoder` hoạt động. Chạy lại bằng `npm run e2e:lambda-emulated -w @geovideo/api`.
- **Chưa kiểm chứng**: gọi tới Lambda/S3 AWS thật; `inputProps` quá lớn (> khoảng 200 KB, Remotion sẽ tải lên S3 của AWS thay vì nhúng, spec ví dụ chỉ ~30 KB); cold start thực tế (bundle Remotion được nạp lười, chỉ khi có render).
- Nếu sau này `@remotion/lambda/client` không chạy được trong workerd (đổi phiên bản), phương án dự phòng là đặt đoạn gọi Remotion vào một dịch vụ Node nhỏ (ví dụ chính TTS Lambda hoặc một Lambda "dispatcher") và để Worker gọi nó qua HTTPS: giao diện `RenderBackend` đã tách sẵn nên chỉ thêm một adapter. Không dùng cách gọi `Invoke` tự ký bằng `aws4fetch`, vì payload `start` của Remotion không phải API ổn định/được tài liệu hoá.

### Giấy phép Remotion (quan trọng)

Remotion **không miễn phí cho mọi trường hợp**: cá nhân và nhóm nhỏ dùng miễn phí, nhưng **công ty có từ 4 người trở lên cần Company License** (và render đám mây qua Lambda có gói "Automators" tính theo mỗi lần render). Theo thông tin bạn cung cấp: Automators khoảng **$0,01 mỗi lượt render, tối thiểu $100/tháng** cho nhóm từ 4 người. Hãy **tự kiểm tra lại điều khoản và giá hiện hành** ở https://www.remotion.pro trước khi chạy cho công ty. Mã đã hỗ trợ sẵn: đặt secret `REMOTION_LICENSE_KEY` (`wrangler secret put REMOTION_LICENSE_KEY`) thì Worker truyền `licenseKey` vào `renderMediaOnLambda` (tham số có trong `@remotion/lambda@4.0.548`, đã kiểm tra bằng kiểu TypeScript); không đặt thì không truyền gì.

### API (apps/api)

Tất cả trả JSON; lỗi luôn có dạng `{ "error": { "code": "...", "message": "tiếng Việt", "details"?: ... } }`. Trừ `GET /health` và các liên kết đã ký, mọi đường dẫn cần `Authorization: Bearer <API_KEY>`.

| Phương thức + đường dẫn              | Việc làm                                                                                                                                                                                                                                                          |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                        | Công khai: `{ok}`. Có khoá: thêm backend khả dụng, TTS, chế độ URL tài nguyên.                                                                                                                                                                                    |
| `POST /projects`                     | `{ name, id?, spec?, brief? }`. `spec` kiểm bằng `parseVideoSpec` (sai: 422 `invalid_spec` + `details.issues[{path,message}]`), `brief` kiểm bằng `ProjectBriefSchema`. Không có `spec` thì bắt đầu từ ví dụ.                                                     |
| `GET /projects`, `GET /projects/:id` | Danh sách; chi tiết (spec, brief, danh sách tài nguyên đã tải lên).                                                                                                                                                                                               |
| `PUT /projects/:id`                  | `{ name?, spec?, brief? }`, cùng cách kiểm tra; trả `warnings` nếu spec tham chiếu `asset:<id>` chưa tải lên.                                                                                                                                                     |
| `POST /projects/:id/assets`          | Tải ảnh/âm thanh lên R2 (stream). Hoặc `multipart/form-data` (trường `file`, `kind?`), hoặc thân thô với `Content-Type` và `?name=&kind=`. Chỉ `image/*`, `audio/*`; tối đa 25 MB (`MAX_UPLOAD_BYTES`); cần `Content-Length`. Trả `asset.specUrl` = `asset:<id>`. |
| `GET /assets/:id[/tên]`              | Phát tài nguyên (Range, ETag, HEAD). Cần Bearer **hoặc** chữ ký `?exp=&sig=`.                                                                                                                                                                                     |
| `POST /projects/:id/renders`         | `{ voiceover?, voiceProvider?, voice?, voiceSpeed?, quality?, backend? }` → **202** `{ renderId }`. `quality`: `preview720` (mặc định) \| `full`.                                                                                                                 |
| `GET /renders/:id`                   | `state` (`queued\|voiceover\|rendering\|done\|failed\|cancelled`), `progress` 0..1, `stage`, `outputs` (URL tải đã ký 1 giờ), `info`, `lambda`, `error`.                                                                                                          |
| `GET /renders/:id/files/video.mp4`   | Phát MP4 (Range 206/416). Cũng có `subtitles.srt`. Bearer hoặc chữ ký.                                                                                                                                                                                            |
| `POST /renders/:id/cancel`           | Huỷ (202). Đang chờ: huỷ ngay; đang chạy: máy trạng thái gọi `cancelRenderOnLambda` / DELETE ở lượt sau.                                                                                                                                                          |
| `GET /projects/:id/renders`          | Các lượt render của project.                                                                                                                                                                                                                                      |

- **Xác thực**: so sánh khoá **hằng thời gian** (băm SHA-256 cả hai vế rồi XOR toàn bộ 32 byte); `API_KEY` có thể là nhiều khoá cách nhau dấu phẩy để xoay khoá; khoá ngắn hơn 16 ký tự hoặc thiếu = máy chủ từ chối mọi yêu cầu (fail closed). Khoá không bao giờ xuất hiện trong thông báo lỗi.
- **CORS**: chỉ các origin trong `CORS_ALLOWED_ORIGINS` (phân tách dấu phẩy) được phản hồi lại nguyên văn kèm `Vary: Origin`; `*` trong danh sách bị bỏ qua; **không bao giờ** gửi `Access-Control-Allow-Credentials` (xác thực bằng header Bearer, không dùng cookie). Ngoại lệ có chủ đích: phản hồi của **liên kết đã ký** (`/assets/...`, `/renders/.../files/...`) có `Access-Control-Allow-Origin: *` vì ai giữ liên kết thì được đọc (để trình duyệt render và thẻ `<video>` ở origin khác tải được).
- **Giới hạn thân yêu cầu**: JSON tối đa 1 MiB (`MAX_JSON_BYTES`), kiểm cả `Content-Length` lẫn đếm luồng khi không có; upload tối đa 25 MB; quá giới hạn trả 413 trước khi đọc; số render đang chạy tối đa `MAX_ACTIVE_RENDERS` (429) để chặn hoá đơn bất ngờ.
- **Nội dung do người dùng tải lên** luôn được phát với `X-Content-Type-Options: nosniff` và `Content-Security-Policy: sandbox` (một file SVG mở trực tiếp không chạy được script trong origin của API).

### URL tài nguyên mà backend render phải tải được (thiết kế ký URL)

Spec lưu trong D1 tham chiếu ảnh bằng **`asset:<id>`** (ổn định, không hết hạn). Chỉ **lúc render bắt đầu**, Worker thay mỗi `asset:<id>` bằng một URL tuyệt đối:

- Chế độ mặc định `ASSET_URL_MODE=signed`: `https://<api>/assets/<id>/<tên>?exp=<unix>&sig=<HMAC>`; `sig = base64url(HMAC-SHA256(ASSET_SIGNING_SECRET, "asset\n<id>\n<exp>"))`, hạn **6 giờ** (dài hơn mọi lượt render), kiểm tra hằng thời gian; chữ ký gắn với **loại (asset/render-file) + id + hạn**, nên không dùng lại được cho file khác hay kéo dài hạn. Không cần mở quyền công khai cho bucket R2; đổi `ASSET_SIGNING_SECRET` là thu hồi mọi liên kết đang lưu hành. Chi phí: mỗi lần Lambda tải ảnh đi qua Worker (một request Worker mỗi tài nguyên, không tính phí egress R2).
- Chế độ `ASSET_URL_MODE=r2-public` (+ `R2_PUBLIC_BASE_URL`): URL thẳng của R2 qua tên miền tuỳ chỉnh/`r2.dev` của bucket. Nhanh và rẻ hơn khi nhiều ảnh, nhưng **ai đoán được/biết đường dẫn thì đọc được**, nên chỉ dùng cho nội dung vốn công khai. Khoá R2 chứa id ngẫu nhiên 64 bit (`ast_...`), không đoán được từ tên.
- Clip giọng đọc do TTS tạo cũng được đăng ký thành tài nguyên (`source = generated`) và đi cùng cơ chế này; URL tương đối kiểu `sample/logo.svg` (tài nguyên của Studio) và URL `https://` bên ngoài được giữ nguyên.
- Liên kết tải kết quả trong `GET /renders/:id` ký cùng cách (hạn 1 giờ), mỗi liên kết chỉ mở đúng một file.

### Hàng đợi, thăm dò tiến độ và thử lại (thiết kế)

Mỗi lượt render có **đúng một tin nhắn sống** trong Queue (`{ renderId, tick, attempt }`); mỗi tin làm **một bước idempotent** rồi tự gửi tin kế tiếp:

```
queued ──▶ voiceover (gọi TTS, lưu clip + SRT) ──(delay 0)──▶ rendering (backend.start, lưu handle)
        ──(delaySeconds = POLL_SECONDS)──▶ poll ──▶ ... ──▶ poll ──▶ finalize + kiểm tra MP4 trong R2 ──▶ done
```

- **Thăm dò bằng tin nhắn trễ** (`delaySeconds`), không có vòng lặp bận, không giữ Worker chờ.
- **`tick`**: cột `renders.tick` định danh tin sống; bước đầu tiên của mỗi tin là `UPDATE ... SET tick = tick + 1 WHERE tick = ?` (so sánh-và-đổi). Tin trùng/cũ nhận `changes = 0` nên bị bỏ qua, nhờ vậy giao trùng lặp không khởi động Lambda hai lần.
- **Thử lại tự quản** (không dựa vào `max_retries` của Queues): `RetryableError` (mạng, 5xx, throttling) → cùng bước, trễ `5·2^n` giây (tối đa 5 phút); `PermanentError` (spec sai, AccessDenied, render lỗi) → `failed` ngay; quá `5` lần → `failed` kèm "(đã thử 5 lần)". `max_retries` của Queues chỉ còn che lỗi hạ tầng (D1 sập trước khi nhận bước).
- **Hạn chót** `RENDER_TIMEOUT_MINUTES` (45): quá hạn → `failed` (`timeout`) và gọi huỷ backend.
- **Reaper** (cron `*/5 * * * *`): render chưa xong mà 10 phút không cập nhật (tin bị mất do isolate chết giữa chừng) được cấp `tick` mới và gửi lại tin. Chạy được trên máy: `curl "http://127.0.0.1:8787/cdn-cgi/local/scheduled"`. Đã kiểm thử bằng đơn vị, **chưa chạy cron thật**.
- Khoảng hở đã biết: nếu isolate chết đúng giữa lúc `renderMediaOnLambda` đã chạy nhưng chưa ghi `handle`, lượt thử lại sẽ khởi động một render Lambda thứ hai (cùng khoá R2 nên ghi đè, tốn thêm tiền một lần). Huỷ ngay lúc `backend.start` đang chạy cũng có thể để lại một render mồ côi.

### Chạy thử toàn bộ trên máy này (không cần tài khoản đám mây)

Cần: `npm install`, `npm run build`, `npm run setup:piper`, ffmpeg/ffprobe trong PATH, Internet (tile bản đồ).

```powershell
npm run e2e:local -w @geovideo/api              # ~2 phút: wrangler dev (D1/R2/Queues giả lập) + TTS local (Piper) + render-worker serve
npm run e2e:lambda-emulated -w @geovideo/api    # ~15 giây: Worker thật gọi renderMediaOnLambda tới một Lambda giả
```

`e2e:local` tự khởi động 3 tiến trình (Worker ở `127.0.0.1:8787`, render ở `:8791`, TTS ở `:8792`), tạo `apps/api/.dev.vars` với bí mật ngẫu nhiên (xoá khi xong; nếu bạn đã có `.dev.vars` thì dùng file đó), rồi: kiểm tra 401 khi thiếu/sai khoá, tạo project từ spec ví dụ, tải ảnh lên, `PUT` spec tham chiếu `asset:<id>`, render (giọng Piper, `preview720`, backend `local`), thăm dò tới khi xong, tải MP4 + SRT qua API, `ffprobe` (720p, có audio, thời lượng ≈ 56 s), thử Range (206 / 416 / HEAD), liên kết giả chữ ký (403), huỷ một render đang chạy. Log ở `apps/api/out/e2e/`.

Chạy tay từng phần (để dùng với một giao diện web):

```powershell
$env:RENDER_SERVICE_SECRET = "<>=16 ký tự, bằng LOCAL_RENDER_SECRET>"; npm run serve -w @geovideo/render-worker   # 127.0.0.1:8791
$env:TTS_SECRET = "<>=16 ký tự, bằng TTS_SECRET của Worker>";        npm run serve -w @geovideo/tts-lambda      # 127.0.0.1:8792
cd apps/api; copy .dev.vars.example .dev.vars   # sửa giá trị; chạy: npx wrangler d1 migrations apply geovideo --local
npx wrangler dev --var TTS_STORE:inline --var TTS_URL:http://127.0.0.1:8792/ --var LOCAL_RENDER_URL:http://127.0.0.1:8791 --var RENDER_BACKEND:local --var PUBLIC_BASE_URL:http://127.0.0.1:8787
```

Dịch vụ render local (`render-worker serve`) chỉ bind `127.0.0.1` (từ chối host khác), đòi header `x-geovideo-secret`, kiểm tra header `Host` loopback (chống DNS rebinding), mỗi lần một render (FIFO), có `POST /render`, `GET /render/:id`, `GET /render/:id/file`, `DELETE /render/:id`.

### Bảng biến môi trường của Worker

| Tên                                                                                                  | Loại                | Ý nghĩa                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `API_KEY`                                                                                            | secret              | Khoá Bearer (>= 16 ký tự; nhiều khoá cách dấu phẩy để xoay).                                                            |
| `ASSET_SIGNING_SECRET`                                                                               | secret              | Khoá HMAC của liên kết đã ký (>= 16 ký tự, khác `API_KEY`).                                                             |
| `TTS_SECRET`                                                                                         | secret              | Bí mật dùng chung với TTS Lambda (header `x-api-key`).                                                                  |
| `LOCAL_RENDER_SECRET`                                                                                | secret              | Chỉ khi dùng backend `local`.                                                                                           |
| `REMOTION_AWS_ACCESS_KEY_ID`, `REMOTION_AWS_SECRET_ACCESS_KEY`                                       | secret              | Khoá IAM user của Remotion (gọi Lambda).                                                                                |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`                                                           | secret              | R2 API token (Object Read & Write) để Lambda ghi MP4 vào R2.                                                            |
| `REMOTION_LICENSE_KEY`                                                                               | secret, tuỳ chọn    | Remotion license key.                                                                                                   |
| `PUBLIC_BASE_URL`                                                                                    | var                 | Địa chỉ công khai của Worker (không dấu `/` cuối), dùng để tạo URL ký.                                                  |
| `CORS_ALLOWED_ORIGINS`                                                                               | var                 | Danh sách origin của web app.                                                                                           |
| `RENDER_BACKEND`                                                                                     | var                 | `lambda` (mặc định) hoặc `local`.                                                                                       |
| `REMOTION_REGION`, `REMOTION_FUNCTION_NAME`, `REMOTION_SERVE_URL`, `REMOTION_COMPOSITION`            | var                 | Từ lệnh `remotion lambda functions deploy` / `sites create`; composition mặc định `RealEstateVideo`.                    |
| `R2_ENDPOINT`, `R2_BUCKET_NAME`                                                                      | var                 | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` và tên bucket (khớp binding `BUCKET`).                                  |
| `TTS_URL`, `TTS_STORE`                                                                               | var                 | URL Function URL của TTS Lambda; `s3` (Lambda tự đẩy clip lên R2, mặc định) hoặc `inline` (clip trả về trong phản hồi). |
| `POLL_SECONDS`, `MAX_ACTIVE_RENDERS`, `RENDER_TIMEOUT_MINUTES`, `MAX_UPLOAD_BYTES`, `MAX_JSON_BYTES` | var, tuỳ chọn       | Mặc định 5 / 5 / 45 / 26214400 / 1048576.                                                                               |
| `ASSET_URL_MODE`, `R2_PUBLIC_BASE_URL`                                                               | var, tuỳ chọn       | Xem mục ký URL.                                                                                                         |
| `AWS_ENDPOINT_URL_LAMBDA`                                                                            | var, **chỉ để thử** | Trỏ SDK tới Lambda giả (không đặt khi chạy thật).                                                                       |

Bí mật chỉ đi qua `wrangler secret put` (production) hoặc `apps/api/.dev.vars` (cục bộ, đã `.gitignore`; mẫu giả ở `.dev.vars.example`). **Không** ghi bí mật vào `wrangler.toml`.

### TTS Lambda (apps/tts-lambda)

Handler Node 22 (`index.handler`) nhận `POST` từ Function URL (header `x-api-key`) hoặc `Invoke` trực tiếp (bảo vệ bằng IAM): kiểm tra spec, chạy `addVoiceover` (Piper hoặc FPT.AI + ffmpeg), tạo SRT (kèm dòng ghi công CC BY của Piper), rồi đẩy clip `.m4a` lên R2 qua S3 API (`aws4fetch`, SigV4, path-style) hoặc trả inline. Lỗi trả `{ error: { code, message, retryable } }` để Worker biết thử lại hay không (FPT.AI hết hạn mức/mạng/hết giờ = `retryable`).

Đóng gói (`scripts/package.mjs`): bundle handler bằng esbuild (≈ 0,8 MB), ghép `bin/piper/`, `voices/`, `bin/ffmpeg`, `bin/ffprobe`, in sha256, tạo `out/lambda/tts-lambda.zip` (file thực thi mode 0755) và `ENV.txt`. **Repo không tải bản Linux của Piper, ffmpeg hay giọng đọc**: bạn tải về rồi trỏ script vào.

| Cần tải                                                   | Nguồn                                                                                                                                                       | Kiểm tra                                                                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Piper Linux x86_64 (`piper_linux_x86_64.tar.gz`, 25,2 MB) | GitHub `rhasspy/piper`, release `2023.11.14-2`, tệp `piper_linux_x86_64.tar.gz`; giải nén ra thư mục `piper/`                                               | sha256 **chưa biết**: script in ra, bạn ghi lại và thêm vào `PINNED` trong `scripts/package.mjs`.                                   |
| Giọng `vi_VN-vais1000-medium.onnx` (+ `.onnx.json`)       | Hugging Face `rhasspy/piper-voices`, `vi/vi_VN/vais1000/medium/`; tạo tệp `.compat.onnx.json` như `npm run setup:piper` (xem `tools/piper/setup-piper.mjs`) | `.onnx` sha256 `0567643f67b8329a46b3f0b549befc58e1e7e21ef558677768068d23a41d8471` (đã ghim trong script, sai thì từ chối đóng gói). |
| ffmpeg + ffprobe Linux x86_64 (bản static)                | ví dụ johnvansickle.com/ffmpeg (bản `release` amd64) hoặc BtbN builds                                                                                       | Bạn tự chọn bản và ghi sha256.                                                                                                      |

```powershell
npm run build
npm run package -w @geovideo/tts-lambda -- --piper-dir C:\dl\piper --voices-dir C:\dl\voices --ffmpeg C:\dl\ffmpeg --ffprobe C:\dl\ffprobe
# thử mà chưa có nhị phân Linux: npm run package -w @geovideo/tts-lambda -- --handler-only
```

Zip sẽ khoảng 150-200 MB (giọng ~60 MB + ffmpeg ~80 MB + Piper): **vượt 50 MB nên phải tải lên qua S3** (`aws lambda update-function-code --s3-bucket ... --s3-key ...`), giới hạn 250 MB khi giải nén (nếu vượt, dùng container image). Con số này là ước tính, chưa đo vì chưa có tệp Linux.

### Phần B: các bước bạn phải làm (checklist)

Mọi giá trị dưới đây là **ví dụ**; thay bằng giá trị của bạn. Không dán khoá vào file hay chat.

**B1. Cloudflare** (cần tài khoản, gói Workers **Paid** vì Queues; kiểm tra giá hiện hành ở trang Cloudflare)

1. `cd apps/api` rồi `npx wrangler login` (mở trình duyệt, bạn đăng nhập).
2. `npx wrangler d1 create geovideo` → chép `database_id` vào `wrangler.toml` (`[[d1_databases]]`).
3. `npx wrangler r2 bucket create geo-video-maps` (đúng tên trong `wrangler.toml`; nếu đổi tên thì sửa `bucket_name` và `R2_BUCKET_NAME`).
4. `npx wrangler queues create geovideo-render` và `npx wrangler queues create geovideo-render-dlq`.
5. Tạo **R2 API token** (Dashboard → R2 → Manage API tokens): quyền **Object Read & Write**, giới hạn ở bucket `geo-video-maps` → ghi lại Access Key ID / Secret. Lấy **Account ID** để điền `R2_ENDPOINT = "https://<ACCOUNT_ID>.r2.cloudflarestorage.com"` trong `wrangler.toml`.
6. `npx wrangler d1 migrations apply geovideo --remote`.
7. Bí mật (mỗi lệnh sẽ hỏi giá trị): `npx wrangler secret put API_KEY` (tạo bằng `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`), `ASSET_SIGNING_SECRET`, `TTS_SECRET` (cùng giá trị sẽ đặt ở Lambda), `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, và sau bước B2: `REMOTION_AWS_ACCESS_KEY_ID`, `REMOTION_AWS_SECRET_ACCESS_KEY` (+ `REMOTION_LICENSE_KEY` nếu có).
8. Sửa `[vars]` trong `wrangler.toml`: `CORS_ALLOWED_ORIGINS` (origin của web app), `REMOTION_*`, `TTS_URL`; lần deploy đầu để `PUBLIC_BASE_URL` tạm, sau khi biết địa chỉ `*.workers.dev` (hoặc route tên miền riêng) thì sửa lại cho đúng rồi deploy lại.
9. `npm run deploy -w @geovideo/api`. Kiểm tra: `curl https://<worker>/health`.

**B2. AWS + Remotion Lambda** (khuyến nghị vùng `ap-southeast-1` Singapore, gần Việt Nam; cần tài khoản AWS; **vùng và quota Lambda mới của tài khoản mới thường chỉ 10 lượt chạy đồng thời**: xin tăng bằng `npx remotion lambda quotas increase`)

Chạy trong `apps/studio` (nơi có `remotion` cùng phiên bản 4.0.548; `@remotion/lambda@4.0.548` đã cài ở `apps/api`, chạy lệnh qua `npx` từ thư mục đó hoặc từ gốc repo):

1. Chính sách IAM theo tài liệu Remotion: `npx remotion lambda policies role` (in JSON policy cho **role** `remotion-lambda-role`) và `npx remotion lambda policies user` (policy cho **user** `remotion-user`). Tạo role, user, gắn policy trong IAM console; tạo access key cho user.
2. Đặt biến môi trường của terminal đang chạy lệnh (PowerShell): `$env:REMOTION_AWS_ACCESS_KEY_ID = "..."; $env:REMOTION_AWS_SECRET_ACCESS_KEY = "..."`. Kiểm tra: `npx remotion lambda policies validate`.
3. Triển khai hàm render: `npx remotion lambda functions deploy --region=ap-southeast-1` (có thể thêm `--memory`, `--disk`, `--timeout`; bản đồ WebGL phần mềm nặng, gợi ý thử `--memory=3008 --disk=4096 --timeout=240` nhưng **đây là suy đoán chưa đo**). Ghi lại **tên hàm** → `REMOTION_FUNCTION_NAME`.
4. Triển khai site (bundle Studio): `npm run build` ở gốc repo, rồi trong `apps/studio`: `npx remotion lambda sites create src/index.ts --site-name=geovideo --region=ap-southeast-1`. Ghi lại **Serve URL** → `REMOTION_SERVE_URL`. Phải tạo lại site mỗi khi đổi mã scene/template.
5. Đặt hai khoá IAM làm secret của Worker (B1.7).

**B3. TTS Lambda** (AWS, cùng vùng)

1. Tải 3 thứ ở bảng trên, chạy script đóng gói, ghi sha256 Piper/ffmpeg.
2. Tải zip lên một bucket S3 của bạn. Tạo hàm Lambda: runtime **Node.js 22.x**, kiến trúc **x86_64**, handler `index.handler`, bộ nhớ 2048 MB, timeout 300 s (tối đa 900 s; FPT.AI chậm thì tăng), ephemeral storage 1024 MB; mã lấy từ S3.
3. Biến môi trường: nội dung `ENV.txt` (đặt `TTS_SECRET` = secret ở B1.7, `R2_*` = token ở B1.5, tuỳ chọn `FPT_AI_API_KEY`).
4. Bật **Function URL** (auth type `NONE`: bảo vệ bằng header `x-api-key`, hàm tự kiểm tra hằng thời gian; hoặc `AWS_IAM` + ký SigV4 nếu bạn thêm vào adapter). Chép URL → `TTS_URL` trong `wrangler.toml`, deploy lại Worker.
5. Thử: `curl -s -X POST <TTS_URL> -H "x-api-key: <TTS_SECRET>" -H "content-type: application/json" -d "{}"` phải trả 400 `invalid_request` (không phải 401).

**B4. Thử toàn tuyến**: tạo project, tải ảnh lên, `POST /projects/:id/renders` với `{ "quality": "preview720" }`, thăm dò `GET /renders/:id`. Nếu `lambda` lỗi, xem `lambda.renderId` + `bucket` trong phản hồi và log CloudWatch (`cloudWatchLogs` của Remotion). Đo thời gian/chi phí thật của một video có bản đồ (chưa ai đo).

### Chi phí (ước lượng, chưa kiểm chứng)

- **Remotion Lambda**: ví dụ chi phí trong tài liệu Remotion cho video 1 phút khoảng **$0,017-0,021** tiền Lambda/S3. **Con số này không áp cho video của ta**: scene bản đồ MapLibre/WebGL chạy trên `swangle` (đồ hoạ phần mềm) có thể chậm hơn nhiều, nên cần đo thật (thời gian mỗi khung, số hàm đồng thời, bộ nhớ).
- **Giấy phép Remotion**: xem mục trên (Automators ≈ $0,01 mỗi render, tối thiểu $100/tháng cho nhóm >= 4 người; tự kiểm tra).
- **Cloudflare**: Workers Paid (cần cho Queues), D1 và R2 có hạn mức miễn phí; R2 **không tính phí egress**. Kiểm tra bảng giá hiện hành.
- **TTS Lambda**: vài giây mỗi video (Piper rất nhẹ), phần lớn thời gian là ffmpeg và chờ FPT.AI; FPT.AI tính theo gói của bạn.
- **Bản đồ ở quy mô lớn** (tương lai): tile OpenFreeMap công cộng không hợp cho tải nặng. Phương án sau này: tự lưu **PMTiles** trên R2 (một file, truy cập theo Range, không egress) và trỏ `mapStyleUrl` tới style dùng PMTiles; chưa làm.

### Đã kiểm chứng / chưa kiểm chứng

**Đã chạy thật trên máy này**: 130 test của API (đơn vị + tích hợp với SQLite/R2 giả lập trong bộ nhớ), 21 test của TTS Lambda (kèm Piper Windows thật), 10 test của dịch vụ render local, 4 của `cloud-contract`; `wrangler deploy --dry-run` (Worker ≈ 3,9 MB, 616 KiB gzip); `wrangler dev` thật (workerd, D1/R2/Queues giả lập của Miniflare) chạy trọn luồng: xem `e2e:local` ở trên.

**Chưa kiểm chứng**: mọi thứ chạm AWS/Cloudflare thật (Remotion Lambda thật, S3 API của R2, Queues/D1 trên máy chủ Cloudflare, Function URL, cron), `swangle` với bản đồ, bản Piper/ffmpeg Linux trong Lambda (chưa tải), `envVariables`/kích thước payload thật, FPT.AI thật qua Lambda, cách web app thực dùng API. `@cloudflare/vitest-pool-workers` (0.23) cần vitest 4 trong khi repo dùng vitest 5, và API Miniflare v5 beta chưa ổn định, nên test API chạy bằng vitest thường + SQLite (`node:sqlite`, cùng động cơ với D1) + R2 giả trong bộ nhớ; phần giả lập D1/R2/Queues thật của Cloudflare được phủ bởi `e2e:local`.
