/** Error with an HTTP status, a machine-readable code and a Vietnamese message. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const unauthorized = () =>
  new ApiError(
    401,
    'unauthorized',
    'Thiếu hoặc sai khoá API. Gửi header "Authorization: Bearer <API_KEY>".',
  );
export const forbidden = (message = 'Không có quyền truy cập tài nguyên này.') =>
  new ApiError(403, 'forbidden', message);
export const notFound = (what: string) => new ApiError(404, 'not_found', `Không tìm thấy ${what}.`);
export const badRequest = (code: string, message: string, details?: unknown) =>
  new ApiError(400, code, message, details);
export const conflict = (code: string, message: string) => new ApiError(409, code, message);
export const tooLarge = (maxBytes: number) =>
  new ApiError(
    413,
    'payload_too_large',
    `Dữ liệu gửi lên quá lớn (tối đa ${Math.floor(maxBytes / 1024 / 1024) || 1} MB).`,
    { maxBytes },
  );
export const unsupportedMedia = (message: string) =>
  new ApiError(415, 'unsupported_media_type', message);
export const unprocessable = (code: string, message: string, details?: unknown) =>
  new ApiError(422, code, message, details);
export const tooManyRequests = (message: string) =>
  new ApiError(429, 'too_many_active_renders', message);
export const misconfigured = (message: string) =>
  new ApiError(500, 'misconfigured', `Máy chủ chưa được cấu hình đúng: ${message}`);

/** The machine retries these (network blips, throttling, 5xx) with a backoff. */
export class RetryableError extends Error {
  constructor(
    message: string,
    readonly code = 'transient_error',
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'RetryableError';
  }
}

/** The machine fails the render at once (invalid spec, access denied, a render that crashed). */
export class PermanentError extends Error {
  constructor(
    message: string,
    readonly code = 'render_failed',
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'PermanentError';
  }
}
