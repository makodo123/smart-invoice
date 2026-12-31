import { describe, expect, test } from 'vitest';
import { code39Bars, normalizeMobileBarcode } from '../utils/mobileBarcode';

describe('手機條碼', () => {
  test.each([
    ['/ABC1234', '/ABC1234'],
    ['abc+12.', '/ABC+12.'],
    [' ／ａｂｃ１２３４ ', '/ABC1234'],
    ['/abc 12-4', '/ABC12-4'],
    ['/ABC123', null],
    ['/ABC12345', null],
    ['ABC/1234', null],
    ['/ABC123*', null],
    ['', null],
  ])('輸入「%s」', (input, expected) => {
    expect(normalizeMobileBarcode(input)).toBe(expected);
  });

  test('Code 39：前後有起訖符號與留白，每個字元 5 條線、其中 3 個粗的', () => {
    const { bars, width } = code39Bars('/ABC1234');
    expect(bars).toHaveLength(10 * 5);
    expect(bars[0].x).toBe(20);
    expect(width - bars.at(-1)!.x - bars.at(-1)!.width).toBe(20);
    // 每個字元寬 27（3 粗 6 細），字元之間隔 2
    expect(width).toBe(20 + 10 * 27 + 9 * 2 + 20);
    expect(bars.every((bar, index) => index === 0 || bar.x > bars[index - 1].x + bars[index - 1].width)).toBe(true);
  });

  test('每個可用字元的圖樣都不同，而且寬度一致', () => {
    const shapes = [...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ+-./'].map(char => {
      const { bars, width } = code39Bars(char);
      expect(width).toBe(20 + 3 * 27 + 2 * 2 + 20);
      return JSON.stringify(bars);
    });
    expect(new Set(shapes).size).toBe(40);
  });
});
