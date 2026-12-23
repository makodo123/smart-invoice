import React from 'react';
import { buildIcs, googleCalendarUrl, type CalendarEvent } from '../utils/calendar';
import { saveFile } from '../utils/saveFile';

const LINK_CLASS = 'inline-block py-1 underline font-medium hover:opacity-80';

/** 「加入行事曆」：Google 日曆開新分頁讓使用者確認；其他行事曆下載 .ics 檔 */
const CalendarLinks: React.FC<{ event: CalendarEvent; label: string }> = ({ event, label }) => (
  <span className="mt-0.5 flex flex-wrap items-center gap-x-3">
    <span>{label}：</span>
    <a href={googleCalendarUrl(event)} target="_blank" rel="noopener noreferrer" className={LINK_CLASS} aria-label={`${label}：Google 日曆（開新分頁）`}>
      Google 日曆
    </a>
    <button
      type="button"
      onClick={() => saveFile(`invoice-${event.id}.ics`, buildIcs(event), 'text/calendar;charset=utf-8')}
      className={LINK_CLASS}
      aria-label={`${label}：iPhone 或其他行事曆（下載檔案）`}
    >
      iPhone／其他
    </button>
  </span>
);

export default CalendarLinks;
