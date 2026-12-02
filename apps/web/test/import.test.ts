import { describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import { buildFromTemplate } from '../src/lib/templates.js';
import {
  checkSpec,
  describePath,
  importSpecText,
  issuesFromApi,
  translateMessage,
  unwrapSpec,
} from '../src/lib/spec-validate.js';

const text = (v: unknown) => JSON.stringify(v);

describe('importing a VideoSpec JSON', () => {
  it('accepts the example, wrapped or not (what the MCP server returns)', () => {
    expect(importSpecText(text(exampleSpec)).ok).toBe(true);
    expect(importSpecText(text({ spec: exampleSpec })).ok).toBe(true);
    expect(importSpecText(text({ ok: true, project: { id: 'x', spec: exampleSpec } })).ok).toBe(
      true,
    );
    expect(importSpecText(`\uFEFF${text(exampleSpec)}`).ok).toBe(true);
  });

  it('explains broken JSON and empty input', () => {
    const bad = importSpecText('{"version": "1",');
    expect(bad.ok).toBe(false);
    expect(bad.parseError).toMatch(/Không đọc được JSON/);
    expect(importSpecText('   ').parseError).toMatch(/Chưa có nội dung/);
  });

  it('reports every problem with its path, place and a Vietnamese message', () => {
    const broken = structuredClone(exampleSpec) as any;
    broken.scenes[0].target = [200, 10];
    broken.scenes[2].destinations[0].category = 'zoo';
    broken.scenes[7].qrUrl = 'abc';
    delete broken.project.name;
    broken.brand.primaryColor = 'navy';
    const r = importSpecText(text(broken));
    expect(r.ok).toBe(false);
    const byPath = Object.fromEntries(r.issues.map((i) => [i.path, i]));
    expect(byPath['scenes.0.target.0']?.where).toBe(
      'Scene 1 (Địa cầu zoom vào dự án) › điểm đến [1]',
    );
    expect(byPath['scenes.0.target.0']?.message).toMatch(/quá lớn/);
    expect(byPath['scenes.2.destinations.0.category']?.message).toMatch(/lựa chọn/);
    expect(byPath['scenes.7.qrUrl']?.message).toMatch(/Đường dẫn/);
    expect(byPath['project.name']?.message).toMatch(/Thiếu/);
    expect(byPath['brand.primaryColor']?.message).toMatch(/#RRGGBB/);
    expect(byPath['scenes.0.target.0']?.sceneId).toBe('intro-globe');
  });

  it('reports cross-field problems (missing asset, duplicate scene id)', () => {
    const broken = structuredClone(exampleSpec) as any;
    broken.scenes[4].assetIds = ['khong-co'];
    broken.scenes[1].id = broken.scenes[0].id;
    const r = importSpecText(text(broken));
    const msgs = r.issues.map((i) => i.message).join('|');
    expect(msgs).toMatch(/chưa có trong danh sách tài nguyên/);
    expect(msgs).toMatch(/Trùng mã scene/);
  });

  it('refuses something that is not a spec at all', () => {
    expect(importSpecText('[1,2]').ok).toBe(false);
    expect(importSpecText('"text"').ok).toBe(false);
    expect(importSpecText('{}').ok).toBe(false);
  });

  it('unwrapSpec leaves unknown shapes alone', () => {
    expect(unwrapSpec(5)).toBe(5);
    expect(unwrapSpec({ a: 1 })).toEqual({ a: 1 });
  });
});

describe('messages and places', () => {
  it('translates the cross-field rules', () => {
    expect(translateMessage('Transition must be shorter than its scene')).toMatch(/ngắn hơn/);
    expect(
      translateMessage('Scene is too short for its incoming and outgoing transitions combined'),
    ).toMatch(/quá ngắn/);
    expect(translateMessage('something unknown')).toBe('something unknown');
  });

  it('describes a path without a spec', () => {
    expect(describePath('(root)', null).where).toBe('Toàn bộ file');
    expect(describePath('meta.aspectRatio', {}).where).toBe('thông tin chung › tỉ lệ khung hình');
  });

  it('converts the API issue list to the same shape', () => {
    const issues = issuesFromApi(
      {
        issues: [
          { path: 'scenes.0.durationSec', message: 'Too small: expected number to be >=0.5' },
          { nope: 1 },
        ],
      },
      exampleSpec,
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toBe('Giá trị quá nhỏ (tối thiểu 0.5).');
    expect(issuesFromApi(null, null)).toEqual([]);
  });
});

describe('create from template', () => {
  it('fills name, address, price and hotline everywhere and stays valid', () => {
    const { spec, notices } = buildFromTemplate({
      name: 'Dự án Bình Minh',
      address: '12 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh',
      priceText: 'Từ 4,2 tỷ đồng',
      hotline: '0988 000 111',
    });
    expect(checkSpec(spec).ok).toBe(true);
    const all = JSON.stringify(spec);
    expect(all).not.toContain('Sakura');
    expect(all).not.toContain('0900 123 456');
    expect(all).not.toContain('2,8 tỷ');
    expect(spec.project).toMatchObject({ name: 'Dự án Bình Minh', hotline: '0988 000 111' });
    expect(spec.meta.title).toBe('Dự án Bình Minh');
    const cta = spec.scenes.at(-1);
    expect(cta?.type === 'price_cta' && cta.priceText).toBe('Từ 4,2 tỷ đồng');
    expect(notices.length).toBeGreaterThan(0);
  });

  it('optional price / hotline left empty are removed, not stored empty', () => {
    const { spec } = buildFromTemplate({ name: 'Nhà Mẫu', address: 'Đà Nẵng' });
    expect(checkSpec(spec).ok).toBe(true);
    expect('priceText' in spec.project).toBe(false);
    const cta = spec.scenes.at(-1);
    expect(cta && 'priceText' in cta).toBe(false);
    expect(cta && 'hotline' in cta).toBe(false);
  });

  it('a new location moves the video there and replaces the Thủ Đức destinations', () => {
    const { spec, notices } = buildFromTemplate({
      name: 'Đà Nẵng Bay',
      address: 'Võ Nguyên Giáp, Sơn Trà, Đà Nẵng',
      location: [108.2477, 16.0678],
    });
    expect(checkSpec(spec).ok).toBe(true);
    expect(spec.project.location).toEqual([108.2477, 16.0678]);
    const conn = spec.scenes.find((s) => s.type === 'connectivity');
    expect(conn?.type === 'connectivity' && conn.destinations.map((d) => d.name)).toContain(
      'Sân bay',
    );
    expect(
      conn?.type === 'connectivity' && conn.destinations.every((d) => !d.route && !d.travelMinutes),
    ).toBe(true);
    expect(notices.join(' ')).toMatch(/Lấy đường đi/);
  });
});

describe('shortPlace', () => {
  it('drops postal codes and the country', async () => {
    const { shortPlace } = await import('../src/lib/templates.js');
    expect(
      shortPlace(
        'Chợ Bến Thành, Khu phố 1, Phường Bến Thành, Thành phố Hồ Chí Minh, 71009, Việt Nam',
      ),
    ).toBe('Phường Bến Thành, Thành phố Hồ Chí Minh');
    expect(shortPlace('Đà Nẵng')).toBe('Đà Nẵng');
  });
});
