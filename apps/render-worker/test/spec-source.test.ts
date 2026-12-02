import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exampleSpec, parseVideoSpec } from '@geovideo/scene-spec';
import { SpecLoadError } from '../src/errors.js';
import {
  loadSpecSource,
  makeConnectivityOnlySpec,
  makeGlobeOnlySpec,
  makeLocationOnlySpec,
} from '../src/spec-source.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'geovideo-spec-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('loadSpecSource', () => {
  it('returns the example spec for the "example" keyword', async () => {
    expect(await loadSpecSource('example')).toBe(exampleSpec);
  });

  it('reads a JSON file (including a BOM)', async () => {
    const file = join(dir, 'ok.json');
    await writeFile(file, '﻿' + JSON.stringify(exampleSpec));
    expect(await loadSpecSource(file)).toEqual(JSON.parse(JSON.stringify(exampleSpec)));
  });

  it('gives a readable error for a missing file', async () => {
    const missing = join(dir, 'nope.json');
    await expect(loadSpecSource(missing)).rejects.toThrow(SpecLoadError);
    await expect(loadSpecSource(missing)).rejects.toThrow(/not found/);
  });

  it('gives a readable error for invalid JSON', async () => {
    const file = join(dir, 'bad.json');
    await writeFile(file, '{ not json');
    await expect(loadSpecSource(file)).rejects.toThrow(/not valid JSON/);
  });
});

describe('makeGlobeOnlySpec', () => {
  it('keeps one 8s globe scene and stays valid', () => {
    const spec = makeGlobeOnlySpec();
    expect(spec.scenes).toHaveLength(1);
    expect(spec.scenes[0]?.type).toBe('globe_zoom_in');
    expect(spec.scenes[0]?.durationSec).toBe(8);
    expect(parseVideoSpec(spec).success).toBe(true);
  });
});

describe('makeLocationOnlySpec', () => {
  it('keeps the 9s location scene alone, without a transition, and stays valid', () => {
    const spec = makeLocationOnlySpec();
    expect(spec.scenes).toHaveLength(1);
    expect(spec.scenes[0]?.type).toBe('location_highlight');
    expect(spec.scenes[0]?.durationSec).toBe(9);
    expect(spec.scenes[0]?.transition).toBeUndefined();
    expect(parseVideoSpec(spec).success).toBe(true);
  });
});

describe('makeConnectivityOnlySpec', () => {
  it('keeps the 12s connectivity scene alone, without a transition, and stays valid', () => {
    const spec = makeConnectivityOnlySpec();
    expect(spec.scenes).toHaveLength(1);
    expect(spec.scenes[0]?.type).toBe('connectivity');
    expect(spec.scenes[0]?.durationSec).toBe(12);
    expect(spec.scenes[0]?.transition).toBeUndefined();
    expect(parseVideoSpec(spec).success).toBe(true);
  });
});
