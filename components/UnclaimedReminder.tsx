import React from 'react';
import { HistoryItem } from '../types';
import { claimReminderEvent } from '../utils/calendar';
import { daysLeftText, summarizeUnclaimed, URGENT_DAYS } from '../utils/claims';
import { formatShortDate } from '../utils/period';
import { siteUrl } from '../utils/siteUrl';
import CalendarLinks from './CalendarLinks';
import ClaimPlaces from './ClaimPlaces';

/** 歷史紀錄上方的提醒：還有幾張中獎發票沒領、最近的期限是哪天 */
const UnclaimedReminder: React.FC<{ history: HistoryItem[] }> = ({ history }) => {
  const summary = summarizeUnclaimed(history);
  if (!summary) return null;
  const { count, claimStart, claimEnd, daysLeft, notStarted, prizeTypes } = summary;
  const event = claimReminderEvent(claimEnd, siteUrl());
  return (
    <div className={`mb-4 text-sm rounded-lg px-3 py-2.5 ${daysLeft <= URGENT_DAYS ? 'text-amber-800 bg-amber-50' : 'text-indigo-700 bg-indigo-50'}`} role="status">
      <p className="font-bold">
        {notStarted
          ? `有 ${count} 張中獎發票，${formatShortDate(claimStart)} 起可以領獎，到 ${formatShortDate(claimEnd)} 為止。`
          : `還有 ${count} 張中獎發票沒領，最近的期限是 ${formatShortDate(claimEnd)}（${daysLeftText(daysLeft)}）。`}
      </p>
      <p className="mt-0.5">領過了，或有設定自動匯款的，請按「標記已領」。</p>
      {event && <CalendarLinks event={event} label="領獎提醒" />}
      <details>
        <summary className="cursor-pointer py-1.5 underline font-medium">去哪裡領獎？</summary>
        <div className="mt-1 p-3 rounded-lg bg-white/90 text-gray-700 space-y-1"><ClaimPlaces types={prizeTypes} /></div>
      </details>
    </div>
  );
};

export default UnclaimedReminder;
