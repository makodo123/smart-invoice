// Type definitions for Google Identity Services
declare const google: any;

export interface GmailMessage {
  id: string;
  snippet: string;
  internalDate: string;
  parsedNumber?: string; // The 8 digits for checking
  fullNumber?: string;   // The full string (e.g. AB-12345678) for display
  subject?: string;
  /** 寄件人信箱（標頭可以偽造，只供使用者核對） */
  from?: string;
  invoices?: InvoiceNumber[];
  attachmentErrors?: number;
  /** 信中的發票號碼超過上限，只採用前面的部分 */
  tooManyInvoices?: boolean;
  /** 信件或附件中標示的發票日期（YYYY/MM/DD），用來判斷期別 */
  invoiceDate?: string;
  /** 需要密碼才能開啟的 PDF 附件數（通常是帳單，不是發票） */
  protectedAttachments?: number;
}

/** 需要重新登入 Gmail。expired：授權過期或被撤銷（HTTP 401）；scope：授權時沒有勾選讀取郵件的權限 */
export class GmailAuthError extends Error {
  kind: 'expired' | 'scope';
  constructor(message = 'Gmail 授權已過期，請重新連結 Gmail。', kind: 'expired' | 'scope' = 'expired') {
    super(message);
    this.name = 'GmailAuthError';
    this.kind = kind;
  }
}

/** Google 登入元件（accounts.google.com 的 script）沒有載入：網路不穩、擋廣告外掛或網路封鎖 Google */
export class GoogleLoginUnavailableError extends Error {
  constructor() {
    super('Google 登入元件尚未載入');
    this.name = 'GoogleLoginUnavailableError';
  }
}

export const GMAIL_SCOPE_MISSING_MESSAGE =
  '授權時沒有勾選讀取 Gmail 郵件的權限，網站讀不到發票通知信。請再按一次「連結 Gmail 並自動對獎」，並在 Google 授權畫面勾選這個權限。';

/** 單一請求最久等待時間（含下載內容），避免一封信卡住整個掃描 */
const REQUEST_TIMEOUT_MS = 30_000;
/** Google 暫時忙碌或用量限制時，等一下再試；仍失敗才算讀取失敗 */
const RETRY_DELAYS_MS = [1000, 3000];

/** 逾時或使用者按下停止時中止請求（較舊的瀏覽器沒有 AbortSignal.any，只套用逾時） */
const requestSignal = (signal?: AbortSignal, timeoutMs = REQUEST_TIMEOUT_MS): AbortSignal => {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : timeout;
};

const gmailFetch = async (url: string, signal?: AbortSignal, attempt = 0): Promise<Response> => {
  signal?.throwIfAborted();
  if (!accessToken) throw new GmailAuthError();
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: requestSignal(signal),
  });
  let isBusy = response.status === 429 || response.status >= 500;
  if (response.status === 401) {
    accessToken = null;
    throw new GmailAuthError();
  }
  if (response.status === 403) {
    // 權限不足（授權時取消勾選讀取郵件）、用量限制、API 未啟用都是 403，且 status 都可能是 PERMISSION_DENIED，
    // 只有權限不足的訊息含 insufficient
    const body = await response.text().catch(() => '');
    if (/insufficient/i.test(body)) {
      accessToken = null;
      throw new GmailAuthError(GMAIL_SCOPE_MISSING_MESSAGE, 'scope');
    }
    isBusy = /rateLimitExceeded/i.test(body);
  }
  if (isBusy && attempt < RETRY_DELAYS_MS.length) {
    await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    return gmailFetch(url, signal, attempt + 1);
  }
  if (!response.ok) {
    // HTTP/2 回應沒有 statusText，所以一定要附上狀態碼
    throw new Error(`Gmail API 錯誤（HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}）`);
  }
  return response;
};

export interface InvoiceNumber {
  parsedNumber: string;
  fullNumber: string;
}

let tokenClient: any;
let accessToken: string | null = null;

const decodeBase64UrlBytes = (data: string): Uint8Array => {
  const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
  const decoded = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
};

/** 信件內文最多讀取的 base64 長度（約 3 MB 文字）：正常的通知信遠小於此，避免超大信件卡住畫面。須為 4 的倍數 */
const MAX_BODY_BASE64 = 4 * 1024 * 1024;

