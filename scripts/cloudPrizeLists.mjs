/**
 * 解析財政部公布的「雲端發票專屬獎」中獎清單。
 * 官方每期公布 PDF（已排序），先用 pdftotext 轉成文字，再由這裡解析與檢查；檔案下載與寫入見 update-cloud-prizes.mjs。
 */

/**
 * 目前比對的獎項。五百元獎每期有上百萬筆（PDF 約 135 MB），沒有收錄。
 * minCount：筆數明顯不足代表清單不完整或格式改變，不採用。
 */
export const CLOUD_PRIZES = [
  { key: 'million', name: '百萬元獎', minCount: 10 },
  { key: 'twoThousand', name: '兩千元獎', minCount: 5_000 },
  { key: 'eightHundred', name: '八百元獎', minCount: 30_000 },
];

/**
 * 從官方網頁找出期別與三種獎的「已排序」PDF。
 * 回傳 { code: '11509', period: '115年 09~10月', fileCode: '20260910', files: { million: 'pdf/….pdf', … } }
 */
export const parseCloudPage = (html, pageName) => {
  const title = [...html.matchAll(/<a\b[^>]*>/g)]
    .map(match => match[0])
    .filter(tag => tag.includes(`href="${pageName}"`))
    .map(tag => tag.match(/title="(\d{2,3})年(\d{2})-(\d{2})月中獎號碼單"/))
    .find(Boolean);
  if (!title) throw new Error(`${pageName}：找不到期別`);
  const [, year, start, end] = title;
  const fileCode = `${Number(year) + 1911}${start}${end}`;

  const files = {};
  for (const { key, name } of CLOUD_PRIZES) {
    const link = [...html.matchAll(/href="(pdf\/[\w-]+\.pdf)"\s+title="([^"]+)"/g)]
      .find(([, , text]) => text.startsWith(name) && text.includes('已排序'));
    if (!link) throw new Error(`${pageName}：找不到${name}清單`);
    if (!link[1].startsWith(`pdf/${fileCode}_`)) throw new Error(`${pageName}：${name}清單的期別不符（${link[1]}）`);
    files[key] = link[1];
  }
  return { code: `${year}${start}`, period: `${year}年 ${start}~${end}月`, fileCode, files };
};

/**
 * 解析一份清單的文字，依字軌分組：{ EL: '3766691758459055', … }，每個號碼 8 位、由小到大相連。
 * 期別、獎項、筆數任何一項和官方標示不符都丟出錯誤，避免用到不完整的清單。
 */
export const parsePrizeText = (text, { name, minCount }, fileCode) => {
  if (!text.includes(`${fileCode}期雲端發票${name}中獎號碼`)) throw new Error(`${name}：清單標題或期別不符`);
  const numbers = text.match(/(?<![A-Z0-9])[A-Z]{2}\d{8}(?!\d)/g) ?? [];
  const lastRange = [...text.matchAll(/第[\d,]+~([\d,]+)筆/g)].at(-1);
  const expected = Number((lastRange?.[1] ?? '').replace(/,/g, ''));
  const unique = [...new Set(numbers)].sort();
  if (unique.length !== numbers.length || numbers.length !== expected || numbers.length < minCount) {
    throw new Error(`${name}：筆數不符（讀到 ${numbers.length} 筆、不重複 ${unique.length} 筆，官方標示 ${expected} 筆）`);
  }
  const groups = {};
  for (const number of unique) groups[number.slice(0, 2)] = (groups[number.slice(0, 2)] ?? '') + number.slice(2);
  return groups;
};
