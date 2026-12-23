import { beforeEach, describe, expect, test, vi } from 'vitest';
import { checkAgainstPeriods, checkInvoice, pickBestResult, resultLabel, shortResultLabel } from '../utils/checkLogic';
import { normalizeAiInvoiceNumber } from '../services/gemini';
import {
  drawStatus, findCandidatePeriodIndexes, findPeriodIndexForDate, getClaimablePeriods, getClaimWindow, getComparePeriods, isClaimExpired, nextPeriodAfter,
  getScanRange, parseInvoiceDate, periodOfDate,
} from '../utils/period';
import { parseTaiwanInvoiceQR } from '../utils/qrScanner';
import { extractInvoiceDateFromText, extractInvoiceNumbersFromMessage } from '../services/gmail';
import { buildInvoiceCSV } from '../utils/export';
import { estimateNetPrize } from '../utils/prize';
import { PrizeType, WinningNumbers } from '../types';

const JUL_AUG: WinningNumbers = {
  period: '115年 07~08月',
  specialPrize: '89996565',
  grandPrize: '91098182',
  firstPrize: ['54348835', '44991397', '06595111'],
  additionalSixthPrize: [],
};
const MAY_JUN: WinningNumbers = {
  period: '115年 05~06月',
  specialPrize: '38548029',
  grandPrize: '10138845',
  firstPrize: ['24121106', '28589937', '83663333'],
  additionalSixthPrize: [],
};
const MAR_APR: WinningNumbers = {
  period: '115年 03~04月',
  specialPrize: '19531471',
  grandPrize: '85941329',
  firstPrize: ['07225810', '20231230', '83518781'],
  additionalSixthPrize: [],
};
const LIST = [JUL_AUG, MAY_JUN, MAR_APR];

describe('部分號碼對獎', () => {
  test('只輸入末 3 碼且與頭獎相同：至少六獎，提示輸入完整號碼', () => {
    const r = checkInvoice('835', JUL_AUG);
    expect(r.prizeType).toBe(PrizeType.Sixth);
    expect(r.amount).toBe(200);
    expect(r.mayBeHigher).toBe(true);
    expect(resultLabel(r)).toBe('至少六獎');
  });

  test('輸入 5 碼全部相同：至少四獎；第 5 碼不同則確定為五獎', () => {
    expect(checkInvoice('48835', JUL_AUG)).toMatchObject({ prizeType: PrizeType.Fourth, mayBeHigher: true });
    expect(checkInvoice('18835', JUL_AUG)).toMatchObject({ prizeType: PrizeType.Fifth, mayBeHigher: false });
  });

  test('至少中獎時只提示輸入完整號碼，不重複獎項名稱', () => {
    expect(checkInvoice('835', JUL_AUG).description).toBe('輸入完整 8 碼，可確認是否中更高獎項');
  });

  test('疑似特別獎時說明要 8 碼全部相同才中獎', () => {
    const r = checkInvoice('565', JUL_AUG);
    expect(r).toMatchObject({ prizeType: PrizeType.Special, isPartial: true, amount: 0 });
    expect(r.description).toBe('特別獎要 8 碼全部相同才中獎，目前只有末 3 碼相同。請輸入完整號碼確認。');
  });

  test('完整 8 碼不會標示可能更高', () => {
    expect(checkInvoice('54348835', JUL_AUG)).toMatchObject({ prizeType: PrizeType.First, mayBeHigher: false });
  });

  test('與特別獎末碼相同時，同時說明已確定的頭獎末碼獎項', () => {
    const w: WinningNumbers = { ...JUL_AUG, specialPrize: '12345835' };
    const r = checkInvoice('835', w);
    expect(r).toMatchObject({ prizeType: PrizeType.Special, isPartial: true });
    expect(r.description).toContain('至少六獎');
  });
});

