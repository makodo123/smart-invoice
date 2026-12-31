/** 一次最多處理的字數；超大的內容會讓畫面卡住好幾秒 */
export const MAX_LIST_LENGTH = 50_000;

export interface ParsedInvoiceList {
  /** 不重複的號碼：含字軌的是 AB12345678，其他是 3～8 碼數字 */
  numbers: string[];
  /** 重複而沒有再列的個數 */
  duplicates: number;
  /** 讀不出號碼的行 */
  unreadable: string[];
}

/** 8 碼數字（可含字軌），或含字軌的「AB 1234-5678」 */
const FULL_NUMBER = /(?<![A-Z0-9])(?:(?:([A-Z]{2})[ \t]?-?[ \t]?)?(\d{8})|([A-Z]{2})[ \t]?-?[ \t]?(\d{4})[ \t-](\d{4}))(?!\d)/g;

/**
 * 從貼上的文字找出所有發票號碼，一行可以有一個或多個。
 * 8 碼數字（可含字軌）在任何內容中都採用；3～7 碼只在整行都是數字、又沒有完整號碼時採用，避免把日期、金額、電話當成號碼。
 */
export const parseInvoiceList = (raw: string): ParsedInvoiceList => {
  const found: string[] = [];
  const unreadable: string[] = [];
  for (const line of raw.normalize('NFKC').toUpperCase().split(/[\r\n]+/)) {
    const text = line.trim();
    if (!text) continue;
    const full = [...text.matchAll(FULL_NUMBER)].map(match => (match[2] ? (match[1] ?? '') + match[2] : match[3] + match[4] + match[5]));
    const tokens = text.split(/[\s,、;]+/).filter(Boolean);
    const onlyDigits = tokens.every(token => /^\d{3,8}$/.test(token));
    if (full.length > 0) found.push(...full);
    else if (onlyDigits && tokens.length === 2 && tokens.every(token => token.length === 4)) found.push(tokens.join('')); // 1234 5678
    else if (onlyDigits) found.push(...tokens);
    else unreadable.push(text);
  }
  const numbers = [...new Set(found)];
  return { numbers, duplicates: found.length - numbers.length, unreadable };
};
