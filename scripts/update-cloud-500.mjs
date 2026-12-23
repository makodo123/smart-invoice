import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { encodeByPrefix, FIVE_HUNDRED } from './cloudPrizeLists.mjs';
import { fetchNumbers, fetchPeriods } from './cloudPrizeSource.mjs';

/**
 * 把官方最近兩期的五百元獎清單依字軌分檔：<資料夾>/<期別>/<字軌>.bin 與 index.json。
 *   node scripts/update-cloud-500.mjs <資料夾>
 * 資料夾內是目前的資料（cloud-prizes-500 分支的內容），沒有變更的期別直接沿用，不重新下載。
 */
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
const target = process.argv[2];
if (!target) throw new Error('請指定資料夾');

const README = `# 雲端發票專屬獎：五百元獎清單

由 main 分支的 \`.github/workflows/update-cloud-500.yml\` 自動產生，請不要手動修改。
每次更新都會取代整個分支，不保留歷史，避免 repo 越來越大。

- 來源：財政部 <https://invoice.etax.nat.gov.tw/cloudNowNumber.html>
- 格式：見 main 分支的 \`scripts/cloudPrizeLists.mjs\`（encodeByPrefix）
`;

const readSource = async (code) => {
  try {
    return JSON.parse(await readFile(join(target, code, 'index.json'), 'utf8')).source;
  } catch {
    return null;
  }
};

let changed = false;
const periods = await fetchPeriods([FIVE_HUNDRED]);
await mkdir(target, { recursive: true });
for (const item of periods) {
  const source = item.files[FIVE_HUNDRED.key];
  if (await readSource(item.code) === source) {
    console.log(`清單未變更：${item.period}`);
    continue;
  }
  const numbers = await fetchNumbers(FIVE_HUNDRED, item, DOWNLOAD_TIMEOUT_MS);
  const folder = join(target, item.code);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder);
  const prefixes = {};
  for (const [prefix, { count, bytes }] of Object.entries(encodeByPrefix(numbers))) {
    prefixes[prefix] = count;
    await writeFile(join(folder, `${prefix}.bin`), bytes);
  }
  await writeFile(join(folder, 'index.json'), `${JSON.stringify({ period: item.period, source, prefixes })}\n`, 'utf8');
  console.log(`已更新：${item.period}，${numbers.length} 筆，${Object.keys(prefixes).length} 個字軌`);
  changed = true;
}

// 只保留官方網頁上的兩期；更早的已過領獎期限
const keep = new Set(periods.map(item => item.code));
for (const name of await readdir(target)) {
  if (/^\d+$/.test(name) && !keep.has(name)) {
    await rm(join(target, name), { recursive: true });
    changed = true;
  }
}
await writeFile(join(target, 'README.md'), README, 'utf8');
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