describe('依期別對獎', () => {
  test('有發票日期時只比對該期，不會拿其他期的獎號判中獎', () => {
    // 54348835 是 7–8 月頭獎；5 月的發票不能因此中獎
    const may = checkAgainstPeriods('54348835', LIST, 0, '2026/05/20');
    expect(may).toHaveLength(1);
    expect(may[0]).toMatchObject({ period: MAY_JUN.period, isMatch: false });

    const jul = checkAgainstPeriods('54348835', LIST, 0, '2026/07/02');
    expect(jul[0]).toMatchObject({ period: JUL_AUG.period, prizeType: PrizeType.First });
  });

  test('發票期別尚未開獎時標示所屬期別與開獎日；開獎後還沒有獎號時說明原因', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 1) });
    const r = checkAgainstPeriods('54348835', LIST, 0, '2026/09/10');
    expect(r[0]).toMatchObject({ isMatch: false, periodUnknown: true, awaitingDraw: { period: '115年 09~10月', drawDate: '11/25' } });
    expect(r[0].description).toContain('屬於 115年 09~10月，尚未開獎，將於 11/25 開獎');
    expect(resultLabel(r[0])).toBe('屬於 115年 09~10月，11/25 開獎');
    vi.setSystemTime(new Date(2026, 10, 28));
    expect(checkAgainstPeriods('54348835', LIST, 0, '2026/09/10')[0].description).toContain('已於 11/25 開獎，但目前還沒有這期的獎號');
    vi.useRealTimers();
  });

  test('11~12 月期的發票在隔年 1/25 開獎', () => {
    const [r] = checkAgainstPeriods('54348835', LIST, 0, '2026/11/01');
    expect(resultLabel(r)).toBe('屬於 115年 11~12月，1/25 開獎');
  });

  test('版面窄的地方用短標籤：待開獎只寫開獎日，其他結果不變', () => {
    const [undrawn] = checkAgainstPeriods('54348835', LIST, 0, '2026/11/01');
    expect(shortResultLabel(undrawn)).toBe('待 1/25 開獎');
    const [win] = checkAgainstPeriods('54348835', LIST, 0, '2026/07/02');
    expect(shortResultLabel(win)).toBe(resultLabel(win));
  });

  test('比最舊一期還早的發票仍標示期別不明', () => {
    const [r] = checkAgainstPeriods('54348835', LIST, 0, '2026/01/15');
    expect(r.awaitingDraw).toBeUndefined();
    expect(resultLabel(r)).toBe('期別不明');
  });

  test('Gmail 掃描範圍：標題寫出期別結束後多收的 2 天', () => {
    const range = getScanRange([JUL_AUG, MAY_JUN])!;
    expect(range.label).toBe('2026/05/01 ~ 2026/09/02');
    expect(range.minTimestamp).toBe(new Date(2026, 4, 1).getTime());
    // 9/2 當天收到的信也算在範圍內，9/3 就不算
    expect(new Date(2026, 8, 2, 23, 59).getTime()).toBeLessThanOrEqual(range.maxTimestamp);
    expect(new Date(2026, 8, 3, 0, 0).getTime()).toBeGreaterThan(range.maxTimestamp);
    expect(range.apiQueryAfter).toBe('2026/04/26');
    expect(range.apiQueryBefore).toBe('2026/09/05');
    expect(getScanRange([])).toBeNull();
  });

  test('手動輸入比對選取的期別與前一期，各自回傳結果', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 30) }); // 三期都還能領獎
    try {
      expect(checkAgainstPeriods('835', LIST, 0).map(r => r.period)).toEqual([JUL_AUG.period, MAY_JUN.period]);
      expect(checkAgainstPeriods('835', LIST, 2).map(r => r.period)).toEqual([MAR_APR.period]);
      expect(getComparePeriods(LIST, 1)).toEqual([MAY_JUN, MAR_APR]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('已過領獎期限的期別不列出、不比對；領獎最後一天仍列出', () => {
    // 5–6 月期領到 11/5
    expect(getClaimablePeriods(LIST, new Date(2026, 10, 5, 23, 0))).toEqual([JUL_AUG, MAY_JUN]);
    expect(getClaimablePeriods(LIST, new Date(2026, 10, 6))).toEqual([JUL_AUG]);
    expect(getComparePeriods(LIST, 0, new Date(2026, 10, 6))).toEqual([JUL_AUG]);
    // 原本選取的期別過期後，改用還能領的最後一期
    expect(getComparePeriods(LIST, 2, new Date(2026, 10, 5))).toEqual([MAY_JUN]);
  });

  test('只剩過期的舊獎號時保留最新一期，沒有獎號時回傳空清單', () => {
    expect(getClaimablePeriods(LIST, new Date(2027, 5, 1))).toEqual([JUL_AUG]);
    expect(getClaimablePeriods([])).toEqual([]);
    expect(getComparePeriods([], 0)).toEqual([]);
  });

  test('pickBestResult：確定中獎優先於疑似中獎與未中獎', () => {
    const none = checkInvoice('000', MAY_JUN);
    const partial = checkInvoice('565', JUL_AUG);
    const sixth = checkInvoice('333', MAY_JUN);
    // 10/1 兩期都還在領獎期限內
    const oct1 = new Date(2026, 9, 1);
    expect(pickBestResult([none, partial, sixth], oct1)).toBe(sixth);
    expect(pickBestResult([none, partial], oct1)).toBe(partial);
  });

  test('pickBestResult：已過領獎期限的中獎排在還能領的後面，但仍比未中獎前面', () => {
    // 11/10：5–6 月期已在 11/5 截止
    const nov10 = new Date(2026, 10, 10);
    const expiredFirst = checkInvoice('24121106', MAY_JUN);
    const claimableSixth = checkInvoice('11118835', JUL_AUG);
    const none = checkInvoice('11118835', MAY_JUN);
    expect(pickBestResult([expiredFirst, claimableSixth], nov10)).toBe(claimableSixth);
    expect(pickBestResult([none, expiredFirst], nov10)).toBe(expiredFirst);
  });

  test('收信日在期別交界時兩期都列入候選', () => {
    const jul2 = new Date(2026, 6, 2, 10).getTime();
    expect(findCandidatePeriodIndexes(jul2, LIST)).toEqual([0, 1]);
    const jul10 = new Date(2026, 6, 10).getTime();
    expect(findCandidatePeriodIndexes(jul10, LIST)).toEqual([0]);
  });

  test('解析發票日期（西元、民國、中文）', () => {
    expect(parseInvoiceDate('2026/06/30')?.getMonth()).toBe(5);
    expect(parseInvoiceDate('115/07/01')?.getFullYear()).toBe(2026);
    expect(parseInvoiceDate('2026年7月1日')?.getDate()).toBe(1);
    expect(parseInvoiceDate('2026/02/30')).toBeNull();
    expect(findPeriodIndexForDate(new Date(2026, 7, 31), LIST)).toBe(0);
  });
});

