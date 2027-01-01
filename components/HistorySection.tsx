import React, { useEffect, useRef, useState } from 'react';
import { HistoryItem, InvoiceData } from '../types';
import { needsFullNumber, resultLabel, shortResultLabel } from '../utils/checkLogic';
import { canMarkClaimed, urgentDeadline } from '../utils/claims';
import { isCloudPrize } from '../utils/cloudPrizes';
import { exportToCSV } from '../utils/export';
import { formatMonthDay, isClaimExpired } from '../utils/period';
import { clearHistory, clearInvoiceData, removeHistoryItem, setHistoryClaimed } from '../utils/storage';
import BackupSection from './BackupSection';
import UnclaimedReminder from './UnclaimedReminder';
import UnsavedWarning from './UnsavedWarning';

interface Props {
  history: HistoryItem[];
  /** 掃描過的發票，可匯出 */
  invoices: InvoiceData[];
  /** 還原備份後，用目前的獎號重新對獎 */
  onRestored: () => void;
  /** 只有末幾碼的中獎紀錄，要輸入完整號碼確認 */
  onConfirm: (item: HistoryItem) => void;
}

/** 一次列出幾筆；紀錄很多時不必捲很長才看得到備份 */
const PAGE_SIZE = 50;

const formatHistoryDate = (timestamp: number) => new Date(timestamp).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' });
const formatHistoryClock = (timestamp: number) => new Date(timestamp).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
const formatHistoryTime = (timestamp: number) => `${formatHistoryDate(timestamp)} ${formatHistoryClock(timestamp)}`;

/** 對獎的期別；還沒有獎號時註明 */
const periodLabel = ({ result }: HistoryItem): string =>
  result.period ?? (result.awaitingDraw ? `${result.awaitingDraw.period}（尚無獎號）` : '');

/** 只有末幾碼、還不知道中哪個獎 */
const canConfirm = (item: HistoryItem): boolean => needsFullNumber(item.result) && item.number.length < 8 && !item.claimedAt;

/** 已過期又沒領的不能再領，不顯示「標記已領」；已經標記的仍可取消 */
const canShowClaimButton = (item: HistoryItem): boolean =>
  canMarkClaimed(item) && Boolean(item.claimedAt || !item.result.period || !isClaimExpired(item.result.period));

const BADGE_CLASS = 'max-w-full px-3 py-1 rounded-full text-xs';

const ResultBadge: React.FC<{ item: HistoryItem }> = ({ item }) => {
  const { result, claimedAt } = item;
  if (claimedAt && canMarkClaimed(item)) return <span className={`${BADGE_CLASS} font-bold bg-green-100 text-green-800`}>{resultLabel(result)}・已領</span>;
  if (!result.isMatch) return <span className={`${BADGE_CLASS} bg-gray-200 text-gray-700`}>{shortResultLabel(result)}</span>;
  if (result.period && isClaimExpired(result.period)) {
    return <span className={`${BADGE_CLASS} font-bold bg-gray-200 text-gray-700`} title="已超過領獎期限">{resultLabel(result)}（已過期）</span>;
  }
  return <span className={`${BADGE_CLASS} font-bold ${result.isPartial ? 'bg-orange-100 text-orange-800' : 'bg-red-100 text-red-700'}`}>{resultLabel(result)}</span>;
};

