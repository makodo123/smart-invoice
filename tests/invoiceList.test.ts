import { describe, expect, test } from 'vitest';
import { parseInvoiceList } from '../utils/invoiceList';

describe('從貼上的文字找出多個發票號碼', () => {
  test.each([
    ['一行一個，格式不同', 'AB-12345678\ncd 87654321\r\n11112222', ['AB12345678', 'CD87654321', '11112222']],
    ['用逗號、頓號、空白分開', '12345678,87654321、11112222 33334444', ['12345678', '87654321', '11112222', '33334444']],
    ['末 3 碼', '123 456\n005', ['123', '456', '005']],
    ['夾雜日期與金額', '2026/10/05 AB-12345678 $1,120', ['AB12345678']],
    ['同一行有完整號碼時，旁邊的數字是金額', '12345678 120', ['12345678']],
    ['分成兩段的 8 碼', '1234 5678\nAB 1234-5678', ['12345678', 'AB12345678']],
    ['全形', 'ＡＢ－１２３４５６７８', ['AB12345678']],
  ])('%s', (_, text, numbers) => {
    expect(parseInvoiceList(text)).toMatchObject({ numbers, unreadable: [] });
  });

  test('重複的只算一次', () => {
    expect(parseInvoiceList('AB12345678\nab-12345678')).toEqual({ numbers: ['AB12345678'], duplicates: 1, unreadable: [] });
  });

  test('電話、金額、位數不對的不當成號碼，列出來讓使用者檢查', () => {
    const lines = ['電話 0912345678', '0912-345-678', '總計 120 元', '12', '123456789'];
    expect(parseInvoiceList(lines.join('\n'))).toEqual({ numbers: [], duplicates: 0, unreadable: lines });
  });

  test('很長的奇怪內容也能很快處理', () => {
    const start = performance.now();
    for (const piece of ['- ', 'AB-', '1234 ', 'AB 1234 ']) parseInvoiceList(piece.repeat(20_000));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
