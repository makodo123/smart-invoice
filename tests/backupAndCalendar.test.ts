// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PrizeType, type CheckResult, type HistoryItem, type InvoiceData } from '../types';
import { BackupFormatError, buildBackup, parseBackup } from '../utils/backup';
import { buildIcs, claimReminderEvent, drawDayEvent, googleCalendarUrl } from '../utils/calendar';
import { summarizeUnclaimed } from '../utils/claims';
import { recheckHistoryItem } from '../utils/historyRecheck';
import { saveFile } from '../utils/saveFile';
import {
  addGmailWins, getHistory, getInvoiceData, HISTORY_LIMIT, restoreRecords, saveHistoryItem, saveHistoryList, saveInvoiceData, setHistoryClaimed,
} from '../utils/storage';
import { LIST } from './ui/fixtures';

const win: CheckResult = { isMatch: true, prizeType: PrizeType.Sixth, amount: 200, period: '115年 07~08月' };
const lose: CheckResult = { isMatch: false, prizeType: PrizeType.None, amount: 0, period: '115年 07~08月' };
const item = (over: Partial<HistoryItem> = {}): HistoryItem => ({ id: 'a', number: '12345835', timestamp: 1000, result: win, source: 'manual', ...over });
const invoice: InvoiceData = { invoiceNumber: '12345835', fullNumber: 'AB12345835', date: '2026/07/05', amount: 100, storeName: '全家' };
const SITE = 'https://example.com/smart-invoice/';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('備份檔', () => {
  test('備份後在新手機還原，內容相同；不含 Gemini 金鑰', () => {
    localStorage.setItem('gemini_api_key', 'secret-key');
    const original = item({ claimedAt: 5, invoiceDate: '2026/07/05', checkedPeriods: ['115年 07~08月'], latestPeriod: '115年 07~08月', source: 'scan' });
    const file = buildBackup({ history: [original], invoices: [invoice] });
    expect(file).not.toContain('secret-key');
    const backup = parseBackup(file);
    expect(backup.invalid).toBe(0);
    expect(restoreRecords(backup.history, backup.invoices)).toEqual({ added: 1, existing: 0, dropped: 0 });
    expect(getHistory()).toEqual([{ ...original, id: expect.any(String) }]);
    expect(getInvoiceData()).toEqual([invoice]);
  });

  test('再還原一次不重複；現有紀錄保留，只補上「已領」標記', () => {
    saveHistoryItem(item({ id: 'mine' }));
    saveInvoiceData(invoice);
    const result = restoreRecords([item({ id: 'x', claimedAt: 9 }), item({ id: 'y', number: '999' }), item({ id: 'z', number: '999' })], [invoice, invoice]);
    expect(result).toEqual({ added: 1, existing: 2, dropped: 0 });
    expect(getHistory().map(h => [h.id, h.claimedAt])).toEqual([['mine', 9], ['y', undefined]]);
    expect(getInvoiceData()).toHaveLength(1);
  });

  test('空位不夠時不刪除現有紀錄，優先放入中獎的', () => {
    const mine = Array.from({ length: HISTORY_LIMIT - 1 }, (_, i) => item({ id: `m${i}`, number: String(10000000 + i), result: lose }));
    saveHistoryList(mine);
    expect(restoreRecords([item({ id: 'l', number: '111', result: lose }), item({ id: 'w', number: '222' })], [])).toEqual({ added: 1, existing: 0, dropped: 1 });
    expect(getHistory()).toHaveLength(HISTORY_LIMIT);
    expect(getHistory().filter(h => h.id.startsWith('m'))).toHaveLength(HISTORY_LIMIT - 1);
    expect(getHistory().at(-1)!.id).toBe('w');
  });

  test('不是備份檔或損壞時丟出錯誤', () => {
    for (const content of ['', 'hello', '[]', 'null', '{}', '{"app":"other","history":[],"invoices":[]}', '{"app":"smart-invoice","history":{}}']) {
      expect(() => parseBackup(content)).toThrow(BackupFormatError);
    }
  });

  test('被改過的檔案：略過不合理的紀錄，只取認得的欄位', () => {
    const history = [
      { ...item(), extra: 'x', result: { ...win, description: { a: 1 }, html: '<img>' }, claimedAt: 'x', checkedPeriods: [1, '115年 07~08月'] },
      { ...item(), number: '12<b>' }, { ...item(), result: { ...win, prizeType: '假獎項' } }, { ...item(), timestamp: null }, null, 5,
    ];
    const parsed = parseBackup(JSON.stringify({ app: 'smart-invoice', history, invoices: [{ ...invoice, fullNumber: '=1+1' }, { invoiceNumber: 'abc' }] }));
    expect(parsed.invalid).toBe(6);
    expect(JSON.stringify(parsed.history)).not.toMatch(/extra|html/);
    expect(parsed.history[0]).toMatchObject({ number: '12345835', checkedPeriods: ['115年 07~08月'] });
    expect(parsed.history[0].claimedAt).toBeUndefined();
    expect(parsed.history[0].result.description).toBeUndefined();
    expect(parsed.invoices[0].fullNumber).toBeUndefined();
  });
});

