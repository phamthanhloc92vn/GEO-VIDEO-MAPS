import { getSceneTimeline } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';

/**
 * Subtitles WITHOUT forced alignment: a narration is split into short cues and the cues are timed
 * proportionally to their character count across the measured clip duration. This is accurate
 * enough for a steady TTS voice (cue boundaries are typically within ~0.3 s of the real speech)
 * but it is not word-level sync; punctuation weights add a little extra time for the pause the
 * voice makes there. Subtitle text is the ORIGINAL narration ("68 m²"), not the normalized
 * spoken form ("sáu mươi tám mét vuông").
 */

export interface SubtitleCue {
  sceneId: string;
  /** Absolute video time, seconds. */
  startSec: number;
  endSec: number;
  /** One or two lines separated by "\n". */
  text: string;
}

export interface SplitOptions {
  /** Max characters per line (default 42). */
  maxChars?: number;
  /** Max lines per cue (default 2). */
  maxLines?: number;
}

const DEFAULT_MAX_CHARS = 42;
const DEFAULT_MAX_LINES = 2;

/** Extra "characters" of time a trailing punctuation mark adds (the voice pauses there). */
const PAUSE_WEIGHT: Record<string, number> = { '.': 5, '!': 5, '?': 5, ';': 4, ':': 3, ',': 2 };

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** Clauses: split after . ! ? … ; : and commas (the punctuation stays with its clause). */
function splitClauses(text: string): string[] {
  return (clean(text).match(/[^.!?…;:,]+[.!?…;:,]*(?:\s+|$)|[.!?…;:,]+/gu) ?? [])
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
}

