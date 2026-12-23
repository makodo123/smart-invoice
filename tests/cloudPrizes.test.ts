// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CLOUD_PRIZES, encodeByPrefix, FIVE_HUNDRED, joinByPrefix, parseCloudPage, verifyList } from '../scripts/cloudPrizeLists.mjs';
import { readPrizePdf } from '../scripts/cloudPrizePdf.mjs';
import { PrizeType, type HistoryItem } from '../types';
import { checkCloudPrize, isCloudPrizeList, isFiveHundredIndex, periodOfPrefix, searchEncodedNumbers, toFullInvoiceNumber, type CloudPrizeList } from '../utils/cloudPrizes';
import { recheckHistoryItem } from '../utils/historyRecheck';
import { getHistory, saveHistoryItem, saveWins } from '../utils/storage';
import { LIST } from './ui/fixtures';

const DATA_DIR = `${process.cwd()}/public/cloud-prizes/`;
const list = (over: Partial<CloudPrizeList['prizes']> = {}, period = '115年 07~08月'): CloudPrizeList => ({
  period,
  prizes: { million: { AB: '00000001' }, twoThousand: { AB: '000000020000000599999999' }, eightHundred: { AB: '10000000', CD: '20000000' }, ...over },
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('比對雲端發票專屬獎', () => {
  test('字軌與 8 碼都相同才中獎；第一筆、中間、最後一筆都找得到', () => {
    const check = (number: string) => checkCloudPrize(number, [list()])?.prizeType;
    expect(check('AB00000001')).toBe(PrizeType.CloudMillion);
    for (const number of ['AB00000002', 'AB00000005', 'AB99999999']) expect(check(number)).toBe(PrizeType.CloudTwoThousand);
    expect(check('CD20000000')).toBe(PrizeType.CloudEightHundred);
    for (const number of ['CD00000001', 'AB00000003', 'AB20000000', '00000001', 'ZZ00000001']) expect(check(number)).toBeUndefined();
    expect(checkCloudPrize('CD20000000', [list()])).toMatchObject({ isMatch: true, amount: 800, period: '115年 07~08月', matchedNumber: 'CD20000000' });
  });

  test('輸入內容整理：小寫、空白、連字號、全形、貼上的句子', () => {
    for (const text of ['ab12345678', 'AB-1234 5678', 'ＡＢ－１２３４５６７８', '發票號碼：AB12345678，謝謝']) expect(toFullInvoiceNumber(text)).toBe('AB12345678');
    for (const text of ['12345678', 'A12345678', 'ABC12345678', 'AB1234567', 'AB123456789', '']) expect(toFullInvoiceNumber(text)).toBeNull();
  });

  test('由字軌判斷期別', () => {
    const lists = [list({ million: {}, twoThousand: { EF: '00000001' }, eightHundred: {} }, '115年 09~10月'), list()];
    expect(periodOfPrefix('EF99999999', lists)).toBe('115年 09~10月');
    expect(periodOfPrefix('CD99999999', lists)).toBe('115年 07~08月');
    expect(periodOfPrefix('ZZ99999999', lists)).toBeNull();
  });
});

test('清單格式檢查：號碼不是 8 位的倍數、字軌不對或缺少獎項時不採用', () => {
  expect(isCloudPrizeList(list())).toBe(true);
  for (const bad of [list({ million: { AB: '1234567' } }), list({ million: { abc: '12345678' } }), { period: 'x', prizes: { million: {} } }, null, [], 'x']) {
    expect(isCloudPrizeList(bad)).toBe(false);
  }
});

describe('專屬獎的紀錄', () => {
  const item = (prizeType: PrizeType, amount: number, over: Partial<HistoryItem> = {}): HistoryItem => ({
    id: 'a', number: '12345835', timestamp: new Date(2026, 8, 10).getTime(), source: 'manual', result: { isMatch: true, prizeType, amount, period: '115年 07~08月' }, ...over,
  });

  test('同一張發票只保留獎金較高的結果，已領標記不變', () => {
    saveHistoryItem(item(PrizeType.Sixth, 200, { claimedAt: 5 }));
    expect(saveWins([item(PrizeType.CloudTwoThousand, 2000, { id: 'b' })])).toBe(0);
    expect(getHistory()).toMatchObject([{ id: 'a', claimedAt: 5, result: { prizeType: PrizeType.CloudTwoThousand } }]);
    saveWins([item(PrizeType.CloudEightHundred, 800, { id: 'c' })]);
    expect(getHistory()).toMatchObject([{ result: { amount: 2000 } }]);
  });

  test('期別由字軌確定，下一期開獎後不重新對獎', () => {
    const record = item(PrizeType.CloudEightHundred, 800, { number: '54348835', checkedPeriods: ['115年 05~06月'] });
    expect(recheckHistoryItem(record, LIST)).toEqual({ item: record, changed: false });
  });
});

describe('下載清單', () => {
  const reply = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  const load = async (fetchMock: (url: string) => Promise<Response>) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(fetchMock));
    return (await import('../services/cloudPrizes')).loadCloudPrizeLists;
  };

  test('先用 GitHub 上的清單；同一次開啟只下載一次', async () => {
    const loadLists = await load(async () => reply(list()));
    expect((await loadLists(['115年 07~08月'])).lists).toEqual([list()]);
    await loadLists(['115年 07~08月']);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://raw.githubusercontent.com/makodo123/smart-invoice/main/public/cloud-prizes/11507.json');
  });

  test('GitHub 連不上時改用網站附帶的清單；都失敗時回報，下次會再試', async () => {
    let online = false;
    const loadLists = await load(async url => {
      if (url.startsWith('https://raw') || !online) throw new TypeError('Failed to fetch');
      return reply(list());
    });
    expect(await loadLists(['115年 07~08月'])).toEqual({ lists: [], unpublished: [], failed: ['115年 07~08月'] });
    online = true;
    expect((await loadLists(['115年 07~08月'])).lists).toHaveLength(1);
  });

  test('還沒公布（404）與內容不對的清單分開處理，不會誤用', async () => {
    const loadLists = await load(async url => (url.includes('11511') ? reply('', 404) : reply({ period: '115年 07~08月', prizes: { million: { AB: '123' } } })));
    expect(await loadLists(['115年 11~12月', '115年 07~08月'])).toEqual({ lists: [], unpublished: ['115年 11~12月'], failed: ['115年 07~08月'] });
  });

  test('期別和要求的不同時不採用', async () => {
    const loadLists = await load(async () => reply(list({}, '115年 05~06月')));
    expect((await loadLists(['115年 07~08月'])).failed).toEqual(['115年 07~08月']);
  });
});

