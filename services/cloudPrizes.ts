import { CloudPrizeList, isCloudPrizeList } from '../utils/cloudPrizes';
import { parsePeriod } from '../utils/period';

/** 每期約 0.4 MB（壓縮後），手機網路較慢時需要一點時間 */
const TIMEOUT_MS = 30_000;

class NotPublishedError extends Error {}

const fetchList = async (url: string, period: string): Promise<CloudPrizeList> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 404) throw new NotPublishedError();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data: unknown = await response.json();
  if (!isCloudPrizeList(data) || data.period !== period) throw new Error('Unexpected cloud prize list');
  return data;
};

const loaded = new Map<string, Promise<CloudPrizeList | null>>();

const download = async (period: string): Promise<CloudPrizeList | null> => {
  const range = parsePeriod(period);
  if (!range) return null;
  const file = `cloud-prizes/${range.year - 1911}${String(range.startMonth).padStart(2, '0')}.json`;
  try {
    // GitHub 上的清單在開獎後自動更新；網站附帶的只在重新部署時更新，當作備援
    return await fetchList(`https://raw.githubusercontent.com/makodo123/smart-invoice/main/public/${file}`, period);
  } catch (error) {
    if (error instanceof NotPublishedError) return null;
    console.warn('Unable to load the cloud prize list from GitHub', error);
  }
  try {
    return await fetchList(`${import.meta.env.BASE_URL}${file}`, period);
  } catch (error) {
    if (error instanceof NotPublishedError) throw new Error('Cloud prize list is unavailable');
    throw error;
  }
};

/** 下載一期的專屬獎清單，同一次開啟期間只下載一次；還沒公布時回傳 null，連不上時丟出錯誤 */
export const loadCloudPrizeList = (period: string): Promise<CloudPrizeList | null> => {
  const known = loaded.get(period);
  if (known) return known;
  const request = download(period);
  loaded.set(period, request);
  // 失敗或還沒公布時不記住結果，下次再試
  request.then(list => { if (!list) loaded.delete(period); }, () => loaded.delete(period));
  return request;
};

export interface CloudPrizeLists {
  lists: CloudPrizeList[];
  /** 還沒公布清單的期別 */
  unpublished: string[];
  /** 下載失敗的期別 */
  failed: string[];
}

/** 一次載入多期；個別失敗不影響其他期 */
export const loadCloudPrizeLists = async (periods: string[]): Promise<CloudPrizeLists> => {
  const settled = await Promise.allSettled(periods.map(loadCloudPrizeList));
  const result: CloudPrizeLists = { lists: [], unpublished: [], failed: [] };
  settled.forEach((outcome, index) => {
    if (outcome.status === 'rejected') result.failed.push(periods[index]);
    else if (outcome.value) result.lists.push(outcome.value);
    else result.unpublished.push(periods[index]);
  });
  return result;
};
