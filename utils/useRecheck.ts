import { useEffect, useState } from 'react';
import { WinningNumbers } from '../types';
import { needsFullNumber, resultLabel } from './checkLogic';
import { recheckHistory } from './historyRecheck';
import { getHistory, saveHistoryList, updateInvoiceResults } from './storage';

export interface RecheckNotice {
  hasWinners: boolean;
  text: string;
}

/**
 * 替歷史紀錄中當時尚未開獎的發票，用目前的獎號重新對獎，並回傳要顯示的說明。
 * 獎號更新時自動執行；還原備份後由畫面呼叫 recheck。
 */
export const useRecheck = (winningNumbersList: WinningNumbers[]) => {
  const [notice, setNotice] = useState<RecheckNotice | null>(null);

  const recheck = () => {
    if (winningNumbersList.length === 0) return;
    const { history, changed, dirty } = recheckHistory(getHistory(), winningNumbersList);
    if (!dirty) return;
    saveHistoryList(history);
    updateInvoiceResults(changed.filter(item => item.source === 'scan').map(item => ({
      invoiceNumber: item.number,
      date: item.invoiceDate ?? '',
      period: item.result.period,
      prize: resultLabel(item.result),
      prizeAmount: item.result.isMatch && !item.result.isPartial ? item.result.amount : 0,
    })));
    if (changed.length === 0) return;
    const winners = changed.filter(item => item.result.isMatch);
    const partial = winners.filter(item => needsFullNumber(item.result));
    const names = winners.slice(0, 3).map(item => `${item.number}（${resultLabel(item.result)}）`).join('、');
    setNotice({
      hasWinners: winners.length > 0,
      text: `新一期獎號已公布，已為 ${changed.length} 筆歷史紀錄重新對獎` + (winners.length > 0
        ? `，其中 ${winners.length} 張中獎或疑似中獎：${names}${winners.length > 3 ? ' 等' : ''}。`
          // 只有末幾碼的紀錄要找出發票、輸入完整號碼，才知道實際獎項
          + (partial.length > 0 ? `${partial.slice(0, 3).map(item => item.number).join('、')}${partial.length > 3 ? ' 等' : ''} 還不確定是哪個獎，請找出發票，到「紀錄」按「輸入 8 碼」。` : '')
        : '，皆未中獎。'),
    });
  };

  useEffect(recheck, [winningNumbersList]);
  return { notice, recheck, dismiss: () => setNotice(null) };
};
