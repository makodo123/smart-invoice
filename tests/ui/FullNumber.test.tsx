// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HistoryItem, PrizeType } from '../../types';
import { keepInvoicesHint, shortPeriods } from '../../utils/period';
import { getHistory, saveHistoryItem, setHistoryClaimed } from '../../utils/storage';
import CheckAndRecords from './CheckAndRecords';
import { LIST } from './fixtures';

const input = () => screen.getByLabelText('發票號碼') as HTMLInputElement;
/** 一個一個打，和手機鍵盤相同；gap 是每個字之間的毫秒數 */
const typeSlowly = (digits: string, gap = 200) => {
  for (const digit of digits) {
    fireEvent.change(input(), { target: { value: input().value + digit } });
    act(() => { vi.advanceTimersByTime(gap); });
  }
};
const pause = (ms = 1000) => act(() => { vi.advanceTimersByTime(ms); });
const accept = () => screen.queryByRole('button', { name: '是，用完整 8 碼對獎' });
const numbers = () => getHistory().map(item => item.number);
const renderPage = () => render(<CheckAndRecords winningNumbersList={LIST} selectedIndex={0} />);
const save = (item: Partial<HistoryItem> & { number: string }, prizeType = PrizeType.Sixth, period = '115年 07~08月', extra = {}) =>
  saveHistoryItem({ id: item.number, timestamp: Date.now(), source: 'manual', result: { isMatch: true, prizeType, amount: 200, period, ...extra }, ...item });

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: new Date(2026, 9, 29, 12) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('連續對獎時直接打完整 8 碼', () => {
  test.each([['89996565', '特別獎'], ['91098182', '特獎'], ['54348835', '頭獎'], ['10138845', '特獎'], ['12345835', '六獎']])('%s 不會漏掉：馬上提示「%s」', (number, prize) => {
    renderPage();
    typeSlowly(number, 50);
    expect(screen.getByText(`用完整號碼對，是「${prize}」！`)).toBeInTheDocument();
    fireEvent.click(accept()!);
    pause(1100);
    expect(numbers()).toEqual([number]); // 拆開的兩筆已刪除
    expect(getHistory()[0].result.prizeType).toContain(prize);
    expect(screen.getByRole('checkbox', { name: /連續對獎/ })).not.toBeChecked();
    expect(accept()).not.toBeInTheDocument();
  });

  test('沒中時等停頓才問；可以改用完整號碼', () => {
    renderPage();
    typeSlowly('12345678');
    expect(accept()).not.toBeInTheDocument();
    pause();
    expect(screen.getByText(/每 3 碼算一張，完整號碼會被拆開/)).toBeInTheDocument();
    fireEvent.click(accept()!);
    pause(1100);
    expect(numbers()).toEqual(['12345678']);
    expect(input()).toHaveValue('12345678');
  });

  test('一直打末 3 碼的人不會被打擾', () => {
    renderPage();
    typeSlowly('123456789012'); // 不停頓打 4 張
    expect(accept()).not.toBeInTheDocument();
    for (const number of ['120', '220', '330', '440']) {
      typeSlowly(number);
      pause(3000); // 每張之間停下來看下一張
      expect(accept()).not.toBeInTheDocument();
    }
    expect(numbers()).toHaveLength(8);
  });

  test('中間停下來換下一張時重新計算，不會把不同張的數字湊成中獎號碼', () => {
    renderPage();
    for (const number of ['120', '228']) {
      typeSlowly(number);
      pause(3000);
    }
    typeSlowly('35'); // 三張連起來是 12022835，末 3 碼剛好中獎
    pause();
    expect(accept()).not.toBeInTheDocument();
  });

  test('按「不是」保留原本的紀錄；繼續打下一張時，沒中的詢問自動收起', () => {
    renderPage();
    typeSlowly('12345678');
    pause();
    fireEvent.click(screen.getByRole('button', { name: '不是，繼續輸入末 3 碼' }));
    expect(numbers()).toEqual(['456', '123']);
    pause(3000);
    fireEvent.change(input(), { target: { value: '' } });
    typeSlowly('12345679');
    pause();
    expect(accept()).toBeInTheDocument();
    typeSlowly('0');
    expect(accept()).not.toBeInTheDocument();
  });

  test('對中時的提示會留著，直到使用者處理', () => {
    renderPage();
    typeSlowly('54348835');
    typeSlowly('1222');
    expect(accept()).toBeInTheDocument();
  });

  test('照流程先打末 3 碼再打完整 8 碼，不會出現詢問', () => {
    renderPage();
    typeSlowly('835');
    typeSlowly('54348835');
    pause();
    expect(accept()).not.toBeInTheDocument();
    expect(numbers()).toEqual(['54348835']);
  });
});