describe('下一期與開獎日', () => {
  test('最新一期之後的下一期', () => {
    const next = nextPeriodAfter('115年 07~08月')!;
    expect(next.period).toBe('115年 09~10月');
    expect(next.monthsLabel).toBe('9–10 月');
    expect([next.drawDate.getFullYear(), next.drawDate.getMonth(), next.drawDate.getDate()]).toEqual([2026, 10, 25]);
  });

  test('11–12 月期之後跨年到 1–2 月期', () => {
    const next = nextPeriodAfter('114年 11~12月')!;
    expect(next.period).toBe('115年 01~02月');
    expect([next.drawDate.getFullYear(), next.drawDate.getMonth(), next.drawDate.getDate()]).toEqual([2026, 2, 25]);
  });

  test('開獎日之前、當天、之後', () => {
    const draw = new Date(2026, 10, 25);
    expect(drawStatus(draw, new Date(2026, 10, 24, 23, 59))).toBe('upcoming');
    expect(drawStatus(draw, new Date(2026, 10, 25, 0, 0))).toBe('today');
    expect(drawStatus(draw, new Date(2026, 10, 25, 23, 59))).toBe('today');
    expect(drawStatus(draw, new Date(2026, 10, 26, 0, 0))).toBe('drawn');
  });

  test('發票日期所屬的期別與開獎日', () => {
    expect(periodOfDate(new Date(2026, 9, 10)).period).toBe('115年 09~10月');
    expect(periodOfDate(new Date(2026, 8, 1)).period).toBe('115年 09~10月');
    const dec = periodOfDate(new Date(2026, 11, 31));
    expect(dec.period).toBe('115年 11~12月');
    expect([dec.drawDate.getFullYear(), dec.drawDate.getMonth(), dec.drawDate.getDate()]).toEqual([2027, 0, 25]);
  });
});

