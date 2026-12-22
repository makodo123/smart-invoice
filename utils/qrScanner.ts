import jsQR from 'jsqr';
import { InvoiceData } from '../types';
import { fitWithin, loadImage } from './imageUtils';

/** 掃到 QR Code 但不是電子發票（例如會員、LINE 官方帳號、優惠券）時的提示 */
export const NOT_INVOICE_QR_HINT = '這不是電子發票的 QR Code，請對準發票「左側」QR Code。';

/**
 * 解析台灣電子發票 QR Code；不是電子發票時回傳 null
 */
export const parseTaiwanInvoiceQR = (text: string): { data?: InvoiceData; isRightSide?: boolean } | null => {
  if (!text) return null;
  const raw = text.trim();

  // 若為右側 QR Code（通常以 ** 開頭）
  if (raw.startsWith('**')) {
    return { isRightSide: true };
  }

  // 台灣電子發票標準左側 QR Code（至少 77 碼）
  // 格式：[字軌2碼][號碼8碼][民國年月日7碼][隨機碼4碼][未稅銷售額16進位8碼][總額16進位8碼][買方統編8碼][賣方統編8碼]...
  const invoiceRegex = /^([A-Za-z]{2})(\d{8})(\d{3})(\d{2})(\d{2})([0-9A-Za-z]{4})([0-9A-Fa-f]{8})([0-9A-Fa-f]{8})(?:(\d{8})(\d{8}))?/;
  const match = raw.match(invoiceRegex);

  if (match) {
    const [, prefix, num, rocYear, month, day, , , totalHex, , sellerId] = match;
    const year = parseInt(rocYear, 10) + 1911;
    const amount = parseInt(totalHex, 16);

    return {
      data: {
        invoiceNumber: num,
        fullNumber: `${prefix.toUpperCase()}${num}`,
        date: `${year}/${month}/${day}`,
        amount: isNaN(amount) ? 0 : amount,
        sellerId: sellerId && sellerId !== '00000000' ? sellerId : undefined,
      }
    };
  }

  // 整段內容只有發票號碼（2 碼字軌＋8 碼數字，可有連字號）。
  // 不在較長的內容中找號碼：交易明細上的會員、LINE、優惠券 QR Code 網址也可能含「英文＋8 碼數字」。
  const looseMatch = raw.match(/^([A-Za-z]{2})[-\s]?(\d{8})$/);
  if (looseMatch) {
    return {
      data: {
        invoiceNumber: looseMatch[2],
        fullNumber: `${looseMatch[1].toUpperCase()}${looseMatch[2]}`,
        date: '',
        amount: 0
      }
    };
  }

  // 純 8 碼發票號碼
  const numMatch = raw.match(/^\d{8}$/);
  if (numMatch) {
    return {
      data: {
        invoiceNumber: numMatch[0],
        date: '',
        amount: 0
      }
    };
  }

  return null;
};

/** 圖片中的一塊區域，以比例表示（0～1） */
export type ScanArea = readonly [x: number, y: number, width: number, height: number];

/**
 * 發票證明聯左右各印一個 QR Code，而 jsQR 一次只能找一個，兩個同時入鏡時常常兩個都讀不到。
 * 所以整張讀過後，再依序讀左右半、上下半與 1/4 大小的重疊區塊，讓左側 QR Code 有機會單獨入鏡。
 */
const PHOTO_AREAS: ScanArea[] = [
  [0, 0, 1, 1],
  [0, 0, 0.5, 1], [0.5, 0, 0.5, 1], [0.25, 0, 0.5, 1],
  [0, 0, 1, 0.5], [0, 0.5, 1, 0.5], [0, 0.25, 1, 0.5],
  ...[0, 0.25, 0.5].flatMap(y => [0, 0.25, 0.5].map((x): ScanArea => [x, y, 0.5, 0.5])),
];

/** 照片辨識最多花多久（毫秒）；讀不到時不讓使用者一直等 */
const PHOTO_TIME_LIMIT_MS = 5000;
/** 縮放後的長邊；上限避免超大照片用光手機記憶體 */
const PHOTO_SIZES = [1000, 1600, 4000];

/** 讓瀏覽器有空更新畫面 */
const nextTask = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * 從圖片檔案中解碼 QR Code。優先回傳發票左側 QR Code 的內容；
 * 沒有時回傳找到的其他 QR Code（右側明細優先），完全沒有則回傳 null。
 * 檔案不是圖片或瀏覽器無法開啟時丟出 UnreadableImageError。
 */
export const decodeQRFromImage = async (file: File): Promise<string | null> => {
  const img = await loadImage(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const deadline = Date.now() + PHOTO_TIME_LIMIT_MS;
  const longestSide = Math.max(img.width, img.height);
  // 小照片縮放後都一樣大，不重複讀
  const sizes = [...new Set(PHOTO_SIZES.map(size => Math.min(size, longestSide)))];
  let rightSide: string | null = null;
  let other: string | null = null;

  for (const size of sizes) {
    const { width, height } = fitWithin(img.width, img.height, size);
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(img, 0, 0, width, height);

    for (const [x, y, w, h] of PHOTO_AREAS) {
      const image = ctx.getImageData(Math.round(x * width), Math.round(y * height), Math.max(1, Math.round(w * width)), Math.max(1, Math.round(h * height)));
      const text = jsQR(image.data, image.width, image.height, { inversionAttempts: w * h === 1 ? 'attemptBoth' : 'dontInvert' })?.data;
      if (text) {
        const parsed = parseTaiwanInvoiceQR(text);
        if (parsed?.data) return text;
        if (parsed?.isRightSide) rightSide ??= text;
        else other ??= text;
      }
      if (Date.now() > deadline) return rightSide ?? other;
      await nextTask();
    }
  }
  return rightSide ?? other;
};
