// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { checkAgainstPeriods } from '../../utils/checkLogic';
import { LIST } from './fixtures';

const fetchLatest = vi.fn();
vi.mock('../../services/gemini', async importOriginal => ({
  ...(await importOriginal<typeof import('../../services/gemini')>()),
  fetchLatestWinningNumbers: (...args: unknown[]) => fetchLatest(...args),
}));

import App from '../../App';
import ErrorBoundary from '../../components/ErrorBoundary';

const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 29, 12, 0));
  fetchLatest.mockReset().mockResolvedValue({ data: LIST, source: 'live', fetchedAt: Date.now() });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const returnToPage = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

describe('已過領獎期限的期別', () => {
  const periodTabs = () => screen.getAllByRole('tab').map(tab => tab.textContent);

  test('不列在期別頁籤；選取的期別過期後改選還能領的期別', async () => {
    await act(async () => { render(<App />); });
    expect(periodTabs()).toEqual(['115年 07~08月', '115年 05~06月']); // 3–4 月期領到 9/7
    fireEvent.click(screen.getAllByRole('tab')[1]);
    expect(screen.getByRole('heading', { name: '115年 05~06月' })).toBeInTheDocument();

    vi.setSystemTime(new Date(2026, 10, 6, 8, 0));
    fetchLatest.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 5)); // 真實下載需要時間，畫面會先顯示更新中
      return { data: LIST, source: 'live', fetchedAt: Date.now() };
    });
    await returnToPage();
    await waitFor(() => expect(periodTabs()).toEqual(['115年 07~08月']));
    expect(screen.getByRole('heading', { name: '115年 07~08月' })).toBeInTheDocument();
  });

  test('掃描到已過期的發票仍說明是哪一期', () => {
    vi.setSystemTime(new Date(2026, 10, 6));
    expect(checkAgainstPeriods('24121106', LIST, 0, '2026/06/10')[0].period).toBe('115年 05~06月');
  });
});

describe('新一期開獎', () => {
  const selected = () => screen.getByRole('tab', { selected: true }).textContent;
  const seedOldCache = () => localStorage.setItem('invoice_winning_numbers_cache_v6', JSON.stringify({ timestamp: 1, data: LIST.slice(1) }));

  test('手機裡存著上一期的獎號：更新後自動顯示並比對最新一期', async () => {
    seedOldCache();
    await act(async () => { render(<App />); });
    expect(selected()).toBe('115年 07~08月');
    expect(screen.getByText(/同時比對 115年 07~08月/)).toBeInTheDocument();
  });

  test('使用者自己選了較舊的期別：更新後保留選擇；選回最新一期後又會跟著換', async () => {
    fetchLatest.mockResolvedValueOnce({ data: LIST.slice(1), source: 'live', fetchedAt: 1 });
    vi.setSystemTime(new Date(2026, 8, 5));
    await act(async () => { render(<App />); });
    fireEvent.click(screen.getAllByRole('tab')[1]);
    fetchLatest.mockResolvedValue({ data: LIST.slice(1), source: 'live', fetchedAt: 1 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /更新號碼/ })); });
    expect(selected()).toBe('115年 03~04月');
    fireEvent.click(screen.getAllByRole('tab')[0]);
    fetchLatest.mockResolvedValue({ data: LIST, source: 'live', fetchedAt: 1 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /更新號碼/ })); });
    expect(selected()).toBe('115年 07~08月');
  });
});

describe('畫面發生未預期的錯誤', () => {
  test('顯示說明與重新整理按鈕，不是整頁空白', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = () => { throw new Error('boom'); };
    render(<ErrorBoundary><Broken /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('網站發生錯誤');
    expect(screen.getByRole('button', { name: '重新整理' })).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});

describe('獎號自動更新', () => {
  test('切回網站：超過 1 小時沒更新才重新抓', async () => {
    await act(async () => { render(<App />); });
    expect(fetchLatest).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + HOUR / 2);
    await returnToPage();
    expect(fetchLatest).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + HOUR);
    await returnToPage();
    expect(fetchLatest).toHaveBeenCalledTimes(2);
  });

  test('離線資料：恢復連線後自動重試，提示消失', async () => {
    fetchLatest.mockResolvedValueOnce({ data: LIST, source: 'cache', fetchedAt: 1 });
    await act(async () => { render(<App />); });
    expect(screen.getByText(/目前為離線資料/)).toBeInTheDocument();
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(fetchLatest).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/目前為離線資料/)).not.toBeInTheDocument();
  });

  test('正常連線時收到 online 事件不重複下載；更新進行中不會再送出一次', async () => {
    await act(async () => { render(<App />); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(fetchLatest).toHaveBeenCalledTimes(1);
    fetchLatest.mockReturnValue(new Promise(() => {}));
    vi.setSystemTime(Date.now() + 2 * HOUR);
    await returnToPage();
    await returnToPage();
    expect(fetchLatest).toHaveBeenCalledTimes(2);
  });
});
