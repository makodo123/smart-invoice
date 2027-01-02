import { WinningNumbers, InvoiceData } from '../types';
import { parseInvoiceDate, parsePeriod } from '../utils/period';
import { readLocal, removeLocal, writeLocal } from '../utils/localStore';

const GEMINI_KEY_STORAGE = 'gemini_api_key';

/**
 * 金鑰來源：開發環境的 .env.local（正式版預設不打包進前端，避免金鑰外流），
 * 或使用者在畫面上自行輸入、只存在自己瀏覽器的金鑰。
 */
export const getGeminiApiKey = (): string => {
  const builtIn = (process.env.API_KEY || process.env.GEMINI_API_KEY || '').trim();
  return builtIn || (readLocal(GEMINI_KEY_STORAGE) || '').trim();
};

export const hasBuiltInGeminiApiKey = (): boolean =>
  Boolean((process.env.API_KEY || process.env.GEMINI_API_KEY || '').trim());

/** 金鑰只有英數與符號；誤貼中文或多行文字時瀏覽器無法送出，會被誤認為網路問題 */
export const isGeminiKeyFormat = (key: string): boolean => /^[\x21-\x7e]+$/.test(key.trim());

export const setUserGeminiApiKey = (key: string) => {
  if (key.trim()) writeLocal(GEMINI_KEY_STORAGE, key.trim());
  else removeLocal(GEMINI_KEY_STORAGE);
};

// Bump the key so an older cache (v5 could hold the built-in fallback marked as fresh) is not reused.
const CACHE_KEY = 'invoice_winning_numbers_cache_v6';
export const CACHE_DURATION = 60 * 60 * 1000; // 1 hour

/**
 * live：本次從資料來源取得（或 1 小時內的快取）
 * cache：所有來源失敗，改用先前成功下載的舊快取
 * fallback：所有來源失敗且無快取，改用程式內建獎號
 */
export type WinningNumbersSource = 'live' | 'cache' | 'fallback';

export interface WinningNumbersResult {
  data: WinningNumbers[];
  source: WinningNumbersSource;
  /** 資料下載時間（fallback 為 null） */
  fetchedAt: number | null;
}

type PrizeLabel = '特別獎' | '特獎' | '頭獎' | '增開六獎';

const labels: PrizeLabel[] = ['特別獎', '特獎', '頭獎', '增開六獎'];

/**
 * 預載/備用官方中獎號碼：所有資料來源都失敗且沒有快取時使用。
 * 只涵蓋下列期別，之後新開獎的期別需連線取得。
 */
export const FALLBACK_WINNING_NUMBERS: WinningNumbers[] = [
  {
    period: '115年 09~10月',
    specialPrize: '97606522',
    grandPrize: '76160702',
    firstPrize: ['02096005', '28745017', '76740352'],
    additionalSixthPrize: []
  },
  {
    period: '115年 07~08月',
    specialPrize: '89996565',
    grandPrize: '91098182',
    firstPrize: ['54348835', '44991397', '06595111'],
    additionalSixthPrize: []
  },
  {
    period: '115年 05~06月',
    specialPrize: '38548029',
    grandPrize: '10138845',
    firstPrize: ['24121106', '28589937', '83663333'],
    additionalSixthPrize: []
  },
  {
    period: '115年 03~04月',
    specialPrize: '19531471',
    grandPrize: '85941329',
    firstPrize: ['07225810', '20231230', '83518781'],
    additionalSixthPrize: []
  }
];

/**
 * The official RSS description is HTML (for example, `特獎：<br>10138 845`).
 * Read it as HTML before extracting numbers, rather than assuming the label is
 * immediately followed by unformatted digits.
 */
const toPlainText = (value: string): string => {
  const document = new DOMParser().parseFromString(value, 'text/html');
  return (document.body.textContent || '').replace(/\u00a0/g, ' ');
};

const fixedDigitNumbers = (value: string, digits: number): string[] =>
  value.match(new RegExp(`(?<!\\d)\\d(?:[\\s\\u00a0]*\\d){${digits - 1}}(?!\\d)`, 'g'))
    ?.map(number => number.replace(/\D/g, '')) ?? [];

