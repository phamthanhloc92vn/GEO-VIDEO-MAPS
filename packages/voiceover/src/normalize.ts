/**
 * Vietnamese text normalization for TTS (pure, provider-agnostic: Piper and FPT.AI both use it).
 *
 * TTS engines read digits and symbols badly ("68 m²", "2,8 tỷ", "0900 123 456"), so everything
 * that is not a plain word is rewritten into the words a person would say:
 *
 *   "Căn 68 m² giá 2,8 tỷ"      -> "Căn sáu mươi tám mét vuông giá hai phẩy tám tỷ"
 *   "Hotline 0900 123 456"      -> "Hotline không chín không không, một hai ba, bốn năm sáu"
 *   "Bàn giao T3/2025"          -> "Bàn giao tháng ba năm hai nghìn không trăm hai mươi lăm"
 *
 * Rules run in a fixed order (see `normalizeForTts`); the order matters (phone numbers and dates
 * must be taken before generic numbers, units before numbers so that "m²" is not left behind).
 * Reading choices that have more than one valid Vietnamese form are documented where they are made.
 */

export interface NormalizeOptions {
  /**
   * Pronunciation lexicon: written form -> spoken form, e.g. `{ "Sakura Riverside": "Sa cu ra Ri
   * vơ sai" }`. Whole-word, case-insensitive, whitespace inside a key matches any whitespace run,
   * longest key first. Applied BEFORE every other rule.
   */
  lexicon?: Record<string, string> | undefined;
  /** Word for the zero tens digit ("105"): "lẻ" (default, northern) or "linh" (southern). */
  zeroTens?: 'lẻ' | 'linh';
}

const DIGIT_WORDS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

// ---------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------

/** Reads 0..999. `full` forces the hundreds ("không trăm") for a non-leading group. */
function readGroup(n: number, full: boolean, zeroTens: string): string {
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const parts: string[] = [];
  if (h > 0 || full) parts.push(DIGIT_WORDS[h]!, 'trăm');
  if (t === 0) {
    if (u > 0) {
      if (h > 0 || full) parts.push(zeroTens);
      parts.push(DIGIT_WORDS[u]!);
    }
  } else if (t === 1) {
    parts.push('mười');
    if (u === 5) parts.push('lăm');
    else if (u > 0) parts.push(DIGIT_WORDS[u]!);
  } else {
    parts.push(DIGIT_WORDS[t]!, 'mươi');
    if (u === 1) parts.push('mốt');
    else if (u === 5) parts.push('lăm');
    else if (u > 0) parts.push(DIGIT_WORDS[u]!);
  }
  return parts.join(' ');
}

function readBelowBillion(n: number, started: boolean, zeroTens: string): string {
  const parts: string[] = [];
  const groups: [number, string][] = [
    [Math.floor(n / 1_000_000), 'triệu'],
    [Math.floor(n / 1000) % 1000, 'nghìn'],
    [n % 1000, ''],
  ];
  let seen = started;
  for (const [g, unit] of groups) {
    if (g === 0) continue;
    parts.push(readGroup(g, seen, zeroTens));
    if (unit) parts.push(unit);
    seen = true;
  }
  return parts.join(' ');
}

function readBig(n: bigint, zeroTens: string): string {
  const BILLION = 1_000_000_000n;
  if (n >= BILLION) {
    const hi = n / BILLION;
    const lo = Number(n % BILLION);
    const head = `${readBig(hi, zeroTens)} tỷ`;
    return lo > 0 ? `${head} ${readBelowBillion(lo, true, zeroTens)}` : head;
  }
  return readBelowBillion(Number(n), false, zeroTens);
}

/** "68" -> "sáu mươi tám", "2027" -> "hai nghìn không trăm hai mươi bảy", "0" -> "không". */
export function numberToWords(value: string | number | bigint, zeroTens = 'lẻ'): string {
  const n = BigInt(value);
  if (n < 0n) return `âm ${numberToWords(-n, zeroTens)}`;
  if (n === 0n) return DIGIT_WORDS[0]!;
  return readBig(n, zeroTens);
}

