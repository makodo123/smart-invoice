// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PrizeType } from '../../types';
import { getHistory } from '../../utils/storage';
import { LIST } from './fixtures';

const cloud = vi.hoisted(() => ({ load: vi.fn(), five: vi.fn() }));
vi.mock('../../services/cloudPrizes', () => ({ loadCloudPrizeLists: cloud.load }));
vi.mock('../../services/cloudFiveHundred', () => ({ checkFiveHundred: cloud.five }));
const qr = vi.hoisted(() => ({ decode: vi.fn() }));
vi.mock('../../utils/qrScanner', async original => ({ ...(await original<object>()), decodeQRFromImage: qr.decode }));

import CheckAndRecords from './CheckAndRecords';

const PERIOD = '115年 07~08月';
const list = { period: PERIOD, prizes: { million: {}, twoThousand: { AB: '12345678' }, eightHundred: { CD: '11111111' } } };
const input = () => screen.getByLabelText('發票號碼') as HTMLInputElement;
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
/** 貼上，或電腦鍵盤一個一個打 */
const enter = async (value: string) => { fireEvent.change(input(), { target: { value } }); await settle(); };
const type = async (text: string) => { for (const char of text) await enter(input().value + char); };
const wins = () => getHistory().filter(item => item.result.isMatch).map(item => `${item.number} ${item.result.prizeType}`);

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: new Date(2026, 9, 29, 12) });
  cloud.load.mockReset().mockResolvedValue({ lists: [list], unpublished: [], failed: [] });
  cloud.five.mockReset().mockImplementation(async (items: { fullNumber: string }[]) => new Map(items.map(item => [item.fullNumber, 'lose'])));
  render(<CheckAndRecords winningNumbersList={LIST} selectedIndex={0} />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('輸入框的號碼有英文字軌時，一起比對雲端發票專屬獎', () => {
  test.each([true, false])('貼上中專屬獎的號碼：不會只說沒中獎（連續對獎 %s）', async (quick) => {
    if (!quick) fireEvent.click(screen.getByRole('checkbox', { name: /連續對獎/ }));
    await enter('ab-12345678');
    expect(screen.getByText('🎉 中雲端兩千元獎！')).toBeInTheDocument();
    expect(screen.queryByText('😔 沒中獎')).not.toBeInTheDocument();
    expect(screen.queryByText(/請先留著/)).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(1500); }); // 一般模式停頓後自動存檔，不能蓋掉中獎
    expect(wins()).toEqual([`12345678 ${PrizeType.CloudTwoThousand}`]);
    expect(getHistory()).toHaveLength(1);
  });

  test('一個一個打字軌：等打滿 8 碼才對獎，不會每 3 碼拆開', async () => {
    await type('ab1234567');
    expect(screen.getByText(/請接著輸入 8 碼/)).toHaveTextContent('字軌 AB');
    expect(getHistory()).toEqual([]);
    await type('8');
    expect(wins()).toEqual([`12345678 ${PrizeType.CloudTwoThousand}`]);
    expect(screen.queryByText(/請接著輸入 8 碼/)).not.toBeInTheDocument();
    // 下一張照常只打末 3 碼；途中保留上一張的結果
    await type('00');
    expect(screen.getByText('🎉 中雲端兩千元獎！')).toBeInTheDocument();
    await type('0');
    expect(screen.queryByText('🎉 中雲端兩千元獎！')).not.toBeInTheDocument();
    expect(getHistory()[0].number).toBe('000');
  });

  test('打錯字軌可以取消', async () => {
    await type('ab');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await type('123');
    expect(getHistory()[0].number).toBe('123');
  });

  test('沒中、字軌不對、清單下載失敗分別說明；失敗可以再試', async () => {
    await enter('CD00000000');
    expect(screen.getByText(/雲端發票專屬獎也沒有中/)).toBeInTheDocument();
    await enter('ZZ00000000');
    expect(screen.getByText(/字軌不在這幾期/)).toBeInTheDocument();
    cloud.load.mockResolvedValue({ lists: [], unpublished: [], failed: [PERIOD] });
    await enter('AB12345678');
    expect(screen.getByText(/下載失敗，還不能確定/)).toBeInTheDocument();
    cloud.load.mockResolvedValue({ lists: [list], unpublished: [], failed: [] });
    fireEvent.click(screen.getByRole('button', { name: '再試一次' }));
    await settle();
    expect(wins()).toEqual([`12345678 ${PrizeType.CloudTwoThousand}`]);
  });

  test('一般獎項和專屬獎都中：紀錄只留獎金較高的', async () => {
    cloud.load.mockResolvedValue({ lists: [{ ...list, prizes: { ...list.prizes, twoThousand: { AB: '11111835' } } }], unpublished: [], failed: [] });
    await enter('AB11111835'); // 六獎 200 元、專屬獎 2,000 元
    expect(wins()).toEqual([`11111835 ${PrizeType.CloudTwoThousand}`]);
  });

  test('只有數字時不下載專屬獎清單', async () => {
    await enter('12345678');
    expect(cloud.load).not.toHaveBeenCalled();
  });
});

describe('AI 圖片辨識的設定', () => {
  const link = () => screen.queryByRole('button', { name: /AI 圖片辨識/ });
  const upload = async () => {
    const file = document.querySelector('input[type=file]') as HTMLInputElement;
    await act(async () => { fireEvent.change(file, { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } }); await vi.advanceTimersByTimeAsync(0); });
  };

  test('平常不顯示；照片讀不到 QR Code 時才出現', async () => {
    expect(link()).not.toBeInTheDocument();
    qr.decode.mockResolvedValue(null);
    await upload();
    expect(screen.getByRole('alert')).toHaveTextContent('可以在下方啟用 AI 圖片辨識');
    fireEvent.click(link()!);
    fireEvent.change(screen.getByLabelText('Gemini API 金鑰'), { target: { value: '我的金鑰' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    expect(screen.getByRole('alert')).toHaveTextContent('金鑰格式不對');
    expect(localStorage.getItem('gemini_api_key')).toBeNull();
    fireEvent.change(screen.getByLabelText('Gemini API 金鑰'), { target: { value: ' my-key ' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    expect(link()).toHaveTextContent('已啟用');
  });

  test('已經填過金鑰的人一直看得到，可以修改或移除', () => {
    cleanup();
    localStorage.setItem('gemini_api_key', 'my-key');
    render(<CheckAndRecords winningNumbersList={LIST} selectedIndex={0} />);
    expect(link()).toHaveTextContent('已啟用（修改金鑰）');
  });
});
