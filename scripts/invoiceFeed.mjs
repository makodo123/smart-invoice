/**
 * 財政部獎號 RSS 的檢查（純函式）；下載與寫入見 update-invoice-feed.mjs。
 */

/** 只宣告這些命名空間不會讓瀏覽器執行程式；目前的官方 RSS 沒有使用任何命名空間 */
const SAFE_NAMESPACE = /^xmlns:\w+\s*=\s*(["'])http:\/\/(?:www\.w3\.org\/2005\/Atom|purl\.org\/[\w./-]+)\1/i;

/**
 * 檔案會原樣放在我們的網站上，直接開啟時瀏覽器會執行其中的 XHTML／SVG 程式，讀得到使用者存在瀏覽器的資料。
 * 程式一定要靠命名空間、DOCTYPE 或樣式表指示才能執行，正常的 RSS 不需要這些，所以出現就拒絕。
 * 比對整份內容，不先去掉註解或 CDATA，避免用巢狀寫法躲過檢查。
 */
const findUnsafeContent = (xml) => {
  // 其他編碼可以把關鍵字拆開，瀏覽器讀到的內容會和這裡檢查的不同
  const declaration = xml.match(/^<\?xml version="1\.0" encoding="utf-8"\s*\?>/i)?.[0];
  if (!declaration) return '開頭不是 UTF-8 的 XML 宣告';
  const body = xml.slice(declaration.length);
  if (/<\?/.test(body)) return '含有處理指示（<?…?>）';
  if (/<!(?:DOCTYPE|ENTITY|ATTLIST)/i.test(body)) return '含有 DOCTYPE 或實體宣告';
  if ([...body.matchAll(/xmlns/gi)].some(match => !SAFE_NAMESPACE.test(body.slice(match.index)))) return '含有不明的命名空間';
  return null;
};

/** 檢查通過時回傳最新一期的期別；內容不完整或可疑時丟出錯誤，保留原有快照 */
export const checkInvoiceFeed = (xml) => {
  const unsafe = findUnsafeContent(xml);
  if (unsafe) throw new Error(`官方 RSS ${unsafe}，保留原有快照`);
  const firstItem = xml.match(/<item>[\s\S]*?<\/item>/)?.[0];
  const period = firstItem?.match(/<title><!\[CDATA\[([^\]]+)\]\]><\/title>/)?.[1];
  const numbers = firstItem?.match(/(?<!\d)\d{8}(?!\d)/g) ?? [];
  if (!xml.includes('<rss') || !period || !/\d+年\s*\d+~\d+月/.test(period) || numbers.length < 5) {
    throw new Error('官方 RSS 格式或最新獎號不完整，保留原有快照');
  }
  return period;
};
