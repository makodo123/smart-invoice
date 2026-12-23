// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getHistory } from '../../utils/storage';
import { LIST } from './fixtures';

const gmail = vi.hoisted(() => ({
  list: vi.fn(), details: vi.fn(), revoke: vi.fn(async () => {}),
  AuthError: class extends Error { kind = 'expired'; },
}));
vi.mock('../../services/gmail', () => {
  let onToken: () => void = () => {};
  return {
    GmailAuthError: gmail.AuthError,
    GoogleLoginUnavailableError: class extends Error {},
    GMAIL_SCOPE_MISSING_MESSAGE: '',
    MAX_INVOICES_PER_MESSAGE: 100,
    initTokenClient: (_id: string, callback: () => void) => { onToken = callback; },
    requestAccessToken: () => onToken(),
    revokeAccessToken: gmail.revoke,
    fetchInvoiceEmails: gmail.list,
    fetchMessageDetails: gmail.details,
  };
});

const WINNING = '24121106'; // 5–6 月期頭獎
const message = (id: string, number: string) => ({
  id, snippet: '', internalDate: String(new Date(2026, 5, 10, 12).getTime()), subject: '電子發票', invoiceDate: '2026/06/10',
  invoices: [{ parsedNumber: number, fullNumber: `AB${number}` }], parsedNumber: number, fullNumber: `AB${number}`,
});
const ids = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `m${i}` }));

const scan = async () => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client');
  vi.resetModules();
  const { default: GmailCheckSection } = await import('../../components/GmailCheckSection');
  const view = render(<GmailCheckSection winningNumbersList={LIST} selectedIndex={0} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '連結 Gmail 並自動對獎' })); });
  return { switchPeriod: () => view.rerender(<GmailCheckSection winningNumbersList={LIST} selectedIndex={1} />) };
};