describe('領獎期限', () => {
  test('7–8 月期：9/25 開獎，10/6 至隔年 1/5 領獎', () => {
    const w = getClaimWindow(JUL_AUG.period)!;
    expect([w.drawDate.getMonth(), w.drawDate.getDate()]).toEqual([8, 25]);
    expect([w.claimStart.getMonth(), w.claimStart.getDate()]).toEqual([9, 6]);
    expect([w.claimEnd.getFullYear(), w.claimEnd.getMonth(), w.claimEnd.getDate()]).toEqual([2027, 0, 5]);
  });

  test('11–12 月期跨年', () => {
    const w = getClaimWindow('114年 11~12月')!;
    expect([w.claimStart.getFullYear(), w.claimStart.getMonth(), w.claimStart.getDate()]).toEqual([2026, 1, 6]);
    expect([w.claimEnd.getMonth(), w.claimEnd.getDate()]).toEqual([4, 5]);
  });

  test('領獎末日遇週六、週日順延到週一', () => {
    // 3–4 月期 9/5 是週六，財政部公告領到 9/7
    const end = (period: string) => { const d = getClaimWindow(period)!.claimEnd; return [d.getMonth() + 1, d.getDate()]; };
    expect(end(MAR_APR.period)).toEqual([9, 7]);
    expect(end('115年 01~02月')).toEqual([7, 6]); // 7/5 是週日
    expect(isClaimExpired(MAR_APR.period, new Date(2026, 8, 7, 12))).toBe(false);
    expect(isClaimExpired(MAR_APR.period, new Date(2026, 8, 8))).toBe(true);
  });

  test('過期判斷', () => {
    expect(isClaimExpired(MAR_APR.period, new Date(2026, 9, 25))).toBe(true);
    expect(isClaimExpired(JUL_AUG.period, new Date(2026, 9, 25))).toBe(false);
  });
});

describe('QR Code 與 Gmail 解析', () => {
  test('左側 QR Code 解析出字軌、日期、金額與賣方統編', () => {
    const qr = 'AB12345678' + '1150705' + '1234' + '00000064' + '0000006E' + '00000000' + '24549210' + 'x'.repeat(24);
    const parsed = parseTaiwanInvoiceQR(qr)!.data!;
    expect(parsed).toMatchObject({ invoiceNumber: '12345678', fullNumber: 'AB12345678', date: '2026/07/05', amount: 110, sellerId: '24549210' });
  });

  test('其他 QR Code（會員、LINE、優惠券網址）不當成發票；只有號碼的 QR Code 仍可用', () => {
    expect(parseTaiwanInvoiceQR('https://line.me/R/ti/p/ab12345678')).toBeNull();
    expect(parseTaiwanInvoiceQR('MEMBER:XY2026123456789')).toBeNull();
    expect(parseTaiwanInvoiceQR('AB12345678')!.data).toMatchObject({ invoiceNumber: '12345678', fullNumber: 'AB12345678' });
    expect(parseTaiwanInvoiceQR('ab-12345678')!.data).toMatchObject({ fullNumber: 'AB12345678' });
    expect(parseTaiwanInvoiceQR('12345678')!.data).toMatchObject({ invoiceNumber: '12345678' });
  });

  const textPayload = (text: string) => ({ mimeType: 'text/plain', body: { data: Buffer.from(text).toString('base64url') } });

  test('Gmail：有標示「發票號碼」時，不把訂單編號當成發票', () => {
    const invoices = extractInvoiceNumbersFromMessage('訂單 MO12345678 出貨通知', '訂單編號：MO12345678', textPayload('訂單編號：MO12345678\n發票號碼：AB87654321'));
    expect(invoices.map(item => item.fullNumber)).toEqual(['AB87654321']);
  });

  test('Gmail：標示後只有 8 碼數字時，從同一封信找回字軌', () => {
    const invoices = extractInvoiceNumbersFromMessage('', '', textPayload('發票號碼：87654321\n電子發票 AB87654321 已開立'));
    expect(invoices).toEqual([{ parsedNumber: '87654321', fullNumber: 'AB87654321' }]);
  });

  test('Gmail：完全沒有標示時，仍列出信中所有字軌號碼（一封信多張發票）', () => {
    const invoices = extractInvoiceNumbersFromMessage('', '', textPayload('您本月的發票：AB12345678、CD87654321'));
    expect(invoices.map(item => item.fullNumber)).toEqual(['AB12345678', 'CD87654321']);
  });

  test('從信件內文找出發票日期', () => {
    expect(extractInvoiceDateFromText('發票號碼：AB-12345678 發票日期：2026/06/30')).toBe('2026/06/30');
    expect(extractInvoiceDateFromText('開立日期 115年07月01日')).toBe('2026/07/01');
    expect(extractInvoiceDateFromText('寄件日期 2026/07/01')).toBeUndefined();
  });

  test('沒有日期標示時，讀取緊接在發票號碼後的日期（momo 格式）', () => {
    expect(extractInvoiceDateFromText('115年 09-10月 EQ-32140849 2026-10-19 23:59:59 隨機碼：0009')).toBe('2026/10/19');
    // 有標示的日期優先
    expect(extractInvoiceDateFromText('AB12345678 2026-10-19 發票日期：2026/10/20')).toBe('2026/10/20');
    // 號碼後面不是日期時不誤判
    expect(extractInvoiceDateFromText('發票號碼 FQ58392856 隨機碼 8591')).toBeUndefined();
    expect(extractInvoiceDateFromText('訂單 26101923260194 2026-10-19')).toBeUndefined();
  });
});

