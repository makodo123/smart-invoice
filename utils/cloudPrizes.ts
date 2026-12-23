import { CheckResult, PrizeType } from '../types';

/**
 * 雲端發票專屬獎：字軌（2 個英文字）和 8 碼都要相同才中獎。
 * 清單由 scripts/update-cloud-prizes.mjs 從財政部的 PDF 轉換；五百元獎筆數太多，沒有收錄。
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

export const isCloudPrize = (type: PrizeType): boolean => PRIZE_TYPES.some(([, prizeType]) => prizeType === type);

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

/** 比對一張雲端發票；沒中或號碼不含字軌時回傳 null */
export const checkCloudPrize = (fullNumber: string, lists: CloudPrizeList[]): CheckResult | null => {
  if (!/^[A-Z]{2}\d{8}$/.test(fullNumber)) return null;
  const prefix = fullNumber.slice(0, 2);
  const number = fullNumber.slice(2);
  for (const list of lists) {
    for (const [key, prizeType, amount] of PRIZE_TYPES) {
      if (includesNumber(list.prizes[key][prefix] ?? '', number)) {
        return {
          isMatch: true, prizeType, amount, period: list.period, matchedNumber: fullNumber,
          description: '雲端發票專屬獎只有存在載具的雲端發票能領；開獎前已印出紙本的不能領。',
        };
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
