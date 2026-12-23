import { execFile } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CLOUD_PRIZES, parseCloudPage, parsePrizeText } from './cloudPrizeLists.mjs';

/**
 * 把官方最近兩期的雲端發票專屬獎清單轉成 public/cloud-prizes/<期別>.json。
 *   node scripts/update-cloud-prizes.mjs --check  只檢查有沒有新清單（GitHub Actions 用 needed 決定要不要安裝 pdftotext）
 *   node scripts/update-cloud-prizes.mjs          下載並轉換，需要 pdftotext（Ubuntu 套件 poppler-utils）
 */
const SITE = 'https://invoice.etax.nat.gov.tw/';
const PAGES = ['cloudNowNumber.html', 'cloudLastNumber.html'];
const TARGET = new URL('../public/cloud-prizes/', import.meta.url);
const MAX_PDF_BYTES = 20 * 1024 * 1024;

const download = async (path, timeoutMs) => {
  const response = await fetch(new URL(path, SITE), { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${path} 回應 ${response.status}`);
  return response;
};

const readExisting = async (code) => {
  try {
    return JSON.parse(await readFile(new URL(`${code}.json`, TARGET), 'utf8'));
  } catch {
    return null;
  }
};

const periods = [];
for (const page of PAGES) periods.push(parseCloudPage(await (await download(page, 30_000)).text(), page));

const outdated = [];
for (const period of periods) {
  const existing = await readExisting(period.code);
  // 官方更正清單時會換檔名，所以比對檔名就知道要不要更新
  if (JSON.stringify(existing?.source) !== JSON.stringify(period.files)) outdated.push(period);
}

if (process.argv.includes('--check')) {
  console.log(outdated.length > 0 ? `有新清單：${outdated.map(item => item.period).join('、')}` : `清單未變更：${periods.map(item => item.period).join('、')}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `needed=${outdated.length > 0}\n`);
} else {
  const temp = await mkdtemp(join(tmpdir(), 'cloud-prizes-'));
  try {
    await mkdir(TARGET, { recursive: true });
    for (const { code, period, fileCode, files } of outdated) {
      const prizes = {};
      for (const prize of CLOUD_PRIZES) {
        const pdf = Buffer.from(await (await download(files[prize.key], 180_000)).arrayBuffer());
        if (pdf.length > MAX_PDF_BYTES || pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error(`${files[prize.key]} 不是預期的 PDF`);
        const path = join(temp, `${prize.key}.pdf`);
        await writeFile(path, pdf);
        const { stdout } = await promisify(execFile)('pdftotext', ['-layout', '-enc', 'UTF-8', path, '-'], { maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
        prizes[prize.key] = parsePrizeText(stdout, prize, fileCode);
      }
      // 三種獎都讀完、檢查無誤才寫入，不會留下不完整的清單
      await writeFile(new URL(`${code}.json`, TARGET), `${JSON.stringify({ period, source: files, prizes })}\n`, 'utf8');
      console.log(`已更新：${period}`);
    }
    // 只保留官方網頁上的兩期；更早的已過領獎期限
    const keep = new Set(periods.map(item => `${item.code}.json`));
    for (const file of await readdir(TARGET)) {
      if (/^\d+\.json$/.test(file) && !keep.has(file)) await rm(new URL(file, TARGET));
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
