// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PrizeType } from '../../types';
import { getHistory, saveHistoryItem, setHistoryClaimed } from '../../utils/storage';
import { LIST } from './fixtures';

const cloud = vi.hoisted(() => ({ load: vi.fn(), five: vi.fn() }));
vi.mock('../../services/cloudPrizes', () => ({ loadCloudPrizeLists: cloud.load }));
vi.mock('../../services/cloudFiveHundred', () => ({ checkFiveHundred: cloud.five }));

import BarcodeModal from '../../components/BarcodeModal';
import ClaimPlaces from '../../components/ClaimPlaces';
import CheckAndRecords from './CheckAndRecords';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 29, 12) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('一次對多張', () => {
  const NEW = '115年 07~08月';
  const list = { period: NEW, prizes: { million: {}, twoThousand: { AB: '12345678' }, eightHundred: { CD: '11111111' } } };
  const panel = () => screen.getByRole('region', { name: '一次對多張' });
  const checkAll = (text: string) => {
    fireEvent.click(screen.getByRole('button', { name: '一次貼上多個號碼' }));
    fireEvent.change(screen.getByLabelText(/貼上多個號碼/), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: '全部對獎' }));
  };
  const renderPage = () => render(<CheckAndRecords winningNumbersList={LIST} selectedIndex={0} />);

  test('列出中獎、要確認與沒中的張數，並全部存入紀錄', () => {
    renderPage();
    checkAll('AB-54348835\n835 565\n00000000\n總計 120 元\n00000000');
    expect(panel()).toHaveTextContent('共 4 張：中獎 2 張、要確認 1 張、沒中 1 張。');
    expect(within(panel()).getByText('AB54348835').parentElement).toHaveTextContent(`頭獎・${NEW}`);
    expect(within(panel()).getByText('835').parentElement).toHaveTextContent('至少六獎');
    expect(within(panel()).getByText('565').parentElement).toHaveTextContent('請輸入 8 碼確認');
    expect(panel()).toHaveTextContent('有 1 個重複的號碼');
    expect(panel()).toHaveTextContent('有 1 行讀不出號碼，沒有對獎：總計 120 元');
    expect(getHistory().map(item => item.number)).toEqual(['54348835', '835', '565', '00000000']);
  });

  test('在輸入框貼上多個號碼就直接對獎；只有一個號碼時照原本的方式', () => {
    renderPage();
    const input = screen.getByLabelText('發票號碼');
    expect(fireEvent.paste(input, { clipboardData: { getData: () => '2026/08/01 AB-12345678' } })).toBe(true);
    expect(screen.queryByRole('region', { name: '一次對多張' })).not.toBeInTheDocument();
    expect(fireEvent.paste(input, { clipboardData: { getData: () => '54348835\n00000000' } })).toBe(false);
    expect(panel()).toHaveTextContent('共 2 張：中獎 1 張、沒中 1 張。');
    fireEvent.click(within(panel()).getByRole('button', { name: '關閉' }));
    expect(screen.queryByRole('region', { name: '一次對多張' })).not.toBeInTheDocument();
  });

  test('貼上超大量的內容時不處理，說明原因', () => {
    renderPage();
    const input = screen.getByLabelText('發票號碼');
    const paste = (text: string) => fireEvent.paste(input, { clipboardData: { getData: () => text } });
    expect(paste('54348835\n'.repeat(6000))).toBe(false);
    expect(screen.getByRole('alert')).toHaveTextContent('貼上的內容太多，沒有對獎');
    expect(screen.queryByRole('region', { name: '一次對多張' })).not.toBeInTheDocument();
    expect(getHistory()).toEqual([]);
    paste('54348835\n00000000');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(panel()).toHaveTextContent('共 2 張');
  });

  test('已領獎的標記不會因為重新對獎而消失', () => {
    renderPage();
    checkAll('54348835\n00000000');
    act(() => { setHistoryClaimed(getHistory()[0].id, true); });
    fireEvent.click(screen.getByRole('button', { name: '全部對獎' }));
    expect(getHistory()).toHaveLength(2);
    expect(getHistory()[0].claimedAt).toBeTruthy();
  });

  test('一次最多 200 張，說明還有幾張沒對', () => {
    renderPage();
    checkAll(Array.from({ length: 203 }, (_, index) => String(10_000_000 + index)).join('\n'));
    expect(panel()).toHaveTextContent('一次最多對 200 張，最後 3 張還沒對');
    expect(getHistory()).toHaveLength(200);
  });

  test('有字軌的可以再對專屬獎；不能確定的不會說沒中獎', async () => {
    cloud.load.mockResolvedValue({ lists: [list], unpublished: [], failed: [] });
    cloud.five.mockResolvedValue(new Map([['CD00000000', 'win'], ['CD00000001', 'failed']]));
    renderPage();
    checkAll('AB12345678\nCD00000000\nCD00000001\nZZ00000000\n00000009');
    expect(panel()).toHaveTextContent('有英文字軌的 4 張還沒對雲端發票專屬獎');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '再對雲端發票專屬獎' })); });
    expect(panel()).toHaveTextContent('雲端發票專屬獎：中 2 張、沒中 0 張。1 張不是這幾期雲端發票的字軌。1 張的清單下載失敗，還不能確定。');
    expect(panel()).toHaveTextContent('共 5 張：中獎 2 張、沒中 3 張。');
    expect(getHistory().filter(item => item.result.isMatch).map(item => item.result.prizeType).sort()).toEqual([PrizeType.CloudFiveHundred, PrizeType.CloudTwoThousand].sort());
    expect(screen.getByRole('button', { name: '再試一次' })).toBeInTheDocument();
  });

  test('某一期清單下載失敗時，不能說字軌不對', async () => {
    cloud.load.mockResolvedValue({ lists: [list], unpublished: [], failed: ['115年 05~06月'] });
    renderPage();
    checkAll('ZZ00000000\n00000009');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '再對雲端發票專屬獎' })); });
    expect(panel()).toHaveTextContent('1 張的清單下載失敗，還不能確定');
    expect(panel()).not.toHaveTextContent('不是這幾期');
  });
});

