import { FiveHundredIndex, isFiveHundredIndex, searchEncodedNumbers } from '../utils/cloudPrizes';
import { periodCode } from '../utils/period';

/**
 * 五百元獎：每期約 435 萬個中獎號碼，依字軌分檔（每個約 0.2 MB），只下載用得到的字軌。
 * 由 .github/workflows/update-cloud-500.yml 產生，放在另一個分支，沒有隨網站附帶備援。
 */
const DATA_URL = 'https://raw.githubusercontent.com/makodo123/smart-invoice/cloud-prizes-500';
const TIMEOUT_MS = 30_000;
/** GitHub 限制短時間內的下載次數，同時只下載幾個，被拒絕時等一下再試一次 */
const CONCURRENCY = 4;
const RETRY_DELAY_MS = 2000;

const fetchFile = async (path: string, signal?: AbortSignal, canRetry = true): Promise<Response> => {
  signal?.throwIfAborted();
  const response = await fetch(`${DATA_URL}/${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if ((response.status === 429 || response.status >= 500) && canRetry) {
    await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
    return fetchFile(path, signal, false);
  }
  return response;
};

/** 同一次開啟期間只下載一次；失敗或還沒公布時不記住，下次再試 */
const cached = <T>(store: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> => {
  const known = store.get(key);
  if (known) return known;
  const request = load();
  store.set(key, request);
  request.then(value => { if (value === null) store.delete(key); }, () => store.delete(key));
  return request;
};

const indexes = new Map<string, Promise<FiveHundredIndex | null>>();
const prefixFiles = new Map<string, Promise<Uint8Array>>();

/** 還沒公布時回傳 null */
const loadIndex = (period: string, signal?: AbortSignal) => cached(indexes, period, async () => {
  const response = await fetchFile(`${periodCode(period)}/index.json`, signal);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const index: unknown = await response.json();
  if (!isFiveHundredIndex(index) || index.period !== period) throw new Error('Unexpected index');
  return index;
});

const loadPrefix = (period: string, prefix: string, count: number, signal?: AbortSignal) =>
  cached(prefixFiles, `${period} ${prefix}`, async () => {
    const response = await fetchFile(`${periodCode(period)}/${prefix}.bin`, signal);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    // 筆數和目錄不同：下載不完整，或剛好遇到清單更新
    if (searchEncodedNumbers(bytes).count !== count) throw new Error('Incomplete list');
    return bytes;
  });

export type FiveHundredStatus = 'win' | 'lose' | 'unpublished' | 'failed';

export interface CloudInvoice {
  /** 字軌＋8 碼，例如 AB12345678 */
  fullNumber: string;
  period: string;
}

/**
 * 比對五百元獎，回傳每張發票的結果。個別字軌下載失敗只影響該字軌的發票（failed）；
 * signal 中止後不再下載，剩下的也是 failed。
 */
export const checkFiveHundred = async (invoices: CloudInvoice[], signal?: AbortSignal): Promise<Map<string, FiveHundredStatus>> => {
  const groups = new Map<string, CloudInvoice[]>();
  for (const invoice of invoices) {
    const key = `${invoice.period} ${invoice.fullNumber.slice(0, 2)}`;
    groups.set(key, [...(groups.get(key) ?? []), invoice]);
  }
  const statuses = new Map<string, FiveHundredStatus>();

  const checkGroup = async (group: CloudInvoice[]) => {
    const { period, fullNumber } = group[0];
    const prefix = fullNumber.slice(0, 2);
    let statusOf: (invoice: CloudInvoice) => FiveHundredStatus;
    try {
      const index = await loadIndex(period, signal);
      const count = index?.prefixes[prefix];
      if (!index) statusOf = () => 'unpublished';
      else if (!count) statusOf = () => 'lose'; // 這個字軌沒有中獎號碼
      else {
        const numberOf = (invoice: CloudInvoice) => Number(invoice.fullNumber.slice(2));
        const { found } = searchEncodedNumbers(await loadPrefix(period, prefix, count, signal), new Set(group.map(numberOf)));
        statusOf = invoice => (found.has(numberOf(invoice)) ? 'win' : 'lose');
      }
    } catch (error) {
      if (!signal?.aborted) console.warn('Unable to check the NT$500 prize', period, prefix, error);
      statusOf = () => 'failed';
    }
    for (const invoice of group) statuses.set(invoice.fullNumber, statusOf(invoice));
  };

  const queue = [...groups.values()];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let group = queue.shift(); group; group = queue.shift()) await checkGroup(group);
  }));
  return statuses;
};
