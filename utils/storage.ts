import { HistoryItem, InvoiceData } from '../types';
import { isUnsaved, readLocal, removeLocal, writeLocal } from './localStore';

const KEY = 'invoice_history';
const DATA_KEY = 'smart_invoice_data';
// 連續對獎時每張發票都記一筆，上限要夠放一整疊；滿了先刪最舊的未中獎紀錄
export const HISTORY_LIMIT = 300;
// 與歷史紀錄相同，掃描一整疊發票時匯出才不會少
const INVOICE_DATA_LIMIT = HISTORY_LIMIT;

/** 歷史紀錄或記帳資料變動時發出，讓不同區塊（手動對獎、Gmail）同步顯示 */
export const STORAGE_CHANGE_EVENT = 'smart-invoice-storage-change';

const notifyChange = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(STORAGE_CHANGE_EVENT));
};

/** 讀取清單並略過格式不符的項目，避免一筆損壞的資料讓整個網站打不開 */
const readList = <T,>(key: string, isValid: (value: T) => boolean): T[] => {
  try {
    const item = readLocal(key);
    const parsed: unknown = item ? JSON.parse(item) : [];
    return Array.isArray(parsed) ? parsed.filter(value => value && typeof value === 'object' && isValid(value as T)) : [];
  } catch {
    return [];
  }
};

const writeList = (key: string, list: unknown[]) => {
  writeLocal(key, JSON.stringify(list));
  notifyChange();
};

const isOptionalText = (...values: unknown[]): boolean => values.every(value => value === undefined || value === null || typeof value === 'string');

/** 只檢查型別不對會讓畫面無法顯示的欄位；其他小問題不影響使用，不因此丟掉使用者的紀錄 */
const isHistoryItem = (item: HistoryItem): boolean => {
  const result = item.result;
  if (typeof item.number !== 'string' || !result || typeof result.prizeType !== 'string') return false;
  const awaiting = result.awaitingDraw;
  return isOptionalText(item.invoiceDate, item.latestPeriod, result.period, result.description) &&
    (!awaiting || (typeof awaiting.period === 'string' && typeof awaiting.drawDate === 'string')) &&
    (!item.checkedPeriods || Array.isArray(item.checkedPeriods));
};

/** 瀏覽器無法儲存（空間不足或封鎖網站資料），歷史紀錄關閉網頁後會消失 */
export const isHistoryUnsaved = (): boolean => isUnsaved(KEY);

export const getHistory = (): HistoryItem[] => readList<HistoryItem>(KEY, isHistoryItem);

/**
 * 超過上限時，從最舊的開始刪掉未中獎紀錄；中獎（含疑似）紀錄留到最後才刪。
 * 中獎紀錄也放不下時先刪 Gmail 的：重新掃描就能找回來，內容也可能來自偽造的信件。
 */
export const trimHistory = (list: HistoryItem[], limit = HISTORY_LIMIT): HistoryItem[] => {
  if (list.length <= limit) return list;
  let excess = list.length - limit;
  const kept = [...list];
  const dropOldest = (canDrop: (item: HistoryItem) => boolean) => {
    for (let i = kept.length - 1; i >= 0 && excess > 0; i--) {
      if (canDrop(kept[i])) {
        kept.splice(i, 1);
        excess--;
      }
    }
  };
  dropOldest(item => !item.result.isMatch);
  dropOldest(item => item.source === 'gmail');
  return kept.slice(0, limit);
};

const isSameCheck = (a: HistoryItem, b: HistoryItem) =>
  a.number === b.number && (a.result.period || '') === (b.result.period || '');

/** 同一張發票重新對獎時，保留「已領獎」的標記 */
const keepClaimed = (item: HistoryItem, history: HistoryItem[]): HistoryItem => {
  const claimedAt = item.claimedAt ?? history.find(existing => isSameCheck(existing, item))?.claimedAt;
  return claimedAt ? { ...item, claimedAt } : item;
};