/** "0900" -> "không chín không không" (each digit on its own). */
export function spellDigits(digits: string): string {
  return [...digits]
    .filter((c) => c >= '0' && c <= '9')
    .map((c) => DIGIT_WORDS[Number(c)]!)
    .join(' ');
}

/**
 * Fractional part after "phẩy": one digit -> that digit; two digits without a leading zero -> read
 * as a number ("25" -> "hai mươi lăm"); anything else (leading zero, 3+ digits) -> digit by digit.
 */
function readFraction(frac: string, zeroTens: string): string {
  if (frac.length === 2 && frac[0] !== '0') return numberToWords(frac, zeroTens);
  return spellDigits(frac);
}

/** Reads one numeric token: "1.500.000", "2,8", "3.14", "05", "2027". */
function readNumberToken(token: string, zeroTens: string): string {
  // thousands separators: 1.500 / 1.500.000 (dot) or 1,500,000 (comma, 2+ groups), optional ",dd"
  const dotThousands = /^(\d{1,3}(?:\.\d{3})+)(?:,(\d+))?$/.exec(token);
  if (dotThousands) {
    const int = numberToWords(dotThousands[1]!.replace(/\./g, ''), zeroTens);
    return dotThousands[2] ? `${int} phẩy ${readFraction(dotThousands[2], zeroTens)}` : int;
  }
  if (/^\d{1,3}(?:,\d{3}){2,}$/.test(token)) {
    return numberToWords(token.replace(/,/g, ''), zeroTens);
  }
  const dec = /^(\d+)[.,](\d+)$/.exec(token);
  if (dec) {
    return `${readInteger(dec[1]!, zeroTens)} phẩy ${readFraction(dec[2]!, zeroTens)}`;
  }
  if (/[.,]/.test(token)) {
    // "1.2.3" / "1,2,3": read the pieces as separate numbers
    return token
      .split(/[.,]/)
      .map((p) => readInteger(p, zeroTens))
      .join(' phẩy ');
  }
  return readInteger(token, zeroTens);
}

/** Integer without separators: a leading zero or more than 12 digits is spelled digit by digit. */
function readInteger(digits: string, zeroTens: string): string {
  if ((digits.length > 1 && digits.startsWith('0')) || digits.length > 12) {
    return spellDigits(digits);
  }
  return numberToWords(digits, zeroTens);
}

// ---------------------------------------------------------------------------------------------
// Rule helpers
// ---------------------------------------------------------------------------------------------

const NOT_LETTER_BEFORE = '(?<![\\p{L}\\p{N}_])';
const NOT_LETTER_AFTER = '(?![\\p{L}\\p{N}_])';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Applies a pronunciation lexicon (see NormalizeOptions.lexicon). */
export function applyLexicon(text: string, lexicon: Record<string, string> | undefined): string {
  if (!lexicon) return text;
  const entries = Object.entries(lexicon)
    .map(([k, v]) => [k.trim(), v] as const)
    .filter(([k]) => k.length > 0)
    .sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [key, spoken] of entries) {
    const pattern = key.split(/\s+/).map(escapeRegExp).join('\\s+');
    out = out.replace(
      new RegExp(`${NOT_LETTER_BEFORE}${pattern}${NOT_LETTER_AFTER}`, 'giu'),
      () => spoken,
    );
  }
  return out;
}

const monthOk = (m: string) => Number(m) >= 1 && Number(m) <= 12;
const dayOk = (d: string) => Number(d) >= 1 && Number(d) <= 31;

