// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PrizeType, type CheckResult, type HistoryItem } from '../types';
import { toInvoiceDigits } from '../utils/invoiceInput';
import { buildInvoiceCSV, exportFileName } from '../utils/export';
import { recheckHistoryItem } from '../utils/historyRecheck';
import { aiErrorMessage, fetchLatestWinningNumbers } from '../services/gemini';
import { extractInvoiceDateFromText, extractInvoiceNumbersFromMessage, fetchMessageDetails, findInvoiceNumbers, initTokenClient, MAX_INVOICES_PER_MESSAGE, senderAddress } from '../services/gmail';
import {
  addGmailWins, clearHistory, getHistory, GMAIL_SAVE_LIMIT, HISTORY_LIMIT, saveHistoryList, trimHistory, getInvoiceData, isHistoryUnsaved, removeHistoryItem, saveHistoryItem, saveInvoiceData, updateInvoiceResults, upsertTypedHistoryItem,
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
  test('寫不進去時，這次開啟期間的紀錄仍完整保留；恢復後存回', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    ['111', '222', '333'].forEach(number => saveHistoryItem(item({ id: number, number })));
    expect(getHistory().map(h => h.number)).toEqual(['333', '222', '111']);
    expect(isHistoryUnsaved()).toBe(true);
    setItem.mockRestore();
    saveHistoryItem(item({ id: '444', number: '444' }));
    expect(isHistoryUnsaved()).toBe(false);
    expect(JSON.parse(localStorage.getItem('invoice_history')!)).toHaveLength(4);
    clearHistory();
    expect(getHistory()).toEqual([]);
  });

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

describe('切換期別與較晚取得的獎號', () => {
  const win: CheckResult = { isMatch: true, prizeType: PrizeType.Sixth, amount: 200, period: '115年 07~08月' };
  const lose: CheckResult = { ...none, period: '115年 05~06月' };

  test('同號碼切換期別：對中的紀錄不被另一期的未中獎蓋掉；另一期也中則兩筆都留', () => {
    upsertTypedHistoryItem(item({ id: '1', number: '835', timestamp: 1000, result: win }));
    upsertTypedHistoryItem(item({ id: '2', number: '835', timestamp: 3000, result: lose }));
    expect(getHistory().map(h => h.id)).toEqual(['1']);
    upsertTypedHistoryItem(item({ id: '3', number: '835', timestamp: 4000, result: { ...win, period: '115年 05~06月' } }));
    expect(getHistory().map(h => h.id)).toEqual(['3', '1']);
  });

  test('開獎後、還沒拿到新獎號時輸入的號碼，拿到後補比對', () => {
    const typed = item({ number: '54348835', timestamp: new Date(2026, 8, 28).getTime(), result: lose, latestPeriod: MAY_JUN.period });
    expect(recheckHistoryItem(typed, LIST)).toMatchObject({ changed: true, item: { result: { period: JUL_AUG.period, isMatch: true } } });
    // 當時已有這期獎號、使用者自己選了較舊的期別：不補比對
    expect(recheckHistoryItem({ ...typed, latestPeriod: JUL_AUG.period }, LIST).changed).toBe(false);
    // 期別在輸入之後才開始：不可能是那期的發票
    expect(recheckHistoryItem({ ...typed, timestamp: new Date(2026, 5, 28).getTime() }, LIST).changed).toBe(false);
  });
});