const decodeBase64Url = (data: string): string => {
  try {
    const bytes = decodeBase64UrlBytes(data.slice(0, MAX_BODY_BASE64));
    try {
      // stream：內容被截斷時，最後不完整的字不算錯誤
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: data.length > MAX_BODY_BASE64 });
    } catch {
      return new TextDecoder('latin1').decode(bytes); // 不是 UTF-8 的信件：號碼與字軌仍讀得到
    }
  } catch {
    return '';
  }
};

/** labelled：緊接在「發票號碼」標示後的號碼；loose：文字中所有「2 碼字軌＋8 碼數字」 */
export interface InvoiceNumberMatches {
  labelled: InvoiceNumber[];
  loose: InvoiceNumber[];
}

/** 去掉 HTML 標籤。用 [^<>] 讓內容有大量「<」時也只需掃過一次 */
const stripTags = (html: string): string => html.replace(/<[^<>]*>/g, ' ');

/** 連續空白併成一格：避免惡意信件用大量空白讓下面的比對花費數分鐘、卡住網頁 */
const collapseSpaces = (text: string): string => text.replace(/\s+/g, ' ');

export const findInvoiceNumbers = (text: string): InvoiceNumberMatches => {
  const result: InvoiceNumberMatches = { labelled: [], loose: [] };
  if (!text) return result;
  const normalized = collapseSpaces(text.toUpperCase().replace(/&NBSP;|&#160;/g, ' '));

  // Accept a number without its prefix only when it follows an invoice label.
  for (const match of normalized.matchAll(/(?:電子)?發票(?:字軌)?號碼\s*[:：]?\s*(?:([A-Z]{2})\s*[-－]?\s*)?(\d{8})(?!\d)/g)) {
    result.labelled.push({ parsedNumber: match[2], fullNumber: (match[1] || '') + match[2] });
  }
  // Collect every full number, including a second invoice in the same email.
  for (const match of normalized.matchAll(/(?<![A-Z0-9])([A-Z]{2})\s*[-－]?\s*(\d{8})(?!\d)/g)) {
    result.loose.push({ parsedNumber: match[2], fullNumber: match[1] + match[2] });
  }
  return result;
};

const dedupeInvoices = (list: InvoiceNumber[]): InvoiceNumber[] =>
  [...new Map(list.map(invoice => [invoice.fullNumber, invoice])).values()];

/**
 * 有標示「發票號碼」的號碼時只採用這些，避免把訂單編號等「英文＋8 碼數字」當成發票；
 * 完全沒有標示時（例如 Google Payments 只在附件檔名寫號碼），才採用所有「字軌＋8 碼」。
 */
export const pickInvoiceNumbers = (found: InvoiceNumberMatches[]): InvoiceNumber[] => {
  const loose = found.flatMap(item => item.loose);
  const labelled = found.flatMap(item => item.labelled).map(invoice =>
    invoice.fullNumber === invoice.parsedNumber
      // 標示後只有 8 碼數字時，從同一封信找回它的字軌
      ? loose.find(candidate => candidate.parsedNumber === invoice.parsedNumber) ?? invoice
      : invoice
  );
  return dedupeInvoices(labelled.length > 0 ? labelled : loose);
};

export const extractInvoiceNumbersFromText = (text: string): InvoiceNumber[] => pickInvoiceNumbers([findInvoiceNumbers(text)]);

const toInvoiceDate = (match: RegExpMatchArray | null): string | undefined => {
  if (!match) return undefined;
  const rawYear = Number(match[1]);
  const year = rawYear >= 1911 ? rawYear : rawYear + 1911;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  return `${year}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`;
};

/**
 * 找出「發票日期／開立日期」等標示後的日期，或緊接在發票號碼後面的日期，回傳 YYYY/MM/DD。
 * 支援西元與民國年。
 */
export const extractInvoiceDateFromText = (rawText: string): string | undefined => {
  if (!rawText) return undefined;
  const text = collapseSpaces(rawText);
  const labelled = text.match(/(?:\u767c\u7968|\u958b\u7acb|\u4ea4\u6613|\u6d88\u8cbb)(?:\u65e5\u671f|\u6642\u9593)\s*[:\uff1a]?\s*(\d{3,4})\s*[\/\-.\u5e74]\s*(\d{1,2})\s*[\/\-.\u6708]\s*(\d{1,2})/);
  // 沒有標示時，接受緊接在發票號碼後面的日期（例如 momo：「EQ-32140849 2026-10-19」）
  const afterNumber = text.match(/(?<![A-Za-z0-9])[A-Za-z]{2}\s*[-\uff0d]?\s*\d{8}\s+(\d{4})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?!\d)/);
  return toInvoiceDate(labelled) ?? toInvoiceDate(afterNumber);
};


const extractFilenamesFromHeader = (value: string): string[] => {
  if (!value) return [];
  const names: string[] = [];
  const utf8Match = value.match(/filename\*\s*=\s*([^;]+)/i);
  if (utf8Match && utf8Match[1]) {
    let raw = utf8Match[1].trim();
    raw = raw.replace(/^UTF-8''/i, '').replace(/^"|"$/g, '');
    try {
      names.push(decodeURIComponent(raw));
    } catch {
      names.push(raw);
    }
  }

  const filenameMatch = value.match(/filename\s*=\s*"?([^";]+)"?/i);
  if (filenameMatch && filenameMatch[1]) {
    names.push(filenameMatch[1].trim());
  }

  const nameMatch = value.match(/name\s*=\s*"?([^";]+)"?/i);
  if (nameMatch && nameMatch[1]) {
    names.push(nameMatch[1].trim());
  }

  return names;
};

