import { describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import {
  formatSrtTime,
  getSubtitleCues,
  parseSrt,
  splitCueTexts,
  timeCues,
  toSrt,
  wrapLines,
} from '../src/subtitles.js';

const lines = (cue: string) => cue.split('\n');
const flat = (cues: string[]) => cues.join(' ').replace(/\s+/g, ' ');

describe('wrapLines / splitCueTexts', () => {
  it('keeps short text on one line', () => {
    expect(wrapLines('Xin chào các bạn', 42)).toEqual(['Xin chào các bạn']);
  });

  it('wraps long text into two balanced lines of <= 42 characters', () => {
    const out = wrapLines('Hệ thống tiện ích đầy đủ cho cả gia đình bạn ngay trong khuôn viên', 42);
    expect(out).toHaveLength(2);
    for (const l of out) expect(l.length).toBeLessThanOrEqual(42);
    expect(Math.abs(out[0]!.length - out[1]!.length)).toBeLessThan(14);
  });

  it('splits on sentence punctuation', () => {
    expect(splitCueTexts('Chào mừng bạn đến với dự án. Hãy cùng khám phá nhé!')).toEqual([
      'Chào mừng bạn đến với dự án.',
      'Hãy cùng khám phá nhé!',
    ]);
  });

  it('packs short clauses together while they fit one line', () => {
    expect(splitCueTexts('Một, hai, ba, bốn.')).toEqual(['Một, hai, ba, bốn.']);
  });

  it('never makes a line longer than 42 characters or a cue longer than 2 lines', () => {
    const long =
      'Dự án nằm ngay mặt tiền Xa lộ Hà Nội, cửa ngõ phía Đông của thành phố, kết nối nhanh chóng đến trung tâm, sân bay và các khu công nghiệp công nghệ cao lớn nhất khu vực phía Nam';
    const cues = splitCueTexts(long);
    expect(cues.length).toBeGreaterThan(1);
    for (const c of cues) {
      expect(lines(c).length).toBeLessThanOrEqual(2);
      for (const l of lines(c)) expect(l.length).toBeLessThanOrEqual(42);
    }
    expect(flat(cues)).toBe(long);
  });

  it('keeps every word exactly once and in order', () => {
    const text =
      'Chỉ vài phút di chuyển đến ga Metro, bệnh viện, trung tâm thương mại và sân bay quốc tế Tân Sơn Nhất.';
    expect(flat(splitCueTexts(text))).toBe(text);
  });

  it('splits a 2-line clause that would stay up too long into two one-line cues', () => {
    const cues = splitCueTexts(
      'Dự án khởi công từ tháng 3 năm 2025 và dự kiến bàn giao vào ngày 30/09/2027.',
    );
    expect(cues).toHaveLength(2);
    for (const c of cues) expect(c.length).toBeLessThanOrEqual(42);
  });

  it('merges a tiny cue (e.g. "bệnh viện,") into its neighbour', () => {
    const cues = splitCueTexts(
      'Chỉ vài phút di chuyển đến ga Metro, bệnh viện, trung tâm thương mại và sân bay.',
    );
    expect(cues.every((c) => c.replace('\n', ' ').length >= 17)).toBe(true);
    expect(flat(cues)).toBe(
      'Chỉ vài phút di chuyển đến ga Metro, bệnh viện, trung tâm thương mại và sân bay.',
    );
  });

  it('returns nothing for blank text and honours custom limits', () => {
    expect(splitCueTexts('   ')).toEqual([]);
    for (const c of splitCueTexts('một hai ba bốn năm sáu bảy tám chín mười', { maxChars: 12 })) {
      for (const l of lines(c)) expect(l.length).toBeLessThanOrEqual(12);
    }
  });
});

describe('timeCues', () => {
  it('is contiguous, starts at the start and ends exactly at start + duration', () => {
    const cues = timeCues('s', 'Câu một ngắn. Câu hai dài hơn một chút nhé các bạn.', 10, 6);
    expect(cues[0]!.startSec).toBeCloseTo(10);
    expect(cues.at(-1)!.endSec).toBeCloseTo(16);
    for (let i = 1; i < cues.length; i++) {
      expect(cues[i]!.startSec).toBeCloseTo(cues[i - 1]!.endSec);
    }
  });

  it('gives longer cues more time (proportional to characters)', () => {
    const cues = timeCues(
      's',
      'Câu ngắn gọn thôi. Một câu dài hơn rất nhiều so với câu trước đó đấy.',
      0,
      10,
    );
    expect(cues).toHaveLength(2);
    expect(cues[1]!.endSec - cues[1]!.startSec).toBeGreaterThan(
      cues[0]!.endSec - cues[0]!.startSec,
    );
  });

  it('is empty for empty text or non-positive duration', () => {
    expect(timeCues('s', '', 0, 5)).toEqual([]);
    expect(timeCues('s', 'abc', 0, 0)).toEqual([]);
  });
});

describe('getSubtitleCues', () => {
  const spec: VideoSpec = structuredClone(exampleSpec);
  spec.scenes[0]!.narrationAudio = { assetId: 'x', offsetSec: 0.3, durationSec: 4 };
  spec.scenes[1]!.narrationAudio = { assetId: 'y', offsetSec: 0.3, durationSec: 5 };

  it('uses absolute times from the timeline (transition overlap included)', () => {
    const cues = getSubtitleCues(spec);
    const first = cues.filter((c) => c.sceneId === spec.scenes[0]!.id);
    const second = cues.filter((c) => c.sceneId === spec.scenes[1]!.id);
    expect(first[0]!.startSec).toBeCloseTo(0.3);
    expect(first.at(-1)!.endSec).toBeCloseTo(4.3);
    // scene 1 starts at 6 - 1 (fade overlap) = 5
    expect(second[0]!.startSec).toBeCloseTo(5.3);
    expect(second.at(-1)!.endSec).toBeCloseTo(10.3);
  });

  it('skips scenes without narration or without narrationAudio', () => {
    expect(getSubtitleCues(exampleSpec)).toEqual([]);
    expect(new Set(getSubtitleCues(spec).map((c) => c.sceneId))).toEqual(
      new Set([spec.scenes[0]!.id, spec.scenes[1]!.id]),
    );
  });
});

describe('SRT', () => {
  it('formats times', () => {
    expect(formatSrtTime(0)).toBe('00:00:00,000');
    expect(formatSrtTime(3725.5)).toBe('01:02:05,500');
    expect(formatSrtTime(59.9996)).toBe('00:01:00,000');
    expect(formatSrtTime(-1)).toBe('00:00:00,000');
  });

  it('writes numbered blocks and round-trips through parseSrt', () => {
    const cues = [
      { sceneId: 'a', startSec: 0.3, endSec: 2.1, text: 'Xin chào' },
      { sceneId: 'a', startSec: 2.1, endSec: 4.75, text: 'Dòng một\nDòng hai' },
    ];
    const srt = toSrt(cues, { extra: [{ startSec: 5, endSec: 8, text: 'Credit' }] });
    expect(srt).toBe(
      '1\n00:00:00,300 --> 00:00:02,100\nXin chào\n\n' +
        '2\n00:00:02,100 --> 00:00:04,750\nDòng một\nDòng hai\n\n' +
        '3\n00:00:05,000 --> 00:00:08,000\nCredit\n',
    );
    const parsed = parseSrt(srt);
    expect(parsed).toHaveLength(3);
    expect(parsed[1]).toEqual({ startSec: 2.1, endSec: 4.75, text: 'Dòng một\nDòng hai' });
  });

  it('sorts extra cues into place by start time', () => {
    const srt = toSrt([{ sceneId: 'a', startSec: 5, endSec: 6, text: 'sau' }], {
      extra: [{ startSec: 1, endSec: 2, text: 'trước' }],
    });
    expect(parseSrt(srt).map((c) => c.text)).toEqual(['trước', 'sau']);
  });

  it('parses CRLF files', () => {
    expect(parseSrt('1\r\n00:00:01,000 --> 00:00:02,000\r\nHi\r\n')).toHaveLength(1);
  });
});
