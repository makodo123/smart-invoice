import { readLocal, removeLocal, writeLocal } from './localStore';

/** 只存在這個瀏覽器，不放進備份檔，也不會傳送出去 */
const KEY = 'mobile_barcode';

/** 手機條碼：第 1 碼是「/」，其餘 7 碼是數字、大寫英文或 + - .；可以省略開頭的「/」。格式不對時回傳 null */
export const normalizeMobileBarcode = (raw: string): string | null => {
  const text = raw.normalize('NFKC').toUpperCase().replace(/\s/g, '');
  const code = text.startsWith('/') ? text : `/${text}`;
  return /^\/[0-9A-Z+\-.]{7}$/.test(code) ? code : null;
};

export const readMobileBarcode = (): string | null => normalizeMobileBarcode(readLocal(KEY) ?? '');

/** 回傳是否寫入成功 */
export const saveMobileBarcode = (code: string): boolean => writeLocal(KEY, code);

export const removeMobileBarcode = () => removeLocal(KEY);

/** Code 39：每個字元 5 條黑線與 4 個間隔交錯，n 細、w 粗（只列手機條碼用得到的字元與起訖符號 *） */
const PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn',
  G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww',
  M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn',
  S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', '/': 'nwnwnnnwn', '+': 'nwnnnwnwn',
  '*': 'nwnnwnwnn',
};
const NARROW = 2;
const WIDE = 5;
/** 左右留白至少是細線的 10 倍，掃描器才找得到開頭 */
const QUIET_ZONE = NARROW * 10;

/** 條碼的黑線位置；width 是包含留白的總寬度 */
export const code39Bars = (code: string): { bars: { x: number; width: number }[]; width: number } => {
  const bars: { x: number; width: number }[] = [];
  let x = QUIET_ZONE;
  for (const char of `*${code}*`) {
    [...PATTERNS[char]].forEach((size, index) => {
      const width = size === 'w' ? WIDE : NARROW;
      if (index % 2 === 0) bars.push({ x, width });
      x += width;
    });
    x += NARROW; // 字元之間的間隔
  }
  return { bars, width: x - NARROW + QUIET_ZONE };
};