describe('不可信任的信件內容', () => {
  const base64Url = (data: string | Uint8Array) => Buffer.from(data as string).toString('base64url');
  const body = (data: string) => ({ mimeType: 'text/plain', body: { data } });
  const numbers = (data: string) => extractInvoiceNumbersFromMessage('', '', body(data)).map(invoice => invoice.fullNumber);

  test('超大信件只讀前面的部分，中文字剛好被切斷也能正常解碼', () => {
    const filler = '測'.repeat(2_000_000);
    const started = performance.now();
    // 結尾的號碼超過上限，不讀
    expect(numbers(base64Url(`AB-12345678 ${filler} CD-87654321`))).toEqual(['AB12345678']);
    // 只有 8 碼時要認得中文標示「發票號碼」，解碼失敗就讀不到；三種開頭長度讓切斷點落在字的不同位置
    for (const prefix of ['', 'x', 'xx']) expect(numbers(base64Url(`${prefix}發票號碼 12345678 ${filler}`))).toEqual(['12345678']);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  test('不是 UTF-8 的信件（例如 Big5）仍讀得到字軌與號碼', () => {
    const big5 = Uint8Array.from([0xb5, 0x6f, 0xb2, 0xbc, 0x20, ...Buffer.from('AB-12345678')]);
    expect(numbers(base64Url(big5))).toEqual(['AB12345678']);
    expect(numbers('%%%')).toEqual([]);
  });

  test('寄件人只顯示信箱，不採用可以隨意填寫的名稱', () => {
    expect(senderAddress('"財政部 <gov@mof.gov.tw>" <evil@example.com>')).toBe('evil@example.com');
    expect(senderAddress('shop@example.com')).toBe('shop@example.com');
    expect(senderAddress(undefined)).toBeUndefined();
  });

  test('CSV：全形運算符號、換行或空白開頭的公式都只當成文字', () => {
    const row = (storeName: string) => buildInvoiceCSV([{ invoiceNumber: '12345678', date: '', amount: 1, storeName }]);
    for (const name of ['=1+1', '＝1+1', '＋1', '－1', '＠A1', ' =1+1']) expect(row(name)).toContain(`,'${name},`);
    expect(row('\n=1+1')).toContain(`"'\n=1+1"`);
    expect(row('全家 A=B 店')).toContain(',全家 A=B 店,');
  });
});

describe('塞滿假發票的惡意信件', () => {
  const win: CheckResult = { isMatch: true, prizeType: PrizeType.Sixth, amount: 200, period: '115年 07~08月' };
  const list = (count: number, over: (i: number) => Partial<HistoryItem>) => Array.from({ length: count }, (_, i) => item({ id: `r${i}`, ...over(i) }));
  const fakes = (count: number) => list(count, i => ({ id: `fake${i}`, number: String(20000000 + i), result: win, source: 'gmail' }));
  const kept = () => getHistory().filter(h => h.id.startsWith('r')).length;

  test('不會擠掉既有的中獎紀錄，一次最多存 50 筆', () => {
    saveHistoryList(list(HISTORY_LIMIT, i => ({ number: String(10000000 + i), result: win })));
    expect(addGmailWins(fakes(400))).toBe(400);
    expect(kept()).toBe(HISTORY_LIMIT);

    saveHistoryList(list(280, i => ({ number: String(10000000 + i), result: win })));
    expect(addGmailWins(fakes(400))).toBe(380);
    expect(kept()).toBe(280);

    saveHistoryList(list(50, i => ({ number: String(10000000 + i) })));
    expect(addGmailWins(fakes(400))).toBe(400 - GMAIL_SAVE_LIMIT);
    expect(kept()).toBe(50);
  });

  test('已有的紀錄不被 Gmail 取代；紀錄全滿時先刪 Gmail 的', () => {
    saveHistoryList([item({ id: 'scan', number: '20000000', result: win, source: 'scan' })]);
    expect(addGmailWins(fakes(1))).toBe(0);
    expect(getHistory().map(h => h.id)).toEqual(['scan']);
    const full = [...fakes(2), item({ id: 'mine', number: '1', result: win })];
    expect(trimHistory(full, 1).map(h => h.id)).toEqual(['mine']);
  });

  test('每封信最多採用 100 張發票、讀 10 個 PDF', async () => {
    vi.stubGlobal('google', { accounts: { oauth2: { initTokenClient: (c: { callback: (r: unknown) => void }) => { c.callback({ access_token: 't' }); return {}; } } } });
    initTokenClient('id', () => {});
    const data = Buffer.from(Array.from({ length: 5000 }, (_, i) => `AB-${10000000 + i}`).join(' ')).toString('base64url');
    const pdf = { mimeType: 'application/pdf', filename: 'x.pdf', body: { size: 16 * 1024 * 1024, attachmentId: 'a' } };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ payload: { parts: [{ mimeType: 'text/plain', body: { data } }, ...Array(3000).fill(pdf)] } })));
    vi.stubGlobal('fetch', fetchMock);
    const details = await fetchMessageDetails('m');
    expect(details.invoices).toHaveLength(MAX_INVOICES_PER_MESSAGE);
    expect(details).toMatchObject({ tooManyInvoices: true, attachmentErrors: 3000 });
    expect(fetchMock).toHaveBeenCalledTimes(1); // 太大的 PDF 不下載
    const small = { ...pdf, body: { attachmentId: 'a' } };
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ payload: { parts: Array(30).fill(small) } })));
    fetchMock.mockClear();
    expect((await fetchMessageDetails('m')).attachmentErrors).toBe(30);
    expect(fetchMock).toHaveBeenCalledTimes(1 + 10);
  });

  test('欄位型別不對、會讓畫面打不開的紀錄略過，其他小問題保留', () => {
    const broken = [{ period: { a: 1 } }, { description: [{}] }, { awaitingDraw: 5 }, { awaitingDraw: { period: 1 } }].map((over, i) => ({ ...item({ id: `b${i}` }), result: { ...none, ...over } }));
    localStorage.setItem('invoice_history', JSON.stringify([...broken, { ...item({}), invoiceDate: 5 }, { ...item({}), checkedPeriods: 'x' }, { id: 'old', number: '456', result: none }]));
    expect(getHistory().map(h => h.id)).toEqual(['old']);
    localStorage.setItem('smart_invoice_data', JSON.stringify([{ invoiceNumber: '1', storeName: {} }, { invoiceNumber: '2', date: '' }]));
    expect(getInvoiceData().map(i => i.invoiceNumber)).toEqual(['2']);
  });
});
