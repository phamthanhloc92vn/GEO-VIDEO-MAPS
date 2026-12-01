import { describe, expect, it } from 'vitest';
import { parseFfprobeOutput, parseFrameRate } from '../src/probe.js';

const sample = {
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1920,
      height: 1080,
      r_frame_rate: '30/1',
      avg_frame_rate: '30/1',
      duration: '8.000000',
    },
  ],
  format: { duration: '8.000000' },
};

describe('parseFfprobeOutput', () => {
  it('extracts video properties', () => {
    expect(parseFfprobeOutput(sample)).toEqual({
      durationSec: 8,
      width: 1920,
      height: 1080,
      fps: 30,
      codec: 'h264',
      hasAudio: false,
    });
  });

  it('detects audio and falls back to stream duration and r_frame_rate', () => {
    const p = parseFfprobeOutput({
      streams: [
        { codec_type: 'audio', codec_name: 'aac' },
        {
          codec_type: 'video',
          codec_name: 'vp9',
          width: 10,
          height: 20,
          avg_frame_rate: '0/0',
          r_frame_rate: '25/1',
          duration: '2.5',
        },
      ],
    });
    expect(p).toMatchObject({ hasAudio: true, fps: 25, durationSec: 2.5, codec: 'vp9' });
  });

  it('throws without a video stream', () => {
    expect(() => parseFfprobeOutput({ streams: [{ codec_type: 'audio' }] })).toThrow(/no video/);
  });
});

describe('parseFrameRate', () => {
  it('handles fractions, integers and invalid values', () => {
    expect(parseFrameRate('30000/1001')).toBeCloseTo(29.97, 2);
    expect(parseFrameRate('24')).toBe(24);
    expect(parseFrameRate('0/0')).toBe(0);
    expect(parseFrameRate(undefined)).toBe(0);
  });
});
