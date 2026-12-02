import type { LngLat, VideoSpec } from '@geovideo/scene-spec';

/** Typed client for apps/api. The key is only ever put in the `Authorization` header. */

// ------------------------------------------------------------------ types (what the API returns)

export type RenderState = 'queued' | 'voiceover' | 'rendering' | 'done' | 'failed' | 'cancelled';
export type Quality = 'preview720' | 'full';

export interface RenderOutput {
  name: string;
  sizeBytes: number;
  contentType: string;
  /** Signed, valid for about an hour. */
  url: string;
}

export interface RenderView {
  id: string;
  projectId: string;
  state: RenderState;
  progress: number;
  stage: string | null;
  backend: string;
  quality: Quality;
  voiceover: boolean;
  cancelRequested: boolean;
  outputs: { mp4?: RenderOutput; srt?: RenderOutput; preview?: RenderOutput };
  info: {
    durationSec?: number;
    width?: number;
    height?: number;
    sizeBytes?: number;
    changes?: { sceneId: string; fromSec: number; toSec: number; reason: string }[];
    credits?: string[];
  } | null;
  error: { code: string | null; message: string } | null;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  lastRender: { id: string; state: RenderState; progress: number; updatedAt: number } | null;
}

export interface ProjectRecord {
  id: string;
  name: string;
  spec: VideoSpec;
  brief: unknown;
  createdAt: number;
  updatedAt: number;
}

export interface AssetView {
  id: string;
  projectId: string;
  kind: 'image' | 'video' | 'audio' | 'logo' | 'floorplan';
  name: string | null;
  contentType: string;
  sizeBytes: number;
  createdAt: number;
  /** What goes in `spec.assets[].url`. */
  specUrl: string;
  /** Signed URL (1 hour) to look at the file. */
  previewUrl: string;
}

export interface Health {
  ok: boolean;
  service?: string;
  time?: string;
  renderBackends?: string[];
  defaultBackend?: string;
  tts?: boolean;
  assetUrlMode?: string;
}

export interface GeoPlace {
  lngLat: LngLat;
  displayName: string;
  class: string;
  type: string;
  importance: number;
}

export interface RouteWarning {
  sceneId: string;
  destinationIndex: number;
  destination: string;
  message: string;
}

export interface CreateRenderOptions {
  voiceover?: boolean;
  voiceProvider?: 'piper' | 'fptai';
  voice?: string;
  voiceSpeed?: number;
  quality?: Quality;
}

// ------------------------------------------------------------------ errors

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
  /** The request never got an HTTP answer (offline, DNS, CORS blocked). */
  get isNetwork(): boolean {
    return this.status === 0;
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  apiKey: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
  XMLHttpRequest?: typeof XMLHttpRequest;
}

export interface UploadProgress {
  loaded: number;
  total: number;
}

// ------------------------------------------------------------------ client

export class ApiClient {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly doFetch: typeof fetch;
  private readonly Xhr: typeof XMLHttpRequest | undefined;

  constructor(options: ApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.doFetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.Xhr =
      options.XMLHttpRequest ??
      (typeof XMLHttpRequest === 'undefined' ? undefined : XMLHttpRequest);
  }

  /** Never include the key in anything printed: the instance does not expose it. */
  toJSON(): { baseUrl: string } {
    return { baseUrl: this.baseUrl };
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { authorization: `Bearer ${this.apiKey}`, ...extra };
  }

  private async request<T>(
    method: string,
    path: string,
    options: { body?: unknown; signal?: AbortSignal; auth?: boolean } = {},
  ): Promise<T> {
    const init: RequestInit = {
      method,
      headers:
        options.auth === false
          ? options.body === undefined
            ? {}
            : { 'content-type': 'application/json' }
          : this.headers(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.signal ? { signal: options.signal } : {}),
      cache: 'no-store',
      credentials: 'omit',
    };
    let res: Response;
    try {
      res = await this.doFetch(`${this.baseUrl}${path}`, init);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new ApiRequestError(0, 'network', 'Không kết nối được tới API.');
    }
    return parseResponse<T>(res);
  }

  health(options: { signal?: AbortSignal; auth?: boolean } = {}): Promise<Health> {
    return this.request<Health>('GET', '/health', options);
  }

  async listProjects(signal?: AbortSignal): Promise<ProjectSummary[]> {
    const r = await this.request<{ projects: ProjectSummary[] }>('GET', '/projects?limit=100', {
      ...(signal ? { signal } : {}),
    });
    return r.projects;
  }

  getProject(id: string, signal?: AbortSignal) {
    return this.request<{ project: ProjectRecord; assets: AssetView[] }>(
      'GET',
      `/projects/${encodeURIComponent(id)}`,
      signal ? { signal } : {},
    );
  }