describe('去哪裡領獎', () => {
  test.each([
    [PrizeType.Sixth, '統一超商、全家', '便利商店'],
    [PrizeType.CloudFiveHundred, '統一超商、全家', '便利商店'],
    [PrizeType.Fourth, '超商不能領', '第一銀行'],
    [PrizeType.CloudTwoThousand, '超商不能領', '第一銀行'],
    [PrizeType.First, '只能到第一銀行、彰化銀行', '第一銀行'],
    [PrizeType.CloudMillion, '只能到第一銀行、彰化銀行', '第一銀行'],
  ])('%s', (type, text, place) => {
    const { container } = render(<ClaimPlaces types={[type]} />);
    expect(container).toHaveTextContent(text);
    expect(screen.getByRole('link', { name: `用地圖找附近的${place} ↗` })).toHaveAttribute('href', `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`);
  });

  test('紀錄中有多種獎項沒領時，分開說明；已領的不列', () => {
    const save = (number: string, prizeType: PrizeType, claimedAt?: number) => saveHistoryItem({
      id: number, number, timestamp: Date.now(), claimedAt, source: 'manual', result: { isMatch: true, prizeType, amount: 200, period: '115年 07~08月' },
    });
    save('00000001', PrizeType.Sixth);
    save('00000002', PrizeType.First);
    save('00000003', PrizeType.Third, Date.now());
    render(<CheckAndRecords winningNumbersList={LIST} selectedIndex={0} />);
    const places = screen.getByText('去哪裡領獎？').closest('details')!;
    expect(places).toHaveTextContent('特別獎、特獎、頭獎、雲端百萬元獎：');
    expect(places).toHaveTextContent('五獎、六獎、雲端八百元與五百元獎：');
    expect(places).not.toHaveTextContent('二獎到四獎');
  });
});

describe('手機條碼視窗', () => {
  const KEY = 'mobile_barcode';
  const type = (value: string) => {
    fireEvent.change(screen.getByRole('textbox'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '儲存並顯示條碼' }));
  };

  test('第一次輸入並存在瀏覽器，下次直接顯示條碼', () => {
    const { unmount } = render(<BarcodeModal isOpen onClose={() => {}} />);
    type('abc1234');
    expect(screen.getByRole('img', { name: '手機條碼 /ABC1234' })).toBeInTheDocument();
    expect(localStorage.getItem(KEY)).toBe('/ABC1234');
    unmount();
    render(<BarcodeModal isOpen onClose={() => {}} />);
    expect(screen.getByRole('img', { name: '手機條碼 /ABC1234' })).toBeInTheDocument();
  });

  test('格式不對時說明，不儲存', () => {
    render(<BarcodeModal isOpen onClose={() => {}} />);
    type('/ABC12');
    expect(screen.getByRole('alert')).toHaveTextContent('格式不對');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  test('修改時取消會保留原本的條碼；可以移除', () => {
    localStorage.setItem(KEY, '/ABC1234');
    render(<BarcodeModal isOpen onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '修改' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '/XXX' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('img', { name: '手機條碼 /ABC1234' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '修改' }));
    fireEvent.click(screen.getByRole('button', { name: '移除條碼' }));
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  test('被改過的內容不會當成條碼顯示；Esc 關閉視窗', () => {
    localStorage.setItem(KEY, '<b>/ABC1234</b>');
    const onClose = vi.fn();
    render(<BarcodeModal isOpen onClose={onClose} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