describe('已領獎標記', () => {
  test('重新對獎、重新掃描或 Gmail 掃描到同一張時保留標記', () => {
    saveHistoryItem(item());
    setHistoryClaimed('a', true);
    saveHistoryItem(item({ id: 'b' }));
    addGmailWins([item({ id: 'c', source: 'gmail' })]);
    expect(getHistory()).toHaveLength(1);
    expect(getHistory()[0]).toMatchObject({ id: 'b', claimedAt: expect.any(Number) });
    setHistoryClaimed('b', false);
    expect(getHistory()[0].claimedAt).toBeUndefined();
  });

  test('之後對中另一期時，舊的標記不沿用', () => {
    const typed = item({ number: '835', timestamp: new Date(2026, 8, 10).getTime(), claimedAt: 5, checkedPeriods: ['115年 05~06月'], result: { ...lose, period: '115年 05~06月' } });
    const { item: updated, changed } = recheckHistoryItem(typed, LIST);
    expect(changed).toBe(true);
    expect(updated.claimedAt).toBeUndefined();
  });

  test('已過期、已領、疑似中獎都不列入未領', () => {
    const now = new Date(2026, 9, 29);
    expect(summarizeUnclaimed([item({ claimedAt: 1 }), item({ result: { ...win, isPartial: true } }), item({ result: { ...win, period: '115年 03~04月' } }), item({ result: lose })], now)).toBeNull();
    expect(summarizeUnclaimed([item()], new Date(2027, 0, 5, 23, 0))).toMatchObject({ count: 1, daysLeft: 0, notStarted: false });
    expect(summarizeUnclaimed([item()], new Date(2027, 0, 6))).toBeNull();
  });
});

describe('行事曆', () => {
  const now = new Date(2026, 11, 23, 9, 0);
  const deadline = new Date(2027, 0, 5, 23, 59, 59);

  test('開獎提醒：開獎日台灣時間晚上 8 點，每兩個月重複', () => {
    const event = drawDayEvent(new Date(2027, 0, 25), SITE);
    const url = new URL(googleCalendarUrl(event));
    expect(url.origin).toBe('https://calendar.google.com');
    expect(url.searchParams.get('dates')).toBe('20270125T120000Z/20270125T123000Z');
    expect(url.searchParams.get('recur')).toBe('RRULE:FREQ=MONTHLY;INTERVAL=2');
    const ics = buildIcs(event, now);
    expect(ics).toContain('DTSTART:20270125T120000Z\r\n');
    expect(ics).toContain('RRULE:FREQ=MONTHLY;INTERVAL=2\r\n');
  });

  test('領獎提醒：期限前 7 天上午 10 點；不到一週改成明天；今明兩天截止就不提供', () => {
    const at = (today: Date) => claimReminderEvent(deadline, SITE, today)?.date;
    expect(at(now)).toEqual(new Date(2026, 11, 29));
    expect(at(new Date(2027, 0, 2, 9))).toEqual(new Date(2027, 0, 3));
    expect(at(new Date(2027, 0, 4, 9))).toBeUndefined();
    expect(at(new Date(2027, 0, 5, 9))).toBeUndefined();
    expect(buildIcs(claimReminderEvent(deadline, SITE, now)!, now)).toContain('DTSTART:20261229T020000Z');
  });

  test('.ics 格式：每行不超過 75 位元組、特殊字元跳脫，還原後內容完整', () => {
    const event = { ...drawDayEvent(new Date(2027, 0, 25), SITE), title: '逗號,分號;反斜線\\', description: `第一行\n${'很長的中文說明'.repeat(20)}` };
    const ics = buildIcs(event, now);
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('SUMMARY:逗號\\,分號\\;反斜線\\\\\r\n');
    expect(unfolded).toContain(`DESCRIPTION:第一行\\n${'很長的中文說明'.repeat(20)}\r\n`);
  });
});

describe('存成檔案', () => {
  const stubDownload = () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    return vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  };

  test('一般瀏覽器直接下載；iPhone 主畫面改用分享選單，取消時不再下載', async () => {
    const click = stubDownload();
    await saveFile('a.json', '{}', 'application/json');
    expect(click).toHaveBeenCalledTimes(1);

    const share = vi.fn(async () => {});
    vi.stubGlobal('navigator', { standalone: true, canShare: () => true, share });
    await saveFile('a.json', '{}', 'application/json');
    expect(share).toHaveBeenCalledTimes(1);
    share.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'));
    await saveFile('a.json', '{}', 'application/json');
    expect(click).toHaveBeenCalledTimes(1);

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    share.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    await saveFile('a.json', '{}', 'application/json');
    expect(click).toHaveBeenCalledTimes(2);
  });
});
