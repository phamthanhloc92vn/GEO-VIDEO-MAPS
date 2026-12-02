import type { SpecError } from '@geovideo/scene-spec';
import type { BriefIssue } from './brief.js';

/** Exit codes of the CLI. */
export const EXIT_OK = 0;
export const EXIT_INVALID_INPUT = 1;
export const EXIT_NO_CREDENTIALS = 2;
export const EXIT_API_ERROR = 3;

export class AiScriptError extends Error {
  readonly exitCode: number = EXIT_API_ERROR;
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The brief file does not match the schema. */
export class BriefError extends AiScriptError {
  override readonly exitCode = EXIT_INVALID_INPUT;
  constructor(readonly issues: readonly BriefIssue[]) {
    super(`Brief không hợp lệ:\n${issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')}`);
  }
}

/** The project address could not be geocoded (add `location` to the brief). */
export class ProjectLocationError extends AiScriptError {
  override readonly exitCode = EXIT_INVALID_INPUT;
}

/** Even after the repair round the draft does not make a valid VideoSpec. */
export class SpecInvalidError extends AiScriptError {
  override readonly exitCode = EXIT_INVALID_INPUT;
  constructor(readonly issues: readonly SpecError[]) {
    super(
      `Không dựng được VideoSpec hợp lệ từ bản nháp (đã thử sửa 1 lần):\n${issues
        .map((i) => `  ${i.path}: ${i.message}`)
        .join('\n')}`,
    );
  }
}

/** No Anthropic credentials, or they were rejected (401). */
export class CredentialsError extends AiScriptError {
  override readonly exitCode = EXIT_NO_CREDENTIALS;
}

/** The model refused (stop_reason "refusal"), also after the server-side fallbacks. */
export class RefusalError extends AiScriptError {
  override readonly exitCode = EXIT_API_ERROR;
  constructor(readonly category: string | null | undefined) {
    super(
      `Claude từ chối tạo kịch bản${category ? ` (nhóm: ${category})` : ''}. ` +
        'Hãy kiểm tra lại nội dung brief rồi thử lại.',
    );
  }
}

/** The response was cut off by max_tokens. */
export class MaxTokensError extends AiScriptError {
  override readonly exitCode = EXIT_API_ERROR;
  constructor(readonly maxTokens: number) {
    super(
      `Phản hồi của Claude bị cắt vì chạm giới hạn ${maxTokens} token. ` +
        'Hãy rút gọn brief (ít ảnh/tiện ích hơn) rồi thử lại.',
    );
  }
}

/** Rate limit, overload, network or any other API failure. */
export class ApiRequestError extends AiScriptError {
  override readonly exitCode = EXIT_API_ERROR;
}

/** The model answered but not with a usable draft. */
export class DraftParseError extends AiScriptError {
  override readonly exitCode = EXIT_API_ERROR;
}