describe('Google Payments 發票信', () => {
  // 實際格式：內文只有客戶號碼，發票號碼只出現在 PDF 附件的檔名
  const payload = {
    mimeType: 'multipart/mixed',
    parts: [
      { mimeType: 'text/plain', body: { data: Buffer.from('附件為您的統一發票 客戶號碼 4617-6089-0322').toString('base64url') } },
      {
        mimeType: 'application/pdf',
        filename: 'CG32433969.pdf',
        headers: [{ name: 'Content-Disposition', value: 'attachment; filename="CG32433969.pdf"' }],
        body: { attachmentId: 'attachment-1' },
      },
    ],
  };

  test('從附件檔名讀出發票號碼，不把客戶號碼當成發票', () => {
    const invoices = extractInvoiceNumbersFromMessage('Google：隨信附上您的電子應付憑據 (統一發票)', '客戶號碼 4617-6089-0322', payload);
    expect(invoices).toEqual([{ parsedNumber: '32433969', fullNumber: 'CG32433969' }]);
  });
});

describe('預估實拿獎金', () => {
  test('與常見公告金額一致（三獎以上扣 20% 所得稅，五獎以上扣 0.4% 印花稅）', () => {
    expect(estimateNetPrize(10_000_000).net).toBe(7_960_000);
    expect(estimateNetPrize(2_000_000).net).toBe(1_592_000);
    expect(estimateNetPrize(200_000)).toEqual({ gross: 200_000, incomeTax: 40_000, stampTax: 800, net: 159_200 });
    expect(estimateNetPrize(40_000).net).toBe(31_840);
    expect(estimateNetPrize(10_000).net).toBe(7_960);
    expect(estimateNetPrize(4_000)).toEqual({ gross: 4_000, incomeTax: 0, stampTax: 16, net: 3_984 });
    expect(estimateNetPrize(1_000)).toEqual({ gross: 1_000, incomeTax: 0, stampTax: 4, net: 996 });
    expect(estimateNetPrize(200).net).toBe(200);
    // 雲端發票專屬獎：500 元以上扣印花稅
    expect(estimateNetPrize(1_000_000).net).toBe(796_000);
    expect(estimateNetPrize(2_000).net).toBe(1_992);
    expect(estimateNetPrize(800).net).toBe(797);
  });
});

