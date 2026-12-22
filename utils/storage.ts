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

const isHistoryItem = (item: HistoryItem): boolean =>
  typeof item.number === 'string' && Boolean(item.result) && typeof item.result.prizeType === 'string';

/** 瀏覽器無法儲存（空間不足或封鎖網站資料），歷史紀錄關閉網頁後會消失 */
export const isHistoryUnsaved = (): boolean => isUnsaved(KEY);

export const getHistory = (): HistoryItem[] => readList<HistoryItem>(KEY, isHistoryItem);

/** 超過上限時，從最舊的開始刪掉未中獎紀錄；中獎（含疑似）紀錄留到最後才刪 */
export const trimHistory = (list: HistoryItem[], limit = HISTORY_LIMIT): HistoryItem[] => {
  if (list.length <= limit) return list;
  let excess = list.length - limit;
  const kept = [...list];
  for (let i = kept.length - 1; i >= 0 && excess > 0; i--) {
    if (!kept[i].result.isMatch) {
      kept.splice(i, 1);
      excess--;
    }
  }
  return kept.slice(0, limit);
};

const isSameCheck = (a: HistoryItem, b: HistoryItem) =>
  a.number === b.number && (a.result.period || '') === (b.result.period || '');

/** 新增一筆紀錄到最前面；同號碼、同期別的舊紀錄會被取代，不重複列出 */
export const saveHistoryItem = (item: HistoryItem): HistoryItem[] => {
  const history = getHistory().filter(existing => !isSameCheck(existing, item));
  const newHistory = trimHistory([item, ...history]);
  saveHistoryList(newHistory);
  return newHistory;
};

/** 一次新增多筆（例如 Gmail 掃描），寫入前重新讀取，避免覆蓋其他區塊剛寫入的紀錄 */
export const addHistoryItems = (items: HistoryItem[]): HistoryItem[] => {
  if (items.length === 0) return getHistory();
  const history = getHistory().filter(existing => !items.some(item => isSameCheck(existing, item)));
  const newHistory = trimHistory([...items, ...history]);
  saveHistoryList(newHistory);
  return newHistory;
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
  const newHistory = trimHistory([item, ...rest]);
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

export const saveHistoryList = (list: HistoryItem[]) => {
  writeList(KEY, list);
};

export const clearHistory = () => {
  removeLocal(KEY);
  notifyChange();
};

// --- New Storage for Full Invoice Data ---

export const getInvoiceData = (): InvoiceData[] =>
  readList<InvoiceData>(DATA_KEY, item => typeof item.invoiceNumber === 'string');

const invoiceKey = (item: InvoiceData) => `${item.fullNumber || item.invoiceNumber}|${item.date || ''}`;

/** 同一張發票（號碼＋日期）重複掃描時只保留最新一筆 */
export const saveInvoiceData = (item: InvoiceData): InvoiceData[] => {
  const key = invoiceKey(item);
  const list = getInvoiceData().filter(existing => invoiceKey(existing) !== key);
  const newList = [item, ...list].slice(0, INVOICE_DATA_LIMIT);
  writeList(DATA_KEY, newList);
  return newList;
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
