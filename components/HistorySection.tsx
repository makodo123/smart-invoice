import React, { useEffect, useRef, useState } from 'react';
import { HistoryItem, InvoiceData } from '../types';
import { resultLabel, shortResultLabel } from '../utils/checkLogic';
import { canMarkClaimed } from '../utils/claims';
import { isCloudPrize } from '../utils/cloudPrizes';
import { exportToCSV } from '../utils/export';
import { isClaimExpired } from '../utils/period';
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
}

/** 一次列出幾筆；紀錄很多時不必捲很長才看得到備份 */
const PAGE_SIZE = 50;

const formatHistoryTime = (timestamp: number) =>
  new Date(timestamp).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

/** 「紀錄」分頁：領獎提醒、歷史紀錄、匯出、備份與還原 */
const HistorySection: React.FC<Props> = ({ history, invoices, onRestored }) => {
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
    <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100">
      <div className="flex flex-wrap justify-between items-center gap-y-2 mb-4">
        <h2 ref={headingRef} tabIndex={-1} className="outline-none text-xl font-bold text-gray-800 flex items-center">
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2 text-indigo-600"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          歷史紀錄
        </h2>
        {history.length > 0 && (
          <label className="ml-3 mr-auto flex items-center gap-1 text-xs text-gray-500 cursor-pointer select-none">
            <input type="checkbox" checked={winsOnly} onChange={(e) => setWinsOnly(e.target.checked)} className="accent-indigo-600" />
            只看中獎
          </label>
        )}
        <div className="flex gap-3 items-center">
          {invoices.length > 0 && (
            <button
              onClick={() => exportToCSV(invoices)}
              className="text-xs bg-green-50 text-green-800 hover:bg-green-100 px-3 py-1 rounded transition-colors flex items-center"
              title="匯出掃描過的發票（CSV 檔，可用 Excel 開啟）；手動輸入的號碼不會匯出"
            >
              <svg aria-hidden="true" className="w-3 h-3 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path></svg>
              匯出掃描的發票 ({invoices.length})
            </button>
          )}
          {confirmClear && (
            <button onClick={() => setConfirmClear(false)} className="text-xs text-gray-500 hover:text-gray-700">取消</button>
          )}
          {(history.length > 0 || invoices.length > 0) && (
            <button
              onClick={handleClearAll}
              className={`text-xs transition-colors ${confirmClear ? 'text-white bg-red-600 hover:bg-red-700 px-2 py-1 rounded font-bold' : 'text-gray-500 hover:text-red-700'}`}
            >
              {confirmClear ? '確定清除所有紀錄與掃描的發票？' : '清除全部'}
            </button>
          )}
        </div>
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
        {visible.slice(0, limit).map(item => (
          <div key={item.id} className="flex justify-between items-center gap-3 bg-gray-50 p-3 rounded-lg text-sm border border-transparent hover:border-gray-200 transition-colors">
            <div className="flex flex-col min-w-0">
              <span className="font-mono font-medium text-gray-800 text-lg tracking-wider">{(isCloudPrize(item.result.prizeType) && item.result.matchedNumber) || item.number}</span>
              <div className="flex flex-wrap items-center gap-x-2 mt-0.5 text-xs text-gray-500">
                <span className="whitespace-nowrap">{formatHistoryTime(item.timestamp)}</span>
                {item.result.period && <span className="whitespace-nowrap">· {item.result.period}</span>}
                {!item.result.period && item.result.awaitingDraw && (
                  <span className="whitespace-nowrap">· {item.result.awaitingDraw.period}（尚無獎號）</span>
                )}
              </div>
              {item.recheckedAt && (
                <span className="text-xs text-indigo-700 mt-0.5">新一期開獎後已重新對獎（{formatHistoryTime(item.recheckedAt)}）</span>
              )}
              {canMarkClaimed(item) && (
                <button
                  type="button"
                  onClick={() => setHistoryClaimed(item.id, !item.claimedAt)}
                  className="self-start py-1.5 text-xs text-indigo-700 underline hover:text-indigo-900"
                  aria-label={item.claimedAt ? `取消 ${item.number} 的已領獎標記` : `標記 ${item.number} 已領獎`}
                >
                  {item.claimedAt ? '取消已領' : '標記已領'}
                </button>
              )}
            </div>
            <div className="shrink-0 whitespace-nowrap flex items-center gap-1">
              {item.claimedAt && canMarkClaimed(item) ? (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-green-100 text-green-800">
                  {resultLabel(item.result)}・已領
                </span>
              ) : item.result.isMatch && item.result.period && isClaimExpired(item.result.period) ? (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-gray-200 text-gray-700" title="已超過領獎期限">
                  {resultLabel(item.result)}（已過期）
                </span>
              ) : item.result.isMatch ? (
                <span className={`px-3 py-1 rounded-full text-xs font-bold shadow-sm ${item.result.isPartial ? 'bg-orange-100 text-orange-800' : 'bg-red-100 text-red-700'}`}>
                  {resultLabel(item.result)}
                </span>
              ) : (
                <span className="bg-gray-200 text-gray-700 px-3 py-1 rounded-full text-xs">{shortResultLabel(item.result)}</span>
              )}
              <button
                type="button"
                onClick={(e) => deleteHistoryItem(item.id, e.currentTarget)}
                data-delete-history
                className="w-9 h-9 -mr-2 flex items-center justify-center rounded-full text-gray-500 hover:text-red-700 hover:bg-gray-100"
                aria-label={`刪除 ${item.number} 這筆紀錄`}
                title="刪除這筆紀錄"
              >
                ✕
              </button>
            </div>
          </div>
        ))}
      </div>
      {visible.length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)} className="mt-3 w-full py-2.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium">
          再顯示 {Math.min(PAGE_SIZE, visible.length - limit)} 筆（共 {visible.length} 筆）
        </button>
      )}
      <BackupSection hasRecords={history.length > 0 || invoices.length > 0} onRestored={onRestored} />
    </div>
  );
};

export default HistorySection;
