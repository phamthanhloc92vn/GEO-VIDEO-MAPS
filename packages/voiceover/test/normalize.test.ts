import { describe, expect, it } from 'vitest';
import { normalizeForTts, numberToWords, spellDigits } from '../src/normalize.js';

const n = (s: string, lexicon?: Record<string, string>) => normalizeForTts(s, { lexicon });

describe('numberToWords', () => {
  it.each([
    [0, 'không'],
    [1, 'một'],
    [5, 'năm'],
    [10, 'mười'],
    [11, 'mười một'],
    [14, 'mười bốn'],
    [15, 'mười lăm'],
    [20, 'hai mươi'],
    [21, 'hai mươi mốt'],
    [24, 'hai mươi bốn'],
    [25, 'hai mươi lăm'],
    [35, 'ba mươi lăm'],
    [68, 'sáu mươi tám'],
    [99, 'chín mươi chín'],
    [100, 'một trăm'],
    [101, 'một trăm lẻ một'],
    [105, 'một trăm lẻ năm'],
    [110, 'một trăm mười'],
    [115, 'một trăm mười lăm'],
    [999, 'chín trăm chín mươi chín'],
    [1000, 'một nghìn'],
    [1005, 'một nghìn không trăm lẻ năm'],
    [1050, 'một nghìn không trăm năm mươi'],
    [1500, 'một nghìn năm trăm'],
    [2025, 'hai nghìn không trăm hai mươi lăm'],
    [2027, 'hai nghìn không trăm hai mươi bảy'],
    [10_000, 'mười nghìn'],
    [1_000_000, 'một triệu'],
    [1_001_000, 'một triệu không trăm lẻ một nghìn'],
    [2_800_000, 'hai triệu tám trăm nghìn'],
    [1_000_000_000, 'một tỷ'],
    [2_500_000_000, 'hai tỷ năm trăm triệu'],
    [1_000_000_005, 'một tỷ không trăm lẻ năm'],
    [1_000_000_000_000, 'một nghìn tỷ'],
  ])('%s -> %s', (value, words) => {
    expect(numberToWords(value)).toBe(words);
  });

  it('supports the southern "linh" and negative numbers', () => {
    expect(numberToWords(105, 'linh')).toBe('một trăm linh năm');
    expect(numberToWords(-5)).toBe('âm năm');
  });

  it('spells digits one by one', () => {
    expect(spellDigits('0900')).toBe('không chín không không');
  });
});

describe('normalizeForTts: numbers', () => {
  it('reads integers', () => {
    expect(n('68')).toBe('sáu mươi tám');
    expect(n('Tầng 25')).toBe('Tầng hai mươi lăm');
  });

  it('reads decimals with a comma ("phẩy")', () => {
    expect(n('2,8 tỷ')).toBe('hai phẩy tám tỷ');
    expect(n('0,5')).toBe('không phẩy năm');
  });

  it('reads two fractional digits as a number, other fractions digit by digit', () => {
    expect(n('3,25')).toBe('ba phẩy hai mươi lăm');
    expect(n('3,05')).toBe('ba phẩy không năm');
    expect(n('3,141')).toBe('ba phẩy một bốn một');
  });

  it('accepts a dot decimal point (3.5) and treats 1.500 as a thousand separator', () => {
    expect(n('2.5 tỷ')).toBe('hai phẩy năm tỷ');
    expect(n('1.500 m')).toBe('một nghìn năm trăm mét');
    expect(n('1.500.000 đồng')).toBe('một triệu năm trăm nghìn đồng');
    expect(n('1,500,000')).toBe('một triệu năm trăm nghìn');
    expect(n('1.500,5')).toBe('một nghìn năm trăm phẩy năm');
  });

  it('reads years as ordinary numbers', () => {
    expect(n('năm 2027')).toBe('năm hai nghìn không trăm hai mươi bảy');
    expect(n('2025')).toBe('hai nghìn không trăm hai mươi lăm');
  });

  it('spells numbers with a leading zero digit by digit', () => {
    expect(n('tầng 05')).toBe('tầng không năm');
  });

  it('reads ranges with "đến"', () => {
    expect(n('2-3 phòng ngủ')).toBe('hai đến ba phòng ngủ');
    expect(n('5–10 phút')).toBe('năm đến mười phút');
  });

  it('reads minutes', () => {
    expect(n('35 phút')).toBe('ba mươi lăm phút');
  });
});

