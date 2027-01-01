// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import CheckAndRecords from './CheckAndRecords';
import { checkAgainstPeriods, checkInvoice } from '../../utils/checkLogic';
import * as qrScanner from '../../utils/qrScanner';
import { LIST, MAY_JUN } from './fixtures';

/** 輸入號碼（與使用者在輸入框打字相同，會觸發 onChange） */
const typeNumber = (value: string) => {
  fireEvent.change(screen.getByLabelText('發票號碼'), { target: { value } });
};

/** 等手動輸入停頓 1 秒後自動存入歷史紀錄 */
const waitForAutoSave = () => act(() => {
  vi.advanceTimersByTime(1100);
});

const renderSection = (selectedIndex = 0) => render(<CheckAndRecords winningNumbersList={LIST} selectedIndex={selectedIndex} />);

/** 關閉「連續對獎」，改成一般模式（號碼留在輸入框、照常累加） */
const useNormalMode = () => {
  fireEvent.click(screen.getByRole('checkbox', { name: /連續對獎/ }));
};

beforeEach(() => {
  localStorage.clear();
  // 固定今天的日期，領獎期限的判斷才不會隨時間改變
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date(2026, 9, 29, 12, 0));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('快速對獎畫面', () => {
  test('說明目前比對的兩期；輸入框提示末 3 碼，一般模式提示末 3 碼或完整 8 碼', () => {
    renderSection();
    expect(screen.getByText(/輸入號碼會同時比對 115年 07~08月 和 115年 05~06月/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('輸入末 3 碼')).toBeInTheDocument();
    useNormalMode();
    expect(screen.getByPlaceholderText('輸入末 3 碼或完整 8 碼')).toBeInTheDocument();
  });

  test('只接受數字，最多 8 碼', () => {
    renderSection();
    useNormalMode();
    typeNumber('AB-1234567890');
    expect(screen.getByLabelText('發票號碼')).toHaveValue('12345678');
  });

  test('末 3 碼與特別獎相同：顯示疑似中獎，說明要 8 碼全部相同', () => {
    renderSection();
    typeNumber('565');
    expect(screen.getByText('⚠️ 疑似中獎')).toBeInTheDocument();
    expect(screen.getByText('對照：特別獎 (1000萬)')).toBeInTheDocument();
    expect(screen.getByText(/特別獎要 8 碼全部相同才中獎，目前只有末 3 碼相同/)).toBeInTheDocument();
    expect(screen.getByText('對照獎號：89996565')).toBeInTheDocument();
    // 疑似中獎不顯示領獎方式
    expect(screen.queryByText('領獎方式')).not.toBeInTheDocument();
  });

  test('末 3 碼與頭獎相同：顯示至少六獎，提示輸入完整號碼', () => {
    renderSection();
    useNormalMode();
    typeNumber('835');
    expect(screen.getByText('🎉 至少中六獎！')).toBeInTheDocument();
    expect(screen.getByText('輸入完整 8 碼，可確認是否中更高獎項')).toBeInTheDocument();
  });

  test('完整中頭獎：顯示預估實拿金額與領獎期間', () => {
    renderSection();
    typeNumber('54348835');
    expect(screen.getByText('🎉 恭喜中獎！')).toBeInTheDocument();
    expect(screen.getByText('頭獎 (20萬)')).toBeInTheDocument();
    expect(screen.getByText('159,200')).toBeInTheDocument();
    expect(screen.getByText(/領獎期間：115\/10\/6 ～ 116\/1\/5/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /領獎規定請看財政部說明/ })).toHaveAttribute('href', 'https://invoice.etax.nat.gov.tw/');
    // 另一期的結果也列出來
    expect(screen.getByText('115年 05~06月')).toBeInTheDocument();
  });

  test('一般模式兩期都沒中：說明兩期皆未中獎', () => {
    renderSection();
    useNormalMode();
    typeNumber('000');
    expect(screen.getByText('😔 沒中獎')).toBeInTheDocument();
    expect(screen.getByText('115年 07~08月、115年 05~06月 皆未中獎')).toBeInTheDocument();
  });

  test('只剩過期的舊獎號（太久沒連線）：中獎時改成灰色的「已過領獎期限」，說明截止日，不顯示領獎方式', () => {
    vi.setSystemTime(new Date(2027, 0, 10, 12, 0));
    renderSection();
    typeNumber('54348835');
    expect(screen.getByText('⌛ 已過領獎期限')).toBeInTheDocument();
    expect(screen.queryByText('🎉 恭喜中獎！')).not.toBeInTheDocument();
    expect(screen.getByText('對照：頭獎 (20萬)')).toBeInTheDocument();
    expect(screen.getByText(/這期的領獎期限到 116\/1\/5 為止，已經不能領獎/)).toBeInTheDocument();
    expect(screen.queryByText('領獎方式')).not.toBeInTheDocument();
  });

  test('按 Enter 時位數不夠：說明還要輸入幾碼', () => {
    renderSection();
    typeNumber('12');
    fireEvent.submit(screen.getByLabelText('發票號碼').closest('form')!);
    expect(screen.getByRole('alert')).toHaveTextContent('請至少輸入發票號碼的末 3 碼');
    typeNumber('835');
    typeNumber('12345');
    fireEvent.submit(screen.getByLabelText('發票號碼').closest('form')!);
    expect(screen.getByRole('alert')).toHaveTextContent('請輸入完整 8 碼，目前是 5 碼');
  });

  test('清除按鈕清空輸入與結果', () => {
    renderSection();
    useNormalMode();
    typeNumber('835');
    fireEvent.click(screen.getByRole('button', { name: '清除輸入' }));
    expect(screen.getByLabelText('發票號碼')).toHaveValue('');
    expect(screen.queryByText('🎉 至少中六獎！')).not.toBeInTheDocument();
  });

  test('上傳照片按鈕有文字標示', () => {
    renderSection();
    expect(screen.getByRole('button', { name: /上傳照片/ })).toBeInTheDocument();
  });
});

describe('歷史紀錄', () => {
  const historyRows = () => screen.getAllByRole('button', { name: /這筆紀錄$/ }).map((button) => button.closest('[data-record]') as HTMLElement);

  const addEntries = (...numbers: string[]) => {
    for (const number of numbers) {
      typeNumber(number);
      waitForAutoSave();
      // 間隔超過 10 秒，才會存成不同筆（10 秒內的補字或退格會合併）
      act(() => {
        vi.advanceTimersByTime(11_000);
      });
    }
  };

  test('輸入停頓後自動存入，顯示日期、期別與結果', () => {
    renderSection();
    addEntries('54348835');
    const [row] = historyRows();
    expect(within(row).getByText('54348835')).toBeInTheDocument();
    expect(row).toHaveTextContent('115年 07~08月・10/29 12:00 對獎');
    expect(within(row).getByText('頭獎')).toBeInTheDocument();
  });

  test('只看中獎：隱藏未中獎的紀錄', () => {
    renderSection();
    addEntries('000', '54348835');
    expect(historyRows()).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('只看中獎'));
    expect(historyRows()).toHaveLength(1);
    expect(within(historyRows()[0]).getByText('54348835')).toBeInTheDocument();
  });

  test('刪除單筆紀錄', () => {
    renderSection();
    addEntries('000', '54348835');
    fireEvent.click(screen.getByRole('button', { name: '刪除 000 這筆紀錄' }));
    expect(historyRows()).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '刪除 000 這筆紀錄' })).not.toBeInTheDocument();
  });

  test('尚未開獎期別的發票：標籤只寫開獎日，期別寫在下一行，不會擠壓號碼', () => {
    const [result] = checkAgainstPeriods('12345678', LIST, 0, '2026/11/20');
    localStorage.setItem('invoice_history', JSON.stringify([
      { id: 'u1', number: '12345678', timestamp: Date.now(), result, source: 'scan', invoiceDate: '2026/11/20' },
    ]));
    renderSection();
    const [row] = historyRows();
    expect(within(row).getByText('待 1/25 開獎')).toBeInTheDocument();
    expect(row).toHaveTextContent('115年 11~12月（尚無獎號）・10/29');
    expect(within(row).queryByText(/屬於/)).not.toBeInTheDocument();
  });

  test('刪除按鈕有足夠大的點擊範圍', () => {
    renderSection();
    addEntries('000');
    expect(screen.getByRole('button', { name: '刪除 000 這筆紀錄' })).toHaveClass('w-9', 'h-9');
  });

  test('清除全部要按兩次確認，取消則保留', () => {
    renderSection();
    addEntries('000');
    // 放在所有紀錄與備份的下面，不容易誤按
    const position = screen.getByText(/備份與還原紀錄/).compareDocumentPosition(screen.getByRole('button', { name: '清除全部' }));
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '清除全部' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(historyRows()).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: '清除全部' }));
    fireEvent.click(screen.getByRole('button', { name: '確定清除所有紀錄與掃描的發票？' }));
    expect(screen.queryByRole('button', { name: /這筆紀錄$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '清除全部' })).not.toBeInTheDocument();
    expect(screen.getByText(/還沒有紀錄/)).toBeInTheDocument();
  });
});

