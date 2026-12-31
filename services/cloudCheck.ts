import { CheckResult, PrizeType } from '../types';
import { checkCloudPrize, cloudWin, FIVE_HUNDRED_AMOUNT, periodOfPrefix } from '../utils/cloudPrizes';
import { checkFiveHundred, CloudInvoice } from './cloudFiveHundred';
import { loadCloudPrizeLists } from './cloudPrizes';

/**
 * other：字軌不在這幾期的雲端發票中（可能是紙本發票或打錯）
 * failed／unpublished：清單下載失敗或還沒公布，不能說沒中獎
 */
export type CloudCheck = { status: 'win'; result: CheckResult } | { status: 'lose' | 'other' | 'failed' | 'unpublished' };

/** 一次比對多張發票（字軌＋8 碼）的四種雲端發票專屬獎 */
export const checkCloudInvoices = async (numbers: string[], periods: string[]): Promise<Map<string, CloudCheck>> => {
  const { lists, unpublished, failed } = await loadCloudPrizeLists(periods);
  const checks = new Map<string, CloudCheck>();
  const fiveHundred: CloudInvoice[] = [];
  for (const fullNumber of numbers) {
    const result = checkCloudPrize(fullNumber, lists);
    const period = periodOfPrefix(fullNumber, lists);
    if (result) checks.set(fullNumber, { status: 'win', result });
    else if (period) fiveHundred.push({ fullNumber, period });
    else checks.set(fullNumber, { status: failed.length > 0 ? 'failed' : unpublished.length > 0 ? 'unpublished' : 'other' });
  }
  if (fiveHundred.length > 0) {
    const statuses = await checkFiveHundred(fiveHundred);
    for (const { fullNumber, period } of fiveHundred) {
      const status = statuses.get(fullNumber) ?? 'failed';
      checks.set(fullNumber, status === 'win'
        ? { status, result: cloudWin(PrizeType.CloudFiveHundred, FIVE_HUNDRED_AMOUNT, period, fullNumber) }
        : { status });
    }
  }
  return checks;
};
