import { CheckResult, PrizeType } from '../types';

/**
 * 雲端發票專屬獎：字軌（2 個英文字）和 8 碼都要相同才中獎。
 * 清單由 scripts/ 從財政部的 PDF 轉換。百萬元、兩千元、八百元獎每期一個檔案；
 * 五百元獎每期約 435 萬筆，依字軌分檔，只下載用得到的字軌。
 */
export type CloudPrizeKey = 'million' | 'twoThousand' | 'eightHundred';

export interface CloudPrizeList {
  period: string;
  /** 每種獎依字軌分組；值是由小到大相連的 8 碼號碼 */
  prizes: Record<CloudPrizeKey, Record<string, string>>;
}

/** 由高到低 */
const PRIZE_TYPES: [CloudPrizeKey, PrizeType, number][] = [
  ['million', PrizeType.CloudMillion, 1_000_000],
  ['twoThousand', PrizeType.CloudTwoThousand, 2_000],
  ['eightHundred', PrizeType.CloudEightHundred, 800],
];

export const FIVE_HUNDRED_AMOUNT = 500;

export const isCloudPrize = (type: PrizeType): boolean =>
  type === PrizeType.CloudFiveHundred || PRIZE_TYPES.some(([, prizeType]) => prizeType === type);

/** 中獎結果；字軌與號碼都相同才會中，所以期別是確定的 */
export const cloudWin = (prizeType: PrizeType, amount: number, period: string, fullNumber: string): CheckResult => ({
  isMatch: true, prizeType, amount, period, matchedNumber: fullNumber,
  description: '雲端發票專屬獎只有存在載具的雲端發票能領；開獎前已印出紙本的不能領。',
});

const DIGITS = 8;

const isGroup = (value: unknown): value is Record<string, string> =>
  Boolean(value) && typeof value === 'object' &&
  Object.entries(value as object).every(([prefix, digits]) => /^[A-Z]{2}$/.test(prefix) && typeof digits === 'string' && digits.length % DIGITS === 0);

export const isCloudPrizeList = (value: unknown): value is CloudPrizeList => {
  const list = value as CloudPrizeList;
  return Boolean(list) && typeof list.period === 'string' && Boolean(list.prizes) && PRIZE_TYPES.every(([key]) => isGroup(list.prizes[key]));
};

/** 在由小到大相連的 8 碼號碼中二分搜尋 */
const includesNumber = (digits: string, number: string): boolean => {
  let low = 0;
  let high = digits.length / DIGITS - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const value = digits.slice(middle * DIGITS, (middle + 1) * DIGITS);
    if (value === number) return true;
    if (value < number) low = middle + 1;
    else high = middle - 1;
  }
  return false;
};

/** 從輸入或貼上的文字找出「字軌＋8 碼」，例如「ab-1234 5678」→ AB12345678；找不到時回傳 null */
export const toFullInvoiceNumber = (raw: string): string | null => {
  const text = raw.normalize('NFKC').toUpperCase().replace(/[\s\-－]/g, '');
  return text.match(/(?<![A-Z0-9])[A-Z]{2}\d{8}(?!\d)/)?.[0] ?? null;
};

/** 比對百萬元、兩千元、八百元獎；沒中或號碼不含字軌時回傳 null */
export const checkCloudPrize = (fullNumber: string, lists: CloudPrizeList[]): CheckResult | null => {
  if (!/^[A-Z]{2}\d{8}$/.test(fullNumber)) return null;
  const prefix = fullNumber.slice(0, 2);
  const number = fullNumber.slice(2);
  for (const list of lists) {
    for (const [key, prizeType, amount] of PRIZE_TYPES) {
      if (includesNumber(list.prizes[key][prefix] ?? '', number)) {
        return cloudWin(prizeType, amount, list.period, fullNumber);
      }
    }
  }
  return null;
};

/** 字軌屬於哪一期（每期的字軌不同）；不在任何一期時回傳 null，可能是打錯或紙本發票 */
export const periodOfPrefix = (fullNumber: string, lists: CloudPrizeList[]): string | null => {
  const prefix = fullNumber.slice(0, 2);
  return lists.find(list => PRIZE_TYPES.some(([key]) => prefix in list.prizes[key]))?.period ?? null;
};

/** 五百元獎的目錄：每個字軌有幾個中獎號碼 */
export interface FiveHundredIndex {
  period: string;
  prefixes: Record<string, number>;
}

export const isFiveHundredIndex = (value: unknown): value is FiveHundredIndex => {
  const index = value as FiveHundredIndex;
  return Boolean(index) && typeof index.period === 'string' && Boolean(index.prefixes) && typeof index.prefixes === 'object' &&
    Object.entries(index.prefixes).every(([prefix, count]) => /^[A-Z]{2}$/.test(prefix) && Number.isInteger(count) && count > 0);
};

/**
 * 讀過一個字軌的所有中獎號碼（由小到大），回傳總筆數，以及 wanted 中有出現的號碼。
 * 檔案只記和前一個號碼的差，每位元組 7 位、最高位表示後面還有；編碼見 scripts/cloudPrizeLists.mjs。
 * 逐筆讀過去、不展開成清單：一個字軌有十幾萬筆，全部放進記憶體手機會負擔不起。
 */
export const searchEncodedNumbers = (bytes: Uint8Array, wanted: Set<number> = new Set()): { count: number; found: Set<number> } => {
  const found = new Set<number>();
  let count = 0;
  let number = 0;
  let gap = 0;
  let scale = 1;
  for (const byte of bytes) {
    gap += (byte & 127) * scale;
    if (byte & 128) {
      scale *= 128;
      continue;
    }
    number += gap;
    count++;
    if (wanted.has(number)) found.add(number);
    gap = 0;
    scale = 1;
  }
  return { count, found };
};
