import { InvoiceData } from '../types';

const csvCell = (value: string | number | undefined | null) => {
  let text = value === undefined || value === null ? '' : String(value);
  // 防止 CSV 公式注入：文字以 = + - @（含全形）或定位、換行字元開頭（前面有空白也算）時，Excel 可能當成公式執行，前面加 ' 讓它只顯示文字
  if (typeof value === 'string' && /^(?:[\t\r]|\s*[=+\-@＝＋－＠])/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

// 以 ="..." 包住數字字串，避免 Excel 把開頭的 0 去掉
const textCell = (value: string) => `="${value.replace(/"/g, '')}"`;

/** 檔名用使用者當地的日期（toISOString 是 UTC，台灣早上 8 點前會變成前一天） */
export const exportFileName = (now: Date = new Date()): string =>
  `invoices_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.csv`;

/** 產生 CSV 內容（不含 BOM） */
export const buildInvoiceCSV = (data: InvoiceData[]): string => {
  const headers = ["發票號碼", "日期", "總金額", "賣方統編", "商家名稱", "對獎期別", "對獎結果", "獎金"];
  return [
    headers.join(","),
    ...data.map(item => [
      textCell(item.fullNumber || item.invoiceNumber),
      csvCell(item.date),
      csvCell(item.amount || ''),
      item.sellerId ? textCell(item.sellerId) : '',
      csvCell(item.storeName),
      csvCell(item.period),
      csvCell(item.prize),
      csvCell(item.prizeAmount),
    ].join(","))
  ].join("\n");
};

/**
 * Converts invoice data to CSV format and triggers download.
 */
export const exportToCSV = (data: InvoiceData[]) => {
  if (data.length === 0) return;

  // BOM for Excel to read UTF-8 correctly
  const BOM = "﻿";
  const blob = new Blob([BOM + buildInvoiceCSV(data)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", exportFileName());
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // 部分瀏覽器在 click 之後才開始下載，稍後再釋放
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};