  createProject(body: { name: string; id?: string; spec?: unknown; brief?: unknown }) {
    return this.request<{ project: ProjectRecord; warnings: string[] }>('POST', '/projects', {
      body,
    });
  }

  updateProject(id: string, body: { name?: string; spec?: unknown; brief?: unknown }) {
    return this.request<{ project: ProjectRecord; warnings: string[] }>(
      'PUT',
      `/projects/${encodeURIComponent(id)}`,
      { body },
    );
  }

  /** Uploads with progress (XMLHttpRequest: fetch has no upload progress events). */
  uploadAsset(
    projectId: string,
    file: File,
    kind: 'image' | 'logo' | 'floorplan' | undefined,
    onProgress?: (p: UploadProgress) => void,
    signal?: AbortSignal,
  ): Promise<{ asset: AssetView; specAsset: { id: string; kind: string; url: string } }> {
    const Xhr = this.Xhr;
    if (!Xhr) return Promise.reject(new ApiRequestError(0, 'network', 'Trình duyệt không hỗ trợ.'));
    return new Promise((resolve, reject) => {
      const xhr = new Xhr();
      const form = new FormData();
      form.append('file', file, file.name);
      if (kind) form.append('kind', kind);
      xhr.open('POST', `${this.baseUrl}/projects/${encodeURIComponent(projectId)}/assets`);
      xhr.setRequestHeader('authorization', `Bearer ${this.apiKey}`);
      xhr.responseType = 'text';
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress?.({ loaded: e.loaded, total: e.total });
      };
      xhr.onerror = () => reject(new ApiRequestError(0, 'network', 'Không kết nối được tới API.'));
      xhr.ontimeout = () => reject(new ApiRequestError(0, 'network', 'Quá thời gian tải lên.'));
      xhr.onabort = () => reject(new DOMException('aborted', 'AbortError'));
      xhr.onload = () => {
        try {
          const body = xhr.responseText === '' ? null : (JSON.parse(xhr.responseText) as unknown);
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(body as never);
          } else {
            reject(errorFrom(xhr.status, body));
          }
        } catch {
          reject(
            new ApiRequestError(xhr.status, 'bad_response', 'API trả về dữ liệu không đọc được.'),
          );
        }
      };
      signal?.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.send(form);
    });
  }

  async createRender(
    projectId: string,
    options: CreateRenderOptions,
  ): Promise<{ renderId: string }> {
    return this.request('POST', `/projects/${encodeURIComponent(projectId)}/renders`, {
      body: options,
    });
  }

  async getRender(id: string, signal?: AbortSignal): Promise<RenderView> {
    const r = await this.request<{ render: RenderView }>(
      'GET',
      `/renders/${encodeURIComponent(id)}`,
      signal ? { signal } : {},
    );
    return r.render;
  }

  async cancelRender(id: string): Promise<RenderView> {
    const r = await this.request<{ render: RenderView }>(
      'POST',
      `/renders/${encodeURIComponent(id)}/cancel`,
    );
    return r.render;
  }

  async listRenders(projectId: string, signal?: AbortSignal): Promise<RenderView[]> {
    const r = await this.request<{ renders: RenderView[] }>(
      'GET',
      `/projects/${encodeURIComponent(projectId)}/renders?limit=20`,
      signal ? { signal } : {},
    );
    return r.renders;
  }

  async searchPlaces(
    q: string,
    near?: LngLat,
    radiusKm?: number,
    signal?: AbortSignal,
  ): Promise<GeoPlace[]> {
    const params = new URLSearchParams({ q });
    if (near) params.set('near', `${near[0]},${near[1]}`);
    if (radiusKm !== undefined) params.set('radiusKm', String(radiusKm));
    const r = await this.request<{ results: GeoPlace[] }>('GET', `/geo/search?${params}`, {
      ...(signal ? { signal } : {}),
    });
    return r.results;
  }

  resolveRoutes(spec: VideoSpec, options: { force?: boolean; sceneId?: string } = {}) {
    return this.request<{
      spec: VideoSpec;
      resolved: number;
      skipped: number;
      warnings: RouteWarning[];
    }>('POST', '/geo/routes', { body: { spec, ...options } });
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let body: unknown = null;
  if (text !== '') {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (res.ok) {
    if (body === null) {
      throw new ApiRequestError(
        res.status,
        'bad_response',
        'Địa chỉ này trả về dữ liệu không phải JSON: có thể đây không phải địa chỉ của API.',
      );
    }
    return body as T;
  }
  throw errorFrom(res.status, body);
}

function errorFrom(status: number, body: unknown): ApiRequestError {
  const e = (body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)
    ?.error;
  if (e && typeof e.code === 'string') {
    return new ApiRequestError(
      status,
      e.code,
      typeof e.message === 'string' ? e.message : '',
      e.details,
    );
  }
  return new ApiRequestError(status, 'http_error', `API trả về lỗi HTTP ${status}.`);
}

// ------------------------------------------------------------------ friendly messages

const MESSAGES: Record<string, string> = {
  unauthorized: 'Khoá API sai hoặc thiếu. Vào màn hình Kết nối để nhập lại khoá.',
  forbidden: 'Liên kết không còn hiệu lực hoặc không có quyền. Tải lại trang để lấy liên kết mới.',
  not_found: 'Không tìm thấy mục này. Có thể nó đã bị xoá.',
  project_exists: 'Mã dự án này đã có. Đổi tên hoặc bỏ trống để hệ thống tự đặt mã.',
  invalid_spec: 'Thiết kế video chưa hợp lệ. Xem danh sách lỗi bên dưới và sửa từng mục.',
  invalid_brief: 'Thông tin dự án (brief) chưa hợp lệ.',
  invalid_body: 'Dữ liệu gửi lên chưa hợp lệ.',
  invalid_json: 'Nội dung gửi lên không phải JSON hợp lệ.',
  payload_too_large: 'Dữ liệu quá lớn so với giới hạn của máy chủ.',
  unsupported_media_type: 'Chỉ nhận ảnh (JPG, PNG, WebP, SVG) hoặc âm thanh (MP3, M4A, WAV).',
  empty_file: 'File rỗng. Chọn file khác.',
  missing_asset: 'Video đang dùng ảnh/âm thanh chưa tải lên. Tải file lên ở tab Tài nguyên.',
  tts_unavailable:
    'Máy chủ chưa cấu hình dịch vụ giọng đọc. Tắt "Lời đọc" để render không có giọng, hoặc nhờ quản trị viên cấu hình.',
  backend_unavailable:
    'Máy chủ chưa cấu hình nơi render. Nhờ quản trị viên kiểm tra cấu hình render (Remotion Lambda hoặc render local).',
  invalid_voice: 'Cài đặt giọng đọc chưa hợp lệ (tốc độ chỉ dùng được với giọng FPT.AI).',
  too_many_active_renders: 'Đang có quá nhiều video được render cùng lúc. Chờ một lúc rồi thử lại.',
  already_finished: 'Lượt render này đã kết thúc.',
  geocode_unavailable: 'Dịch vụ tìm địa chỉ đang bận. Thử lại sau ít phút.',
  invalid_query: 'Nhập ít nhất 2 ký tự để tìm địa chỉ.',
  too_many_routes: 'Quá nhiều điểm đến trong một lần. Lấy đường đi theo từng scene.',
  scene_not_found: 'Không tìm thấy scene kết nối này.',
  internal_error: 'Máy chủ gặp lỗi. Thử lại sau ít phút.',
};

/** Vietnamese, actionable text for any error thrown by the client (never contains the key). */
export function friendlyError(
  error: unknown,
  ctx: { origin?: string; baseUrl?: string } = {},
): string {
  if (!(error instanceof ApiRequestError)) {
    return error instanceof Error && error.message ? error.message : 'Đã có lỗi không xác định.';
  }
  if (error.isNetwork) {
    const where = ctx.baseUrl ? ` (${ctx.baseUrl})` : '';
    const origin = ctx.origin ? ` ${ctx.origin}` : ' của trang này';
    return (
      `Không kết nối được tới API${where}. Kiểm tra địa chỉ API, kết nối mạng và API đã chạy chưa. ` +
      `Nếu API vẫn chạy, quản trị viên cần thêm origin${origin} vào CORS_ALLOWED_ORIGINS của API.`
    );
  }
  if (error.code === 'misconfigured') {
    const detail = error.message.replace(/^Máy chủ chưa được cấu hình đúng:?\s*/, '').trim();
    return (
      'Máy chủ API chưa được cấu hình xong' +
      (detail ? `: ${detail}` : '') +
      '. Quản trị viên cần đặt các bí mật (API_KEY, ASSET_SIGNING_SECRET) bằng "wrangler secret put" hoặc file .dev.vars khi chạy thử.'
    );
  }
  if (error.code === 'payload_too_large') {
    const max = (error.details as { maxBytes?: number } | undefined)?.maxBytes;
    return max
      ? `File quá lớn (tối đa ${Math.floor(max / 1024 / 1024)} MB).`
      : (MESSAGES['payload_too_large'] as string);
  }
  if (error.code === 'bad_response') return error.message;
  const known = MESSAGES[error.code];
  if (known) return known;
  if (error.status >= 500) return MESSAGES['internal_error'] as string;
  return error.message || `Lỗi ${error.status}.`;
}