/** 新增一筆紀錄到最前面；同號碼、同期別的舊紀錄會被取代，不重複列出 */
export const saveHistoryItem = (item: HistoryItem): HistoryItem[] => {
  const history = getHistory();
  const newHistory = trimHistory([keepClaimed(item, history), ...history.filter(existing => !isSameCheck(existing, item))]);
  saveHistoryList(newHistory);
  return newHistory;
};

/** 一次新增多筆（貼上多個號碼時），順序和傳入的相同；規則和 saveHistoryItem 一樣 */
export const saveHistoryItems = (items: HistoryItem[]) => {
  const history = getHistory();
  // 字軌不同、8 碼相同的發票在紀錄中是同一筆
  const added = items.filter((item, index) => items.findIndex(other => isSameCheck(other, item)) === index);
  const keep = history.filter(existing => !added.some(item => isSameCheck(existing, item)));
  saveHistoryList(trimHistory([...added.map(item => keepClaimed(item, history)), ...keep]));
};

/** 一次最多存入幾筆中獎紀錄；兩期發票實際上不可能中這麼多張 */
export const WIN_SAVE_LIMIT = 50;

/**
 * 存入 Gmail 掃描或專屬獎查詢找到的中獎發票，回傳放不下而沒有存入的筆數。
 * 信件任何人都能寄，內容不可信任：不能擠掉既有的中獎紀錄。寫入前重新讀取，避免覆蓋其他區塊剛寫入的紀錄。
 * 同一張發票已有紀錄時只保留獎金較高的結果（一張發票只能領一個獎）。
 */
export const saveWins = (items: HistoryItem[]): number => {
  const current = getHistory();
  const amount = (item: HistoryItem) => (item.result.isMatch && !item.result.isPartial ? item.result.amount ?? 0 : 0);
  let upgraded = false;
  const history = current.map(existing => {
    const better = items.find(item => isSameCheck(existing, item) && amount(item) > amount(existing));
    if (!better) return existing;
    upgraded = true;
    return { ...existing, result: better.result };
  });
  const added = items.filter(item => !current.some(existing => isSameCheck(existing, item)));
  const free = HISTORY_LIMIT - history.filter(item => item.result.isMatch).length;
  const saved = added.slice(0, Math.max(0, Math.min(free, WIN_SAVE_LIMIT)));
  if (saved.length > 0 || upgraded) saveHistoryList(trimHistory([...saved, ...history]));
  return added.length - saved.length;
};

/**
 * 打字時自動存檔：若上一筆是剛剛（editWindowMs 內）輸入、且號碼互為前綴（補字或退格修正），
 * 就更新那一筆，而不是新增一筆。掃描與 Gmail 的紀錄不會被打字取代。
 */
export const upsertTypedHistoryItem = (item: HistoryItem, editWindowMs = 10_000): HistoryItem[] => {
  const history = getHistory();
  const last = history[0];
  if (last && isSameCheck(last, item)) return history;
  const isRecentTyped =
    last &&
    last.source !== 'scan' && last.source !== 'gmail' &&
    item.timestamp - last.timestamp < editWindowMs;
  // 同一個號碼只是切換了期別，不是修正號碼：已經對中的紀錄不能被另一期的結果蓋掉
  if (isRecentTyped && last.number === item.number && last.result.isMatch) {
    if (!item.result.isMatch) return history;
    return saveHistoryItem(item);
  }
  const isEditOfLast =
    isRecentTyped &&
    (item.number.startsWith(last.number) || last.number.startsWith(item.number));
  const rest = (isEditOfLast ? history.slice(1) : history).filter(existing => !isSameCheck(existing, item));
  const newHistory = trimHistory([keepClaimed(item, history), ...rest]);
  saveHistoryList(newHistory);
  return newHistory;
};

