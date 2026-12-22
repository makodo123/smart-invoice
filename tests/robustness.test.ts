// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PrizeType, type CheckResult, type HistoryItem } from '../types';
import { toInvoiceDigits } from '../utils/invoiceInput';
import { exportFileName } from '../utils/export';
import { recheckHistoryItem } from '../utils/historyRecheck';
import { aiErrorMessage, fetchLatestWinningNumbers } from '../services/gemini';
import { extractInvoiceDateFromText, extractInvoiceNumbersFromMessage, findInvoiceNumbers } from '../services/gmail';
import {
  getHistory, getInvoiceData, removeHistoryItem, saveHistoryItem, saveInvoiceData, updateInvoiceResults, upsertTypedHistoryItem,
} from '../utils/storage';
import { JUL_AUG, LIST, MAY_JUN } from './ui/fixtures';

const none: CheckResult = { isMatch: false, prizeType: PrizeType.None, amount: 0, period: '115年 07~08月' };
const item = (over: Partial<HistoryItem>): HistoryItem => ({ id: 'a', number: '123', timestamp: 1000, result: none, source: 'manual', ...over });
const feedXml = `<rss><channel>${[JUL_AUG, MAY_JUN].map(p => `<item><title><![CDATA[${p.period}]]></title><description><![CDATA[特別獎：${p.specialPrize} 特獎：${p.grandPrize} 頭獎：${p.firstPrize.join('、')}]]></description></item>`).join('')}</channel></rss>`;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('輸入框內容整理', () => {
  test('全形數字、連字號、超過 8 碼', () => {
    expect(toInvoiceDigits('１２３')).toBe('123');
    expect(toInvoiceDigits('AB－１２３４５６７８')).toBe('12345678');
    expect(toInvoiceDigits('1234567890')).toBe('12345678');
    expect(toInvoiceDigits('abc')).toBe('');
  });

  test('貼上的文字含字軌＋8 碼時，不把前面的日期當成號碼', () => {
    expect(toInvoiceDigits('2026/10/05 AB-12345678 105元')).toBe('12345678');
  });
});

describe('瀏覽器儲存空間異常', () => {
  test('損壞的紀錄略過，其他紀錄照常讀取', () => {
    localStorage.setItem('invoice_history', JSON.stringify([null, 5, { id: 'x', number: '9' }, item({ number: '456' })]));
    localStorage.setItem('smart_invoice_data', JSON.stringify([null, 3, { invoiceNumber: '12345678', date: '', amount: 0 }]));
    expect(getHistory().map(h => h.number)).toEqual(['456']);
    expect(getInvoiceData()).toHaveLength(1);
  });

  test('獎號存不進瀏覽器（空間不足）時，仍使用剛下載的獎號，不退回離線資料', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(feedXml)));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const { source, data } = await fetchLatestWinningNumbers(true);
    expect(source).toBe('live');
    expect(data[0].period).toBe(JUL_AUG.period);
  });

  test('裝置時間曾經調快：不把未來時間的快取當成新資料', async () => {
    localStorage.setItem('invoice_winning_numbers_cache_v6', JSON.stringify({ timestamp: Date.now() + 86_400_000, data: [MAY_JUN] }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(feedXml)));
    expect((await fetchLatestWinningNumbers()).data[0].period).toBe(JUL_AUG.period);
  });
});

test('來源傳到一半停住時會逾時，改用快取而不是一直載入', async () => {
  localStorage.setItem('invoice_winning_numbers_cache_v6', JSON.stringify({ timestamp: 1, data: [MAY_JUN] }));
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => ({
    ok: true,
    text: () => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
  })));
  const pending = fetchLatestWinningNumbers(true);
  await vi.advanceTimersByTimeAsync(7000);
  expect((await pending).source).toBe('cache');
});

