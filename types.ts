export interface WinningNumbers {
  period: string; // e.g., "112年 09-10月"
  specialPrize: string; // 特別獎 (1000萬)
  grandPrize: string; // 特獎 (200萬)
  firstPrize: string[]; // 頭獎 (20萬) - usually 3 sets
  additionalSixthPrize: string[]; // 增開六獎 (200元)
}

export enum PrizeType {
  Special = '特別獎 (1000萬)',
  Grand = '特獎 (200萬)',
  First = '頭獎 (20萬)',
  Second = '二獎 (4萬)',
  Third = '三獎 (1萬)',
  Fourth = '四獎 (4000)',
  Fifth = '五獎 (1000)',
  Sixth = '六獎 (200)',
  // 雲端發票專屬獎
  CloudMillion = '雲端百萬元獎 (100萬)',
  CloudTwoThousand = '雲端兩千元獎 (2000)',
  CloudEightHundred = '雲端八百元獎 (800)',
  CloudFiveHundred = '雲端五百元獎 (500)',
  None = '未中獎'
}

export interface CheckResult {
  isMatch: boolean;
  prizeType: PrizeType;
  amount?: number;
  matchedNumber?: string;
  description?: string;
  period?: string; // which period matched
  isCurrentPeriod?: boolean; // useful for UI highlighting
  isPartial?: boolean; // if true, it means it matches suffix of Special/Grand but needs full check
  mayBeHigher?: boolean; // fewer than 8 digits entered and all of them match: a higher prize is still possible
  periodUnknown?: boolean; // the invoice period could not be determined, so it was not checked
  awaitingDraw?: { period: string; drawDate: string }; // 發票屬於尚未開獎的期別，例如 { period: '115年 11~12月', drawDate: '1/25' }
}

export interface HistoryItem {
  id: string;
  number: string;
  timestamp: number;
  result: CheckResult;
  source?: 'manual' | 'scan' | 'gmail';
  invoiceDate?: string; // YYYY/MM/DD，掃描時取得，用來在開獎後重新對獎
  checkedPeriods?: string[]; // 已比對過的期別
  latestPeriod?: string; // 對獎當時獎號資料的最新一期，之後才取得的期別要補比對
  claimedAt?: number; // 使用者標記「已領獎」的時間
  recheckedAt?: number; // 新一期開獎後自動重新對獎、結果有變動的時間
}

export interface InvoiceData {
  invoiceNumber: string;
  fullNumber?: string; // 含字軌，例如 AB12345678
  date: string; // YYYY/MM/DD
  amount: number;
  storeName?: string;
  sellerId?: string; // 賣方統編
  details?: string; // Optional raw details
  period?: string; // 對獎期別
  prize?: string; // 對獎結果
  prizeAmount?: number;
}
