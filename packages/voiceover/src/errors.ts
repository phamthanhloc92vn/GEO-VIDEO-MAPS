export type VoiceoverErrorCode =
  | 'piper-missing'
  | 'piper-failed'
  | 'ffmpeg-failed'
  | 'timeout'
  | 'spawn-failed'
  | 'provider-unavailable'
  | 'invalid-spec'
  | 'clip-too-long'
  | 'fptai-auth'
  | 'fptai-rate-limit'
  | 'fptai-network'
  | 'fptai-http'
  | 'fptai-api'
  | 'fptai-timeout'
  | 'fptai-invalid-input';

/** Error with a machine-readable `code`; messages are Vietnamese (user-facing CLI output). */
export class VoiceoverError extends Error {
  readonly code: VoiceoverErrorCode;
  constructor(code: VoiceoverErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'VoiceoverError';
    this.code = code;
  }
}