describe('匯出 CSV', () => {
  test('商家名稱以公式字元開頭時加上單引號，Excel 不會執行', () => {
    const rows = ['=HYPERLINK("http://x")', '+1+1', '-2', '@SUM(A1)'].map((storeName) => ({
      invoiceNumber: '12345678', date: '2026/07/05', amount: 100, storeName,
    }));
    const lines = buildInvoiceCSV(rows).split('\n').slice(1);
    expect(lines[0]).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(lines[1]).toContain(",'+1+1,");
    expect(lines[2]).toContain(",'-2,");
    expect(lines[3]).toContain(",'@SUM(A1),");
    // 一般商家名稱不受影響
    expect(buildInvoiceCSV([{ invoiceNumber: '1', date: '', amount: 0, storeName: '全家便利商店' }])).toContain(',全家便利商店,');
  });

  test('包含字軌號碼、統編、對獎期別與結果，並保留開頭的 0', () => {
    const csv = buildInvoiceCSV([{
      invoiceNumber: '06595111', fullNumber: 'AB06595111', date: '2026/07/05', amount: 110,
      sellerId: '04549210', period: JUL_AUG.period, prize: '頭獎', prizeAmount: 200000,
    }]);
    const [header, row] = csv.split('\n');
    expect(header).toBe('發票號碼,日期,總金額,賣方統編,商家名稱,對獎期別,對獎結果,獎金');
    expect(row).toBe('="AB06595111",2026/07/05,110,="04549210",,115年 07~08月,頭獎,200000');
  });
});

describe('歷史紀錄儲存', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
  });

  const item = (number: string, timestamp: number, period = JUL_AUG.period) => ({
    id: `${number}-${timestamp}`, number, timestamp, result: { ...checkInvoice(number, JUL_AUG), period },
  });

  test('Gmail 加入的紀錄不會被之後的手動輸入覆蓋', async () => {
    const { saveWins, upsertTypedHistoryItem, getHistory } = await import('../utils/storage');
    saveWins([item('54348835', 1)]);
    upsertTypedHistoryItem(item('123', 100_000));
    expect(getHistory().map(h => h.number)).toEqual(['123', '54348835']);
  });

  test('打字修正（10 秒內補字或退格）只更新同一筆', async () => {
    const { upsertTypedHistoryItem, getHistory } = await import('../utils/storage');
    upsertTypedHistoryItem(item('123', 1_000));
    upsertTypedHistoryItem(item('1234', 2_000));
    upsertTypedHistoryItem(item('123', 3_000));
    upsertTypedHistoryItem(item('999', 30_000));
    expect(getHistory().map(h => h.number)).toEqual(['999', '123']);
  });

  test('刪除單筆紀錄不影響其他紀錄', async () => {
    const { saveWins, removeHistoryItem, getHistory } = await import('../utils/storage');
    saveWins([item('111', 1), item('222', 2), item('333', 3)]);
    removeHistoryItem('222-2');
    expect(getHistory().map(h => h.number)).toEqual(['111', '333']);
  });

  test('同一張發票重複掃描只保留一筆資料', async () => {
    const { saveInvoiceData, getInvoiceData } = await import('../utils/storage');
    saveInvoiceData({ invoiceNumber: '12345678', fullNumber: 'AB12345678', date: '2026/07/05', amount: 1 });
    saveInvoiceData({ invoiceNumber: '12345678', fullNumber: 'AB12345678', date: '2026/07/05', amount: 1 });
    expect(getInvoiceData()).toHaveLength(1);
  });
});

