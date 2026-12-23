/**
 * 財政部「雲端發票專屬獎」清單的解析、檢查與轉換（純函式）。
 * 下載見 cloudPrizeSource.mjs，讀取 PDF 見 cloudPrizePdf.mjs。
 */

/** minCount：筆數明顯不足代表清單不完整或格式改變，不採用 */
export const CLOUD_PRIZES = [
  { key: 'million', name: '百萬元獎', minCount: 10 },
  { key: 'twoThousand', name: '兩千元獎', minCount: 5_000 },
  { key: 'eightHundred', name: '八百元獎', minCount: 30_000 },
];

/** 五百元獎每期約 435 萬筆（PDF 約 135 MB），另外依字軌分檔，存放在 cloud-prizes-500 分支 */
export const FIVE_HUNDRED = { key: 'fiveHundred', name: '五百元獎', minCount: 1_000_000 };

/**
 * 從官方網頁找出期別與指定獎項的「已排序」PDF。
 * 回傳 { code: '11509', period: '115年 09~10月', fileCode: '20260910', files: { million: 'pdf/….pdf', … } }
 */
export const parseCloudPage = (html, pageName, prizes = CLOUD_PRIZES) => {
  const title = [...html.matchAll(/<a\b[^>]*>/g)]
    .map(match => match[0])
    .filter(tag => tag.includes(`href="${pageName}"`))
    .map(tag => tag.match(/title="(\d{2,3})年(\d{2})-(\d{2})月中獎號碼單"/))
    .find(Boolean);
  if (!title) throw new Error(`${pageName}：找不到期別`);
  const [, year, start, end] = title;
  const fileCode = `${Number(year) + 1911}${start}${end}`;

  const files = {};
  for (const { key, name } of prizes) {
    const link = [...html.matchAll(/href="(pdf\/[\w-]+\.pdf)"\s+title="([^"]+)"/g)]
      .find(([, , text]) => text.startsWith(name) && text.includes('已排序'));
    if (!link) throw new Error(`${pageName}：找不到${name}清單`);
    if (!link[1].startsWith(`pdf/${fileCode}_`)) throw new Error(`${pageName}：${name}清單的期別不符（${link[1]}）`);
    files[key] = link[1];
  }
  return { code: `${year}${start}`, period: `${year}年 ${start}~${end}月`, fileCode, files };
};

/** 期別、獎項、筆數、排序任何一項和官方標示不符都丟出錯誤，避免用到不完整的清單 */
export const verifyList = ({ title, expected, numbers }, { name, minCount }, fileCode) => {
  if (title !== `${fileCode}期雲端發票${name}中獎號碼`) throw new Error(`${name}：清單標題或期別不符（${title}）`);
  if (numbers.length !== expected || numbers.length < minCount) {
    throw new Error(`${name}：筆數不符（讀到 ${numbers.length} 筆，官方標示 ${expected} 筆）`);
  }
  for (let i = 1; i < numbers.length; i++) {
    if (numbers[i - 1] >= numbers[i]) throw new Error(`${name}：號碼重複或沒有由小到大排序（${numbers[i]}）`);
  }
  return numbers;
};

/** 依字軌分組：{ EL: ['37666917', …], … } */
const byPrefix = (numbers) => {
  /** @type {Record<string, string[]>} */
  const groups = {};
  for (const number of numbers) (groups[number.slice(0, 2)] ??= []).push(number.slice(2));
  return groups;
};

/** 每個字軌的號碼相連成一個字串，每 8 位是一個號碼 */
export const joinByPrefix = (numbers) =>
  Object.fromEntries(Object.entries(byPrefix(numbers)).map(([prefix, digits]) => [prefix, digits.join('')]));

/**
 * 每個字軌編成一個二進位檔：由小到大，只記和前一個號碼的差（LEB128，每位元組 7 位），平均每筆不到 2 位元組。
 * 回傳 { EJ: { count, bytes }, … }；網站端用 utils/cloudPrizes.ts 的 readEncodedNumbers 讀取。
 */
export const encodeByPrefix = (numbers) => {
  /** @type {Record<string, { count: number, bytes: Uint8Array<ArrayBuffer> }>} */
  const result = {};
  for (const [prefix, digits] of Object.entries(byPrefix(numbers))) {
    const bytes = [];
    let previous = 0;
    for (const value of digits.map(Number)) {
      let gap = value - previous;
      previous = value;
      for (; gap > 127; gap = Math.floor(gap / 128)) bytes.push((gap % 128) + 128);
      bytes.push(gap);
    }
    result[prefix] = { count: digits.length, bytes: Uint8Array.from(bytes) };
  }
  return result;
};