beforeEach(() => {
  localStorage.clear();
  gmail.details.mockReset();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 29, 12, 0));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Gmail 掃描流程', () => {
  test('後來的通知信沒寫發票日期：以寫明日期或較早的信判斷期別，不漏掉中獎', async () => {
    const later = { ...message('m0', WINNING), invoiceDate: undefined, internalDate: String(new Date(2026, 6, 20).getTime()) };
    const other = '28589937'; // 5–6 月期頭獎，兩封信都沒寫日期
    const mails: Record<string, unknown> = {
      m0: later, m1: message('m1', WINNING),
      m2: { ...message('m2', other), invoiceDate: undefined, internalDate: String(new Date(2026, 6, 20).getTime()) },
      m3: { ...message('m3', other), invoiceDate: undefined },
    };
    gmail.list.mockResolvedValue(ids(4));
    gmail.details.mockImplementation(async (id: string) => mails[id]);
    await scan();
    expect(screen.getByText(/讀了 4 封信，找到 2 張發票，其中 2 張中獎/)).toBeInTheDocument();
    expect(getHistory().map(h => [h.number, h.result.period]).sort()).toEqual([[WINNING, '115年 05~06月'], [other, '115年 05~06月']].sort());
  });

  test('請求卡住沒有回應時，仍可停止掃描，已找到的中獎發票有存檔', async () => {
    gmail.list.mockResolvedValue(ids(8));
    gmail.details.mockImplementation((id: string) => (Number(id.slice(1)) < 5 ? Promise.resolve(message(id, WINNING)) : new Promise(() => {})));
    await scan();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '停止掃描' })); });
    expect(screen.getByText(/已停止掃描（5\/8）/)).toBeInTheDocument();
    // 進行中的下載與 PDF 解析也一併中止
    expect(gmail.details.mock.lastCall![1].aborted).toBe(true);
    expect(getHistory()).toHaveLength(1);
  });

  test('中獎結果顯示寄件人信箱，並提醒信件可能是偽造的', async () => {
    gmail.list.mockResolvedValue(ids(1));
    gmail.details.mockImplementation(async (id: string) => ({ ...message(id, WINNING), from: 'someone@example.com' }));
    await scan();
    expect(screen.getByText('寄件人：someone@example.com')).toBeInTheDocument();
    expect(screen.getByText(/信件可能是偽造的/)).toBeInTheDocument();
  });

  test('一封信塞滿假中獎號碼：其他信的中獎發票仍存入，並提醒可能是偽造的；明細只列出前 300 筆', async () => {
    const flood = { ...message('m0', '10000106'), invoices: Array.from({ length: 400 }, (_, i) => ({ parsedNumber: `${10000 + i}106`, fullNumber: `CD${10000 + i}106` })), tooManyInvoices: true };
    gmail.list.mockResolvedValue(ids(2));
    gmail.details.mockImplementation(async (id: string) => (id === 'm0' ? flood : message(id, WINNING)));
    await scan();
    expect(getHistory()).toHaveLength(50);
    expect(getHistory().map(h => h.number)).toContain(WINNING);
    expect(screen.getByRole('alert')).toHaveTextContent('有 351 張中獎發票沒有存入歷史紀錄');
    expect(screen.getByText(/有 1 封信的發票太多，每封只讀前 100 張/)).toBeInTheDocument();
    expect(screen.getByText('共 401 筆，只列出前 300 筆。')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(301);
  });

  test('搜尋信件時卡住也能停止', async () => {
    gmail.list.mockReturnValue(new Promise(() => {}));
    await scan();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '停止掃描' })); });
    expect(screen.getByText('已停止掃描。')).toBeInTheDocument();
  });

  test('同一張發票出現在多封信：只算一張', async () => {
    gmail.list.mockResolvedValue(ids(3));
    gmail.details.mockImplementation(async (id: string) => message(id, WINNING));
    await scan();
    expect(screen.getByText(/讀了 3 封信，找到 1 張發票，其中 1 張中獎/)).toBeInTheDocument();
  });

  test('掃描到一半授權過期：已找到的中獎發票仍存進歷史紀錄', async () => {
    gmail.list.mockResolvedValue(ids(8));
    gmail.details.mockImplementation(async (id: string) => {
      if (Number(id.slice(1)) >= 5) throw new gmail.AuthError();
      return message(id, id === 'm0' ? WINNING : `1111100${id.slice(1)}`);
    });
    await scan();
    expect(screen.getByRole('alert')).toHaveTextContent('Gmail 授權已過期');
    expect(getHistory().map(item => item.number)).toEqual([WINNING]);
  });

  test('停止掃描：不再讀取後面的信，保留已找到的中獎發票', async () => {
    const waiting: (() => void)[] = [];
    gmail.list.mockResolvedValue(ids(20));
    gmail.details.mockImplementation((id: string) => new Promise(resolve => {
      waiting.push(() => resolve(message(id, id === 'm0' ? WINNING : String(11111100 + Number(id.slice(1))))));
    }));
    await scan();
    await act(async () => waiting.forEach(done => done()));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '停止掃描' })); });
    await act(async () => waiting.forEach(done => done()));
    expect(gmail.details.mock.calls.length).toBeLessThanOrEqual(10);
    expect(screen.getByText(/已停止掃描（5\/20）/)).toBeInTheDocument();
    expect(getHistory().map(item => item.number)).toEqual([WINNING]);
  });

  test('中斷連線：顯示已中斷，明細標題不隨切換期別改變', async () => {
    gmail.list.mockResolvedValue(ids(1));
    gmail.details.mockImplementation(async (id: string) => message(id, WINNING));
    const { switchPeriod } = await scan();
    const title = screen.getByText(/本次掃描明細/).textContent;
    switchPeriod();
    expect(screen.getByText(/本次掃描明細/)).toHaveTextContent(title!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '中斷連線' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('已中斷 Gmail 授權');
  });

  test('連不上網路：用中文說明', async () => {
    gmail.list.mockRejectedValue(new TypeError('Failed to fetch'));
    await scan();
    expect(screen.getByText('無法連線到 Gmail，請確認網路後再掃描一次。')).toBeInTheDocument();
  });
});
