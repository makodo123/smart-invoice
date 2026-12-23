import { parseCloudPage, verifyList } from './cloudPrizeLists.mjs';
import { readPrizePdf } from './cloudPrizePdf.mjs';

const SITE = 'https://invoice.etax.nat.gov.tw/';
const PAGES = ['cloudNowNumber.html', 'cloudLastNumber.html'];
const ATTEMPTS = 3;

/** 官方網站偶爾很慢或中斷，失敗時重新下載 */
const download = async (path, timeoutMs) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(new URL(path, SITE), { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new Error(`回應 ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === ATTEMPTS) throw new Error(`下載 ${path} 失敗：${error.message}`);
      console.log(`下載 ${path} 失敗（${error.message}），重試第 ${attempt} 次`);
    }
  }
};

/** 官方網頁上的最近兩期 */
export const fetchPeriods = async (prizes) => {
  const periods = [];
  for (const page of PAGES) periods.push(parseCloudPage((await download(page, 30_000)).toString('utf8'), page, prizes));
  return periods;
};

/** 下載一份清單並檢查內容，回傳由小到大的號碼，例如 ['EJ00039256', …] */
export const fetchNumbers = async (prize, { files, fileCode }, timeoutMs = 180_000) =>
  verifyList(readPrizePdf(await download(files[prize.key], timeoutMs)), prize, fileCode);