/** 刪除單筆歷史紀錄；掃描的發票也一併從匯出清單移除 */
export const removeHistoryItem = (id: string): HistoryItem[] => {
  const history = getHistory();
  const removed = history.find(item => item.id === id);
  if (removed?.source === 'scan') {
    const list = getInvoiceData();
    const kept = list.filter(item => !(item.invoiceNumber === removed.number && (item.date || '') === (removed.invoiceDate || '')));
    if (kept.length !== list.length) writeList(DATA_KEY, kept);
  }
  const newHistory = history.filter(item => item.id !== id);
  saveHistoryList(newHistory);
  return newHistory;
};

/** 標記或取消「已領獎」 */
export const setHistoryClaimed = (id: string, claimed: boolean): HistoryItem[] => {
  const newHistory = getHistory().map(item => (item.id === id ? { ...item, claimedAt: claimed ? Date.now() : undefined } : item));
  saveHistoryList(newHistory);
  return newHistory;
};

export const saveHistoryList = (list: HistoryItem[]) => {
  writeList(KEY, list);
};

export const clearHistory = () => {
  removeLocal(KEY);
  notifyChange();
};

// --- New Storage for Full Invoice Data ---

export const getInvoiceData = (): InvoiceData[] =>
  readList<InvoiceData>(DATA_KEY, item =>
    typeof item.invoiceNumber === 'string' && isOptionalText(item.fullNumber, item.date, item.sellerId, item.storeName, item.period, item.prize));

const invoiceKey = (item: InvoiceData) => `${item.fullNumber || item.invoiceNumber}|${item.date || ''}`;

/** 同一張發票（號碼＋日期）重複掃描時只保留最新一筆 */
export const saveInvoiceData = (item: InvoiceData): InvoiceData[] => {
  const key = invoiceKey(item);
  const list = getInvoiceData().filter(existing => invoiceKey(existing) !== key);
  const newList = [item, ...list].slice(0, INVOICE_DATA_LIMIT);
  writeList(DATA_KEY, newList);
  return newList;
};

/**
 * 還原備份：只加入缺少的紀錄，不取代現有的（備份中已標記領獎的會補上標記）。
 * 回傳 added：加入的紀錄數；existing：原本就有的；dropped：超過上限放不下的。
 */
export const restoreRecords = (history: HistoryItem[], invoices: InvoiceData[]): { added: number; existing: number; dropped: number } => {
  const current = getHistory();
  const missing: HistoryItem[] = [];
  for (const item of history) {
    if (![...current, ...missing].some(existing => isSameCheck(existing, item))) missing.push(item);
  }
  // 只用剩餘的空位，不刪除現有的紀錄；放不下時優先留中獎的
  const restored = trimHistory(missing, Math.max(0, HISTORY_LIMIT - current.length));
  saveHistoryList([...current.map(item => keepClaimed(item, history)), ...restored]);

  const list = getInvoiceData();
  const keys = new Set(list.map(invoiceKey));
  const missingInvoices = invoices.filter(item => {
    const key = invoiceKey(item);
    return !keys.has(key) && keys.add(key);
  });
  writeList(DATA_KEY, [...list, ...missingInvoices].slice(0, INVOICE_DATA_LIMIT));

  return { added: restored.length, existing: history.length - missing.length, dropped: missing.length - restored.length };
};

/** 重新對獎後更新記帳資料中的期別與結果（以號碼＋日期對應） */
export const updateInvoiceResults = (updates: Pick<InvoiceData, 'invoiceNumber' | 'date' | 'period' | 'prize' | 'prizeAmount'>[]) => {
  if (updates.length === 0) return;
  const list = getInvoiceData();
  let changed = false;
  const newList = list.map(item => {
    const update = updates.find(u => u.invoiceNumber === item.invoiceNumber && (u.date || '') === (item.date || ''));
    if (!update) return item;
    changed = true;
    return { ...item, period: update.period, prize: update.prize, prizeAmount: update.prizeAmount };
  });
  if (changed) writeList(DATA_KEY, newList);
};

export const clearInvoiceData = () => {
  removeLocal(DATA_KEY);
  notifyChange();
};
