import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractInvoiceDateFromText, findInvoiceNumbers, pickInvoiceNumbers, type InvoiceNumber, type InvoiceNumberMatches } from './gmail.ts';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();

export interface PdfInvoiceResult {
  invoices: InvoiceNumber[];
  invoiceDate?: string;
  /** PDF 需要密碼才能開啟（例如電信、信用卡帳單），不是讀取失敗 */
  passwordProtected?: boolean;
}

/** Read selectable text from a PDF in the browser. No PDF bytes are uploaded. */
export const extractInvoicesFromPdf = async (bytes: Uint8Array): Promise<PdfInvoiceResult> => {
  // 不讓 PDF 內容觸發動態產生的程式碼（eval），多一層保護；也配合網站的內容安全政策
  const task = getDocument({ data: bytes, isEvalSupported: false });
  let document;
  try {
    document = await task.promise;
  } catch (error) {
    await task.destroy();
    if ((error as { name?: string })?.name === 'PasswordException') return { invoices: [], passwordProtected: true };
    throw error;
  }
  const found: InvoiceNumberMatches[] = [];
  let invoiceDate: string | undefined;
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const pieces = content.items.filter(item => 'str' in item);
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
  } finally {
    await task.destroy();
  }
  const invoices: InvoiceNumber[] = pickInvoiceNumbers(found);
  return { invoices, invoiceDate };
};
