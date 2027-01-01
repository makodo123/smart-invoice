import React, { useEffect, useRef, useState } from 'react';
import { checkCloudInvoices, CloudCheck } from '../services/cloudCheck';
import { CheckResult, HistoryItem, WinningNumbers } from '../types';
import { checkAgainstPeriods, pickBestResult, resultLabel } from '../utils/checkLogic';
import { MAX_LIST_LENGTH, parseInvoiceList, ParsedInvoiceList } from '../utils/invoiceList';
import { getClaimablePeriods, getComparePeriods, isClaimExpired, keepInvoicesHint, shortPeriods } from '../utils/period';
import { saveHistoryItems, saveWins } from '../utils/storage';

/** 紀錄最多 300 筆，一次對太多會擠掉其他紀錄 */
const MAX_NUMBERS = 200;
const MAX_UNREADABLE_SHOWN = 5;

interface Props {
  winningNumbersList: WinningNumbers[];
  selectedIndex: number;
  /** 直接貼在上方輸入框的內容：不用再按按鈕，馬上對獎 */
  pasted: { text: string };
  onClose: () => void;
}

type Outcome = ParsedInvoiceList & { skipped: number };
type CloudState = 'idle' | 'checking' | 'done' | 'error';

const isWin = (result: CheckResult) => result.isMatch && !result.isPartial && !(result.period && isClaimExpired(result.period));
const isUncertain = (result: CheckResult) => Boolean(result.isMatch && result.isPartial && !(result.period && isClaimExpired(result.period)));

