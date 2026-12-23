import { CheckResult, HistoryItem, InvoiceData, PrizeType } from '../types';

const APP_NAME = 'smart-invoice';
/** 300 筆紀錄約 200 KB；太大的檔案不是這個網站的備份 */
export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

/** 正常的備份最多 300 筆；超過的部分不讀，避免異常檔案讓網頁卡住 */
const MAX_ITEMS = 1000;

export interface BackupContent {
  history: HistoryItem[];
  invoices: InvoiceData[];
}

/** 檔案不是這個網站的備份；message 可直接顯示給使用者 */
export class BackupFormatError extends Error {
  constructor() {
    super('這不是這個網站的備份檔，或檔案已損壞。');
    this.name = 'BackupFormatError';
  }
}

/** 只包含紀錄；Gemini 金鑰等設定不放進備份檔 */
export const buildBackup = ({ history, invoices }: BackupContent, now: Date = new Date()): string =>
  JSON.stringify({ app: APP_NAME, version: 1, exportedAt: now.toISOString(), history, invoices }, null, 2);

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, maxLength = 300): string | undefined => (typeof value === 'string' ? value.slice(0, maxLength) : undefined);
const number = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const flag = (value: unknown): true | undefined => (value === true ? true : undefined);

const PRIZE_TYPES = new Set<unknown>(Object.values(PrizeType));
const SOURCES = new Set<unknown>(['manual', 'scan', 'gmail']);

/** 只取認得的欄位；檔案可能被改過，不能直接當成紀錄使用 */
const toResult = (raw: unknown): CheckResult | null => {
  if (!isObject(raw) || typeof raw.isMatch !== 'boolean' || !PRIZE_TYPES.has(raw.prizeType)) return null;
  const awaiting = isObject(raw.awaitingDraw) ? raw.awaitingDraw : null;
  return {
    isMatch: raw.isMatch,
    prizeType: raw.prizeType as PrizeType,
    amount: number(raw.amount) ?? 0,
    matchedNumber: text(raw.matchedNumber),
    description: text(raw.description),
    period: text(raw.period),
    isCurrentPeriod: flag(raw.isCurrentPeriod),
    isPartial: flag(raw.isPartial),
    mayBeHigher: flag(raw.mayBeHigher),
    periodUnknown: flag(raw.periodUnknown),
    awaitingDraw: awaiting && typeof awaiting.period === 'string' && typeof awaiting.drawDate === 'string'
      ? { period: awaiting.period, drawDate: awaiting.drawDate }
      : undefined,
  };
};

const toHistoryItem = (raw: unknown, index: number): HistoryItem | null => {
  if (!isObject(raw) || typeof raw.number !== 'string' || !/^\d{3,8}$/.test(raw.number)) return null;
  const result = toResult(raw.result);
  const timestamp = number(raw.timestamp);
  if (!result || timestamp === undefined) return null;
  return {
    id: `restored-${Date.now()}-${index}`,
    number: raw.number,
    timestamp,
    result,
    source: SOURCES.has(raw.source) ? (raw.source as HistoryItem['source']) : undefined,
    invoiceDate: text(raw.invoiceDate),
    checkedPeriods: Array.isArray(raw.checkedPeriods) ? raw.checkedPeriods.filter(period => typeof period === 'string').slice(0, 20) : undefined,
    latestPeriod: text(raw.latestPeriod),
    recheckedAt: number(raw.recheckedAt),
    claimedAt: number(raw.claimedAt),
  };
};

const toInvoice = (raw: unknown): InvoiceData | null => {
  if (!isObject(raw) || typeof raw.invoiceNumber !== 'string' || !/^\d{8}$/.test(raw.invoiceNumber)) return null;
  const fullNumber = text(raw.fullNumber);
  return {
    invoiceNumber: raw.invoiceNumber,
    fullNumber: fullNumber && /^[A-Z]{2}\d{8}$/.test(fullNumber) ? fullNumber : undefined,
    date: text(raw.date) ?? '',
    amount: number(raw.amount) ?? 0,
    storeName: text(raw.storeName),
    sellerId: text(raw.sellerId),
    details: text(raw.details, 1000),
    period: text(raw.period),
    prize: text(raw.prize),
    prizeAmount: number(raw.prizeAmount),
  };
};

/** 讀取備份檔內容；invalid 是格式不對而略過的筆數。不是備份檔時丟出 BackupFormatError */
export const parseBackup = (content: string): BackupContent & { invalid: number } => {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new BackupFormatError();
  }
  if (!isObject(data) || data.app !== APP_NAME || !Array.isArray(data.history) || !Array.isArray(data.invoices)) throw new BackupFormatError();
  const rawHistory = data.history.slice(0, MAX_ITEMS);
  const rawInvoices = data.invoices.slice(0, MAX_ITEMS);
  const history = rawHistory.map(toHistoryItem).filter(item => item !== null);
  const invoices = rawInvoices.map(toInvoice).filter(item => item !== null);
  return { history, invoices, invalid: rawHistory.length - history.length + rawInvoices.length - invoices.length };
};