const parsePrizeNumbers = (description: string): Record<PrizeLabel, string[]> => {
  const text = toPlainText(description);
  const positions = Array.from(text.matchAll(/(特別獎|特獎|頭獎|增開六獎)[：:]/g));
  const prizes = Object.fromEntries(labels.map(label => [label, [] as string[]])) as Record<PrizeLabel, string[]>;

  positions.forEach((match, index) => {
    const label = match[1] as PrizeLabel;
    const start = (match.index ?? 0) + match[0].length;
    const end = index + 1 < positions.length ? positions[index + 1].index : text.length;
    prizes[label] = fixedDigitNumbers(text.slice(start, end), label === '增開六獎' ? 3 : 8);
  });

  return prizes;
};

const isWinningNumbers = (value: unknown): value is WinningNumbers => {
  const data = value as WinningNumbers;
  return Boolean(
    data &&
    typeof data.period === 'string' &&
    /^\d{8}$/.test(data.specialPrize) &&
    /^\d{8}$/.test(data.grandPrize) &&
    Array.isArray(data.firstPrize) &&
    data.firstPrize.length > 0 &&
    data.firstPrize.every(number => /^\d{8}$/.test(number)) &&
    Array.isArray(data.additionalSixthPrize) &&
    data.additionalSixthPrize.every(number => /^\d{3}$/.test(number))
  );
};

const fetchText = async (url: string): Promise<string> => {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 6_000);

  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // 要等內容下載完才解除逾時，否則伺服器傳到一半停住時會一直等下去
    return await response.text();
  } finally {
    window.clearTimeout(timeout);
  }
};

/** 解析官方 RSS，取最新 3 期；格式不符時丟出錯誤 */
const parseWinningNumbersFeed = (xmlText: string): WinningNumbers[] => {
  const xmlDoc = new DOMParser().parseFromString(xmlText, "text/xml");
  const items = xmlDoc.querySelectorAll("item");
  const results: WinningNumbers[] = [];
  for (let i = 0; i < items.length && results.length < 3; i++) {
    const item = items[i];
    const title = item.querySelector("title")?.textContent || "";
    const description = item.querySelector("description")?.textContent || "";
    if (!title.includes("年") || !title.includes("月")) continue;

    const periodClean = toPlainText(title).replace("統一發票中獎號碼單", "").trim();
    const prizes = parsePrizeNumbers(description);

    if (prizes['特別獎'].length > 0 && prizes['特獎'].length > 0 && prizes['頭獎'].length > 0) {
      results.push({
        period: periodClean,
        specialPrize: prizes['特別獎'][0],
        grandPrize: prizes['特獎'][0],
        firstPrize: prizes['頭獎'],
        additionalSixthPrize: prizes['增開六獎']
      });
    }
  }
  if (results.length === 0 || !results.every(isWinningNumbers)) throw new Error('Feed has no valid winning numbers');
  return results;
};

/** 第一份獎號回來後，最多再等其他來源多久（毫秒） */
const NEWER_SOURCE_WAIT_MS = 1500;

const latestPeriodEnd = (data: WinningNumbers[]): number =>
  Math.max(...data.map(item => parsePeriod(item.period)?.end.getTime() ?? 0));

/** 多個來源都回傳時，採用最新一期最新的那份；一樣新就用最先回來的 */
export const pickNewestFeed = (list: WinningNumbers[][]): WinningNumbers[] =>
  list.reduce((best, data) => (latestPeriodEnd(data) > latestPeriodEnd(best) ? data : best));

/** 讀取先前下載的獎號（不論是否過期），讓畫面在連線更新前先能使用 */
export const getCachedWinningNumbers = (): { data: WinningNumbers[]; fetchedAt: number | null } | null => {
  try {
    const cachedString = readLocal(CACHE_KEY);
    if (!cachedString) return null;
    const { timestamp, data } = JSON.parse(cachedString);
    if (Array.isArray(data) && data.length > 0 && data.every(isWinningNumbers)) {
      return { data, fetchedAt: typeof timestamp === 'number' ? timestamp : null };
    }
  } catch (error) {
    console.warn('Cache read failed', error);
  }
  return null;
};