describe('新一期開獎後重新對獎歷史紀錄', async () => {
  const { recheckHistory } = await import('../utils/historyRecheck');
  const SEP_OCT: WinningNumbers = {
    period: '115年 09~10月',
    specialPrize: '11112222',
    grandPrize: '33334444',
    firstPrize: ['55556666', '77778888', '99990000'],
    additionalSixthPrize: [],
  };
  const NEW_LIST = [SEP_OCT, ...LIST];
  const oct1 = new Date(2026, 9, 1, 12).getTime();

  test('掃描時尚未開獎的發票，開獎後依發票日期重新對獎', () => {
    const [unknown] = checkAgainstPeriods('12346666', LIST, 0, '2026/09/10');
    const item = { id: '1', number: '12346666', timestamp: oct1, result: unknown, source: 'scan' as const, invoiceDate: '2026/09/10' };

    expect(recheckHistory([item], LIST).dirty).toBe(false);

    const { history, changed } = recheckHistory([item], NEW_LIST, 99);
    expect(changed).toHaveLength(1);
    expect(history[0].result).toMatchObject({ period: SEP_OCT.period, prizeType: PrizeType.Fifth, isMatch: true });
    expect(history[0].recheckedAt).toBe(99);
  });

  test('手動輸入時尚未開獎的期別，開獎後補比對', () => {
    const checks = checkAgainstPeriods('888', LIST, 0);
    const item = {
      id: '2', number: '888', timestamp: oct1, result: pickBestResult(checks)!, source: 'manual' as const,
      checkedPeriods: checks.map(r => r.period!),
    };
    expect(item.result.isMatch).toBe(false);

    const { history, changed } = recheckHistory([item], NEW_LIST);
    expect(changed).toHaveLength(1);
    expect(history[0].result).toMatchObject({ period: SEP_OCT.period, prizeType: PrizeType.Sixth, mayBeHigher: true });
    expect(history[0].checkedPeriods).toContain(SEP_OCT.period);

    // 再跑一次不會重複處理
    expect(recheckHistory(history, NEW_LIST).dirty).toBe(false);
  });

  test('輸入時期別還沒開始，或新結果一樣是未中獎，都不標示有新結果', () => {
    const aug1 = new Date(2026, 7, 1).getTime();
    const early = { id: '3', number: '888', timestamp: aug1, result: checkInvoice('888', JUL_AUG), source: 'manual' as const, checkedPeriods: [JUL_AUG.period] };
    expect(recheckHistory([early], NEW_LIST).dirty).toBe(false);

    const noWin = { id: '4', number: '123', timestamp: oct1, result: checkInvoice('123', JUL_AUG), source: 'manual' as const, checkedPeriods: [JUL_AUG.period] };
    const outcome = recheckHistory([noWin], NEW_LIST);
    expect(outcome.changed).toHaveLength(0);
    expect(outcome.history[0].result).toBe(noWin.result);
    expect(outcome.history[0].checkedPeriods).toContain(SEP_OCT.period);
  });

  test('Gmail 紀錄已依日期確定期別，不重新對獎', () => {
    const item = { id: '5', number: '55556666', timestamp: oct1, result: checkInvoice('55556666', JUL_AUG), source: 'gmail' as const };
    expect(recheckHistory([item], NEW_LIST).dirty).toBe(false);
  });
});

describe('歷史紀錄上限', () => {
  const entry = (number: string, index: number, win = false) => ({
    id: `${number}-${index}`,
    number,
    timestamp: index,
    result: win ? checkInvoice('835', JUL_AUG) : checkInvoice('000', JUL_AUG),
  });

  test('超過上限時先刪最舊的未中獎，中獎紀錄保留', async () => {
    const { trimHistory } = await import('../utils/storage');
    // 最新在前：1 筆新的未中獎、1 筆中獎、3 筆舊的未中獎
    const list = [entry('105', 5), entry('835', 4, true), entry('103', 3), entry('102', 2), entry('101', 1)];
    expect(trimHistory(list, 3).map(h => h.number)).toEqual(['105', '835', '103']);
    expect(trimHistory(list, 2).map(h => h.number)).toEqual(['105', '835']);
    expect(trimHistory(list, 1).map(h => h.number)).toEqual(['835']);
  });

  test('一次對 300 張沒中的發票，先前的中獎紀錄還在', async () => {
    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    const { saveHistoryItem, getHistory, HISTORY_LIMIT } = await import('../utils/storage');
    expect(HISTORY_LIMIT).toBe(300);
    saveHistoryItem(entry('835', 0, true));
    for (let i = 1; i <= 300; i++) saveHistoryItem(entry(String(i).padStart(3, '0'), i));
    const history = getHistory();
    expect(history).toHaveLength(300);
    expect(history.some(h => h.number === '835')).toBe(true);
  });
});

describe('AI 圖片辨識的發票號碼', () => {
  test('允許字軌、空白與連字號，保留完整號碼', () => {
    expect(normalizeAiInvoiceNumber('AB-12345678')).toEqual({ invoiceNumber: '12345678', fullNumber: 'AB12345678' });
    expect(normalizeAiInvoiceNumber('ab 1234 5678')).toEqual({ invoiceNumber: '12345678', fullNumber: 'AB12345678' });
    expect(normalizeAiInvoiceNumber('12345678')).toEqual({ invoiceNumber: '12345678' });
  });

  test('不是剛好 8 位數字就當作沒讀到', () => {
    for (const raw of ['1234567', '123456789', 'ABC12345678', '2026/11/20', '', null, undefined, 12345678]) {
      expect(normalizeAiInvoiceNumber(raw)).toBeNull();
    }
  });
});