describe('連續對獎（預設開啟）', () => {
  const quickCheckbox = () => screen.getByRole('checkbox', { name: /連續對獎/ });
  const input = () => screen.getByLabelText('發票號碼');
  /** 輸入框下方的精簡結果 */
  const caption = () => screen.getByText((_, element) => element?.tagName === 'P' && /^(末 3 碼|號碼) \d+：/.test(element.textContent ?? ''));
  const historyButton = (number: string) => screen.queryByRole('button', { name: `刪除 ${number} 這筆紀錄` });
  const pendingPrompt = () => screen.queryByText(/對中了！請輸入這張發票的/);

  test('預設開啟，提示輸入末 3 碼', () => {
    renderSection();
    expect(quickCheckbox()).toBeChecked();
    expect(input()).toHaveAttribute('placeholder', '輸入末 3 碼');
  });

  test('末 3 碼沒中：馬上記錄並清空，直接打下一張', () => {
    renderSection();
    typeNumber('123');
    expect(caption()).toHaveTextContent('末 3 碼 123：未中獎・已記錄');
    expect(screen.queryByText('😔 沒中獎')).not.toBeInTheDocument(); // 只顯示一行，不重複用大卡片
    expect(input()).toHaveValue('');
    expect(historyButton('123')).toBeInTheDocument();
    expect(pendingPrompt()).not.toBeInTheDocument();

    // 打下一張的途中保留上一張的結果
    typeNumber('9');
    expect(input()).toHaveValue('9');
    expect(caption()).toHaveTextContent('末 3 碼 123：未中獎');
  });

  test('照片掃描到沒中的發票：仍顯示完整的結果與發票明細', async () => {
    // 字軌 8 碼 + 民國日期 1150801 + 隨機碼 1234 + 未稅與總計（16 進位）+ 買方、賣方統編 + 加密驗證資訊
    vi.spyOn(qrScanner, 'decodeQRFromImage').mockResolvedValue(`AB123456781150801123400000064000000640000000012345678${'A'.repeat(24)}:**********:1:1:1:`);
    renderSection();
    const file = document.querySelector('input[type=file]') as HTMLInputElement;
    await act(async () => { fireEvent.change(file, { target: { files: [new File(['x'], 'invoice.png', { type: 'image/png' })] } }); });
    expect(screen.getByText('😔 沒中獎')).toBeInTheDocument();
    expect(screen.getByText('2026/08/01')).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  test('末 3 碼對中：請輸入完整 8 碼，確認後以完整號碼取代末 3 碼的紀錄', () => {
    renderSection();
    typeNumber('835');
    expect(screen.getByText('🎉 至少中六獎！')).toBeInTheDocument();
    expect(pendingPrompt()).toBeInTheDocument();
    expect(input()).toHaveValue('');
    expect(input()).toHaveAttribute('placeholder', '輸入完整 8 碼');
    // 卡片不再重複「輸入完整 8 碼」那句
    expect(screen.queryByText('輸入完整 8 碼，可確認是否中更高獎項')).not.toBeInTheDocument();
    expect(historyButton('835')).toBeInTheDocument();

    // 打到一半不會被當成下一張的末 3 碼
    typeNumber('543');
    expect(input()).toHaveValue('543');
    expect(pendingPrompt()).toBeInTheDocument();

    typeNumber('54348835');
    expect(screen.getByText('🎉 恭喜中獎！')).toBeInTheDocument();
    expect(screen.getByText('頭獎 (20萬)')).toBeInTheDocument();
    expect(caption()).toHaveTextContent('號碼 54348835：頭獎・已記錄');
    expect(pendingPrompt()).not.toBeInTheDocument();
    expect(input()).toHaveValue('');
    expect(historyButton('54348835')).toBeInTheDocument();
    expect(historyButton('835')).not.toBeInTheDocument();

    // 回到輸入末 3 碼
    expect(input()).toHaveAttribute('placeholder', '輸入末 3 碼');
    typeNumber('123');
    expect(caption()).toHaveTextContent('未中獎・已記錄');
  });

  test('末 3 碼與特別獎相同也要輸入完整號碼確認', () => {
    renderSection();
    typeNumber('565');
    expect(screen.getByText('⚠️ 疑似中獎')).toBeInTheDocument();
    expect(pendingPrompt()).toBeInTheDocument();
    typeNumber('12345565');
    expect(caption()).toHaveTextContent('號碼 12345565：未中獎・已記錄');
    expect(historyButton('12345565')).toBeInTheDocument();
    expect(historyButton('565')).not.toBeInTheDocument();
  });

  test('完整號碼的末 3 碼和剛才不同：提醒可能打錯，兩筆紀錄都保留', () => {
    renderSection();
    typeNumber('835');
    typeNumber('12345678');
    expect(screen.getByRole('alert')).toHaveTextContent('完整號碼 12345678 的末 3 碼是 678，和剛才對中的 835 不同');
    expect(historyButton('12345678')).toBeInTheDocument();
    expect(historyButton('835')).toBeInTheDocument();
  });

  test('末 3 碼只和已過領獎期限的期別相同：視為未中獎，直接打下一張', () => {
    vi.setSystemTime(new Date(2026, 10, 10, 12, 0));
    renderSection();
    typeNumber('106');
    expect(pendingPrompt()).not.toBeInTheDocument();
    expect(caption()).toHaveTextContent('末 3 碼 106：未中獎・已記錄');
    expect(screen.queryByText(/已過/)).not.toBeInTheDocument();
  });

  test('只剩過期的舊獎號時：末 3 碼相同也不要求輸入完整號碼', () => {
    vi.setSystemTime(new Date(2027, 0, 10, 12, 0));
    renderSection();
    typeNumber('835');
    expect(pendingPrompt()).not.toBeInTheDocument();
    expect(caption()).toHaveTextContent('末 3 碼 835：只和已過領獎期限的 115年 07~08月 相同・已記錄');
    expect(screen.getByText('⌛ 已過領獎期限')).toBeInTheDocument();
    expect(input()).toHaveAttribute('placeholder', '輸入末 3 碼');
    expect(screen.getByText('至少六獎（已過期）')).toBeInTheDocument();
  });

  test('先略過：保留末 3 碼的紀錄，繼續下一張', () => {
    renderSection();
    typeNumber('835');
    fireEvent.click(screen.getByRole('button', { name: '先略過' }));
    expect(pendingPrompt()).not.toBeInTheDocument();
    expect(historyButton('835')).toBeInTheDocument();
    expect(screen.getByText('至少六獎')).toBeInTheDocument();
    typeNumber('123');
    expect(caption()).toHaveTextContent('末 3 碼 123：未中獎');
    expect(historyButton('123')).toBeInTheDocument();
  });

  test('貼上完整號碼：直接對完整號碼並記錄', () => {
    renderSection();
    typeNumber('54348835');
    expect(screen.getByText('頭獎 (20萬)')).toBeInTheDocument();
    expect(historyButton('54348835')).toBeInTheDocument();
    expect(pendingPrompt()).not.toBeInTheDocument();
  });

  test('關閉後是一般模式：號碼留在輸入框照常累加', () => {
    renderSection();
    useNormalMode();
    expect(quickCheckbox()).not.toBeChecked();
    typeNumber('835');
    typeNumber('8351');
    expect(input()).toHaveValue('8351');
    expect(pendingPrompt()).not.toBeInTheDocument();
  });

  test('關閉的設定會記住', () => {
    renderSection();
    useNormalMode();
    cleanup();
    renderSection();
    expect(quickCheckbox()).not.toBeChecked();
  });
});

describe('尚未開獎的下一期', () => {
  test('顯示下一期的開獎日，提醒該期發票要等開獎；一般模式沒中獎時再提醒一次', () => {
    renderSection();
    expect(screen.getByText(/下一期 115年 09~10月 將於 11\/25 開獎，9–10 月的發票到時再對/)).toBeInTheDocument();
    useNormalMode();
    typeNumber('12345678');
    expect(screen.getByText('😔 沒中獎')).toBeInTheDocument();
    expect(screen.getByText(/9–10 月的發票請等 11\/25 開獎後再對/)).toBeInTheDocument();
  });

  test('開獎當天：說明號碼通常下午公布，不叫人馬上按更新，並繼續提醒該期發票要等開獎', () => {
    vi.setSystemTime(new Date(2026, 10, 25, 10, 0));
    renderSection();
    expect(screen.getByText(/今天（11\/25）是 115年 09~10月 開獎日，號碼通常下午公布/)).toBeInTheDocument();
    expect(screen.getByText(/9–10 月的發票到時再對/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '更新號碼' })).not.toBeInTheDocument();
  });

  test('開獎日已過但還沒更新獎號：直接提供更新按鈕', () => {
    vi.setSystemTime(new Date(2026, 10, 26, 9, 0));
    const refresh = vi.fn();
    render(<CheckAndRecords winningNumbersList={LIST} selectedIndex={0} onRefresh={refresh} />);
    expect(screen.getByText(/115年 09~10月 已於 11\/25 開獎，但還沒有這期的獎號/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '更新號碼' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('鍵盤刪除紀錄', () => {
  test('焦點移到下一筆，刪完後回到標題', () => {
    renderSection();
    ['123', '456'].forEach(typeNumber);
    const buttons = () => screen.getAllByRole('button', { name: /這筆紀錄$/ });
    buttons()[0].focus();
    fireEvent.click(buttons()[0]);
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]).toHaveFocus();
    fireEvent.click(buttons()[0]);
    expect(screen.getByRole('heading', { name: '歷史紀錄' })).toHaveFocus();
  });
});

describe('等待輸入完整號碼時切換期別', () => {
  test('仍比對原本對中的那一期，不會變成未中獎', () => {
    const { rerender } = render(<CheckAndRecords winningNumbersList={LIST} selectedIndex={0} />);
    typeNumber('835'); // 7–8 月期頭獎末 3 碼
    rerender(<CheckAndRecords winningNumbersList={LIST} selectedIndex={1} />);
    typeNumber('54348835');
    const saved = JSON.parse(localStorage.getItem('invoice_history')!);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ number: '54348835', result: { isMatch: true, period: '115年 07~08月' } });
  });
});

describe('已過領獎期限', () => {
  test('比對說明不列出已截止的期別；只剩一期時不提切換期別', () => {
    vi.setSystemTime(new Date(2026, 10, 7, 12, 0));
    renderSection();
    expect(screen.getByText(/輸入號碼會比對 115年 07~08月。掃描發票會自動選對期別/)).toBeInTheDocument();
    expect(screen.queryByText(/05~06月/)).not.toBeInTheDocument();
  });

  test('歷史紀錄中已過期的中獎標示「已過期」', () => {
    vi.setSystemTime(new Date(2026, 10, 7, 12, 0));
    const win = checkInvoice('24121106', MAY_JUN);
    localStorage.setItem('invoice_history', JSON.stringify([
      { id: 'old', number: '24121106', timestamp: new Date(2026, 6, 1).getTime(), result: win, source: 'gmail' },
    ]));
    renderSection();
    expect(screen.getByText('頭獎（已過期）')).toBeInTheDocument();
  });
});

describe('獎號載入中', () => {
  test('還沒有獎號時說明正在載入，輸入框與按鈕都停用', () => {
    render(<CheckAndRecords winningNumbersList={[]} selectedIndex={0} />);
    expect(screen.getByText(/正在載入中獎號碼/)).toHaveAttribute('role', 'status');
    expect(screen.getByLabelText('發票號碼')).toBeDisabled();
    expect(screen.getByRole('button', { name: /掃描 QR Code/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /上傳照片/ })).toBeDisabled();
  });

  test('載入完成後不再顯示', () => {
    renderSection();
    expect(screen.queryByText(/正在載入中獎號碼/)).not.toBeInTheDocument();
  });
});

describe('還沒開始領獎', () => {
  test('開獎後、領獎日之前中獎：提醒幾號起才能領', () => {
    // 7–8 月期 9/25 開獎、10/6 起領獎
    vi.setSystemTime(new Date(2026, 8, 30, 12, 0));
    renderSection();
    typeNumber('54348835');
    expect(screen.getByText('🎉 恭喜中獎！')).toBeInTheDocument();
    expect(screen.getByText('⏳ 115/10/6 起才能領獎，現在還不能去領。')).toBeInTheDocument();
  });

  test('已到領獎期間就不顯示', () => {
    renderSection();
    typeNumber('54348835');
    expect(screen.queryByText(/起才能領獎/)).not.toBeInTheDocument();
  });
});

describe('新一期開獎後的重新對獎提醒', () => {
  test('只對中末幾碼時，提醒找出發票輸入完整號碼', () => {
    // 9/10 輸入 835 時 7–8 月期還沒開獎，只比對了 5–6 月期
    localStorage.setItem('invoice_history', JSON.stringify([{
      id: 'before-draw', number: '835', timestamp: new Date(2026, 8, 10, 12, 0).getTime(), source: 'manual',
      checkedPeriods: ['115年 05~06月'], result: checkInvoice('835', MAY_JUN),
    }]));
    renderSection();
    expect(screen.getByRole('alert')).toHaveTextContent('其中 1 張中獎或疑似中獎：835（至少六獎）。835 還不確定是哪個獎，請找出發票，到「紀錄」按「輸入 8 碼」。');
  });
});

describe('標記已領獎與領獎提醒', () => {
  const win = (over: object = {}) => ({
    id: 'w1', number: '54348835', timestamp: 1, source: 'manual',
    result: { isMatch: true, prizeType: '頭獎 (20萬)', amount: 200000, period: '115年 07~08月' }, ...over,
  });
  const seed = (...items: object[]) => localStorage.setItem('invoice_history', JSON.stringify(items));

  test('顯示張數與最近的期限；標記後提醒消失、可以取消', () => {
    seed(win(), win({ id: 'w2', number: '24121106', result: { ...win().result, period: '115年 05~06月' } }));
    renderSection();
    // 今天 10/29，5–6 月期領到 11/5
    expect(screen.getByText('還有 2 張中獎發票沒領，最近的期限是 115/11/5（剩 7 天）。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '標記 24121106 已領獎' }));
    expect(screen.getByText('還有 1 張中獎發票沒領，最近的期限是 116/1/5（剩 68 天）。')).toBeInTheDocument();
    expect(screen.getByText('頭獎・已領')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '標記 54348835 已領獎' }));
    expect(screen.queryByText(/中獎發票沒領/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '取消 54348835 的已領獎標記' }));
    expect(screen.getByText(/還有 1 張中獎發票沒領/)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('invoice_history')!).map((h: { claimedAt?: number }) => Boolean(h.claimedAt))).toEqual([false, true]);
  });

  test('未中獎與「請輸入 8 碼確認」不能標記，也不列入提醒', () => {
    renderSection();
    ['000', '565'].forEach(typeNumber);
    expect(screen.getAllByText('請輸入 8 碼確認').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /已領獎$/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/中獎發票沒領/)).not.toBeInTheDocument();
  });

  test('開獎後、還沒開始領獎：說明幾號起可以領', () => {
    vi.setSystemTime(new Date(2026, 8, 30, 12, 0));
    seed(win());
    renderSection();
    expect(screen.getByText('有 1 張中獎發票，115/10/6 起可以領獎，到 116/1/5 為止。')).toBeInTheDocument();
  });

  test('下一期開獎日與領獎期限都能加入 Google 日曆', () => {
    seed(win());
    renderSection();
    const draw = new URL(screen.getByRole('link', { name: /每期開獎提醒：Google 日曆/ }).getAttribute('href')!);
    expect(draw.searchParams.get('dates')).toBe('20261125T120000Z/20261125T123000Z');
    const claim = new URL(screen.getByRole('link', { name: /領獎提醒：Google 日曆/ }).getAttribute('href')!);
    expect(claim.searchParams.get('text')).toBe('領統一發票獎金（1/5 截止）');
  });

  test('中五獎：扣 0.4% 印花稅，並說明自動匯款免繳', () => {
    renderSection();
    useNormalMode();
    typeNumber('00008835'); // 與頭獎 54348835 末 4 碼相同
    expect(screen.getByText(/預估實拿/)).toHaveTextContent(/預估實拿 996 元\s*（0\.4% 印花稅 4 元）。\s*設定自動匯款領獎的免印花稅。/);
  });
});

