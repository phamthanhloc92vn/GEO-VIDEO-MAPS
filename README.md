# GeoVideo Maps

Ứng dụng web tạo video marketing bất động sản (thị trường Việt Nam) nhanh bằng AI: hiệu ứng bản đồ/địa lý (zoom từ quả địa cầu vào vị trí dự án, tuyến kết nối tiện ích, v.v.), ảnh dự án và giọng đọc.

Hợp đồng trung tâm giữa trình soạn thảo, AI và MCP server là một file JSON gọi là **VideoSpec** (xem `packages/scene-spec`).

## Cấu trúc thư mục

```
GEO-VIDEO-MAPS/
├─ apps/
│  ├─ render-worker/      # @geovideo/render-worker: VideoSpec -> MP4 (CLI + API, Node)
│  └─ studio/             # @geovideo/studio: dự án Remotion (Studio xem trước + render still)
│     ├─ src/             # index.ts (registerRoot), Root.tsx (RealEstateVideo, GlobeZoomOnly)
│     └─ remotion.config.ts
├─ packages/
│  ├─ geo/                # @geovideo/geo: toán địa lý thuần TS (Mercator, haversine, flyTo, sampleCamera)
│  │  ├─ src/             # mercator, distance, easing, flyto, camera-path
│  │  └─ test/            # vitest
│  ├─ templates/          # @geovideo/templates: component React/Remotion (VideoComposition, scene)
│  │  ├─ src/             # metadata, transitions, globe-camera, scenes/ (GlobeZoomInScene thật + placeholder)
│  │  └─ test/            # vitest (logic thuần, không chạy MapLibre)
│  └─ scene-spec/         # @geovideo/scene-spec: schema zod, kiểu TS, tiện ích cho VideoSpec
│     ├─ src/             # schema, parseVideoSpec, getSceneTimeline, resolveDimensions...
│     │  └─ examples/     # can-ho-mau.json: VideoSpec mẫu (export thành exampleSpec)
│     └─ test/            # vitest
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
npx remotion still src/index.ts RealEstateVideo out/full-f650.png --frame=650
# hoặc: npm run still -w @geovideo/studio -- GlobeZoomOnly out/x.png --frame=0
```

- Composition: `RealEstateVideo` (toàn bộ video từ `exampleSpec`) và `GlobeZoomOnly` (chỉ scene địa cầu, 8 giây).
- WebGL trong Chrome headless trên Windows: `remotion.config.ts` đặt `Config.setChromiumOpenGlRenderer('angle')` (đã kiểm chứng chạy tốt).
- Bản đồ nền mặc định: OpenFreeMap (`https://tiles.openfreemap.org/styles/liberty`, không cần API key), cấu hình ở `packages/templates/src/map-config.ts`. Dòng ghi nguồn "© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors" được vẽ thành overlay và bắt buộc phải giữ.
- Chỉ scene `globe_zoom_in` là bản thật; 7 loại scene còn lại hiện là thẻ tiêu đề placeholder (không tải ảnh).

## Quy tắc timeline (VideoSpec)

Các scene phát nối tiếp nhau. `transition` của một scene chồng lên phần cuối của scene **liền trước** đúng `transition.durationSec` giây: `start[i] = end[i-1] - transition.durationSec`. Transition của scene đầu tiên bị bỏ qua; `type: "none"` là cắt thẳng (không chồng). Tổng thời lượng = tổng `durationSec` trừ tổng phần chồng.

## Lộ trình giai đoạn 1

- [x] **Bước 1 - `scene-spec`**: schema VideoSpec (zod v4), validate, timeline, JSON Schema, ví dụ.
- [x] **Bước 2 - `geo`**: Web Mercator, khoảng cách/vòng bán kính, easing, flyTo (van Wijk & Nuij) và nội suy đường đi camera.
- [x] **Bước 3 - Template globe-zoom**: `@geovideo/templates` + `apps/studio` (Remotion 4, MapLibre GL JS 6, globe projection, nền OpenFreeMap). Xem trước bằng Remotion Studio.
- [x] **Bước 4 - Render worker local**: `apps/render-worker` xuất MP4 từ VideoSpec bằng `@remotion/bundler` + `@remotion/renderer` (headless Chrome + ffmpeg). Xem mục "Render MP4" bên dưới.

## Render MP4 (render worker)

`apps/render-worker` (`@geovideo/render-worker`) là app Node (không phải trình duyệt): validate VideoSpec bằng `parseVideoSpec`, bundle `apps/studio` một lần (cache trong process), rồi `selectComposition` + `renderMedia`. Cần `npm run build` trước, ffmpeg/ffprobe trên PATH và Internet (tile bản đồ, font; lần đầu Remotion tải Chrome Headless Shell ~130 MB).

```bash
npm run build
# render từ file JSON hoặc từ spec mẫu ("example")
npm run render -w @geovideo/render-worker -- --spec example --out out/video.mp4
npm run render -w @geovideo/render-worker -- --spec path/to/spec.json --out out/video.mp4 --concurrency 2 --crf 20
# chỉ scene địa cầu 8 giây
npm run render -w @geovideo/render-worker -- --spec example --composition GlobeZoomOnly --out out/globe.mp4
```

- Đường dẫn `--out` tương đối được tính từ thư mục `apps/render-worker` (npm chạy script trong workspace); `out/` và `*.mp4` đã nằm trong `.gitignore`.
- Spec sai: in danh sách lỗi theo đường dẫn dạng `scenes.2.target.0: ...` và thoát với mã 1, không mở trình duyệt.
- Cài đặt trong `remotion.config.ts` không áp dụng cho Node API, nên worker truyền tường minh: `chromiumOptions: { gl: 'angle' }`, `imageFormat: 'jpeg'`, timeout 90 giây, `overwrite: true`. `mapWorkerUrl` mặc định (từ `defaultProps` của composition) vẫn được giữ khi `inputProps` chỉ có `spec` (Remotion gộp nông defaultProps với inputProps), đã kiểm chứng bằng khung hình có bản đồ thật.
- Concurrency mặc định: `max(1, min(4, nhân_CPU / 2))` (mỗi tab Chrome chạy một map WebGL riêng, nặng GPU/mạng/RAM). Ghi đè bằng `--concurrency`.
- API: `renderVideo({ spec, outPath, compositionId, concurrency, onProgress, signal, crf, codec, mapStyleUrl })`, `probeVideo(path)` (ffprobe), `SpecValidationError`.
- Thời gian đo được (máy 28 luồng, concurrency 4, 1920x1080@30fps): `GlobeZoomOnly` 8 giây (240 khung) khoảng 30 giây, MP4 ~19 MB; `RealEstateVideo` mẫu 48 giây (1440 khung) khoảng 60 giây, MP4 ~17 MB (chỉ 1 scene bản đồ thật, các scene còn lại là placeholder). Chất lượng mặc định CRF 23 cho h264 (số nhỏ hơn = nét hơn, file nặng hơn; đổi bằng `--crf`). Lần chạy đầu thêm thời gian bundle (~20 giây) và tải Chrome.

Kiểm tra end-to-end (không nằm trong `npm test`; render cả hai video, ffprobe và trích khung hình vào `apps/render-worker/out/frames/`):

```bash
npm run e2e -w @geovideo/render-worker
```