/** Phone: digit groups read one digit at a time, groups separated by a comma (a short pause). */
function readPhone(raw: string): string {
  let rest = raw.trim();
  let prefix = '';
  if (rest.startsWith('+84')) {
    prefix = 'cộng tám bốn, ';
    rest = rest.slice(3);
  } else if (rest.startsWith('+')) {
    rest = rest.slice(1);
  }
  let groups = rest.split(/[\s.-]+/).filter(Boolean);
  if (groups.length === 1) {
    const d = groups[0]!;
    groups =
      d.length === 10 ? [d.slice(0, 4), d.slice(4, 7), d.slice(7)] : [d.slice(0, 4), d.slice(4)];
    if (prefix) groups = [d.slice(0, 3), d.slice(3, 6), d.slice(6)];
  }
  return prefix + groups.filter(Boolean).map(spellDigits).join(', ');
}

type Rule = [RegExp, string | ((...args: string[]) => string)];

function applyRules(text: string, rules: Rule[]): string {
  let out = text;
  for (const [re, rep] of rules) {
    out = out.replace(re, rep as never);
  }
  return out;
}

const SYMBOL_STRIP = /\p{Extended_Pictographic}|\p{Cf}|\u20e3|\ufe0f/gu;

const ABBREVIATIONS: Rule[] = [
  // "TP.HCM" / "TPHCM" / "Tp. HCM" -> thành phố Hồ Chí Minh
  [/(?<![\p{L}])T[Pp]\s?\.?\s?HCM(?![\p{L}])/gu, 'thành phố Hồ Chí Minh'],
  [/(?<![\p{L}])HCM(?![\p{L}])/gu, 'Hồ Chí Minh'],
  [/(?<![\p{L}])T[Pp]\.\s*/gu, 'thành phố '],
  [/(?<![\p{L}])TP(?=\s+\p{Lu})/gu, 'thành phố'],
  [/(?<![\p{L}])TX\.\s*/gu, 'thị xã '],
  // Q.1 / Q1 / Q. Bình Thạnh (not Q3/2025: the date rule takes that first)
  [/(?<![\p{L}])Q\s?\.?\s?(\d{1,2})(?![\d/])/gu, 'quận $1'],
  [/(?<![\p{L}])Q\.\s*(?=\p{Lu})/gu, 'quận '],
  [/(?<![\p{L}])P\.\s?(\d{1,2})(?![\d/])/gu, 'phường $1'],
  [/(?<![\p{L}])P\.\s*(?=\p{Lu})/gu, 'phường '],
  [/(?<![\p{L}])KĐT(?![\p{L}])/gu, 'khu đô thị'],
  [/(?<![\p{L}])BĐS(?![\p{L}])/gu, 'bất động sản'],
  [/(?<![\p{L}])TTTM(?![\p{L}])/gu, 'trung tâm thương mại'],
  [/(?<![\p{L}])CĐT(?![\p{L}])/gu, 'chủ đầu tư'],
  [/(?<![\p{L}])SHR(?![\p{L}])/gu, 'sổ hồng riêng'],
  [/(?<![\p{L}])SĐT(?![\p{L}])/gu, 'số điện thoại'],
  [/(?<![\p{L}])UBND(?![\p{L}])/gu, 'ủy ban nhân dân'],
  [/(?<![\p{L}])TNHH(?![\p{L}])/gu, 'trách nhiệm hữu hạn'],
  [/(?<=[Cc]ông ty\s)CP(?![\p{L}])/gu, 'cổ phần'],
];

const PHONE_RULES: Rule[] = [
  // 1800 1234 / 1900 6789 hotlines
  [/(?<![\d.,])1[89]00(?:[ .-]?\d{4})(?![\d])/gu, (m) => readPhone(m)],
  // +84 900 123 456 / 0900 123 456 / 028 3822 1234 / 0900123456
  [/(?<![\d.,])(?:\+84|0)(?:[ .-]?\d){8,10}(?![\d])/gu, (m) => readPhone(m)],
];