const getFilenameCandidates = (part: any): string[] => {
  const candidates: string[] = [];
  if (part?.filename) candidates.push(part.filename);

  const headers = Array.isArray(part?.headers) ? part.headers : [];
  for (const header of headers) {
    if (!header || typeof header.name !== 'string' || typeof header.value !== 'string') continue;
    const headerName = header.name.toLowerCase();
    if (headerName === 'content-disposition' || headerName === 'content-type') {
      candidates.push(...extractFilenamesFromHeader(header.value));
    }
  }

  return candidates.filter(Boolean);
};

const findInvoicesInPayloadFilenames = (payload: any): InvoiceNumberMatches[] => {
  if (!payload) return [];
  const matches: InvoiceNumberMatches[] = [];
  const stack: any[] = [payload];
  while (stack.length > 0) {
    const part = stack.pop();
    if (!part) continue;
    if (Array.isArray(part.parts)) stack.push(...part.parts);
    for (const name of getFilenameCandidates(part)) {
      matches.push(findInvoiceNumbers(name));
    }
  }
  return matches;
};

const getPayloadTexts = (payload: any): string[] => {
  if (!payload) return [];
  const texts: string[] = [];
  const stack: any[] = [payload];
  while (stack.length > 0) {
    const part = stack.pop();
    if (!part) continue;
    if (Array.isArray(part.parts)) stack.push(...part.parts);
    const mimeType = part.mimeType || '';
    const data = part.body?.data;
    if (data && (mimeType.startsWith('text/plain') || mimeType.startsWith('text/html'))) {
      texts.push(stripTags(decodeBase64Url(data)).replace(/&nbsp;|&#160;/gi, ' '));
    }
  }
  return texts;
};

const findInvoicesInPayloadText = (payload: any): InvoiceNumberMatches[] => {
  if (!payload) return [];
  const matches: InvoiceNumberMatches[] = [];
  const stack: any[] = [payload];
  while (stack.length > 0) {
    const part = stack.pop();
    if (!part) continue;
    if (Array.isArray(part.parts)) stack.push(...part.parts);
    const mimeType = part.mimeType || '';
    const data = part.body?.data;
    if (data && (mimeType.startsWith('text/plain') || mimeType.startsWith('text/html'))) {
      const decoded = decodeBase64Url(data);
      matches.push(findInvoiceNumbers(stripTags(decoded)));
    }
  }
  return matches;
};

export const extractInvoiceNumbersFromMessage = (subject: string, snippet: string, payload: any): InvoiceNumber[] =>
  pickInvoiceNumbers([
    ...findInvoicesInPayloadText(payload),
    ...findInvoicesInPayloadFilenames(payload),
    findInvoiceNumbers(subject),
    findInvoiceNumbers(snippet),
  ]);

const getPdfParts = (payload: any): any[] => {
  if (!payload) return [];
  const pdfParts: any[] = [];
  const stack = [payload];
  while (stack.length) {
    const part = stack.pop();
    if (!part) continue;
    if (Array.isArray(part.parts)) stack.push(...part.parts);
    const names = getFilenameCandidates(part);
    if (part.mimeType?.toLowerCase() === 'application/pdf' || names.some(name => /\.pdf$/i.test(name))) {
      pdfParts.push(part);
    }
  }
  return pdfParts;
};

/** PDF 附件大小上限；發票與帳單通常不到 1 MB */
const MAX_PDF_BYTES = 15 * 1024 * 1024;
/** 每封信最多讀幾個 PDF、總共花多久；避免一封塞滿附件的惡意信件拖住整個掃描 */
const MAX_PDFS_PER_MESSAGE = 10;
const MESSAGE_PDF_TIME_LIMIT_MS = 20_000;
/** 每封信最多採用幾張發票；避免大量假號碼讓畫面當掉 */
export const MAX_INVOICES_PER_MESSAGE = 100;

const extractPdfInvoices = async (messageId: string, payload: any, signal?: AbortSignal): Promise<{ invoices: InvoiceNumber[]; errors: number; protectedCount: number; invoiceDate?: string }> => {
  const pdfParts = getPdfParts(payload);
  if (pdfParts.length === 0) return { invoices: [], errors: 0, protectedCount: 0 };
  const { extractInvoicesFromPdf } = await import('./pdfInvoices.ts');
  const invoices: InvoiceNumber[] = [];
  let invoiceDate: string | undefined;
  // 超過數量的附件沒有讀，算成讀取失敗讓使用者知道
  let errors = Math.max(0, pdfParts.length - MAX_PDFS_PER_MESSAGE);
  let protectedCount = 0;
  const pdfSignal = requestSignal(signal, MESSAGE_PDF_TIME_LIMIT_MS);
  for (const part of pdfParts.slice(0, MAX_PDFS_PER_MESSAGE)) {
    signal?.throwIfAborted();
    try {
      if (part.body?.size > MAX_PDF_BYTES) throw new Error('PDF attachment is too large');
      let data = part.body?.data;
      if (!data && part.body?.attachmentId) {
        const response = await gmailFetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}/attachments/${encodeURIComponent(part.body.attachmentId)}`,
          pdfSignal,
        );
        data = (await response.json()).data;
      }
      if (!data) throw new Error('PDF attachment has no data');
      const pdf = await extractInvoicesFromPdf(decodeBase64UrlBytes(data), pdfSignal);
      if (pdf.passwordProtected) {
        protectedCount++;
        continue;
      }
      invoices.push(...pdf.invoices);
      invoiceDate ??= pdf.invoiceDate;
    } catch (error) {
      if (error instanceof GmailAuthError) throw error;
      console.warn('Unable to read an invoice PDF attachment', error);
      errors++;
    }
  }
  return { invoices, errors, protectedCount, invoiceDate };
};

const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

/** cancelled：使用者關閉視窗或按取消；popup_blocked：瀏覽器擋下登入視窗；scope_not_granted：沒有勾選讀取郵件 */
export type LoginFailure = 'cancelled' | 'popup_blocked' | 'scope_not_granted' | 'unknown';

/**
 * 建立 Google OAuth 2.0 Token Client。
 * Google 登入元件沒有載入時丟出 GoogleLoginUnavailableError。
 */
export const initTokenClient = (
  clientId: string,
  callback: (token: string) => void,
  onError?: (reason: LoginFailure) => void,
) => {
  const oauth2 = (window as any).google?.accounts?.oauth2;
  if (!oauth2) throw new GoogleLoginUnavailableError();

  tokenClient = oauth2.initTokenClient({
    client_id: clientId,
    scope: GMAIL_SCOPE,
    callback: (response: any) => {
      if (response?.error) {
        onError?.(response.error === 'access_denied' ? 'cancelled' : 'unknown');
        return;
      }
      if (!response?.access_token) return;
      // Google 授權畫面可以個別取消勾選權限，沒有讀取郵件的權限就無法對獎
      if (typeof oauth2.hasGrantedAllScopes === 'function' && !oauth2.hasGrantedAllScopes(response, GMAIL_SCOPE)) {
        onError?.('scope_not_granted');
        return;
      }
      accessToken = response.access_token;
      callback(response.access_token);
    },
    error_callback: (error: any) => {
      const type = error?.type;
      onError?.(type === 'popup_closed' ? 'cancelled' : type === 'popup_failed_to_open' ? 'popup_blocked' : 'unknown');
    },
  });
};

/**
 * Trigger the login popup
 */
export const requestAccessToken = () => {
  if (tokenClient) {
    tokenClient.requestAccessToken();
  } else {
    throw new Error("Token client not initialized");
  }
};

const REVOKE_TIMEOUT_MS = 5000;

/** Remove the in-memory token and revoke the user's consent with Google. */
export const revokeAccessToken = async (): Promise<void> => {
  const token = accessToken;
  accessToken = null;
  if (!token || !(window as any).google) return;

  await new Promise<void>((resolve, reject) => {
    // 離線時 Google 元件可能不會回應
    const timer = setTimeout(() => reject(new Error('Revoke timed out')), REVOKE_TIMEOUT_MS);
    google.accounts.oauth2.revoke(token, (response: any) => {
      clearTimeout(timer);
      if (response?.error) {
        reject(new Error(response.error_description || response.error));
        return;
      }
      resolve();
    });
  });
};

/**
 * Fetch list of messages with a custom query using pagination
 * @param query The Gmail search query (e.g. "label:電子發票 after:...")
 * @param maxCount Maximum number of emails to fetch (safety limit)
 */
export const fetchInvoiceEmails = async (query: string, maxCount: number = 200, signal?: AbortSignal): Promise<GmailMessage[]> => {
  const encodedQuery = encodeURIComponent(query);
  let messages: GmailMessage[] = [];
  let nextPageToken: string | undefined = undefined;
  
  // Pagination loop
  do {
    // A smaller page keeps scans responsive while remaining below Gmail's 500 limit.
    const currentMax = Math.min(100, maxCount - messages.length);
    
    let url = `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodedQuery}&maxResults=${currentMax}`;
    if (nextPageToken) {
      url += `&pageToken=${nextPageToken}`;
    }

    const response = await gmailFetch(url, signal);
    const data = await response.json();
    
    if (data.messages && Array.isArray(data.messages)) {
      messages = [...messages, ...data.messages];
    }

    nextPageToken = data.nextPageToken;

    // Safety break if we exceed the requested maxCount
    if (messages.length >= maxCount) break;

  } while (nextPageToken);

  return messages;
};

/** 只取信箱、不取顯示名稱：名稱可以隨意填寫，例如填成「財政部」 */
export const senderAddress = (from: unknown): string | undefined => {
  if (typeof from !== 'string') return undefined;
  return (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim() || undefined;
};

/**
 * Fetch details for a specific message and try to extract the invoice number
 */
export const fetchMessageDetails = async (messageId: string, signal?: AbortSignal): Promise<GmailMessage> => {
  const response = await gmailFetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}?format=full`, signal);
  const data = await response.json();
  const snippet = data.snippet || '';
  const internalDate = data.internalDate;

  const headers = data.payload?.headers || [];
  const subjectHeader = headers.find((h: any) => h.name?.toLowerCase() === 'subject');
  const subject = subjectHeader ? subjectHeader.value : '\u7121\u4e3b\u65e8';
  const from = senderAddress(headers.find((h: any) => h.name?.toLowerCase() === 'from')?.value);
  const textInvoices = extractInvoiceNumbersFromMessage(subject, snippet, data.payload);
  const pdf = await extractPdfInvoices(messageId, data.payload, signal);
  const allInvoices = dedupeInvoices([...textInvoices, ...pdf.invoices]);
  const invoices = allInvoices.slice(0, MAX_INVOICES_PER_MESSAGE);
  const invoiceDate = [...getPayloadTexts(data.payload), subject, snippet]
    .map(extractInvoiceDateFromText)
    .find(Boolean) ?? pdf.invoiceDate;

  return {
    id: messageId,
    snippet,
    internalDate,
    subject,
    from,
    invoices,
    attachmentErrors: pdf.errors,
    tooManyInvoices: allInvoices.length > invoices.length,
    protectedAttachments: pdf.protectedCount,
    invoiceDate,
    parsedNumber: invoices[0]?.parsedNumber,
    fullNumber: invoices[0]?.fullNumber
  };
};
