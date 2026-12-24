import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { checkInvoiceFeed } from './invoiceFeed.mjs';

const url = 'https://invoice.etax.nat.gov.tw/invoice.xml';
const target = new URL('../public/invoice.xml', import.meta.url);
const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
if (!response.ok) throw new Error(`官方 RSS 回應 ${response.status}`);

const xml = (await response.text()).replace(/\r\n/g, '\n');
const period = checkInvoiceFeed(xml);

let previous = '';
try { previous = await readFile(target, 'utf8'); } catch { /* first run */ }
if (previous === xml) {
  console.log(`獎號快照未變更：${period}`);
} else {
  await mkdir(new URL('../public/', import.meta.url), { recursive: true });
  await writeFile(target, xml, 'utf8');
  console.log(`獎號快照已更新：${period}`);
}