/**
 * Fetches the latest winning numbers.
 */
export const fetchLatestWinningNumbers = async (forceRefresh = false): Promise<WinningNumbersResult> => {
  if (!forceRefresh) {
    const cached = getCachedWinningNumbers();
    const age = cached?.fetchedAt ? Date.now() - cached.fetchedAt : -1;
    // age 為負代表裝置時間曾經調快過，不能當成新資料
    if (cached && age >= 0 && age < CACHE_DURATION) return { ...cached, source: 'live' };
  }

  const TARGET_URL = "https://invoice.etax.nat.gov.tw/invoice.xml";
  const baseUrl = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
  
  // GitHub Pages 沒有後端代理；GitHub raw 提供跨來源可讀的每日官方 RSS 快照。
  const sourceUrls = [
    `https://raw.githubusercontent.com/makodo123/smart-invoice/main/public/invoice.xml?t=${Date.now()}`,
    `${baseUrl}/invoice.xml`,
    // 開發伺服器的代理（見 vite.config.ts）；正式版沒有代理，不必送出一定失敗的請求
    ...(import.meta.env.DEV ? [`${baseUrl}/api/invoice.xml`] : []),
    TARGET_URL,
  ];

  // 同時向所有來源發出請求。網站附帶的 invoice.xml 只在重新部署時更新，開獎後可能比 GitHub 上的舊，
  // 所以第一份有效資料回來後，再等其他來源一下，採用期別最新的一份。
  const received: WinningNumbers[][] = [];
  const requests = sourceUrls.map(async (url) => {
    try {
      const data = parseWinningNumbersFeed(await fetchText(url));
      received.push(data);
      return data;
    } catch (e) {
      console.warn(`Source ${url} failed`, e);
      throw e;
    }
  });
  try {
    await Promise.any(requests);
    await Promise.race([
      Promise.allSettled(requests),
      new Promise(resolve => window.setTimeout(resolve, NEWER_SOURCE_WAIT_MS)),
    ]);
    const results = pickNewestFeed(received);
    const fetchedAt = Date.now();
    // 存不進去（空間不足、瀏覽器封鎖網站資料）時仍使用剛下載的獎號
    writeLocal(CACHE_KEY, JSON.stringify({ timestamp: fetchedAt, data: results }));
    return { data: results, source: 'live', fetchedAt };
  } catch {
    // 全部來源失敗，往下改用快取或內建資料
  }

  // 所有來源都失敗：改用舊快取，並標記為離線資料
  const cached = getCachedWinningNumbers();
  if (cached) return { data: cached.data, source: 'cache', fetchedAt: cached.fetchedAt };

  // 完全無快取：回傳內建獎號。不寫入快取，下次開啟時仍會重新嘗試所有來源。
  return { data: FALLBACK_WINNING_NUMBERS, source: 'fallback', fetchedAt: null };
};

export const hasGeminiApiKey = (): boolean => getGeminiApiKey().length > 0;

/**
 * 整理 AI 讀到的發票號碼：允許帶 2 碼英文字軌與空白、連字號（例如「AB-12345678」），
 * 去掉後必須剛好 8 位數字，否則視為沒讀到。
 */
export const normalizeAiInvoiceNumber = (raw: unknown): { invoiceNumber: string; fullNumber?: string } | null => {
  if (typeof raw !== 'string') return null;
  const match = raw.toUpperCase().replace(/[\s\-－]/g, '').match(/^([A-Z]{2})?(\d{8})$/);
  if (!match) return null;
  return match[1] ? { invoiceNumber: match[2], fullNumber: match[1] + match[2] } : { invoiceNumber: match[2] };
};

