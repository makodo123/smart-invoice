// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CLOUD_PRIZES, parseCloudPage, parsePrizeText } from '../scripts/cloudPrizeLists.mjs';
import { PrizeType, type HistoryItem } from '../types';
import { checkCloudPrize, isCloudPrizeList, periodOfPrefix, toFullInvoiceNumber, type CloudPrizeList } from '../utils/cloudPrizes';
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
  });

  const prize = { name: '百萬元獎', minCount: 2 };
  const text = '20260910期雲端發票百萬元獎中獎號碼\n第1~2筆\nAB00000002   AB00000001\n第3~3筆\nCD12345678\n';
  test('依字軌分組並排序', () => {
    expect(parsePrizeText(text, prize, '20260910')).toEqual({ AB: '0000000100000002', CD: '12345678' });
  });

  test('期別不符、筆數不符、重複或太少時不採用', () => {
    expect(() => parsePrizeText(text, prize, '20260708')).toThrow('期別不符');
    expect(() => parsePrizeText(text.replace('3~3', '3~4'), prize, '20260910')).toThrow('筆數不符');
    expect(() => parsePrizeText(text.replace('AB00000002', 'AB00000001'), prize, '20260910')).toThrow('筆數不符');
    expect(() => parsePrizeText(text, { ...prize, minCount: 5 }, '20260910')).toThrow('筆數不符');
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