/** Splits `text` into two lines of <= maxChars, breaking at the space nearest the middle. */
export function wrapLines(text: string, maxChars = DEFAULT_MAX_CHARS): string[] {
  const t = clean(text);
  if (t.length <= maxChars) return [t];
  const words = t.split(' ');
  let best = -1;
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    if (a.length > maxChars || b.length > maxChars) continue;
    // prefer balanced lines, and a break right after punctuation
    const score = Math.abs(a.length - b.length) - (/[,;:.!?]$/u.test(a) ? 6 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  if (best === -1) return [t]; // caller must split further (more than maxLines * maxChars)
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}

/** Splits a long clause into chunks that each fit `maxLines` lines of `maxChars`. */
function splitLong(text: string, limit: number): string[] {
  const words = clean(text).split(' ');
  const total = words.join(' ').length;
  const parts = Math.max(1, Math.ceil(total / limit));
  const target = total / parts;
  const chunks: string[] = [];
  let current = '';
  for (const w of words) {
    const next = current ? `${current} ${w}` : w;
    const closer = Math.abs(current.length - target) <= Math.abs(next.length - target);
    if (
      current &&
      (next.length > limit || (chunks.length < parts - 1 && next.length > target && closer))
    ) {
      chunks.push(current);
      current = w;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Splits one narration into cue texts (each possibly two lines joined by "\n").
 * Clauses are packed into a cue while it stays within one line (<= maxChars); a clause longer than
 * one line becomes a two-line cue; one longer than maxLines lines is split at word boundaries.
 */
export function splitCueTexts(narration: string, options: SplitOptions = {}): string[] {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const limit = maxChars * maxLines;
  let cues: string[] = [];
  let pending = '';
  const flush = () => {
    if (pending) cues.push(pending);
    pending = '';
  };
  for (const clause of splitClauses(narration)) {
    if (clause.length > maxChars) {
      flush();
      // A clause that needs two lines but is long enough to sit on screen for a long time (more
      // than ~1.4 lines) is split into two one-line cues; otherwise it is one two-line cue.
      const pieces =
        clause.length > limit
          ? splitLong(clause, limit)
          : clause.length > Math.round(maxChars * 1.4)
            ? splitLong(clause, Math.max(maxChars, Math.ceil(clause.length / 2)))
            : [clause];
      cues.push(...pieces);
      continue;
    }
    const joined = pending ? `${pending} ${clause}` : clause;
    if (joined.length <= maxChars) pending = joined;
    else {
      flush();
      pending = clause;
    }
  }
  flush();
  cues = mergeTinyCues(cues, Math.round(maxChars * 0.4), Math.round(maxChars * 1.35), limit);
  return cues.map((c) => {
    const lines = wrapLines(c, maxChars);
    return lines.slice(0, maxLines).join('\n');
  });
}

/**
 * A cue shorter than `tiny` characters would flash by (e.g. "bệnh viện,"): merge it into the
 * shorter neighbour when the result stays within `maxMerged` characters (and within `limit`).
 */
function mergeTinyCues(cues: string[], tiny: number, maxMerged: number, limit: number): string[] {
  const out = [...cues];
  for (let i = 0; i < out.length;) {
    const cue = out[i]!;
    if (cue.length >= tiny || out.length === 1) {
      i++;
      continue;
    }
    const prev = out[i - 1];
    const next = out[i + 1];
    const canPrev =
      prev !== undefined && prev.length + 1 + cue.length <= Math.min(maxMerged, limit);
    const canNext =
      next !== undefined && cue.length + 1 + next.length <= Math.min(maxMerged, limit);
    if (canNext && (!canPrev || next!.length <= prev!.length)) {
      out.splice(i, 2, `${cue} ${next}`);
    } else if (canPrev) {
      out.splice(i - 1, 2, `${prev} ${cue}`);
      i = Math.max(0, i - 1);
    } else {
      i++;
    }
  }
  return out;
}

function weight(cueText: string): number {
  const flat = cueText.replace(/\n/gu, ' ');
  const last = flat.trim().slice(-1);
  return flat.length + (PAUSE_WEIGHT[last] ?? 0);
}

/**
 * Cues for one narration spread over [startSec, startSec + durationSec], contiguous, with
 * duration proportional to character count (+ a small weight for pauses at punctuation).
 */
export function timeCues(
  sceneId: string,
  narration: string,
  startSec: number,
  durationSec: number,
  options: SplitOptions = {},
): SubtitleCue[] {
  const texts = splitCueTexts(narration, options);
  const weights = texts.map(weight);
  const total = weights.reduce((a, b) => a + b, 0);
  if (texts.length === 0 || total <= 0 || durationSec <= 0) return [];
  let acc = 0;
  return texts.map((text, i) => {
    const s = startSec + (acc / total) * durationSec;
    acc += weights[i]!;
    const e =
      i === texts.length - 1 ? startSec + durationSec : startSec + (acc / total) * durationSec;
    return { sceneId, startSec: s, endSec: e, text };
  });
}

type CueSpec = Pick<VideoSpec, 'scenes'> & { meta: Pick<VideoSpec['meta'], 'fps'> };

/**
 * All subtitle cues of a spec, in absolute video time: each narrated scene that has
 * `narrationAudio` is timed from `scene start + offsetSec` over `durationSec`
 * (scene starts from `getSceneTimeline`, so transitions are accounted for).
 */
export function getSubtitleCues(spec: CueSpec, options: SplitOptions = {}): SubtitleCue[] {
  const timeline = getSceneTimeline(spec);
  const cues: SubtitleCue[] = [];
  spec.scenes.forEach((scene, i) => {
    const t = timeline[i];
    const text = scene.narration?.trim();
    const audio = scene.narrationAudio;
    if (!t || !text || !audio) return;
    cues.push(
      ...timeCues(scene.id, text, t.startSec + audio.offsetSec, audio.durationSec, options),
    );
  });
  return cues;
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

/** 3725.5 -> "01:02:05,500" */
export function formatSrtTime(sec: number): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const ms = totalMs % 1000;
  const s = Math.floor(totalMs / 1000) % 60;
  const m = Math.floor(totalMs / 60000) % 60;
  const h = Math.floor(totalMs / 3600000);
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(ms, 3)}`;
}

export interface SrtOptions {
  /** Extra cues appended at the end, e.g. the licence credit over the closing scene. */
  extra?: { startSec: number; endSec: number; text: string }[];
}

/** SubRip text for the cues (1-based index, "HH:MM:SS,mmm --> HH:MM:SS,mmm", blank line between). */
export function toSrt(cues: readonly SubtitleCue[], options: SrtOptions = {}): string {
  // sorted by start time (stable), so an `extra` cue lands where it belongs
  const all = [...cues, ...(options.extra ?? [])].sort((a, b) => a.startSec - b.startSec);
  return all
    .map(
      (c, i) =>
        `${i + 1}\n${formatSrtTime(c.startSec)} --> ${formatSrtTime(c.endSec)}\n${c.text}\n`,
    )
    .join('\n');
}

/** Parses SubRip text back into cues (used by the e2e check and tests). */
export function parseSrt(srt: string): { startSec: number; endSec: number; text: string }[] {
  const blocks = srt
    .replace(/\r\n/gu, '\n')
    .trim()
    .split(/\n{2,}/u);
  const out: { startSec: number; endSec: number; text: string }[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const timeLine = lines.find((l) => l.includes('-->'));
    if (!timeLine) continue;
    const m = /(\d+):(\d{2}):(\d{2}),(\d{3})\s*-->\s*(\d+):(\d{2}):(\d{2}),(\d{3})/u.exec(timeLine);
    if (!m) continue;
    const toSec = (h: string, mi: string, s: string, ms: string) =>
      Number(h) * 3600 + Number(mi) * 60 + Number(s) + Number(ms) / 1000;
    out.push({
      startSec: toSec(m[1]!, m[2]!, m[3]!, m[4]!),
      endSec: toSec(m[5]!, m[6]!, m[7]!, m[8]!),
      text: lines.slice(lines.indexOf(timeLine) + 1).join('\n'),
    });
  }
  return out;
}