const DATE_RULES: Rule[] = [
  // 24/7 is read digit by digit
  [/(?<![\d/])24\/7(?![\d/])/gu, 'hai bốn trên bảy'],
  // 2027-09-30
  [
    /(?<![\d])(\d{4})-(\d{2})-(\d{2})(?![\d])/gu,
    (m, y = '', mo = '', d = '') =>
      monthOk(mo) && dayOk(d) ? `ngày ${+d} tháng ${+mo} năm ${y}` : m,
  ],
  // 30/09/2027, 30-09-2027, 30.09.2027
  [
    /(?<![\d])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?![\d])/gu,
    (m, d = '', mo = '', y = '') =>
      dayOk(d) && monthOk(mo) ? `ngày ${+d} tháng ${+mo} năm ${y}` : m,
  ],
  // "vào ngày 30/09/2027" already says "ngày": do not say it twice
  [/(?<![\p{L}])([Nn]gày)\s+ngày(?![\p{L}])/gu, '$1'],
  // "ngày 30/4"
  [
    /(?<![\p{L}])([Nn]gày)\s+(\d{1,2})\/(\d{1,2})(?![\d/])/gu,
    (m, w = '', d = '', mo = '') => (dayOk(d) && monthOk(mo) ? `${w} ${+d} tháng ${+mo}` : m),
  ],
  // T3/2025, Th.3/2025, Tháng 3/2025
  [
    /(?<![\p{L}])(?:Tháng|Th|T)\.?\s?(\d{1,2})\s?\/\s?(\d{4})(?![\d])/gu,
    (m, mo = '', y = '') => `tháng ${+mo} năm ${y}`,
  ],
  // Q3/2025, Quý 3/2025
  [
    /(?<![\p{L}])(?:Quý|Q)\.?\s?([1-4])\s?\/\s?(\d{4})(?![\d])/gu,
    (m, q = '', y = '') => `quý ${q} năm ${y}`,
  ],
  // 03/2025
  [
    /(?<![\d/])(\d{1,2})\/(\d{4})(?![\d])/gu,
    (m, mo = '', y = '') => (monthOk(mo) ? `tháng ${+mo} năm ${y}` : m),
  ],
];

const END = '(?![\\p{L}\\d])';
const UNIT_RULES: Rule[] = [
  [new RegExp(`(?<![\\p{L}])km\\s?\\/\\s?h${END}`, 'giu'), ' ki lô mét trên giờ'],
  [new RegExp(`(?<![\\p{L}])km\\s?(?:2|²)${END}`, 'giu'), ' ki lô mét vuông'],
  [new RegExp(`(?<![\\p{L}])m\\s?(?:2|²)${END}`, 'giu'), ' mét vuông'],
  [new RegExp(`(?<![\\p{L}])m\\s?(?:3|³)${END}`, 'giu'), ' mét khối'],
  [new RegExp(`(?<![\\p{L}])km${END}`, 'giu'), ' ki lô mét'],
  [new RegExp(`(?<![\\p{L}])kg${END}`, 'giu'), ' ki lô gam'],
  [new RegExp(`(?<![\\p{L}])cm${END}`, 'giu'), ' xen ti mét'],
  [new RegExp(`(?<![\\p{L}])mm${END}`, 'giu'), ' mi li mét'],
  [new RegExp(`(?<=\\d)\\s?ha${END}`, 'giu'), ' héc ta'],
  [new RegExp(`(?<=\\d)\\s?m${END}`, 'gu'), ' mét'],
  [new RegExp(`(?<=\\d)\\s?h${END}`, 'gu'), ' giờ'],
  [/(?<=\d)h(?=\d)/gu, ' giờ '],
  [new RegExp(`(?<=\\d)\\s?tr${END}`, 'gu'), ' triệu'],
  [new RegExp(`(?<=\\d)\\s?(?:VNĐ|VND|vnđ|vnd|đ)${END}`, 'gu'), ' đồng'],
  [new RegExp(`(?<![\\p{L}])(?:VNĐ|VND)${END}`, 'gu'), ' đồng'],
  [new RegExp(`(?<![\\p{L}])USD${END}`, 'gu'), ' đô la Mỹ'],
  [new RegExp(`(?<=\\d)\\s?PN${END}`, 'gu'), ' phòng ngủ'],
  [new RegExp(`(?<=\\d)\\s?WC${END}`, 'gu'), ' phòng vệ sinh'],
  [/\s?°\s?C(?![\p{L}])/gu, ' độ xê'],
  [/\s?℃/gu, ' độ xê'],
  [/\s?%/gu, ' phần trăm'],
];

