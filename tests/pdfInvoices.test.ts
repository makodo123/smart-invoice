import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractInvoicesFromPdf } from '../services/pdfInvoices';

// 瀏覽器版由 Vite 打包 worker；Node 測試環境改指向套件內的檔案
GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href;

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

describe('PDF 附件', () => {
  test('有密碼的 PDF（例如電信、信用卡帳單）標示為略過，不當作讀取失敗', async () => {
    await expect(extractInvoicesFromPdf(fixture('password-protected.pdf'))).resolves.toEqual({ invoices: [], passwordProtected: true });
  });

  test('一般 PDF 正常讀取', async () => {
    const result = await extractInvoicesFromPdf(fixture('plain.pdf'));
    expect(result.passwordProtected).toBeUndefined();
    expect(result.invoices).toEqual([]);
  });

  /** 只有一頁內容，但用巢狀目錄重複引用，宣稱有 1,000 萬頁 */
  const endlessPdf = () => {
    const levels = 7;
    const objects = ['<</Type/Catalog/Pages 2 0 R>>'];
    for (let level = 0; level < levels; level++) {
      objects.push(`<</Type/Pages${level ? `/Parent ${level + 1} 0 R` : ''}/Count ${10 ** (levels - level)}/Kids[${`${level + 3} 0 R `.repeat(10)}]>>`);
    }
    const content = 'BT /F 9 Tf (AB-12345678) Tj ET';
    objects.push(
      `<</Type/Page/Parent ${levels + 1} 0 R/MediaBox[0 0 600 800]/Resources<</Font<</F ${levels + 4} 0 R>>>>/Contents ${levels + 3} 0 R>>`,
      `<</Length ${content.length}>>stream\n${content}\nendstream`,
      '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    );
    let pdf = '%PDF-1.7\n';
    const offsets = objects.map((object, i) => {
      const offset = pdf.length;
      pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
      return offset;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    return new TextEncoder().encode(`${pdf}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
  };

  test('宣稱有上千萬頁的惡意 PDF：只讀前面幾頁就結束，號碼仍讀得到', async () => {
    const result = await extractInvoicesFromPdf(endlessPdf());
    expect(result.invoices).toEqual([{ parsedNumber: '12345678', fullNumber: 'AB12345678' }]);
  }, 10_000);

  test('停止掃描時中止解析', async () => {
    await expect(extractInvoicesFromPdf(endlessPdf(), AbortSignal.abort())).rejects.toThrow();
    const controller = new AbortController();
    const reading = extractInvoicesFromPdf(endlessPdf(), controller.signal);
    controller.abort();
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
  });
});
