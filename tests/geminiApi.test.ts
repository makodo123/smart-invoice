// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { aiErrorMessage, analyzeInvoice, setUserGeminiApiKey } from '../services/gemini';

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const answer = (...parts: object[]) => reply({ candidates: [{ content: { parts } }] });
const mockFetch = (result: Response | Error) => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => { if (result instanceof Error) throw result; return result; });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};
const errorText = (result: Response | Error) => {
  mockFetch(result);
  return analyzeInvoice('QUJD').then(() => 'no error', aiErrorMessage);
};

beforeEach(() => setUserGeminiApiKey('user-key'));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test('照片與金鑰直接送到 Gemini；金鑰放在標頭，不放在網址', async () => {
  const fetchMock = mockFetch(answer({ text: '{"invoiceNumber":"AB-12345678",' }, { text: '"amount":120,"date":"2026/10/05","storeName":"商店"}' }));
  await expect(analyzeInvoice('QUJD')).resolves.toEqual({ invoiceNumber: '12345678', fullNumber: 'AB12345678', amount: 120, date: '2026/10/05', storeName: '商店' });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent');
  expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'user-key' });
  const body = JSON.parse(init.body as string);
  expect(body.contents[0].parts[0]).toEqual({ inlineData: { data: 'QUJD', mimeType: 'image/jpeg' } });
  expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'MINIMAL' } });
});

test('略過思考過程；沒有內容或沒有號碼時回傳 null', async () => {
  mockFetch(answer({ text: '想一下', thought: true }, { text: '{"invoiceNumber":null,"amount":null}' }));
  await expect(analyzeInvoice('QUJD')).resolves.toBeNull();
  mockFetch(reply({ candidates: [{ finishReason: 'SAFETY' }] }));
  await expect(analyzeInvoice('QUJD')).resolves.toBeNull();
});

test('錯誤說明：金鑰、用量、網路、伺服器', async () => {
  expect(await errorText(reply({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400))).toContain('金鑰無效');
  expect(await errorText(reply({ error: { message: 'quota' } }, 429))).toContain('用量已達上限');
  expect(await errorText(new TypeError('Failed to fetch'))).toContain('確認網路');
  expect(await errorText(new Response('<html>', { status: 503 }))).toContain('AI 辨識失敗');
});

test('沒有金鑰時不送出任何東西', async () => {
  setUserGeminiApiKey('');
  const fetchMock = mockFetch(answer());
  await expect(analyzeInvoice('QUJD')).resolves.toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('AI 傳回格式不對的內容時，不採用那個欄位', async () => {
  const analyze = (value: unknown) => { mockFetch(answer({ text: typeof value === 'string' ? value : JSON.stringify(value) })); return analyzeInvoice('QUJD'); };
  const base = { invoiceNumber: 'AB12345678', amount: 120 };
  await expect(analyze({ ...base, storeName: { name: '商店' }, date: 20261005 })).resolves.toEqual({ invoiceNumber: '12345678', fullNumber: 'AB12345678', amount: 120, date: '', storeName: undefined });
  await expect(analyze({ ...base, storeName: '店'.repeat(1000) })).resolves.toMatchObject({ storeName: '店'.repeat(100) });
  await expect(analyze('{"invoiceNumber":"AB12345678","amount":1e999}')).resolves.toMatchObject({ amount: 0 });
  for (const value of ['null', '5', '[]']) await expect(analyze(value)).resolves.toBeNull();
  mockFetch(reply({ candidates: [{ content: { parts: 'text' } }] }));
  await expect(analyzeInvoice('QUJD')).resolves.toBeNull();
});

test('金鑰格式不對：說明是金鑰的問題，不送出', async () => {
  for (const key of ['金鑰', 'abc def', 'a\nb']) {
    setUserGeminiApiKey(key);
    const fetchMock = mockFetch(answer());
    expect(aiErrorMessage(await analyzeInvoice('QUJD').catch(error => error))).toContain('金鑰無效');
    expect(fetchMock).not.toHaveBeenCalled();
  }
});
