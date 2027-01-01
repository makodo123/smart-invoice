import { HistoryItem, PrizeType } from '../types';
import { getClaimWindow, isClaimExpired } from './period';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 剩下幾天以內用醒目的顏色提醒 */
export const URGENT_DAYS = 14;

/** 確定中獎的紀錄才能標記已領（末幾碼相同、還沒輸入完整號碼的不確定有沒有中） */
export const canMarkClaimed = (item: HistoryItem): boolean => item.result.isMatch && !item.result.isPartial;

export interface UnclaimedSummary {
  /** 還沒領、也還沒過期的中獎發票張數 */
  count: number;
  claimStart: Date;
  /** 最近的領獎期限 */
  claimEnd: Date;
  /** 距離最近的期限還有幾天；0 代表今天截止 */
  daysLeft: number;
  /** 這些發票中了哪些獎 */
  prizeTypes: PrizeType[];
  /** 還沒到開始領獎的日期 */
  notStarted: boolean;
}

/** 快到期（URGENT_DAYS 天內）又還沒領的中獎發票，回傳期限；包含還要輸入完整號碼確認的 */
export const urgentDeadline = ({ result, claimedAt }: HistoryItem, now: Date = new Date()): Date | null => {
  if (!result.isMatch || claimedAt || !result.period || isClaimExpired(result.period, now)) return null;
  const end = getClaimWindow(result.period)?.claimEnd;
  return end && daysUntil(end, now) <= URGENT_DAYS ? end : null;
};

/** 距離期限的說明，例如「剩 14 天」 */
export const daysLeftText = (days: number): string => (days <= 0 ? '今天截止' : days === 1 ? '明天截止' : `剩 ${days} 天`);

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const daysUntil = (end: Date, now: Date) => Math.round((startOfDay(end) - startOfDay(now)) / DAY_MS);

/** 整理還沒領的中獎發票；沒有時回傳 null */
export const summarizeUnclaimed = (history: HistoryItem[], now: Date = new Date()): UnclaimedSummary | null => {
  const unclaimed = history.filter(item => canMarkClaimed(item) && !item.claimedAt && item.result.period && !isClaimExpired(item.result.period, now));
  const windows = unclaimed.flatMap(item => getClaimWindow(item.result.period!) ?? []);
  if (windows.length === 0) return null;
  const nearest = windows.reduce((a, b) => (b.claimEnd < a.claimEnd ? b : a));
  return {
    count: windows.length,
    prizeTypes: [...new Set(unclaimed.map(item => item.result.prizeType))],
    claimStart: nearest.claimStart,
    claimEnd: nearest.claimEnd,
    daysLeft: daysUntil(nearest.claimEnd, now),
    notStarted: now < nearest.claimStart,
  };
};
