// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import qr from './fixtures/invoice-qr.json';

/** 畫一張白底照片，把 QR Code 依序由左到右排列；回傳灰階像素 */
const drawPhoto = (codes: string[][], scale = 5) => {
  const gap = 8 * scale;
  const width = codes.reduce((sum, code) => sum + code.length * scale + gap, gap);
  const height = Math.max(...codes.map(code => code.length)) * scale + 40 * scale;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  let left = gap;
  for (const code of codes) {
    code.forEach((row, y) => [...row].forEach((bit, x) => {
      if (bit !== '1') return;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const i = ((20 * scale + y * scale + dy) * width + left + x * scale + dx) * 4;
        pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
      }
    }));
    left += code.length * scale + gap;
  }
  return { width, height, pixels };
};

let photo = drawPhoto([qr.left]);
vi.mock('../utils/imageUtils', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/imageUtils')>()),
  loadImage: async () => ({ width: photo.width, height: photo.height }),
}));

import { decodeQRFromImage, parseTaiwanInvoiceQR } from '../utils/qrScanner';

// jsdom 沒有 canvas：以原尺寸的像素代替（測試照片都小於縮放上限，不會縮放）
const mockCanvas = () => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
  drawImage: () => {},
  getImageData: (x: number, y: number, w: number, h: number) => {
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let row = 0; row < h && y + row < photo.height; row++) {
      const start = ((y + row) * photo.width + x) * 4;
      data.set(photo.pixels.subarray(start, start + Math.min(w, photo.width - x) * 4), row * w * 4);
    }
    return { data, width: w, height: h };
  },
})) as unknown as typeof HTMLCanvasElement.prototype.getContext);

const decode = async (codes: string[][]) => {
  photo = drawPhoto(codes);
  mockCanvas();
  return parseTaiwanInvoiceQR(await decodeQRFromImage(new File(['x'], 'p.png')) ?? '');
};

afterEach(() => vi.restoreAllMocks());

describe('照片中的 QR Code', () => {
  test('只有左側 QR Code', async () => {
    expect((await decode([qr.left]))?.data?.fullNumber).toBe('AB97606522');
  });

  test('左右兩個 QR Code 同時入鏡（完整的電子發票證明聯）：讀出左側的發票', async () => {
    expect((await decode([qr.left, qr.right]))?.data).toMatchObject({ fullNumber: 'AB97606522', date: '2026/10/05', amount: 105 });
  });

  test('只拍到右側：回報是右側明細', async () => {
    expect((await decode([qr.right]))?.isRightSide).toBe(true);
  });

  test('讀取畫面失敗（記憶體不足）時丟出錯誤，由畫面顯示提示，不會一直停在辨識中', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
      drawImage: () => {}, getImageData: () => { throw new RangeError('out of memory'); },
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext);
    await expect(decodeQRFromImage(new File(['x'], 'p.png'))).rejects.toThrow('out of memory');
  });
});
