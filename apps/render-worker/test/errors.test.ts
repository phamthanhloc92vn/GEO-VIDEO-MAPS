import { describe, expect, it } from 'vitest';
import { SpecValidationError, formatSpecErrors } from '../src/errors.js';
import { renderVideo } from '../src/render.js';

describe('SpecValidationError', () => {
  const errors = [
    { path: 'scenes.2.target.0', message: 'Too small' },
    { path: '(root)', message: 'Invalid input' },
  ];

  it('formats dotted paths one per line', () => {
    const text = formatSpecErrors(errors);
    expect(text).toContain('2 errors');
    expect(text).toContain('  - scenes.2.target.0: Too small');
    expect(text).toContain('  - (root): Invalid input');
  });

  it('carries the error list and is an Error', () => {
    const e = new SpecValidationError(errors);
    expect(e).toBeInstanceOf(Error);
    expect(e.errors).toBe(errors);
    expect(e.name).toBe('SpecValidationError');
    expect(formatSpecErrors([{ path: 'a', message: 'b' }])).toContain('1 error)');
  });
});

describe('renderVideo validation', () => {
  it('rejects an invalid spec before bundling or launching a browser', async () => {
    const started = Date.now();
    await expect(renderVideo({ spec: { nope: true }, outPath: 'x.mp4' })).rejects.toBeInstanceOf(
      SpecValidationError,
    );
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