/** 把 Gemini 的錯誤轉成使用者看得懂、知道下一步的說明 */
export const aiErrorMessage = (error: unknown): string => {
  const status = (error as { status?: number })?.status;
  const text = String((error as { message?: string })?.message ?? '');
  if (/API[ _]key/i.test(text) || status === 401 || status === 403) return 'Gemini API 金鑰無效或沒有權限，請重新確認金鑰，或直接輸入號碼。';
  if (status === 429) return 'Gemini API 的用量已達上限，請稍後再試，或直接輸入號碼。';
  if (status === undefined && error instanceof TypeError) return '連不上 Gemini，請確認網路後再試，或直接輸入號碼。';
  return 'AI 辨識失敗，請重試或直接輸入號碼。';
};

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent';
const GEMINI_TIMEOUT_MS = 60_000;
/** 商家名稱等文字最多保留幾個字 */
const MAX_AI_TEXT = 100;

const GEMINI_PROMPT = '請分析這張台灣統一發票，並提取：發票號碼(8碼)、日期(YYYY/MM/DD)、總金額(數字)、商家名稱。找不到發票號碼或總金額時，該欄位填 null。';

const GEMINI_CONFIG = {
  // 只是從照片讀出號碼與金額，不需要推理；3.6 Flash 預設會用中等思考，調到最低讓掃描更快
  thinkingConfig: { thinkingLevel: 'MINIMAL' },
  responseMimeType: 'application/json',
  responseSchema: {
    type: 'OBJECT',
    properties: {
      invoiceNumber: { type: 'STRING', nullable: true, description: 'Invoice number: 2-letter track prefix (if printed) followed by 8 digits, e.g. AB12345678; null if not found' },
      date: { type: 'STRING', description: 'Date in YYYY/MM/DD format' },
      amount: { type: 'NUMBER', nullable: true, description: 'Total amount; null if not found' },
      storeName: { type: 'STRING', description: 'Store name' },
    },
    required: ['invoiceNumber', 'amount'],
  },
};

/** Gemini 回應的錯誤；status 是 HTTP 狀態碼，見 aiErrorMessage */
class GeminiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'GeminiError';
  }
}

/** 直接呼叫 Gemini API，回傳它產生的文字；沒有內容（例如被安全機制擋下）時是空字串 */
const askGemini = async (jpegBase64: string): Promise<string> => {
  if (!isGeminiKeyFormat(getGeminiApiKey())) throw new GeminiError('API key format is not valid', 400);
  const response = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': getGeminiApiKey() },
    body: JSON.stringify({
      contents: [{ parts: [{ inlineData: { data: jpegBase64, mimeType: 'image/jpeg' } }, { text: GEMINI_PROMPT }] }],
      generationConfig: GEMINI_CONFIG,
    }),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new GeminiError(data?.error?.message ?? `HTTP ${response.status}`, response.status);
  const parts: unknown = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.filter(part => typeof part?.text === 'string' && !part.thought).map(part => part.text).join('');
};

/**
 * 用 Gemini Flash 讀出發票照片的號碼、日期、金額與商家。
 * 照片中沒有發票號碼時回傳 null；連線、金鑰或用量問題會丟出錯誤（見 aiErrorMessage）。
 */
export const analyzeInvoice = async (jpegBase64: string): Promise<InvoiceData | null> => {
  if (!hasGeminiApiKey()) {
    console.warn("未設定 Gemini API Key，跳過 AI 圖片解析。");
    return null;
  }

  const text = await askGemini(jpegBase64);
  if (!text) return null;

  // 內容由 AI 產生，格式不能完全相信：型別不對的欄位不採用，避免畫面無法顯示
  const data = JSON.parse(text) as Record<string, unknown> | null;
  if (!data || typeof data !== 'object') return null;
  const number = normalizeAiInvoiceNumber(data.invoiceNumber);
  if (!number) return null;

  // 找不到金額時用 0，與 QR Code 解析一致（畫面會顯示「無紀錄」）
  return {
    ...number,
    amount: typeof data.amount === 'number' && Number.isFinite(data.amount) ? data.amount : 0,
    // 讀不懂的日期不採用，改為比對最近兩期
    date: typeof data.date === 'string' && parseInvoiceDate(data.date) ? data.date.slice(0, MAX_AI_TEXT) : '',
    storeName: typeof data.storeName === 'string' ? data.storeName.trim().slice(0, MAX_AI_TEXT) || undefined : undefined,
  };
};