describe('歷史紀錄與匯出清單', () => {
  test('掃描後在輸入框退格，不會取代掃描的紀錄；沒有來源的舊紀錄視為手動輸入', () => {
    saveHistoryItem(item({ number: '12345678', source: 'scan' }));
    upsertTypedHistoryItem(item({ id: 'b', number: '1234567', timestamp: 2000 }));
    expect(getHistory().map(h => h.number)).toEqual(['1234567', '12345678']);

    localStorage.clear();
    saveHistoryItem(item({ number: '1234', source: undefined }));
    upsertTypedHistoryItem(item({ id: 'b', number: '123', timestamp: 2000 }));
    expect(getHistory().map(h => h.number)).toEqual(['123']);
  });

  test('刪除掃描的紀錄時，匯出清單只移除同一張發票', () => {
    saveInvoiceData({ invoiceNumber: '12345678', date: '2026/08/01', amount: 1 });
    saveInvoiceData({ invoiceNumber: '12345678', date: '2026/06/01', amount: 1 });
    saveHistoryItem(item({ id: 's', number: '12345678', source: 'scan', invoiceDate: '2026/08/01' }));
    removeHistoryItem('s');
    expect(getInvoiceData().map(i => i.date)).toEqual(['2026/06/01']);
  });

  test('刪除手動輸入的紀錄不影響匯出清單', () => {
    saveInvoiceData({ invoiceNumber: '12345678', date: '', amount: 1 });
    saveHistoryItem(item({ id: 'm', number: '12345678' }));
    removeHistoryItem('m');
    expect(getInvoiceData()).toHaveLength(1);
  });

  test('匯出清單可放 300 張；沒有日期的掃描發票也會更新重新對獎的結果', () => {
    for (let i = 0; i < 301; i++) saveInvoiceData({ invoiceNumber: String(10000000 + i), date: '', amount: 1 });
    expect(getInvoiceData()).toHaveLength(300);
    updateInvoiceResults([{ invoiceNumber: '10000300', date: '', period: 'P', prize: '六獎', prizeAmount: 200 }]);
    expect(getInvoiceData()[0].prize).toBe('六獎');
  });

  test('等開獎的發票太久沒回來對：不再顯示「待開獎」', () => {
    const awaiting = item({
      number: '12345678', source: 'scan', invoiceDate: '2026/01/05',
      result: { ...none, period: undefined, periodUnknown: true, awaitingDraw: { period: '115年 01~02月', drawDate: '3/25' } },
    });
    const { item: updated, changed } = recheckHistoryItem(awaiting, LIST);
    expect(updated.result.awaitingDraw).toBeUndefined();
    expect(updated.result.description).toContain('可能已超過領獎期限');
    expect(changed).toBe(false);
  });

  test('匯出檔名用當地日期', () => {
    expect(exportFileName(new Date(2026, 0, 5, 1, 0))).toBe('invoices_2026-01-05.csv');
  });
});

describe('惡意或異常的信件內容', () => {
  test('大量空白或「<」不會讓網頁卡住', () => {
    const started = performance.now();
    findInvoiceNumbers(`AB${' '.repeat(300_000)}x`);
    extractInvoiceDateFromText(`發票日期${' '.repeat(300_000)}x`);
    const data = btoa('<'.repeat(300_000));
    extractInvoiceNumbersFromMessage('', '', { mimeType: 'text/html', body: { data } });
    expect(performance.now() - started).toBeLessThan(1500);
  });

  test('HTML 標籤與換行隔開的號碼仍讀得到', () => {
    const data = btoa('<td class="a">AB</td>\n   <td>12345678</td>');
    expect(extractInvoiceNumbersFromMessage('', '', { mimeType: 'text/html', body: { data } }).map(i => i.fullNumber)).toEqual(['AB12345678']);
  });
});

test('AI 辨識錯誤說明原因與下一步', () => {
  expect(aiErrorMessage({ status: 400, message: 'API key not valid. Please pass a valid API key.' })).toContain('金鑰無效');
  expect(aiErrorMessage({ status: 429, message: 'Quota exceeded' })).toContain('用量已達上限');
  expect(aiErrorMessage(new TypeError('Failed to fetch'))).toContain('確認網路');
  expect(aiErrorMessage(new Error('boom'))).toContain('AI 辨識失敗');
});
