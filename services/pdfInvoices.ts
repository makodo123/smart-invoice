import { getDocument, GlobalWorkerOptions, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractInvoiceDateFromText, findInvoiceNumbers, pickInvoiceNumbers, type InvoiceNumber, type InvoiceNumberMatches } from './gmail.ts';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();

// 任何人都能寄 PDF 給使用者，內容不可信任：很小的檔案也能宣稱有上千萬頁，所以限制頁數、文字量與時間
export const MAX_PDF_PAGES = 50;
const MAX_ITEMS_PER_PAGE = 20_000;
const PDF_TIME_LIMIT_MS = 15_000;

export interface PdfInvoiceResult {
  invoices: InvoiceNumber[];
  invoiceDate?: string;
  /** PDF 需要密碼才能開啟（例如電信、信用卡帳單），不是讀取失敗 */
  passwordProtected?: boolean;
}

/**
 * Read selectable text from a PDF in the browser. No PDF bytes are uploaded.
 * 超過時間或 signal 中止時丟出錯誤，並立刻結束背景的 PDF 程式。
 */
export const extractInvoicesFromPdf = async (bytes: Uint8Array, signal?: AbortSignal): Promise<PdfInvoiceResult> => {
  signal?.throwIfAborted();
  const worker = new PDFWorker();
  let stop: () => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const interrupted = new Promise<never>((_, reject) => {
    stop = () => reject(signal?.reason ?? new Error('Aborted'));
    signal?.addEventListener('abort', stop);
    timer = setTimeout(() => reject(new Error('PDF took too long to read')), PDF_TIME_LIMIT_MS);
  });
  try {
    return await readPdf(bytes, worker, promise => Promise.race([promise, interrupted]));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    // 直接結束 worker：它可能正忙著處理惡意內容，不會回應正常的關閉要求
    worker.destroy();
  }
};

const readPdf = async (
  bytes: Uint8Array,
  worker: PDFWorker,
  orStop: <T>(promise: Promise<T>) => Promise<T>,
): Promise<PdfInvoiceResult> => {
  // pdfjs-dist 6 起已完全不用 eval 產生程式碼，不必再關閉；也配合網站的內容安全政策
  const task = getDocument({ data: bytes, worker });
  let document;
  try {
    document = await orStop(task.promise);
  } catch (error) {
    if ((error as { name?: string })?.name === 'PasswordException') return { invoices: [], passwordProtected: true };
    throw error;
  }
  const found: InvoiceNumberMatches[] = [];
  let invoiceDate: string | undefined;
  const pageCount = Math.min(document.numPages, MAX_PDF_PAGES);
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
    const page = await orStop(document.getPage(pageNumber));
    const content = await orStop(page.getTextContent());
    const pieces = content.items.slice(0, MAX_ITEMS_PER_PAGE).filter(item => 'str' in item);
    let layoutText = '';
    let previousEnd = 0;
    let previousY: number | null = null;
    for (const item of pieces) {
      const x = item.transform[4];
      const y = item.transform[5];
      if (previousY !== null && (Math.abs(y - previousY) > 2 || x - previousEnd > 4)) layoutText += ' ';
      layoutText += item.str;
      if (item.hasEOL) layoutText += '\n';
      previousEnd = x + item.width;
      previousY = y;
    }
    found.push(findInvoiceNumbers(layoutText));
    invoiceDate ??= extractInvoiceDateFromText(layoutText);
    found.push(findInvoiceNumbers(pieces.map(item => item.str).join(' ')));
  }
  const invoices: InvoiceNumber[] = pickInvoiceNumbers(found);
  return { invoices, invoiceDate };
};