describe('從「紀錄」輸入完整號碼', () => {
  const confirm = (number: string) => fireEvent.click(screen.getByRole('button', { name: `輸入 ${number} 的完整 8 碼` }));

  test.each([true, false])('確認後以完整號碼取代（連續對獎 %s）', (quick) => {
    localStorage.setItem('continuous_check_mode', String(quick));
    save({ number: '835' }, PrizeType.Sixth, '115年 07~08月', { mayBeHigher: true });
    renderPage();
    confirm('835');
    expect(screen.getByText(/對中了！請輸入這張發票的/)).toBeInTheDocument();
    typeSlowly('54348');
    pause(2000); // 打到一半停下來，不能存成紀錄
    expect(numbers()).toEqual(['835']);
    typeSlowly('835');
    expect(numbers()).toEqual(['54348835']);
    expect(getHistory()[0].result.prizeType).toBe(PrizeType.First);
    expect(screen.getByRole('checkbox', { name: /連續對獎/ })).toHaveProperty('checked', quick);
  });

  test('打錯張：兩筆都保留並說明', () => {
    save({ number: '565' }, PrizeType.Special, '115年 07~08月', { isPartial: true });
    renderPage();
    confirm('565');
    typeSlowly('12345678');
    expect(screen.getByRole('alert')).toHaveTextContent('末 3 碼是 678，和剛才對中的 565 不同');
    expect(numbers()).toEqual(['12345678', '565']);
  });

  test('已有完整號碼、已領或已過期的沒有這個按鈕', () => {
    save({ number: '54348835' }, PrizeType.First);
    save({ number: '111', id: 'claimed', claimedAt: Date.now() }, PrizeType.Sixth, '115年 07~08月', { mayBeHigher: true });
    save({ number: '222' }, PrizeType.Sixth, '115年 03~04月', { mayBeHigher: true });
    renderPage();
    expect(screen.queryByRole('button', { name: /的完整 8 碼$/ })).not.toBeInTheDocument();
  });
});

describe('沒中獎時提醒還沒開獎的發票', () => {
  const HINT = '9–10 月的發票 11/25 才開獎，請先留著。';

  test('連續對獎與一次對多張都寫明比對的期別', () => {
    renderPage();
    typeSlowly('000');
    expect(screen.getByText(HINT).parentElement).toHaveTextContent(`比對了 07~08月、05~06月。${HINT}`);
    fireEvent.click(screen.getByRole('button', { name: '一次貼上多個號碼' }));
    fireEvent.change(screen.getByLabelText(/貼上多個號碼/), { target: { value: '00000000\n11111111' } });
    fireEvent.click(screen.getByRole('button', { name: '全部對獎' }));
    expect(screen.getByRole('region', { name: '一次對多張' })).toHaveTextContent(HINT);
  });

  test('跨年、開獎當天與開獎後還沒有獎號', () => {
    const latest = '115年 09~10月';
    expect(keepInvoicesHint(latest, new Date(2027, 0, 1))).toBe('11–12 月的發票 1/25 才開獎，請先留著。');
    expect(keepInvoicesHint(latest, new Date(2027, 0, 25, 9))).toBe('11–12 月的發票 1/25 才開獎，請先留著。');
    expect(keepInvoicesHint(latest, new Date(2027, 0, 26))).toBe('11–12 月的發票還沒有獎號，請先留著。');
    expect(keepInvoicesHint('115年 11~12月', new Date(2027, 0, 26))).toBe('1–2 月的發票 3/25 才開獎，請先留著。');
    expect(shortPeriods(['115年 11~12月', undefined, '115年 09~10月'])).toBe('11~12月、09~10月');
  });
});

describe('紀錄的領獎期限', () => {
  const row = (number: string) => screen.getByRole('button', { name: `刪除 ${number} 這筆紀錄` }).closest('[data-record]') as HTMLElement;

  test('14 天內到期又還沒領的標出截止日；過期的不再顯示「標記已領」', () => {
    save({ number: '11111111' }, PrizeType.Sixth, '115年 05~06月'); // 領到 11/5
    save({ number: '22222222' }); // 領到 1/5
    save({ number: '33333333' }, PrizeType.Sixth, '115年 03~04月'); // 9/7 已過期
    save({ number: '44444444', claimedAt: Date.now() }, PrizeType.Sixth, '115年 03~04月');
    renderPage();
    expect(row('11111111')).toHaveTextContent('11/5 截止');
    expect(row('22222222')).not.toHaveTextContent('截止');
    expect(within(row('33333333')).queryByRole('button', { name: /已領獎/ })).not.toBeInTheDocument();
    expect(row('33333333')).not.toHaveTextContent('截止');
    expect(within(row('44444444')).getByRole('button', { name: /取消/ })).toBeInTheDocument();
    act(() => { setHistoryClaimed('11111111', true); });
    expect(row('11111111')).not.toHaveTextContent('截止');
  });
});
