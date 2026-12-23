import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { CLOUD_PRIZES, joinByPrefix } from './cloudPrizeLists.mjs';
import { fetchNumbers, fetchPeriods } from './cloudPrizeSource.mjs';

/**
 * 把官方最近兩期的雲端發票專屬獎清單（百萬元、兩千元、八百元）轉成 public/cloud-prizes/<期別>.json。
 * 五百元獎見 update-cloud-500.mjs。
 */
const TARGET = new URL('../public/cloud-prizes/', import.meta.url);

const readExisting = async (code) => {
  try {
    return JSON.parse(await readFile(new URL(`${code}.json`, TARGET), 'utf8'));
  } catch {
    return null;
  }
};

const periods = await fetchPeriods(CLOUD_PRIZES);
await mkdir(TARGET, { recursive: true });
for (const item of periods) {
  // 官方更正清單時會換檔名，所以比對檔名就知道要不要更新
  if (JSON.stringify((await readExisting(item.code))?.source) === JSON.stringify(item.files)) {
    console.log(`清單未變更：${item.period}`);
    continue;
  }
  const prizes = {};
  for (const prize of CLOUD_PRIZES) prizes[prize.key] = joinByPrefix(await fetchNumbers(prize, item));
  // 三種獎都讀完、檢查無誤才寫入，不會留下不完整的清單
  await writeFile(new URL(`${item.code}.json`, TARGET), `${JSON.stringify({ period: item.period, source: item.files, prizes })}\n`, 'utf8');
  console.log(`已更新：${item.period}`);
}

// 只保留官方網頁上的兩期；更早的已過領獎期限
const keep = new Set(periods.map(item => `${item.code}.json`));
for (const file of await readdir(TARGET)) {
  if (/^\d+\.json$/.test(file) && !keep.has(file)) await rm(new URL(file, TARGET));
}
