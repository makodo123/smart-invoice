import { WinningNumbers } from '../types';

export interface PeriodRange {
  /** 西元年 */
  year: number;
  startMonth: number;
  endMonth: number;
  /** 期別第一天 00:00 */
  start: Date;
  /** 期別最後一天 23:59:59.999 */
  end: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 解析「115年 07~08月」「112年 09-10月」等期別字串 */
export const parsePeriod = (period: string): PeriodRange | null => {
  const match = period.match(/(\d{2,4})\s*年\s*(\d{1,2})\s*[-~～－至]\s*(\d{1,2})\s*月/);
  if (!match) return null;
  const rawYear = Number(match[1]);
  const year = rawYear >= 1911 ? rawYear : rawYear + 1911;
  const startMonth = Number(match[2]);
  const endMonth = Number(match[3]);
  const start = new Date(year, startMonth - 1, 1);
  const end = new Date(year, endMonth, 0, 23, 59, 59, 999);
  return { year, startMonth, endMonth, start, end };
};

/**
 * 解析發票日期：支援 YYYY/MM/DD、民國 YYY/MM/DD、YYYY-MM-DD、YYYY年MM月DD日。
 * 無法解析時回傳 null。
 */
export const parseInvoiceDate = (value?: string | null): Date | null => {
  if (!value) return null;
  const match = value.match(/(\d{3,4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})/);
  if (!match) return null;
  const rawYear = Number(match[1]);
  const year = rawYear >= 1911 ? rawYear : rawYear + 1911;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
};

/** 找出發票日期所屬的期別（找不到回傳 -1） */
export const findPeriodIndexForDate = (date: Date, list: WinningNumbers[]): number =>
  list.findIndex(item => {
    const range = parsePeriod(item.period);
    return Boolean(range && date >= range.start && date <= range.end);
  });

/**
 * 依收信時間推測可能的期別。電子發票通知可能在期別結束後幾天才寄出，
 * 所以交界處（次月前 graceDays 天）會同時回傳前後兩期，由呼叫端兩期都比對。
 */
export const findCandidatePeriodIndexes = (timestamp: number, list: WinningNumbers[], graceDays = 3): number[] =>
  list.flatMap((item, index) => {
    const range = parsePeriod(item.period);
    if (!range) return [];
    return timestamp >= range.start.getTime() && timestamp <= range.end.getTime() + graceDays * DAY_MS ? [index] : [];
  });

/**
 * 還能領獎的期別（含尚未開始領獎的），畫面上只列出這些。
 * 全部都過期時（太久沒連線、只剩舊獎號）保留最新一期，並由畫面標示已過領獎期限。
 */
export const getClaimablePeriods = (list: WinningNumbers[], now: Date = new Date()): WinningNumbers[] => {
  const claimable = list.filter(item => !isClaimExpired(item.period, now));
  return claimable.length > 0 ? claimable : list.slice(0, 1);
};

/** 對獎期別：選取的期別與它的前一期；已過領獎期限的不比對 */
export const getComparePeriods = (list: WinningNumbers[], selectedIndex: number, now: Date = new Date()): WinningNumbers[] => {
  const claimable = getClaimablePeriods(list, now);
  const start = Math.min(Math.max(selectedIndex, 0), Math.max(claimable.length - 1, 0));
  return claimable.slice(start, start + 2);
};

export interface ClaimWindow {
  /** 開獎日：期別結束後的次月 25 日 */
  drawDate: Date;
  /** 領獎期間：開獎次月 6 日起 */
  claimStart: Date;
  /** 領獎期間：至領獎起始日 3 個月後的 5 日；遇週六、週日順延到週一 */
  claimEnd: Date;
}

/** 統一發票開獎日與領獎期間（每單月 25 日開獎，次月 6 日起領獎 3 個月） */
export const getClaimWindow = (period: string): ClaimWindow | null => {
  const range = parsePeriod(period);
  if (!range) return null;
  const { year, endMonth } = range;
  // 末日遇假日順延（例如 115年 03~04月期的 9/5 是週六，領到 9/7）
  const lastDay = new Date(year, endMonth + 4, 5).getDay();
  const extraDays = lastDay === 6 ? 2 : lastDay === 0 ? 1 : 0;
  return {
    drawDate: new Date(year, endMonth, 25),
    claimStart: new Date(year, endMonth + 1, 6),
    claimEnd: new Date(year, endMonth + 4, 5 + extraDays, 23, 59, 59, 999),
  };
};

export const isClaimExpired = (period: string, now: Date = new Date()): boolean => {
  const window = getClaimWindow(period);
  return Boolean(window && now > window.claimEnd);
};

export const formatShortDate = (date: Date): string =>
  `${date.getFullYear() - 1911}/${date.getMonth() + 1}/${date.getDate()}`;

const formatPeriodLabel = (year: number, startMonth: number) =>
  `${year - 1911}年 ${String(startMonth).padStart(2, '0')}~${String(startMonth + 1).padStart(2, '0')}月`;

export interface UpcomingPeriod {
  /** 例如「115年 09~10月」 */
  period: string;
  /** 例如「9–10 月」，用在說明文字 */
  monthsLabel: string;
  drawDate: Date;
}

const toUpcoming = (year: number, startMonth: number): UpcomingPeriod => ({
  period: formatPeriodLabel(year, startMonth),
  monthsLabel: `${startMonth}–${startMonth + 1} 月`,
  // 期別結束後的次月 25 日開獎（11~12 月期在隔年 1 月）
  drawDate: new Date(year, startMonth + 1, 25),
});

/** 資料檔名用的期別代號，例如「115年 09~10月」→ 11509 */
export const periodCode = (period: string): string | null => {
  const range = parsePeriod(period);
  return range && `${range.year - 1911}${String(range.startMonth).padStart(2, '0')}`;
};

/** 發票日期所屬的期別（單數月開始、每兩個月一期）與開獎日 */
export const periodOfDate = (date: Date): UpcomingPeriod => {
  const month = date.getMonth() + 1;
  return toUpcoming(date.getFullYear(), month % 2 === 1 ? month : month - 1);
};

/** 已公布的最新一期之後的下一期（尚未開獎） */
export const nextPeriodAfter = (latestPeriod: string): UpcomingPeriod | null => {
  const range = parsePeriod(latestPeriod);
  if (!range) return null;
  const nextStart = new Date(range.year, range.endMonth, 1);
  return toUpcoming(nextStart.getFullYear(), nextStart.getMonth() + 1);
};

export const formatMonthDay = (date: Date): string => `${date.getMonth() + 1}/${date.getDate()}`;

export type DrawStatus = 'upcoming' | 'today' | 'drawn';

/** 開獎日之前、當天（號碼通常下午才公布）、之後 */
export const drawStatus = (drawDate: Date, now: Date = new Date()): DrawStatus => {
  const sameDay = now.getFullYear() === drawDate.getFullYear() && now.getMonth() === drawDate.getMonth() && now.getDate() === drawDate.getDate();
  if (sameDay) return 'today';
  return now < drawDate ? 'upcoming' : 'drawn';
};

/** 已公布的最新一期之後的發票還不能對獎，提醒先留著，不要因為「未中獎」就丟掉 */
export const keepInvoicesHint = (latestPeriod: string, now: Date = new Date()): string | null => {
  const upcoming = nextPeriodAfter(latestPeriod);
  if (!upcoming) return null;
  return drawStatus(upcoming.drawDate, now) === 'drawn'
    ? `${upcoming.monthsLabel}的發票還沒有獎號，請先留著。`
    : `${upcoming.monthsLabel}的發票 ${formatMonthDay(upcoming.drawDate)} 才開獎，請先留著。`;
};

/** 比對的期別，同一行要放得下所以省略年份，例如「09~10月、07~08月」 */
export const shortPeriods = (periods: (string | undefined)[]): string =>
  periods.flatMap(period => (period ? [period.replace(/^\d+年\s*/, '')] : [])).join('、');

/** Gmail 掃描時，期別結束後多收幾天的信（月底開立、隔天才寄到的發票） */
export const SCAN_GRACE_DAYS = 2;

export interface ScanRange {
  /** Gmail 搜尋條件用（前後各多 5 天，實際範圍再由 minTimestamp / maxTimestamp 篩選） */
  apiQueryAfter: string;
  apiQueryBefore: string;
  minTimestamp: number;
  maxTimestamp: number;
  /** 實際保留的收信日期範圍，例如「2026/07/01 ~ 2026/11/02」 */
  label: string;
}

const toSlashDate = (d: Date) =>
  `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;

/** 依要掃描的期別算出收信日期範圍：期別第一天到最後一天再加 SCAN_GRACE_DAYS 天 */
export const getScanRange = (list: WinningNumbers[]): ScanRange | null => {
  const ranges = list.map(item => parsePeriod(item.period)).filter((r): r is PeriodRange => r !== null);
  if (ranges.length === 0) return null;
  const start = new Date(Math.min(...ranges.map(r => r.start.getTime())));
  const end = new Date(Math.max(...ranges.map(r => r.end.getTime())));
  const graceEnd = new Date(end);
  graceEnd.setDate(graceEnd.getDate() + SCAN_GRACE_DAYS);
  const apiAfter = new Date(start);
  apiAfter.setDate(apiAfter.getDate() - 5);
  const apiBefore = new Date(end);
  apiBefore.setDate(apiBefore.getDate() + 5);
  return {
    apiQueryAfter: toSlashDate(apiAfter),
    apiQueryBefore: toSlashDate(apiBefore),
    minTimestamp: start.getTime(),
    maxTimestamp: graceEnd.getTime(),
    label: `${toSlashDate(start)} ~ ${toSlashDate(graceEnd)}`,
  };
};
