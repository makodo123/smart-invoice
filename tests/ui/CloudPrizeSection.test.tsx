// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getHistory } from '../../utils/storage';
import { LIST } from './fixtures';

const cloud = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('../../services/cloudPrizes', () => ({ loadCloudPrizeLists: cloud.load }));

import CloudPrizeSection from '../../components/CloudPrizeSection';

const list = (period: string, prefix: string) => ({ period, prizes: { million: {}, twoThousand: { [prefix]: '12345678' }, eightHundred: {} } });
const NEW = '115年 07~08月';
const OLD = '115年 05~06月';

const check = async (value: string) => {
  fireEvent.change(screen.getByLabelText(/雲端發票號碼/), { target: { value } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '對獎' })); });
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 29, 12) });
  cloud.load.mockReset().mockResolvedValue({ lists: [list(NEW, 'AB'), list(OLD, 'CD')], unpublished: [], failed: [] });
  render(<CloudPrizeSection winningNumbersList={LIST} />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('雲端發票專屬獎', () => {
  test('中獎：顯示獎項、期別、實拿金額與領獎方式，並存入歷史紀錄', async () => {
    await check('ab-12345678');
    expect(screen.getByText('🎉 中雲端兩千元獎！')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('115年 07~08月，獎金 2,000 元，預估實拿 1,992 元');
    expect(getHistory()).toMatchObject([{ number: '12345678', source: 'manual', result: { prizeType: '雲端兩千元獎 (2000)', period: NEW, matchedNumber: 'AB12345678' } }]);
    expect(cloud.load).toHaveBeenCalledWith([NEW, OLD]);
  });

  test('沒中：說明比對的是哪一期', async () => {
    await check('CD00000000');
    expect(screen.getByRole('status')).toHaveTextContent('CD00000000 沒有中 115年 05~06月 的百萬元、兩千元、八百元獎。');
    expect(getHistory()).toEqual([]);
  });

  test('格式不對時不下載清單', async () => {
    await check('12345678');
    expect(screen.getByRole('status')).toHaveTextContent('請輸入 2 個英文字和 8 個數字');
    expect(cloud.load).not.toHaveBeenCalled();
  });

  test('字軌不在清單中：提醒可能打錯，不說沒中獎', async () => {
    await check('ZZ12345678');
    expect(screen.getByRole('status')).toHaveTextContent('「ZZ」不是 115年 07~08月、115年 05~06月 雲端發票的字軌，請確認有沒有打錯。');
  });

  test('有一期下載失敗：查得到字軌的照常回答，查不到的說明還不能確定', async () => {
    cloud.load.mockResolvedValue({ lists: [list(NEW, 'AB')], unpublished: [], failed: [OLD] });
    await check('AB00000000');
    expect(screen.getByRole('status')).toHaveTextContent('沒有中 115年 07~08月');
    await check('CD12345678');
    expect(screen.getByRole('status')).toHaveTextContent('下載 115年 05~06月 的中獎清單失敗，還不能確定有沒有中獎');
  });

  test('清單還沒公布：請過幾天再試', async () => {
    cloud.load.mockResolvedValue({ lists: [list(OLD, 'CD')], unpublished: [NEW], failed: [] });
    await check('AB12345678');
    expect(screen.getByRole('status')).toHaveTextContent('115年 07~08月 的清單還沒公布，請過幾天再試。');
  });
});
