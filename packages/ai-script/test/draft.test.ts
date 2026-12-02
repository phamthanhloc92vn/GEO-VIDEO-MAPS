import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { describe, expect, it } from 'vitest';
import { SceneSchema } from '@geovideo/scene-spec';
import { ICON_NAMES, SCENE_KINDS, ScriptDraftSchema, DraftSceneSchema } from '../src/draft.js';
import { SYSTEM_PROMPT, buildRepairMessage, buildUserMessage } from '../src/prompt.js';
import { sakuraBrief, sakuraDraft, scene } from './helpers.js';

type Json = { [k: string]: unknown };

/** Collects every object node of a JSON schema (following properties / items / anyOf / $defs). */
function walk(node: unknown, visit: (n: Json) => void): void {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (typeof node !== 'object' || node === null) return;
  const n = node as Json;
  visit(n);
  for (const v of Object.values(n)) walk(v, visit);
}

describe('ScriptDraftSchema (structured-output friendly)', () => {
  const { schema } = zodOutputFormat(ScriptDraftSchema);

  it('is an object schema with strict, fully required objects', () => {
    expect(schema['type']).toBe('object');
    let objects = 0;
    walk(schema, (n) => {
      if (n['type'] !== 'object' || !n['properties']) return;
      objects++;
      expect(n['additionalProperties']).toBe(false);
      expect([...(n['required'] as string[])].sort()).toEqual(
        Object.keys(n['properties'] as Json).sort(),
      );
    });
    expect(objects).toBeGreaterThanOrEqual(3); // draft, scene, destination
  });

  it('avoids keywords structured outputs do not support', () => {
    const banned = [
      'minLength',
      'maxLength',
      'pattern',
      'minimum',
      'maximum',
      'minItems',
      'maxItems',
      'prefixItems',
      'oneOf',
      'allOf',
      'not',
      'if',
    ];
    walk(schema, (n) => {
      for (const k of banned) expect(n).not.toHaveProperty(k);
    });
  });

  it('uses nullable (not optional) for the scene detail fields', () => {
    const shape = DraftSceneSchema.shape;
    for (const key of [
      'headline',
      'title',
      'label',
      'items',
      'iconHints',
      'photoIndexes',
      'captions',
      'floorplanIndex',
      'radiusKm',
      'destinations',
    ] as const) {
      expect(shape[key].safeParse(null).success).toBe(true);
    }
    expect(shape.narration.safeParse(null).success).toBe(false);
  });

  it('covers exactly the 8 VideoSpec scene types', () => {
    const specTypes = SceneSchema.options.map((o) => o.shape.type.value).sort();
    expect([...SCENE_KINDS].sort()).toEqual(specTypes);
  });

  it('accepts the sample draft and rejects a scene with a missing field', () => {
    expect(sakuraDraft().scenes).toHaveLength(8);
    const { narration: _omit, ...broken } = scene('price_cta');
    void _omit;
    expect(ScriptDraftSchema.safeParse({ title: 't', scenes: [broken] }).success).toBe(false);
  });

  it('keeps the icon list in sync with packages/templates/src/icons/paths.ts', () => {
    const src = readFileSync(
      fileURLToPath(new URL('../../templates/src/icons/paths.ts', import.meta.url)),
      'utf8',
    );
    const body = src.slice(src.indexOf('export const ICON_PATHS = {'));
    const keys = [...body.matchAll(/^ {2}([a-z]+): \[/gm)].map((m) => m[1]);
    // 'check' is a UI glyph, not an amenity
    expect([...ICON_NAMES].sort()).toEqual(keys.filter((k) => k !== 'check').sort());
  });
});

describe('prompts', () => {
  it('system prompt states the rules the builder relies on', () => {
    for (const kind of SCENE_KINDS) expect(SYSTEM_PROMPT).toContain(kind);
    for (const icon of ICON_NAMES) expect(SYSTEM_PROMPT).toContain(icon);
    expect(SYSTEM_PROMPT).toMatch(/never invent/i);
    expect(SYSTEM_PROMPT).toMatch(/FIRST scene is ignored/);
    expect(SYSTEM_PROMPT).toMatch(/2\.5 Vietnamese words per second/);
    expect(SYSTEM_PROMPT).toMatch(/targetDurationSec/);
  });

  it('system prompt is stable (nothing from the brief leaks into the cached prefix)', () => {
    expect(SYSTEM_PROMPT).not.toContain('Sakura');
    expect(SYSTEM_PROMPT).not.toContain('0900');
  });

  it('user message carries the brief and an inventory of real media', () => {
    const msg = buildUserMessage(sakuraBrief());
    expect(msg).toContain('Sakura Riverside');
    expect(msg).toContain('targetDurationSec: 45');
    expect(msg).toContain('photos (2)');
    expect(msg).toContain('- 1: Hồ bơi tầng thượng nhìn ra sông Sài Gòn');
    expect(msg).toContain('floorplans (1)');
    expect(msg).toContain('milestones (3)');
    expect(msg).toContain('Ga Metro Bình Thái [metro] (walk)');
    // file URLs are not needed by the model and are not sent
    expect(msg).not.toContain('sample/phong-khach.svg');
  });

  it('tells the model to skip scenes without data', () => {
    const msg = buildUserMessage(
      sakuraBrief({
        photos: undefined,
        floorplans: undefined,
        milestones: undefined,
        amenities: undefined,
      }),
    );
    expect(msg).toContain('photos: none (skip photo_kenburns)');
    expect(msg).toContain('floorplans: none (skip floorplan_reveal)');
    expect(msg).toContain('milestones: none (skip progress_timeline)');
    expect(msg).toContain('skip amenities_grid');
  });

  it('repair message lists the issues by path', () => {
    const msg = buildRepairMessage(
      [{ path: 'scenes.2.durationSec', message: 'too short' }],
      ['note'],
    );
    expect(msg).toContain('- scenes.2.durationSec: too short');
    expect(msg).toContain('- note');
  });
});
