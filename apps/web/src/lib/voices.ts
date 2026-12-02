/** Voices the render service knows (mirrors @geovideo/voiceover; the browser must not import its Node code). */

export interface VoiceOption {
  provider: 'piper' | 'fptai';
  id: string;
  label: string;
}

export const PIPER_VOICES: readonly VoiceOption[] = [
  {
    provider: 'piper',
    id: 'vi_VN-vais1000-medium',
    label: 'Piper - giọng Việt (miễn phí, chạy trên máy chủ)',
  },
];

export const FPTAI_VOICES: readonly VoiceOption[] = [
  { provider: 'fptai', id: 'banmai', label: 'Ban Mai - nữ, miền Bắc' },
  { provider: 'fptai', id: 'lannhi', label: 'Lan Nhi - nữ, miền Nam' },
  { provider: 'fptai', id: 'leminh', label: 'Lê Minh - nam, miền Bắc' },
  { provider: 'fptai', id: 'myan', label: 'Mỹ An - nữ, miền Trung' },
  { provider: 'fptai', id: 'thuminh', label: 'Thu Minh - nữ, miền Bắc' },
  { provider: 'fptai', id: 'giahuy', label: 'Gia Huy - nam, miền Trung' },
  { provider: 'fptai', id: 'linhsan', label: 'Linh San - nữ, miền Nam' },
];

export const DEFAULT_VOICE: VoiceOption = PIPER_VOICES[0] as VoiceOption;

export const voicesOf = (provider: 'piper' | 'fptai'): readonly VoiceOption[] =>
  provider === 'fptai' ? FPTAI_VOICES : PIPER_VOICES;

export const PROVIDER_LABEL: Record<'piper' | 'fptai', string> = {
  piper: 'Piper (miễn phí)',
  fptai: 'FPT.AI (trả phí, cần khoá của máy chủ)',
};
