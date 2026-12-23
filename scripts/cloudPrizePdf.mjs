import { inflateSync } from 'node:zlib';

/**
 * 讀取財政部雲端發票專屬獎 PDF（JasperReports 產生）的文字，只用 Node 內建功能，不需要安裝 PDF 工具。
 * 號碼在內容串流中是一般文字「(EJ00039256)Tj」；標題與「第1~50筆」是字型編碼，用 PDF 內附的 ToUnicode 對照表還原。
 */

/** 依序解開 PDF 中所有壓縮的串流 */
function* streams(pdf) {
  let position = 0;
  for (;;) {
    const keyword = pdf.indexOf('stream', position);
    if (keyword < 0) return;
    position = keyword + 6;
    const dictionary = pdf.subarray(Math.max(0, keyword - 300), keyword).toString('latin1');
    const length = dictionary.slice(dictionary.lastIndexOf('obj')).match(/\/FlateDecode[\s\S]*?\/Length (\d+)(?! \d+ R)|\/Length (\d+)(?! \d+ R)[\s\S]*?\/FlateDecode/);
    if (!length) continue;
    let start = position;
    if (pdf[start] === 0x0d) start++;
    if (pdf[start] === 0x0a) start++;
    const end = start + Number(length[1] ?? length[2]);
    if (end > pdf.length) throw new Error('PDF 內容不完整');
    position = end;
    yield inflateSync(pdf.subarray(start, end));
  }
}

/** 還原 PDF 字串的跳脫字元，回傳位元組 */
const unescape = (text) => Buffer.from(
  text.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, code) =>
    ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' })[code] ?? (/[0-7]/.test(code) ? String.fromCharCode(parseInt(code, 8)) : code)),
  'latin1',
);

/** 解析 ToUnicode 對照表：字型編碼（2 位元組）→ 文字 */
const parseCharacterMap = (source) => {
  const map = new Map();
  const toText = (hex) => Buffer.from(hex, 'hex').swap16().toString('utf16le');
  for (const [, block] of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, code, value] of block.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) map.set(parseInt(code, 16), toText(value));
  }
  for (const [, block] of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, first, last, value] of block.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) {
      for (let code = parseInt(first, 16); code <= parseInt(last, 16); code++) {
        map.set(code, String.fromCodePoint(toText(value).codePointAt(0) + code - parseInt(first, 16)));
      }
    }
  }
  return map;
};

const TEXT = /\(((?:\\[\s\S]|[^\\()])*)\)\s*Tj/g;
const NUMBER = /\(([A-Z]{2}\d{8})\)\s*Tj/g;

/**
 * 回傳 { title, expected, numbers }：第一頁的標題、最後一頁標示的總筆數、依頁面順序的所有號碼
 */
export const readPrizePdf = (pdf) => {
  if (pdf.subarray(0, 5).toString() !== '%PDF-' || !pdf.subarray(-32).includes('%%EOF')) throw new Error('PDF 內容不完整');
  const numbers = [];
  const maps = [];
  let firstPage = '';
  let lastPage = '';
  for (const data of streams(pdf)) {
    if (data.includes('beginbf')) {
      maps.push(parseCharacterMap(data.toString('latin1')));
      continue;
    }
    if (!data.includes(')Tj')) continue;
    const page = data.toString('latin1');
    const before = numbers.length;
    for (const match of page.matchAll(NUMBER)) numbers.push(match[1]);
    if (numbers.length === before) continue;
    firstPage ||= page;
    lastPage = page;
  }

  /** 每個字型有自己的對照表，逐一嘗試，找出符合格式的文字 */
  const findText = (page, pattern) => {
    for (const [, raw] of page.matchAll(TEXT)) {
      const bytes = unescape(raw);
      for (const map of maps) {
        let text = '';
        for (let i = 0; i + 1 < bytes.length; i += 2) text += map.get(bytes.readUInt16BE(i)) ?? '\ufffd';
        const match = text.match(pattern);
        if (match) return match;
      }
    }
    return null;
  };
  return {
    title: findText(firstPage, /^\s*\d{8}期雲端發票.+中獎號碼\s*$/)?.[0].trim() ?? '',
    expected: Number(findText(lastPage, /第[\d,]+~([\d,]+)筆/)?.[1].replace(/,/g, '') ?? 0),
    numbers,
  };
};
