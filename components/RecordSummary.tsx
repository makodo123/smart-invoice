import React from 'react';
import { HistoryItem } from '../types';
import { daysLeftText, summarizeUnclaimed, URGENT_DAYS } from '../utils/claims';

/** 「對獎」下方的一行摘要：有幾筆紀錄、還有幾張沒領，按下去到「紀錄」 */
const RecordSummary: React.FC<{ history: HistoryItem[]; onOpen: () => void }> = ({ history, onOpen }) => {
  if (history.length === 0) return null;
  const unclaimed = summarizeUnclaimed(history);
  const isUrgent = Boolean(unclaimed && unclaimed.daysLeft <= URGENT_DAYS);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`mt-4 w-full flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left text-sm shadow-sm transition-colors ${
        isUrgent ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100' : 'bg-white border-gray-100 text-gray-600 hover:bg-gray-50'
      }`}
    >
      <span>
        已記錄 {history.length} 筆
        {unclaimed && (
          <span className="font-bold">
            {unclaimed.notStarted ? `，${unclaimed.count} 張中獎` : `，還有 ${unclaimed.count} 張中獎沒領（${daysLeftText(unclaimed.daysLeft)}）`}
          </span>
        )}
      </span>
      <span className="shrink-0 font-bold text-indigo-700">看紀錄 ›</span>
    </button>
  );
};

export default RecordSummary;
