import React, { useState } from 'react';
import { CheckResult, PrizeType, WinningNumbers } from '../types';
import { checkFiveHundred } from '../services/cloudFiveHundred';
import { loadCloudPrizeLists } from '../services/cloudPrizes';
import { checkCloudPrize, cloudWin, FIVE_HUNDRED_AMOUNT, periodOfPrefix, toFullInvoiceNumber } from '../utils/cloudPrizes';
import { resultLabel } from '../utils/checkLogic';
import { formatShortDate, getClaimablePeriods, getClaimWindow } from '../utils/period';
import { estimateNetPrize } from '../utils/prize';
import { saveWins } from '../utils/storage';
import ClaimPlaces from './ClaimPlaces';

/** 官方網頁：各獎項清單 */
const OFFICIAL_LIST_URL = 'https://invoice.etax.nat.gov.tw/cloudNowNumber.html';

type Outcome =
  | { kind: 'win'; number: string; result: CheckResult }
  | { kind: 'info' | 'error'; text: string };

/** 輸入字軌＋8 碼，比對雲端發票專屬獎；清單較大，按下按鈕才下載 */
const CloudPrizeSection: React.FC<{ winningNumbersList: WinningNumbers[] }> = ({ winningNumbersList }) => {
  const [input, setInput] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const check = async (number: string): Promise<Outcome> => {
    const win = (result: CheckResult): Outcome => {
      saveWins([{ id: `${Date.now()}-${number}`, number: number.slice(2), timestamp: Date.now(), result, source: 'manual', checkedPeriods: [result.period!] }]);
      return { kind: 'win', number, result };
    };
    const { lists, unpublished, failed } = await loadCloudPrizeLists(getClaimablePeriods(winningNumbersList).map(item => item.period));
    const result = checkCloudPrize(number, lists);
    if (result) return win(result);

    const period = periodOfPrefix(number, lists);
    if (period) {
      const status = (await checkFiveHundred([{ fullNumber: number, period }])).get(number);
      if (status === 'win') return win(cloudWin(PrizeType.CloudFiveHundred, FIVE_HUNDRED_AMOUNT, period, number));
      if (status === 'lose') return { kind: 'info', text: `${number} 沒有中 ${period} 的雲端發票專屬獎。` };
      return {
        kind: 'error',
        text: `${number} 沒有中 ${period} 的百萬元、兩千元、八百元獎，但五百元獎還不能確定：`
          + (status === 'unpublished' ? '清單還沒公布，請過幾天再試。' : '清單下載失敗，請確認網路後再試一次。'),
      };
    }
    // 沒對到可能是因為缺了某一期的清單，不能說沒中獎
    if (failed.length > 0) return { kind: 'error', text: `下載 ${failed.join('、')} 的中獎清單失敗，還不能確定有沒有中獎。請確認網路後再試一次。` };
    return {
      kind: 'info',
      text: `「${number.slice(0, 2)}」不是 ${lists.map(list => list.period).join('、') || '這幾期'} 雲端發票的字軌，請確認有沒有打錯。`
        + (unpublished.length > 0 ? `${unpublished.join('、')} 的清單還沒公布，請過幾天再試。` : ''),
    };
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isChecking) return;
    const number = toFullInvoiceNumber(input);
    if (!number) {
      setOutcome({ kind: 'error', text: '請輸入 2 個英文字和 8 個數字，例如 AB12345678。' });
      return;
    }
    setInput(number);
    setOutcome(null);
    setIsChecking(true);
    try {
      setOutcome(await check(number));
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <section className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100 mt-6">
      <h2 className="text-xl font-bold text-gray-800 mb-2 flex items-center">
        <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2 text-indigo-600"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" /></svg>
        雲端發票專屬獎
      </h2>
      <p className="text-sm text-gray-600 mb-3">
        存在手機條碼、會員等載具的雲端發票，另外還能中百萬元、兩千元、八百元、五百元獎。英文字軌和 8 碼都要相同。
      </p>
      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => { setInput(e.target.value); setOutcome(null); }}
          placeholder="例如 AB12345678"
          aria-label="雲端發票號碼（字軌＋8 碼）"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={40}
          className="min-w-0 flex-grow p-3 border-2 border-indigo-100 rounded-xl text-lg font-mono tracking-wider uppercase placeholder:normal-case placeholder:text-gray-500 placeholder:text-base placeholder:tracking-normal focus:border-indigo-500 outline-none"
        />
        <button type="submit" disabled={isChecking || winningNumbersList.length === 0} className="shrink-0 px-5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition-colors disabled:opacity-50">
          {isChecking ? '對獎中…' : '對獎'}
        </button>
      </form>
      <div role="status" aria-live="polite">
        {isChecking && <p className="mt-3 text-sm text-gray-600">正在下載中獎清單（約 1 MB），第一次需要幾秒…</p>}
        {outcome?.kind === 'win' && <CloudWin number={outcome.number} result={outcome.result} />}
        {outcome && outcome.kind !== 'win' && (
          <p className={`mt-3 text-sm rounded-lg px-3 py-2 ${outcome.kind === 'error' ? 'text-amber-800 bg-amber-50' : 'text-gray-700 bg-gray-50'}`}>{outcome.text}</p>
        )}
      </div>
      <p className="mt-3 text-sm text-gray-600">
        掃描紙本 QR Code 的發票已經印出，不能領專屬獎。中獎清單來自
        <a href={OFFICIAL_LIST_URL} target="_blank" rel="noreferrer" className="inline-block py-1.5 text-indigo-600 underline mx-0.5">財政部網站</a>。
      </p>
    </section>
  );
};

/** 專屬獎的中獎說明；「對獎」輸入框比對到時也使用 */
export const CloudWin: React.FC<{ number: string; result: CheckResult }> = ({ number, result }) => {
  const claim = getClaimWindow(result.period!);
  const prize = estimateNetPrize(result.amount || 0);
  return (
    <div className="mt-4 bg-yellow-400 text-yellow-900 rounded-xl p-4 text-center animate-fade-in">
      <div className="text-xl font-bold">🎉 中{resultLabel(result)}！</div>
      <div className="mt-1 font-mono font-bold tracking-wider">{number}</div>
      <div className="mt-3 bg-white/90 text-gray-700 rounded-lg p-3 text-left text-sm space-y-1">
        <p>{result.period}，獎金 {result.amount?.toLocaleString()} 元，預估實拿 <span className="font-bold">{prize.net.toLocaleString()}</span> 元。設定自動匯款領獎的免印花稅。</p>
        <p>・手機條碼載具：設定過領獎帳戶會自動匯款；沒設定的，到超商多媒體機印出中獎發票再去領獎。</p>
        <p>・會員載具：請到店家印出中獎發票再去領獎。</p>
        <p>・開獎前已印出紙本的，不能領專屬獎。同時中一般獎項時，只能領其中一個。</p>
        {claim && <p>・領獎期間：{formatShortDate(claim.claimStart)} ～ {formatShortDate(claim.claimEnd)}</p>}
        <p className="pt-2 font-bold text-gray-800">去哪裡領</p>
        <ClaimPlaces types={[result.prizeType]} />
        <p className="text-gray-600">已記錄在「紀錄」。</p>
      </div>
    </div>
  );
};

export default CloudPrizeSection;
