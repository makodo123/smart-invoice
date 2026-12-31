// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  window.history.replaceState(null, '', '/');
  vi.stubGlobal('scrollTo', vi.fn());
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 29, 12, 0));
  fetchLatest.mockReset().mockResolvedValue({ data: LIST, source: 'live', fetchedAt: Date.now() });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** 切換主要分頁（對獎、獎號、Gmail、紀錄） */
const tabButton = (name: RegExp) => within(screen.getByRole('navigation', { name: '主要功能' })).getByRole('button', { name });
const openTab = (name: RegExp) => fireEvent.click(tabButton(name));
const heading = (name: string) => screen.queryByRole('heading', { name });

const returnToPage = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

describe('已過領獎期限的期別', () => {
  const periodTabs = () => screen.getAllByRole('tab').map(tab => tab.textContent);

  test('不列在期別頁籤；選取的期別過期後改選還能領的期別', async () => {
    await act(async () => { render(<App />); });
    openTab(/獎號/);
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
    expect(screen.getByText(/同時比對 115年 07~08月/)).toBeVisible();
    openTab(/獎號/);
    expect(selected()).toBe('115年 07~08月');
  });

  test('使用者自己選了較舊的期別：更新後保留選擇；選回最新一期後又會跟著換', async () => {
    fetchLatest.mockResolvedValueOnce({ data: LIST.slice(1), source: 'live', fetchedAt: 1 });
    vi.setSystemTime(new Date(2026, 8, 5));
    await act(async () => { render(<App />); });
    openTab(/獎號/);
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

describe('主要分頁', () => {
  const start = async () => { await act(async () => { render(<App />); }); };
  const typeNumber = (value: string) => fireEvent.change(screen.getByLabelText('發票號碼'), { target: { value } });

  test('開啟時在「對獎」；每個分頁只顯示自己的內容，標示目前所在', async () => {
    await start();
    expect(tabButton(/對獎/)).toHaveAttribute('aria-current', 'page');
    const visibleHeadings = () => screen.getAllByRole('heading', { level: 2 }).map(node => node.textContent);
    expect(visibleHeadings()).toEqual(['快速對獎', '雲端發票專屬獎']);
    for (const [name, title] of [[/獎號/, '115年 07~08月'], [/Gmail/, 'Gmail 自動對獎'], [/紀錄/, '歷史紀錄']] as const) {
      openTab(name);
      expect(tabButton(name)).toHaveAttribute('aria-current', 'page');
      expect(tabButton(/對獎/)).not.toHaveAttribute('aria-current');
      expect(visibleHeadings().map(text => text?.trim())).toEqual([title]);
    }
  });

  test('切換後再回來，輸入到一半的號碼還在', async () => {
    await start();
    typeNumber('12');
    openTab(/獎號/);
    openTab(/對獎/);
    await waitFor(() => expect(heading('快速對獎')).toBeInTheDocument());
    expect(screen.getByLabelText('發票號碼')).toHaveValue('12');
  });

  test('網址記住分頁；在其他分頁之間切換後，按一次返回就回到「對獎」', async () => {
    window.history.replaceState(null, '', '/#records');
    await start();
    expect(heading('歷史紀錄')).toBeInTheDocument();
    cleanup();

    window.history.replaceState(null, '', '/');
    await start();
    openTab(/獎號/);
    openTab(/Gmail/);
    openTab(/紀錄/);
    expect(window.location.hash).toBe('#records');
    await act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(window.location.hash).toBe('');
    expect(heading('快速對獎')).toBeInTheDocument();
  });

  test('對獎後顯示紀錄摘要與未領張數，按下去看紀錄', async () => {
    await start();
    expect(screen.queryByRole('button', { name: /看紀錄/ })).not.toBeInTheDocument();
    typeNumber('54348835');
    typeNumber('000');
    const summary = screen.getByRole('button', { name: /看紀錄/ });
    expect(summary).toHaveTextContent(/1 張中獎沒領（剩 68 天）\s*共 2 筆紀錄/);
    expect(tabButton(/紀錄，1 張中獎發票還沒領/)).toBeInTheDocument();
    fireEvent.click(summary);
    expect(heading('歷史紀錄')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '標記 54348835 已領獎' }));
    expect(tabButton(/^紀錄$/)).toBeInTheDocument();
  });

  test('新一期開獎後的重新對獎提醒，在任何分頁都看得到', async () => {
    localStorage.setItem('invoice_history', JSON.stringify([{
      id: 'a', number: '54348835', timestamp: new Date(2026, 8, 10).getTime(), source: 'manual',
      result: { isMatch: false, prizeType: '未中獎', period: '115年 05~06月' }, checkedPeriods: ['115年 05~06月'],
    }]));
    window.history.replaceState(null, '', '/#gmail');
    await start();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('其中 1 張中獎或疑似中獎：54348835（頭獎）');
    fireEvent.click(within(alert).getByRole('button', { name: '看紀錄' }));
    expect(heading('歷史紀錄')).toBeInTheDocument();
    fireEvent.click(within(alert).getByRole('button', { name: '關閉提示' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('安裝到手機桌面', () => {
  const useBrowser = (userAgent: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Version/26.1 Mobile/15E148 Safari/604.1';
  const start = async () => { await act(async () => { render(<App />); }); };
  afterEach(() => vi.restoreAllMocks());
  const card = () => screen.queryByRole('region', { name: '安裝到手機桌面' });
  const footerLink = () => screen.queryByRole('button', { name: '安裝到手機桌面' });

  test('iPhone：顯示步驟；按「先不用」後只在頁尾保留連結，可以再打開', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    useBrowser(IPHONE);
    await start();
    expect(footerLink()).not.toBeInTheDocument();
    fireEvent.click(within(card()!).getByRole('button', { name: '看安裝步驟' }));
    expect(card()).toHaveTextContent(/分享.*加入主畫面.*以網頁 App 開啟/);
    expect(card()).not.toHaveTextContent('紀錄是分開的'); // 還沒有紀錄，不必提醒
    fireEvent.click(within(card()!).getByRole('button', { name: '先不用' }));
    expect(card()).not.toBeInTheDocument();
    cleanup();

    await start();
    expect(card()).not.toBeInTheDocument();
    openTab(/紀錄/);
    fireEvent.click(footerLink()!);
    await waitFor(() => expect(card()).toBeInTheDocument());
    expect(heading('快速對獎')).toBeInTheDocument();
  });

  test('iPhone 已有紀錄：提醒桌面版的紀錄是分開的，先備份', async () => {
    localStorage.setItem('invoice_history', JSON.stringify([{ id: 'a', number: '123', timestamp: 1, result: { isMatch: false, prizeType: '未中獎' } }]));
    useBrowser(IPHONE);
    await start();
    fireEvent.click(within(card()!).getByRole('button', { name: '看安裝步驟' }));
    expect(card()).toHaveTextContent('iPhone 桌面版和 Safari 的紀錄是分開的');
    fireEvent.click(within(card()!).getByRole('button', { name: '紀錄' }));
    expect(heading('歷史紀錄')).toBeInTheDocument();
  });

  test('在 LINE 裡：提供改用瀏覽器開啟的連結', async () => {
    useBrowser(`${IPHONE} Line/15.20.0`);
    await start();
    expect(card()).toHaveTextContent('LINE 裡面不能安裝，也不能登入 Gmail');
    expect(within(card()!).getByRole('link', { name: '用瀏覽器開啟' }).getAttribute('href')).toMatch(/\?openExternalBrowser=1$/);
  });

  test('電腦：不主動顯示，只在頁尾提供連結', async () => {
    await start();
    expect(card()).not.toBeInTheDocument();
    expect(footerLink()).toBeInTheDocument();
  });
});

describe('桌面圖示的捷徑', () => {
  const scanner = () => screen.queryByRole('dialog', { name: /掃描電子發票/ });

  test('「掃描」：獎號載入後直接打開掃描視窗，並清掉網址，重新整理不會再打開', async () => {
    window.history.replaceState(null, '', '/#scan');
    await act(async () => { render(<App />); });
    expect(scanner()).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });

  test('網站開著時按「掃描」：從其他分頁切到對獎並打開掃描視窗', async () => {
    await act(async () => { render(<App />); });
    openTab(/紀錄/);
    expect(scanner()).not.toBeInTheDocument();
    await act(async () => { window.location.hash = '#scan'; await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(scanner()).toBeInTheDocument();
  });
});

describe('手機條碼', () => {
  const barcode = () => screen.queryByRole('dialog', { name: '手機條碼' });

  test('任何分頁都能從右上角打開', async () => {
    await act(async () => { render(<App />); });
    openTab(/獎號/);
    fireEvent.click(screen.getByRole('button', { name: '手機條碼' }));
    expect(barcode()).toBeInTheDocument();
    fireEvent.click(within(barcode()!).getByRole('button', { name: '關閉視窗' }));
    expect(barcode()).not.toBeInTheDocument();
  });

  test('桌面圖示的「手機條碼」捷徑直接打開，並清掉網址', async () => {
    window.history.replaceState(null, '', '/#barcode');
    await act(async () => { render(<App />); });
    expect(barcode()).toBeInTheDocument();
    expect(window.location.hash).toBe('');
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