describe('五百元獎', () => {
  const PERIOD = '115年 07~08月';
  const encoded = encodeByPrefix(['AB00000007', 'AB12345678', 'CD00000001']);
  const index = { period: PERIOD, source: 'x', prefixes: { AB: 2, CD: 1 } };
  const invoice = (fullNumber: string) => ({ fullNumber, period: PERIOD });
  const files: Record<string, () => Response> = {
    'index.json': () => new Response(JSON.stringify(index)),
    'AB.bin': () => new Response(encoded.AB.bytes),
    'CD.bin': () => new Response(encoded.CD.bytes),
  };
  const setup = async (over: Record<string, () => Response> = {}) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn(async (url: string) => {
      const respond = { ...files, ...over }[url.split('/').pop()!];
      if (!respond) throw new TypeError('Failed to fetch');
      return respond();
    });
    vi.stubGlobal('fetch', fetchMock);
    return { fetchMock, check: (await import('../services/cloudFiveHundred')).checkFiveHundred };
  };

  test('只下載用得到的字軌，每個檔案只下載一次', async () => {
    const { fetchMock, check } = await setup();
    expect([...await check(['AB12345678', 'AB00000007', 'AB12345679'].map(invoice))]).toEqual([['AB12345678', 'win'], ['AB00000007', 'win'], ['AB12345679', 'lose']]);
    await check([invoice('AB00000001')]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://raw.githubusercontent.com/makodo123/smart-invoice/cloud-prizes-500/11507/index.json',
      'https://raw.githubusercontent.com/makodo123/smart-invoice/cloud-prizes-500/11507/AB.bin',
    ]);
  });

  test('字軌沒有中獎號碼時是沒中，不必下載', async () => {
    const { fetchMock, check } = await setup();
    expect((await check([invoice('ZZ12345678')])).get('ZZ12345678')).toBe('lose');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('個別字軌失敗或內容不完整：只有該字軌不能確定，下次會重新下載', async () => {
    let broken = true;
    const { check } = await setup({ 'AB.bin': () => new Response(broken ? encoded.AB.bytes.slice(0, 1) : encoded.AB.bytes) });
    expect(Object.fromEntries(await check([invoice('AB12345678'), invoice('CD00000001')]))).toEqual({ AB12345678: 'failed', CD00000001: 'win' });
    broken = false;
    expect((await check([invoice('AB12345678')])).get('AB12345678')).toBe('win');
  });

  test('還沒公布、目錄期別不符', async () => {
    const missing = await setup({ 'index.json': () => new Response('', { status: 404 }) });
    expect((await missing.check([invoice('AB12345678')])).get('AB12345678')).toBe('unpublished');
    vi.resetModules();
    const wrong = await setup({ 'index.json': () => new Response(JSON.stringify({ ...index, period: '115年 05~06月' })) });
    expect((await wrong.check([invoice('AB12345678')])).get('AB12345678')).toBe('failed');
    expect(isFiveHundredIndex({ period: 'x', prefixes: { AB: '2' } })).toBe(false);
  });

  test('GitHub 要求放慢（429）時等一下重試一次；停止掃描後不再下載', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      let calls = 0;
      const { fetchMock, check } = await setup({ 'AB.bin': () => (++calls === 1 ? new Response('', { status: 429 }) : new Response(encoded.AB.bytes)) });
      const result = check([invoice('AB12345678')]);
      await vi.advanceTimersByTimeAsync(3000);
      expect((await result).get('AB12345678')).toBe('win');
      const before = fetchMock.mock.calls.length;
      expect((await check([invoice('CD00000001')], AbortSignal.abort())).get('CD00000001')).toBe('failed');
      expect(fetchMock.mock.calls.length).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('從官方網頁與 PDF 文字轉換', () => {
  const page = (fileCode = '20260910') => `
    <a class="etw-on" href="cloudNowNumber.html" title="115年09-10月中獎號碼單">x</a><a href="cloudLastNumber.html" title="115年07-08月中獎號碼單">y</a>
    ${CLOUD_PRIZES.map(({ name }, i) => `<a href="pdf/${fileCode}_1_sorted_AI_${i}.pdf" title="${name}中獎號碼清單PDF檔(已排序)">a</a><a href="pdf/${fileCode}_1_AI_${i}.pdf" title="${name}中獎號碼清單PDF檔(依開獎順序)">b</a>`).join('')}`;

  test('找出期別與已排序的清單', () => {
    expect(parseCloudPage(page(), 'cloudNowNumber.html')).toEqual({
      code: '11509', period: '115年 09~10月', fileCode: '20260910',
      files: { million: 'pdf/20260910_1_sorted_AI_0.pdf', twoThousand: 'pdf/20260910_1_sorted_AI_1.pdf', eightHundred: 'pdf/20260910_1_sorted_AI_2.pdf' },
    });
  });

  test('網頁改版、少了清單或期別不符時丟出錯誤', () => {
    expect(() => parseCloudPage('<html></html>', 'cloudNowNumber.html')).toThrow('找不到期別');
    expect(() => parseCloudPage(page('20260708'), 'cloudNowNumber.html')).toThrow('期別不符');
    expect(() => parseCloudPage(page().replace(/八百元獎/g, '九百元獎'), 'cloudNowNumber.html')).toThrow('找不到八百元獎清單');
    expect(() => parseCloudPage(page(), 'cloudNowNumber.html', [FIVE_HUNDRED])).toThrow('找不到五百元獎清單');
  });

  const prize = { name: '百萬元獎', minCount: 2 };
  const pdf = readFileSync(`${process.cwd()}/tests/fixtures/cloud-million-11509.pdf`);
  const good = () => ({ title: '20260910期雲端發票百萬元獎中獎號碼', expected: 3, numbers: ['AB00000001', 'AB00000002', 'CD12345678'] });

  test('讀取官方 PDF：標題、總筆數與所有號碼', () => {
    const result = readPrizePdf(pdf);
    expect(result).toMatchObject({ title: '20260910期雲端發票百萬元獎中獎號碼', expected: 30 });
    expect(result.numbers).toHaveLength(30);
    expect(result.numbers.slice(0, 2)).toEqual(['EL37666917', 'EM16015957']);
    expect(verifyList(result, prize, '20260910')).toBe(result.numbers);
  });

  test('下載不完整或不是 PDF 時丟出錯誤', () => {
    expect(() => readPrizePdf(pdf.subarray(0, 40_000))).toThrow('不完整');
    expect(() => readPrizePdf(pdf.subarray(0, -40))).toThrow('不完整');
    expect(() => readPrizePdf(Buffer.from('<html>'))).toThrow('不完整');
  });

  test('期別、獎項、筆數、排序任何一項不符都不採用', () => {
    expect(verifyList(good(), prize, '20260910')).toHaveLength(3);
    expect(() => verifyList(good(), prize, '20260708')).toThrow('期別不符');
    expect(() => verifyList(good(), { ...prize, name: '兩千元獎' }, '20260910')).toThrow('期別不符');
    expect(() => verifyList({ ...good(), expected: 4 }, prize, '20260910')).toThrow('筆數不符');
    expect(() => verifyList(good(), { ...prize, minCount: 5 }, '20260910')).toThrow('筆數不符');
    expect(() => verifyList({ ...good(), numbers: ['AB00000002', 'AB00000001', 'CD12345678'] }, prize, '20260910')).toThrow('重複或沒有');
    expect(() => verifyList({ ...good(), numbers: ['AB00000001', 'AB00000001', 'CD12345678'] }, prize, '20260910')).toThrow('重複或沒有');
  });

  test('依字軌合併成網站用的格式', () => {
    expect(joinByPrefix(good().numbers)).toEqual({ AB: '0000000100000002', CD: '12345678' });
  });

  test('五百元獎：編碼後網站端讀得回來，包含最小、最大與各種間隔', () => {
    // 間隔包含 127、128、16383、16384 等編碼長度改變的地方
    const digits = [0, 1, 128, 129, 257, 16_640, 33_024, 2_113_663, 50_000_000, 99_999_998, 99_999_999];
    const numbers = digits.map(value => `AB${String(value).padStart(8, '0')}`);
    const { AB, CD } = encodeByPrefix([...numbers, 'CD00000005']);
    expect(AB.count).toBe(digits.length);
    expect(searchEncodedNumbers(AB.bytes, new Set([...digits, 2, 127, 256, 16_639, 99_999_997]))).toEqual({ count: digits.length, found: new Set(digits) });
    expect(searchEncodedNumbers(CD.bytes, new Set([5]))).toEqual({ count: 1, found: new Set([5]) });
    // 被截斷的檔案筆數會不同，不會被採用
    expect(searchEncodedNumbers(AB.bytes.subarray(0, -1)).count).not.toBe(digits.length);
  });

  test('專案裡的清單格式正確、由小到大排序', () => {
    const files = readdirSync(DATA_DIR);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const data: unknown = JSON.parse(readFileSync(DATA_DIR + file, 'utf8'));
      expect(isCloudPrizeList(data)).toBe(true);
      for (const group of Object.values((data as CloudPrizeList).prizes)) {
        for (const digits of Object.values(group)) {
          const numbers = digits.match(/.{8}/g)!;
          expect(numbers.every((number, i) => /^\d{8}$/.test(number) && (i === 0 || numbers[i - 1] < number))).toBe(true);
        }
      }
    }
  });
});
