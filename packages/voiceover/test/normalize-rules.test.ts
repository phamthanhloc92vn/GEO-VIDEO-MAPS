import { describe, expect, it } from 'vitest';
import { applyLexicon, normalizeForTts } from '../src/normalize.js';

const n = (s: string, lexicon?: Record<string, string>) => normalizeForTts(s, { lexicon });

describe('normalizeForTts: emoji and symbols', () => {
  it('strips emoji and decorative symbols', () => {
    expect(n('Chào 😀 bạn ✨!')).toBe('Chào bạn!');
    expect(n('★ Tiện ích • hồ bơi ★')).toBe('Tiện ích hồ bơi');
    expect(n('👍👍')).toBe('');
    expect(n('Giá tốt 🔥🔥 nhất')).toBe('Giá tốt nhất');
  });
});

describe('normalizeForTts: dates', () => {
  it('dd/mm/yyyy and ISO', () => {
    expect(n('30/09/2027')).toBe('ngày ba mươi tháng chín năm hai nghìn không trăm hai mươi bảy');
    expect(n('01-02-2025')).toBe('ngày một tháng hai năm hai nghìn không trăm hai mươi lăm');
    expect(n('2027-09-30')).toBe('ngày ba mươi tháng chín năm hai nghìn không trăm hai mươi bảy');
  });

  it('does not say "ngày" twice', () => {
    expect(n('vào ngày 30/09/2027')).toBe(
      'vào ngày ba mươi tháng chín năm hai nghìn không trăm hai mươi bảy',
    );
    expect(n('Ngày 01/02/2025.')).toBe('Ngày một tháng hai năm hai nghìn không trăm hai mươi lăm.');
  });

  it('T3/2025, Tháng 3/2025, 03/2025', () => {
    const want = 'tháng ba năm hai nghìn không trăm hai mươi lăm';
    expect(n('T3/2025')).toBe(want);
    expect(n('Tháng 3/2025')).toBe(want);
    expect(n('03/2025')).toBe(want);
    expect(n('Bàn giao T12/2026')).toBe(
      'Bàn giao tháng mười hai năm hai nghìn không trăm hai mươi sáu',
    );
  });

  it('quarters and "ngày 30/4"', () => {
    expect(n('Q3/2025')).toBe('quý ba năm hai nghìn không trăm hai mươi lăm');
    expect(n('ngày 30/4')).toBe('ngày ba mươi tháng bốn');
  });

  it('does not invent a date from impossible numbers', () => {
    expect(n('45/13/2027')).not.toContain('ngày');
  });
});

describe('normalizeForTts: abbreviations', () => {
  it('TP. / TP.HCM / Q.1 / P.', () => {
    expect(n('TP. Thủ Đức')).toBe('thành phố Thủ Đức');
    expect(n('TP.HCM')).toBe('thành phố Hồ Chí Minh');
    expect(n('TP. HCM')).toBe('thành phố Hồ Chí Minh');
    expect(n('Q.1')).toBe('quận một');
    expect(n('Q. Bình Thạnh')).toBe('quận Bình Thạnh');
    expect(n('Quận 1')).toBe('Quận một');
    expect(n('P.5')).toBe('phường năm');
    expect(n('P. Linh Trung')).toBe('phường Linh Trung');
  });

  it('common real-estate abbreviations', () => {
    expect(n('BĐS')).toBe('bất động sản');
    expect(n('TTTM')).toBe('trung tâm thương mại');
    expect(n('KĐT Sakura')).toBe('khu đô thị Sakura');
    expect(n('Công ty CP Hướng Dương')).toBe('Công ty cổ phần Hướng Dương');
  });

  it('the example address', () => {
    expect(n('Xa lộ Hà Nội, phường Linh Trung, TP. Thủ Đức, TP. Hồ Chí Minh')).toBe(
      'Xa lộ Hà Nội, phường Linh Trung, thành phố Thủ Đức, thành phố Hồ Chí Minh',
    );
  });
});

describe('pronunciation lexicon', () => {
  const lexicon = { 'Sakura Riverside': 'Sa cu ra Ri vơ sai', VAT: 'vê a tê' };

  it('replaces whole words, case-insensitively', () => {
    expect(n('Chào mừng đến Sakura Riverside.', lexicon)).toBe('Chào mừng đến Sa cu ra Ri vơ sai.');
    expect(n('sakura riverside', lexicon)).toBe('Sa cu ra Ri vơ sai');
    expect(n('SAKURA   RIVERSIDE!', lexicon)).toBe('Sa cu ra Ri vơ sai!');
  });

  it('does not replace inside longer words', () => {
    expect(n('VATICAN', lexicon)).toBe('VATICAN');
    expect(n('Sakura Riversides', lexicon)).toBe('Sakura Riversides');
  });

  it('prefers the longest key and treats keys literally', () => {
    expect(applyLexicon('Sakura Riverside Sakura', { Sakura: 'a', 'Sakura Riverside': 'b' })).toBe(
      'b a',
    );
    expect(applyLexicon('a.b', { 'a.b': 'x' })).toBe('x');
    expect(applyLexicon('axb', { 'a.b': 'x' })).toBe('axb');
  });

  it('is applied before numbers (the value may contain digits)', () => {
    expect(n('Căn hộ A1', { A1: 'A 2' })).toBe('Căn hộ A hai');
  });

  it('works without a lexicon', () => {
    expect(applyLexicon('x', undefined)).toBe('x');
    expect(n('Sakura Riverside')).toBe('Sakura Riverside');
  });
});

describe('normalizeForTts: whole sentences', () => {
  it('leaves plain Vietnamese untouched', () => {
    const s = 'Chỉ vài phút di chuyển đến ga Metro, bệnh viện, trung tâm thương mại và sân bay.';
    expect(n(s)).toBe(s);
  });

  it('reads a realistic sales sentence', () => {
    expect(n('Căn hộ 68 m², giá từ 2,8 tỷ đồng, cách sân bay 35 phút. Gọi 0900 123 456!')).toBe(
      'Căn hộ sáu mươi tám mét vuông, giá từ hai phẩy tám tỷ đồng, cách sân bay ba mươi lăm phút. Gọi không chín không không, một hai ba, bốn năm sáu!',
    );
  });

  it('never leaves digits or symbols behind', () => {
    const out = n('Dự án 12.500 m² (T3/2025) – Q.7 & TP.HCM: 24/7, giá 2,8–3,2 tỷ 🔥 +5%');
    expect(out).not.toMatch(/[\d²&%/+()–🔥]/u);
  });

  it('is idempotent on already-normalized text', () => {
    const once = n('Căn hộ 68 m² giá 2,8 tỷ');
    expect(n(once)).toBe(once);
  });
});
