import { formatMonthDay } from './period';

export interface CalendarEvent {
  /** 同一個 id 重複加入時，行事曆會更新原本的事件，不會重複 */
  id: string;
  title: string;
  description: string;
  /** 台灣時間的日期與時（24 小時制） */
  date: Date;
  hour: number;
  /** 每兩個月重複一次（每期開獎日） */
  everyTwoMonths?: boolean;
}

const EVENT_MINUTES = 30;
const REPEAT_RULE = 'FREQ=MONTHLY;INTERVAL=2';
/** 領獎期限前幾天提醒 */
const REMIND_DAYS_BEFORE = 7;

/** 每期開獎日晚上 8 點：號碼通常下午公布，晚上再對比較保險 */
export const drawDayEvent = (nextDrawDate: Date, siteUrl: string): CalendarEvent => ({
  id: 'draw-day',
  title: '統一發票開獎，記得對獎',
  description: `對獎：${siteUrl}\n如果還沒有新號碼，請隔天再看。`,
  date: nextDrawDate,
  hour: 20,
  everyTwoMonths: true,
});

/** 領獎期限前一週提醒；不到一週就改成明天，期限已在明天以內則不必再加（回傳 null） */
export const claimReminderEvent = (claimEnd: Date, siteUrl: string, now: Date = new Date()): CalendarEvent | null => {
  const day = (offset: number, from: Date) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
  const tomorrow = day(1, now);
  if (day(0, claimEnd) <= tomorrow) return null;
  const weekBefore = day(-REMIND_DAYS_BEFORE, claimEnd);
  const deadline = formatMonthDay(claimEnd);
  return {
    id: `claim-${claimEnd.getFullYear()}-${claimEnd.getMonth() + 1}`,
    title: `領統一發票獎金（${deadline} 截止）`,
    description: `最晚 ${deadline} 要領獎，請帶中獎發票與身分證件。\n查看中獎紀錄：${siteUrl}`,
    date: weekBefore > tomorrow ? weekBefore : tomorrow,
    hour: 10,
  };
};

/** 台灣時間轉成行事曆用的 UTC 時間，例如 20270125T120000Z；台灣沒有日光節約時間，固定差 8 小時 */
const toUtcStamp = (date: Date, hour: number, minutes = 0): string =>
  new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), hour - 8, minutes)).toISOString().replace(/[-:]|\.\d{3}/g, '');

/** Google 日曆的新增事件網址，由使用者自己確認後儲存 */
export const googleCalendarUrl = (event: CalendarEvent): string => {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${toUtcStamp(event.date, event.hour)}/${toUtcStamp(event.date, event.hour, EVENT_MINUTES)}`,
    details: event.description,
    ctz: 'Asia/Taipei',
  });
  if (event.everyTwoMonths) params.set('recur', `RRULE:${REPEAT_RULE}`);
  return `https://calendar.google.com/calendar/render?${params}`;
};

const escapeText = (text: string) => text.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');

/** 規格限制每行最多 75 位元組，過長時換行並以空白開頭；不從中文字中間切斷 */
const foldLine = (line: string): string => {
  const encoder = new TextEncoder();
  const lines: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      lines.push(current);
      current = ' ';
      size = 1;
    }
    current += char;
    size += bytes;
  }
  return [...lines, current].join('\r\n');
};

/** 產生 .ics 檔（iPhone、Outlook 等行事曆都能開啟） */
export const buildIcs = (event: CalendarEvent, now: Date = new Date()): string => [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//smart-invoice//ZH-TW',
  'CALSCALE:GREGORIAN',
  'BEGIN:VEVENT',
  `UID:${event.id}@smart-invoice`,
  `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d{3}/g, '')}`,
  `DTSTART:${toUtcStamp(event.date, event.hour)}`,
  `DTEND:${toUtcStamp(event.date, event.hour, EVENT_MINUTES)}`,
  ...(event.everyTwoMonths ? [`RRULE:${REPEAT_RULE}`] : []),
  `SUMMARY:${escapeText(event.title)}`,
  `DESCRIPTION:${escapeText(event.description)}`,
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  `DESCRIPTION:${escapeText(event.title)}`,
  'TRIGGER:PT0S',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR',
].map(foldLine).join('\r\n') + '\r\n';