describe('備份與還原', () => {
  const pick = async (content: string, name = 'backup.json') => {
    fireEvent.change(screen.getByLabelText('選擇備份檔'), { target: { files: [new File([content], name)] } });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    await vi.waitFor(() => expect(screen.getAllByRole('status').some(node => /還原|備份檔/.test(node.textContent ?? ''))).toBe(true));
  };
  const status = () => screen.getAllByRole('status').map(node => node.textContent).join('｜');

  test('沒有紀錄時（新手機）只能還原；還原後用目前的獎號重新對獎', async () => {
    renderSection();
    expect(screen.getByRole('button', { name: '下載備份檔' })).toBeDisabled();
    const beforeDraw = { id: 'a', number: '54348835', timestamp: new Date(2026, 8, 10).getTime(), source: 'manual', result: { isMatch: false, prizeType: '未中獎', period: '115年 05~06月' }, checkedPeriods: ['115年 05~06月'] };
    await pick(JSON.stringify({ app: 'smart-invoice', version: 1, history: [beforeDraw, { number: 'x' }], invoices: [] }));
    expect(status()).toContain('已還原 1 筆紀錄。1 筆格式不對，已略過。');
    expect(screen.getByRole('alert')).toHaveTextContent('其中 1 張中獎或疑似中獎：54348835（頭獎）');
    expect(screen.getByRole('button', { name: '下載備份檔' })).toBeEnabled();
  });

  test('選錯檔案：說明不是備份檔，現有紀錄不變', async () => {
    renderSection();
    typeNumber('000');
    await pick('{"hello":1}');
    expect(status()).toContain('這不是這個網站的備份檔，或檔案已損壞。');
    expect(JSON.parse(localStorage.getItem('invoice_history')!)).toHaveLength(1);
  });
});

describe('很多紀錄', () => {
  test('一次列出 50 筆，按「再顯示」看更多；只看中獎時重新計算', () => {
    localStorage.setItem('invoice_history', JSON.stringify(Array.from({ length: 120 }, (_, i) => ({
      id: `h${i}`, number: String(10000000 + i), timestamp: 1, source: 'manual',
      result: { isMatch: i < 10, prizeType: i < 10 ? '六獎 (200)' : '未中獎', amount: 200, period: '115年 07~08月' },
    }))));
    renderSection();
    const rows = () => screen.queryAllByRole('button', { name: /這筆紀錄$/ });
    expect(rows()).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: '再顯示 50 筆（共 120 筆）' }));
    fireEvent.click(screen.getByRole('button', { name: '再顯示 20 筆（共 120 筆）' }));
    expect(rows()).toHaveLength(120);
    expect(screen.queryByRole('button', { name: /再顯示/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: '只看中獎' }));
    expect(rows()).toHaveLength(10);
  });
});
