# GeoVideo Maps

Ứng dụng web tạo video marketing bất động sản (thị trường Việt Nam) nhanh bằng AI: hiệu ứng bản đồ/địa lý (zoom từ quả địa cầu vào vị trí dự án, tuyến kết nối tiện ích, v.v.), ảnh dự án và giọng đọc.

Hợp đồng trung tâm giữa trình soạn thảo, AI và MCP server là một file JSON gọi là **VideoSpec** (xem `packages/scene-spec`).

## Cấu trúc thư mục

```
GEO-VIDEO-MAPS/
├─ apps/
│  ├─ render-worker/      # @geovideo/render-worker: VideoSpec -> MP4 (CLI + API, Node)
│  ├─ mcp-server/         # @geovideo/mcp-server: MCP server (stdio) để Claude viết/xem trước/render video; src/ (tools, hàng đợi, an toàn đường dẫn), scripts/smoke.mjs
│  └─ studio/             # @geovideo/studio: dự án Remotion (Studio xem trước + render still)
│     ├─ public/sample/   # tài nguyên mẫu (SVG tự vẽ + nhạc nền .m4a), phục vụ qua staticFile
│     ├─ scripts/         # copy-maplibre-worker.mjs, make-sample-music.mjs (sinh nhạc nền mẫu)
│     ├─ src/             # index.ts (registerRoot), Root.tsx (RealEstateVideo, GlobeZoomOnly, LocationOnly, ConnectivityOnly)
│     └─ remotion.config.ts
├─ packages/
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
