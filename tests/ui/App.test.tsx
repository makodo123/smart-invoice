// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LIST } from './fixtures';

const fetchLatest = vi.fn();
vi.mock('../../services/gemini', async importOriginal => ({
  ...(await importOriginal<typeof import('../../services/gemini')>()),
  fetchLatestWinningNumbers: (...args: unknown[]) => fetchLatest(...args),
}));

import App from '../../App';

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
