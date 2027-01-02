import React, { useEffect, useState } from 'react';
import { checkCloudInvoices, CloudCheck } from '../services/cloudCheck';
import { WinningNumbers } from '../types';
import { getClaimablePeriods } from '../utils/period';
import { saveWins } from '../utils/storage';
import { CloudWin } from './CloudPrizeSection';

interface Props {
  /** 字軌＋8 碼，例如 AB12345678 */
  number: string;
  winningNumbersList: WinningNumbers[];
  /** 中了專屬獎，讓外層不要再寫「沒中獎」 */
  onWin: () => void;
}

const MESSAGES: Record<Exclude<CloudCheck['status'], 'win'>, string> = {
  lose: '雲端發票專屬獎也沒有中。',
  other: '字軌不在這幾期的雲端發票中，可能是紙本發票、還沒開獎，或打錯了。',
  failed: '雲端發票專屬獎的清單下載失敗，還不能確定有沒有中獎。',
  unpublished: '雲端發票專屬獎的清單還沒公布，請過幾天再試。',
};

/** 輸入框的號碼有英文字軌時，接著比對雲端發票專屬獎。換號碼時由外層用 key 重新建立 */
const CloudCheckLine: React.FC<Props> = ({ number, winningNumbersList, onWin }) => {
  const [check, setCheck] = useState<CloudCheck | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setCheck(null);
    checkCloudInvoices([number], getClaimablePeriods(winningNumbersList).map(item => item.period))
      .then(checks => checks.get(number)!, (error): CloudCheck => {
        console.warn('Unable to check the cloud prizes', error);
        return { status: 'failed' };
      })
      .then(result => {
        if (cancelled) return;
        setCheck(result);
        if (result.status !== 'win') return;
        const now = Date.now();
        saveWins([{ id: `${now}-${number}`, number: number.slice(2), timestamp: now, result: result.result, source: 'manual', checkedPeriods: [result.result.period!] }]);
        onWin();
      });
    return () => { cancelled = true; };
  }, [number, attempt]);

  if (check?.status === 'win') return <CloudWin number={number} result={check.result} />;
  return (
    <p className={`mt-2 px-3 py-2 rounded-lg text-sm ${check && check.status !== 'lose' ? 'bg-amber-50 text-amber-800' : 'bg-gray-50 text-gray-600'}`}>
      <span className="font-mono font-bold">{number}</span>：{check ? MESSAGES[check.status] : '正在比對雲端發票專屬獎…'}
      {check?.status === 'failed' && <button type="button" onClick={() => setAttempt(attempt + 1)} className="ml-1 py-1.5 underline font-bold">再試一次</button>}
    </p>
  );
};

export default CloudCheckLine;
