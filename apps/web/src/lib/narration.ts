/** Spoken-length hints for scene narration (Vietnamese is read at roughly 2.5 words per second). */

export const RECOMMENDED_WORDS_PER_SEC = 2.5;
/** Above this the voice-over is too fast (the AI script builder warns at the same value). */
export const HARD_WORDS_PER_SEC = 3;

/** Words of a Vietnamese text: whitespace separated tokens that contain a letter or a digit. */
export function countWords(text: string | undefined): number {
  if (!text) return 0;
  return text.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t)).length;
}

export type NarrationLevel = 'empty' | 'ok' | 'tight' | 'over';

export interface NarrationStats {
  words: number;
  wordsPerSec: number;
  /** Most words that stay within 2.5 words per second for this duration. */
  maxWords: number;
  level: NarrationLevel;
  /** Shortest scene duration (seconds, 0.5 step) that keeps the narration within 2.5 words/second. */
  suggestedSec: number;
}

export function narrationStats(text: string | undefined, durationSec: number): NarrationStats {
  const words = countWords(text);
  const dur = durationSec > 0 ? durationSec : 0.5;
  const wordsPerSec = words / dur;
  let level: NarrationLevel = 'ok';
  if (words === 0) level = 'empty';
  else if (wordsPerSec > HARD_WORDS_PER_SEC) level = 'over';
  else if (wordsPerSec > RECOMMENDED_WORDS_PER_SEC) level = 'tight';
  return {
    words,
    wordsPerSec: Math.round(wordsPerSec * 100) / 100,
    maxWords: Math.floor(dur * RECOMMENDED_WORDS_PER_SEC),
    level,
    suggestedSec: Math.max(0.5, Math.ceil((words / RECOMMENDED_WORDS_PER_SEC) * 2) / 2),
  };
}

export function narrationHint(stats: NarrationStats): string {
  const wps = String(stats.wordsPerSec).replace('.', ',');
  switch (stats.level) {
    case 'empty':
      return 'Chưa có lời đọc: scene này sẽ im lặng.';
    case 'ok':
      return `${stats.words} từ, ${wps} từ/giây: vừa tốc độ đọc.`;
    case 'tight':
      return `${stats.words} từ, ${wps} từ/giây: hơi nhanh (nên không quá 2,5 từ/giây, tối đa ${stats.maxWords} từ).`;
    case 'over':
      return `${stats.words} từ, ${wps} từ/giây: quá nhanh. Rút gọn còn ${stats.maxWords} từ hoặc kéo dài scene tới ${String(stats.suggestedSec).replace('.', ',')} giây.`;
  }
}