/** 一次貼上多個號碼對獎；含英文字軌的可以再對雲端發票專屬獎 */
const BatchCheck: React.FC<Props> = ({ winningNumbersList, selectedIndex, pasted, onClose }) => {
  const [text, setText] = useState(pasted.text);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [cloudState, setCloudState] = useState<CloudState>('idle');
  const [cloudChecks, setCloudChecks] = useState<Map<string, CloudCheck>>(new Map());
  // 清單下載途中又改對別的號碼時，不採用舊的結果
  const session = useRef(0);

  const check = (content: string) => {
    session.current += 1;
    const parsed = parseInvoiceList(content);
    const numbers = parsed.numbers.slice(0, MAX_NUMBERS);
    const now = Date.now();
    saveHistoryItems(numbers.flatMap((number, index): HistoryItem[] => {
      const digits = number.slice(-8).replace(/\D/g, '');
      const checks = checkAgainstPeriods(digits, winningNumbersList, selectedIndex);
      const best = pickBestResult(checks);
      return best ? [{
        id: `${now}-${index}-${digits}`, number: digits, timestamp: now, result: best, latestPeriod: winningNumbersList[0].period,
        source: 'manual', checkedPeriods: checks.flatMap(item => (item.period ? [item.period] : [])),
      }] : [];
    }));
    setOutcome({ ...parsed, numbers, skipped: parsed.numbers.length - numbers.length });
    setCloudState('idle');
    setCloudChecks(new Map());
  };

  useEffect(() => {
    if (!pasted.text) return;
    setText(pasted.text);
    check(pasted.text);
  }, [pasted]);

  const withPrefix = outcome?.numbers.filter(number => number.length === 10) ?? [];

  const checkCloud = async () => {
    const current = session.current;
    setCloudState('checking');
    try {
      const checks = await checkCloudInvoices(withPrefix, getClaimablePeriods(winningNumbersList).map(item => item.period));
      if (current !== session.current) return;
      const now = Date.now();
      saveWins([...checks].flatMap(([number, item], index): HistoryItem[] => (item.status === 'win' ? [{
        id: `${now}-${index}-${number}`, number: number.slice(2), timestamp: now, result: item.result, source: 'manual', checkedPeriods: [item.result.period!],
      }] : [])));
      setCloudChecks(checks);
      setCloudState('done');
    } catch (error) {
      console.warn('Unable to check the cloud prizes', error);
      if (current === session.current) setCloudState('error');
    }
  };

  // 每次顯示都用目前的獎號計算，更新獎號或切換期別後結果也會跟著變
  const rows = (outcome?.numbers ?? []).flatMap(number => {
    const cloud = cloudChecks.get(number);
    const best = pickBestResult([
      ...checkAgainstPeriods(number.slice(-8).replace(/\D/g, ''), winningNumbersList, selectedIndex),
      ...(cloud?.status === 'win' ? [cloud.result] : []),
    ]);
    return best ? [{ number, result: best }] : [];
  });
  const wins = rows.filter(row => isWin(row.result));
  const uncertain = rows.filter(row => isUncertain(row.result));
  const others = rows.filter(row => !isWin(row.result) && !isUncertain(row.result));
  const countCloud = (status: CloudCheck['status']) => [...cloudChecks.values()].filter(item => item.status === status).length;

  return (
    <section aria-label="一次對多張" className="mt-2 mb-3 p-3 rounded-xl border break-words border-gray-200 bg-gray-50 text-sm text-gray-700">
      <form onSubmit={(e) => { e.preventDefault(); check(text); }}>
        <label htmlFor="batch-numbers" className="block mb-2">貼上多個號碼，用換行、空白或逗號分開。可以是完整號碼或末 3 碼。</label>
        <textarea
          id="batch-numbers"
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'AB-12345678\n12345678\n123 456 789'}
          maxLength={MAX_LIST_LENGTH}
          autoComplete="off"
          spellCheck={false}
          className="block w-full p-3 rounded-lg border-2 border-indigo-100 text-base font-mono text-gray-800 placeholder:text-gray-500 focus:border-indigo-500 outline-none"
        />
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="submit" disabled={!text.trim() || winningNumbersList.length === 0} className="flex-1 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold disabled:opacity-50">全部對獎</button>
          <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl border border-gray-300 bg-white hover:bg-gray-100 font-medium">關閉</button>
        </div>
      </form>

      <div role="status" aria-live="polite">
        {outcome && outcome.numbers.length === 0 && <p className="mt-3 text-amber-800">找不到發票號碼，請確認每個號碼是 8 碼，或只貼末 3 碼。</p>}
        {rows.length > 0 && (
          <p className="mt-3 text-base font-bold text-gray-800">
            共 {rows.length} 張：中獎 {wins.length} 張{uncertain.length > 0 && `、要確認 ${uncertain.length} 張`}、沒中 {others.length} 張。
          </p>
        )}
        {others.length > 0 && (
          <p className="mt-1">
            比對了 {shortPeriods(getComparePeriods(winningNumbersList, selectedIndex).map(item => item.period))}。
            <span className="font-bold text-amber-800">{keepInvoicesHint(winningNumbersList[0].period)}</span>
          </p>
        )}
        {outcome && outcome.skipped > 0 && <p className="mt-1 text-amber-800">一次最多對 {MAX_NUMBERS} 張，最後 {outcome.skipped} 張還沒對，請分次貼上。</p>}
      </div>

      {outcome && rows.length > 0 && (
        <div className="mt-2 space-y-2">
          {wins.length + uncertain.length > 0 && <ResultList rows={[...wins, ...uncertain]} highlight />}
          {uncertain.length + wins.filter(row => row.result.mayBeHigher).length > 0 && (
            <p>只有末幾碼的，請到「紀錄」按「輸入 8 碼」，確認中了哪個獎。</p>
          )}
          {others.length > 0 && (
            <details>
              <summary className="cursor-pointer py-1.5 underline">看沒中的 {others.length} 張</summary>
              <ResultList rows={others} />
            </details>
          )}
          <p className="text-gray-600">都已記錄在「紀錄」。{outcome.duplicates > 0 && `有 ${outcome.duplicates} 個重複的號碼，只算一次。`}</p>
        </div>
      )}

      {outcome && outcome.unreadable.length > 0 && outcome.numbers.length > 0 && (
        <div className="mt-2 text-amber-800">
          <p>有 {outcome.unreadable.length} 行讀不出號碼，沒有對獎：</p>
          <ul className="list-disc pl-5 break-all">
            {outcome.unreadable.slice(0, MAX_UNREADABLE_SHOWN).map((line, index) => <li key={index}>{line.slice(0, 40)}</li>)}
          </ul>
        </div>
      )}

      {withPrefix.length > 0 && (
        <div className="mt-3 pt-3 border-t border-gray-200" role="status" aria-live="polite">
          {cloudState === 'done' ? (
            <p>
              雲端發票專屬獎：中 {countCloud('win')} 張、沒中 {countCloud('lose')} 張。
              {countCloud('other') > 0 && `${countCloud('other')} 張不是這幾期雲端發票的字軌。`}
              {countCloud('unpublished') > 0 && `${countCloud('unpublished')} 張的清單還沒公布，請過幾天再試。`}
              {countCloud('failed') > 0 && `${countCloud('failed')} 張的清單下載失敗，還不能確定。`}
            </p>
          ) : (
            <p>
              {cloudState === 'error' ? '專屬獎清單下載失敗，請確認網路後再試一次。'
                : cloudState === 'checking' ? '正在下載雲端發票專屬獎的清單…'
                  : `有英文字軌的 ${withPrefix.length} 張還沒對雲端發票專屬獎。存在載具的雲端發票才能領。`}
            </p>
          )}
          {(cloudState !== 'done' || countCloud('failed') > 0) && (
            <button type="button" onClick={checkCloud} disabled={cloudState === 'checking'} className="mt-2 px-4 py-2 rounded-lg border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50 font-medium disabled:opacity-50">
              {cloudState === 'checking' ? '對獎中…' : cloudState === 'idle' ? '再對雲端發票專屬獎' : '再試一次'}
            </button>
          )}
        </div>
      )}
    </section>
  );
};

const ResultList: React.FC<{ rows: { number: string; result: CheckResult }[]; highlight?: boolean }> = ({ rows, highlight = false }) => (
  <ul className="space-y-1">
    {rows.map(({ number, result }) => (
      <li key={number} className="flex flex-wrap items-center justify-between gap-x-3 rounded-lg px-3 py-2 bg-white">
        <span className="font-mono text-base text-gray-800 min-w-0 break-all">{number}</span>
        <span className={highlight ? (result.isPartial ? 'font-bold text-orange-800' : 'font-bold text-red-700') : 'text-gray-600'}>
          {resultLabel(result)}{result.isMatch && result.period && `・${result.period}${isClaimExpired(result.period) ? '（已過期）' : ''}`}
        </span>
      </li>
    ))}
  </ul>
);

export default BatchCheck;