/** 「紀錄」分頁：領獎提醒、歷史紀錄、匯出、備份與還原 */
const HistorySection: React.FC<Props> = ({ history, invoices, onRestored, onConfirm }) => {
  const [confirmClear, setConfirmClear] = useState(false);
  const [winsOnly, setWinsOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const visible = winsOnly ? history.filter(item => item.result.isMatch) : history;

  /** 刪除後把焦點移到下一筆（沒有就上一筆、標題），用鍵盤可以連續刪除 */
  const deleteHistoryItem = (id: string, button: HTMLElement) => {
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-delete-history]')];
    const index = buttons.indexOf(button);
    (buttons[index + 1] ?? buttons[index - 1] ?? headingRef.current)?.focus({ preventScroll: true });
    removeHistoryItem(id);
  };

  const handleClearAll = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    clearHistory();
    clearInvoiceData();
    setConfirmClear(false);
  };

  // 「確定清除？」幾秒內沒按就恢復
  useEffect(() => {
    if (!confirmClear) return;
    const timer = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  return (
    <div className="bg-white rounded-2xl shadow-lg p-6 max-[359px]:p-4 border border-gray-100">
      <div className="flex flex-wrap justify-between items-center gap-y-2 mb-4">
        <h2 ref={headingRef} tabIndex={-1} className="outline-none text-xl font-bold text-gray-800 flex items-center">
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2 text-indigo-600"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          歷史紀錄
        </h2>
        {history.length > 0 && (
          <label className="ml-3 mr-auto py-1.5 flex items-center gap-1.5 text-sm text-gray-600 cursor-pointer select-none">
            <input type="checkbox" checked={winsOnly} onChange={(e) => setWinsOnly(e.target.checked)} className="w-4 h-4 accent-indigo-600" />
            只看中獎
          </label>
        )}
        {invoices.length > 0 && (
          <button
            onClick={() => exportToCSV(invoices)}
            className="text-sm bg-green-50 text-green-800 hover:bg-green-100 px-3 py-1.5 rounded-lg font-medium transition-colors flex items-center"
            title="匯出掃描過的發票（CSV 檔，可用 Excel 開啟）；手動輸入的號碼不會匯出"
          >
            <svg aria-hidden="true" className="w-4 h-4 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path></svg>
            匯出掃描的發票 ({invoices.length})
          </button>
        )}
      </div>
      <UnsavedWarning />
      <UnclaimedReminder history={history} />
      <div className="space-y-2">
        {history.length === 0 && (
          <p className="text-center text-sm text-gray-500 py-6">還沒有紀錄。對過的號碼、掃描的發票，以及 Gmail 找到的中獎發票都會記在這裡。</p>
        )}
        {winsOnly && history.length > 0 && visible.length === 0 && (
          <p className="text-center text-sm text-gray-500 py-4">目前沒有中獎紀錄</p>
        )}
        {visible.slice(0, limit).map(item => {
          const deadline = urgentDeadline(item);
          return (
          <div key={item.id} data-record className="bg-gray-50 pl-3 pr-1 py-2 rounded-lg">
            {/* 第一行：號碼、結果、刪除；第二行：期別與日期、標記已領。一般字體大小都不換行，方便往下看 */}
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="mr-auto font-mono font-medium text-gray-800 text-lg max-[359px]:text-base tracking-wider break-all">{(isCloudPrize(item.result.prizeType) && item.result.matchedNumber) || item.number}</span>
              <ResultBadge item={item} />
              <button
                type="button"
                onClick={(e) => deleteHistoryItem(item.id, e.currentTarget)}
                data-delete-history
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-full text-gray-500 hover:text-red-700 hover:bg-gray-100"
                aria-label={`刪除 ${item.number} 這筆紀錄`}
                title="刪除這筆紀錄"
              >
                ✕
              </button>
            </div>
            <div className="pr-2 pb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
              <span className="mr-auto" title={formatHistoryTime(item.timestamp)}>
                {periodLabel(item) && `${periodLabel(item)}・`}
                {/* 快到期的改寫截止日，比對獎日期重要 */}
                {deadline ? <span className="font-bold text-amber-800">{formatMonthDay(deadline)} 截止</span> : (
                  <>
                    {formatHistoryDate(item.timestamp)}
                    <span className="hidden sm:inline"> {formatHistoryClock(item.timestamp)}</span>
                    <span className="hidden min-[360px]:inline"> 對獎</span>
                  </>
                )}
              </span>
              <span className="ml-auto flex gap-2">
              {canConfirm(item) && (
                <button
                  type="button"
                  onClick={() => onConfirm(item)}
                  className="shrink-0 px-3 py-1.5 rounded-lg border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50 text-sm font-medium transition-colors"
                  aria-label={`輸入 ${item.number} 的完整 8 碼`}
                >
                  輸入 8 碼
                </button>
              )}
              {canShowClaimButton(item) && (
                <button
                  type="button"
                  onClick={() => setHistoryClaimed(item.id, !item.claimedAt)}
                  className={`shrink-0 px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors ${
                    item.claimedAt ? 'border-transparent text-gray-600 underline hover:text-gray-900' : 'border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50'
                  }`}
                  aria-label={item.claimedAt ? `取消 ${item.number} 的已領獎標記` : `標記 ${item.number} 已領獎`}
                >
                  {item.claimedAt ? '取消已領' : '標記已領'}
                </button>
              )}
              </span>
            </div>
            {item.recheckedAt && (
              <p className="pb-1 text-xs text-indigo-700">新一期開獎後已重新對獎（{formatHistoryTime(item.recheckedAt)}）</p>
            )}
          </div>
          );
        })}
      </div>
      {visible.length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)} className="mt-3 w-full py-2.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium">
          再顯示 {Math.min(PAGE_SIZE, visible.length - limit)} 筆（共 {visible.length} 筆）
        </button>
      )}
      <BackupSection hasRecords={history.length > 0 || invoices.length > 0} onRestored={onRestored} />
      {/* 清除會刪掉所有紀錄，放在最下面，離常用的按鈕遠一點 */}
      {(history.length > 0 || invoices.length > 0) && (
        <div className="mt-4 pt-4 border-t border-gray-100 flex flex-wrap items-center gap-3 text-sm">
          <button
            onClick={handleClearAll}
            className={`px-3 py-2 rounded-lg font-medium transition-colors ${confirmClear ? 'text-white bg-red-600 hover:bg-red-700' : 'text-gray-600 underline hover:text-red-700 -ml-3'}`}
          >
            {confirmClear ? '確定清除所有紀錄與掃描的發票？' : '清除全部'}
          </button>
          {confirmClear && <button onClick={() => setConfirmClear(false)} className="px-2 py-2 text-gray-600 hover:text-gray-900">取消</button>}
        </div>
      )}
    </div>
  );
};

export default HistorySection;