/** Punctuation / symbol words that are not part of numbers. Run after number reading. */
const SYMBOL_RULES: Rule[] = [
  [/(?<![\p{L}])[Vv]à\s?\/\s?hoặc(?![\p{L}])/gu, 'và hoặc'],
  [/(?<=[\p{L}\p{N}])\s*\/\s*(?=[\p{L}\p{N}])/gu, ' trên '],
  [/\s*&\s*/gu, ' và '],
  [/(?<=\S)\s*\+\s*(?=\S)/gu, ' cộng '],
  [/~\s*(?=[\p{L}\p{N}])/gu, 'khoảng '],
  [/\s+[-–—]+\s+/gu, ', '],
  [/\.{2,}|…/gu, ', '],
];

/** Number ranges "2-3" -> "2 đến 3" (dates and phones are already gone by then). */
const RANGE_RULE: Rule = [
  /(?<![\d])(\d+(?:[.,]\d+)*)\s*[-–—]\s*(\d+(?:[.,]\d+)*)(?![\d])/gu,
  '$1 đến $2',
];

function replaceNumbers(text: string, zeroTens: string): string {
  return text.replace(/\d+(?:[.,]\d+)*/gu, (token) => readNumberToken(token, zeroTens));
}

function tidy(text: string): string {
  let out = text
    // brackets become a pause
    .replace(/[()[\]{}]/gu, ',')
    // drop quotes and any leftover symbol / control / unusual punctuation
    .replace(/["“”„‟'‘’`´«»]/gu, '')
    .replace(/[^\p{L}\p{N}\p{M}\s.,;:!?-]/gu, ' ')
    .replace(/(?<![\p{L}\p{N}])-+|-+(?![\p{L}\p{N}])/gu, ' ');
  out = out
    .replace(/\s+/gu, ' ')
    .replace(/\s+([.,;:!?])/gu, '$1')
    .replace(/([,;:!?])(?=[^\s.,;:!?])/gu, '$1 ')
    .replace(/([,;:])(?:\s*[,;:])+/gu, '$1')
    .replace(/([.!?])\s*[,;:]+/gu, '$1')
    .replace(/^[\s.,;:!?]+/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return out;
}

/**
 * Normalizes `text` for a Vietnamese TTS engine. Order of rules:
 *  1. strip emoji / invisible characters, unify whitespace;
 *  2. pronunciation lexicon (brand names);
 *  3. abbreviations (TP., Q.1, BĐS, ...);
 *  4. phone numbers, dates, 24/7 (digit-by-digit or "ngày .. tháng .. năm ..");
 *  5. units (m², km, %, ...) next to numbers;
 *  6. number ranges, then numbers -> words;
 *  7. symbols ("/" -> "trên", "&" -> "và", "+" -> "cộng"), brackets, leftovers, whitespace.
 */
export function normalizeForTts(text: string, options: NormalizeOptions = {}): string {
  const zeroTens = options.zeroTens ?? 'lẻ';
  let out = text
    .normalize('NFC')
    .replace(SYMBOL_STRIP, ' ')
    .replace(/[\u00a0\t\r\n]+/gu, ' ');
  out = applyLexicon(out, options.lexicon);
  out = applyRules(out, ABBREVIATIONS);
  out = applyRules(out, PHONE_RULES);
  out = applyRules(out, DATE_RULES);
  out = applyRules(out, UNIT_RULES);
  out = applyRules(out, [RANGE_RULE]);
  out = replaceNumbers(out, zeroTens);
  out = applyRules(out, SYMBOL_RULES);
  return tidy(out);
}
