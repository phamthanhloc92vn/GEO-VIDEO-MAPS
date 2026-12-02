import { describe, expect, it } from 'vitest';
import { voiceoverEnabled } from '../src/voiceover-flag.js';

describe('voiceoverEnabled', () => {
  it('is on by default', () => {
    expect(voiceoverEnabled({})).toBe(true);
  });
  it('--no-voiceover turns it off', () => {
    expect(voiceoverEnabled({ 'no-voiceover': true })).toBe(false);
    expect(voiceoverEnabled({ 'no-voiceover': false })).toBe(true);
  });
});