describe('normalizeForTts: phone numbers', () => {
  it('reads mobile numbers digit by digit with pauses between groups', () => {
    expect(n('0900 123 456')).toBe('không chín không không, một hai ba, bốn năm sáu');
    expect(n('Hotline: 0900.123.456')).toBe(
      'Hotline: không chín không không, một hai ba, bốn năm sáu',
    );
    expect(n('0900123456')).toBe('không chín không không, một hai ba, bốn năm sáu');
  });

  it('reads +84 numbers and landlines', () => {
    expect(n('+84 900 123 456')).toBe('cộng tám bốn, chín không không, một hai ba, bốn năm sáu');
    expect(n('028 3822 1234')).toBe('không hai tám, ba tám hai hai, một hai ba bốn');
  });

  it('reads 1800 / 1900 hotlines', () => {
    expect(n('1900 6789')).toBe('một chín không không, sáu bảy tám chín');
  });

  it('does not mistake ordinary numbers for phones', () => {
    expect(n('2.800.000.000')).toBe('hai tỷ tám trăm triệu');
    expect(n('0,5 tỷ')).toBe('không phẩy năm tỷ');
  });
});

describe('normalizeForTts: units and symbols', () => {
  it('m² / m2 -> mét vuông', () => {
    expect(n('68 m²')).toBe('sáu mươi tám mét vuông');
    expect(n('68m2')).toBe('sáu mươi tám mét vuông');
    expect(n('25tr/m2')).toBe('hai mươi lăm triệu trên mét vuông');
  });

  it('km, m, cm, kg, ha, km/h', () => {
    expect(n('2 km')).toBe('hai ki lô mét');
    expect(n('500m')).toBe('năm trăm mét');
    expect(n('10 cm')).toBe('mười xen ti mét');
    expect(n('3 kg')).toBe('ba ki lô gam');
    expect(n('3,25 ha')).toBe('ba phẩy hai mươi lăm héc ta');
    expect(n('60 km/h')).toBe('sáu mươi ki lô mét trên giờ');
    expect(n('5 km²')).toBe('năm ki lô mét vuông');
    expect(n('m³')).toBe('mét khối');
  });

  it('does not touch words that merely contain unit letters', () => {
    expect(n('mét và kilômét')).toBe('mét và kilômét');
    expect(n('Hà Nội')).toBe('Hà Nội');
  });

  it('% -> phần trăm', () => {
    expect(n('15%')).toBe('mười lăm phần trăm');
    expect(n('0,5%/tháng')).toBe('không phẩy năm phần trăm trên tháng');
  });

  it('24/7 and other slashes', () => {
    expect(n('mở cửa 24/7')).toBe('mở cửa hai bốn trên bảy');
    expect(n('2,8 tỷ đồng/căn')).toBe('hai phẩy tám tỷ đồng trên căn');
    expect(n('quy hoạch 1/500')).toBe('quy hoạch một trên năm trăm');
    expect(n('và/hoặc')).toBe('và hoặc');
  });

  it('currency, rooms and hours', () => {
    expect(n('500.000đ')).toBe('năm trăm nghìn đồng');
    expect(n('2PN+1')).toBe('hai phòng ngủ cộng một');
    expect(n('30tr')).toBe('ba mươi triệu');
    expect(n('24h')).toBe('hai mươi bốn giờ');
    expect(n('5h30')).toBe('năm giờ ba mươi');
  });

  it('turns & into "và", + into "cộng", ~ into "khoảng"', () => {
    expect(n('Ăn & uống')).toBe('Ăn và uống');
    expect(n('A + B')).toBe('A cộng B');
    expect(n('~5 phút')).toBe('khoảng năm phút');
  });

  it('turns brackets into pauses and removes quotes', () => {
    expect(n('Giá (đã VAT) "ưu đãi"')).toBe('Giá, đã VAT, ưu đãi');
  });

  it('collapses whitespace', () => {
    expect(n('  nhiều   khoảng\n\ttrắng  ')).toBe('nhiều khoảng trắng');
  });
});
