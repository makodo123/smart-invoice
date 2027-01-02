import React, { useState, useRef, useEffect } from 'react';
import { WinningNumbers, CheckResult, HistoryItem, PrizeType, InvoiceData } from '../types';
import { checkAgainstPeriods, needsFullNumber, pickBestResult, resultLabel } from '../utils/checkLogic';
import { aiErrorMessage, analyzeInvoice, hasGeminiApiKey, hasBuiltInGeminiApiKey, getGeminiApiKey, isGeminiKeyFormat, setUserGeminiApiKey } from '../services/gemini';
import { toFullInvoiceNumber } from '../utils/cloudPrizes';
import { compressImage, UnreadableImageError } from '../utils/imageUtils';
import { toInvoiceDigits } from '../utils/invoiceInput';
import { MAX_LIST_LENGTH, parseInvoiceList } from '../utils/invoiceList';
import { readLocal, writeLocal } from '../utils/localStore';
import { getHistory, removeHistoryItem, saveHistoryItem, saveInvoiceData, upsertTypedHistoryItem } from '../utils/storage';
import { estimateNetPrize, OFFICIAL_CLAIM_INFO_URL } from '../utils/prize';
import { decodeQRFromImage, NOT_INVOICE_QR_HINT, parseTaiwanInvoiceQR } from '../utils/qrScanner';
import { drawStatus, formatMonthDay, formatShortDate, getClaimablePeriods, getClaimWindow, getComparePeriods, isClaimExpired, keepInvoicesHint, nextPeriodAfter, parseInvoiceDate, shortPeriods } from '../utils/period';
import { drawDayEvent } from '../utils/calendar';
import { siteUrl } from '../utils/siteUrl';
import { QrScannerModal } from './QrScannerModal';
import BatchCheck from './BatchCheck';
import CalendarLinks from './CalendarLinks';
import ClaimPlaces from './ClaimPlaces';
import CloudCheckLine from './CloudCheckLine';

interface Props {
  winningNumbersList: WinningNumbers[];
  selectedIndex: number;
  /** 重新下載獎號 */
  onRefresh?: () => void;
  /** 大於 0 時打開掃描視窗；每次從桌面圖示的捷徑開啟就會增加 */
  scanRequest?: number;
  /** 在「紀錄」按下「輸入 8 碼」的那一筆；每次按都是新的物件 */
  confirmRequest?: { item: HistoryItem } | null;
}

type Notice = { tone: 'info' | 'warn' | 'error'; text: string };

const NOTICE_STYLES: Record<Notice['tone'], string> = {
  info: 'bg-blue-50 text-blue-800 border-blue-200',
  warn: 'bg-amber-50 text-amber-800 border-amber-200',
  error: 'bg-red-50 text-red-700 border-red-200',
};

const GEMINI_KEY_HELP_URL = 'https://aistudio.google.com/apikey';

const isBigPrize = (res: CheckResult) =>
  !res.isPartial && [PrizeType.Special, PrizeType.Grand, PrizeType.First].includes(res.prizeType);

// 連續對獎預設開啟；舊名稱（quick3_mode）的設定不沿用
const QUICK_MODE_KEY = 'continuous_check_mode';

/** 連續打字中間停超過這個時間，就當成另一張發票 */
const STREAK_GAP_MS = 2500;
/** 打滿 8 個數字後停這麼久，就問是不是同一張發票 */
const STREAK_PAUSE_MS = 800;
/** 沒有停頓、一個一個打進來的數字；historyIds 是其中每 3 碼存下的紀錄 */
const EMPTY_STREAK = { digits: '', at: 0, historyIds: [] as string[] };

const readQuickMode = () => readLocal(QUICK_MODE_KEY) !== 'false';

/** 只和已過領獎期限的期別相同：不能領獎，不必再核對完整號碼 */
const isExpiredMatch = (result: CheckResult | null): boolean =>
  Boolean(result?.isMatch && result.period && isClaimExpired(result.period));

const CheckSection: React.FC<Props> = ({ winningNumbersList, selectedIndex, onRefresh, scanRequest = 0, confirmRequest = null }) => {
  const [inputNum, setInputNum] = useState('');
  // 目前畫面上的對獎結果屬於哪個號碼（連續對獎時，輸入下一張的途中仍顯示上一張的結果）
  const [checkedNumber, setCheckedNumber] = useState('');
  const [quickMode, setQuickMode] = useState(readQuickMode);
  // 連續對獎：末 3 碼對中，等使用者輸入這張發票的完整 8 碼
  const [pendingWin, setPendingWin] = useState<{ number: string; historyId: string; periods: string[] } | null>(null);
  // 連續對獎時直接打了完整 8 碼（被拆成末 3 碼各別對獎）：詢問是不是同一張發票
  const [fullNumberPrompt, setFullNumberPrompt] = useState<{ number: string; historyIds: string[]; win: CheckResult | null } | null>(null);
  const streak = useRef(EMPTY_STREAK);
  const streakTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [results, setResults] = useState<CheckResult[]>([]);
  const [scannedData, setScannedData] = useState<InvoiceData | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [hasApiKey, setHasApiKey] = useState(() => hasGeminiApiKey());
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [aiKeyInput, setAiKeyInput] = useState(() => (hasBuiltInGeminiApiKey() ? '' : getGeminiApiKey()));
  /** 一次對多張；text 是直接貼在輸入框的內容，沒有就是空的。null 表示沒有打開 */
  const [batch, setBatch] = useState<{ text: string } | null>(null);
  /** 輸入的號碼有英文字軌：除了一般獎項，也要比對雲端發票專屬獎 */
  const [cloudNumber, setCloudNumber] = useState<string | null>(null);
  const [cloudWon, setCloudWon] = useState(false);
  /** 打字時先打的 2 個英文字；接下來要等打滿 8 碼才對獎 */
  const [typedPrefix, setTypedPrefix] = useState('');
  /** 上傳的照片沒有 QR Code，這時才需要 AI 辨識 */
  const [photoWithoutQr, setPhotoWithoutQr] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const comparePeriods = getComparePeriods(winningNumbersList, selectedIndex);
  const isReady = winningNumbersList.length > 0;
  const result = pickBestResult(results);
  const otherResults = results.filter(item => item !== result);
  /** 連續對獎輸入的號碼沒中：只顯示一行結果，不用大卡片 */
  const isPlainMiss = Boolean(quickMode && !scannedData && result && !result.isMatch && !result.periodUnknown);
  const upcoming = isReady ? nextPeriodAfter(winningNumbersList[0].period) : null;
  const keepHint = isReady ? keepInvoicesHint(winningNumbersList[0].period) : null;
  const upcomingStatus = upcoming ? drawStatus(upcoming.drawDate) : null;
  // 開獎當天號碼通常下午才公布，當天仍提醒該期發票要等開獎
  const upcomingNotDrawn = upcomingStatus === 'upcoming' || upcomingStatus === 'today';

  // 從桌面圖示的「掃描」捷徑開啟：獎號準備好就打開掃描視窗
  useEffect(() => {
    if (scanRequest > 0 && isReady) setIsScannerOpen(true);
  }, [scanRequest, isReady]);

  // 從「紀錄」按「輸入 8 碼」：等使用者輸入那張發票的完整號碼
  useEffect(() => {
    if (!confirmRequest) return;
    const { item } = confirmRequest;
    startCloudCheck(null);
    resetStreak();
    setScannedData(null);
    setNotice(null);
    setInputNum('');
    setCheckedNumber(item.number);
    setResults([item.result]);
    setPendingWin({ number: item.number, historyId: item.id, periods: item.result.period ? [item.result.period] : [] });
    // 從「紀錄」切過來要等分頁顯示後才能移動游標
    const timer = setTimeout(() => inputRef.current?.focus(), 100);
    return () => clearTimeout(timer);
  }, [confirmRequest]);

  useEffect(() => () => clearTimeout(streakTimer.current), []);

  // 獎號更新或切換期別時重新對獎
  useEffect(() => {
    if (checkedNumber.length >= 3 && isReady) {
      // 等待輸入完整號碼時切換期別，仍要保留對中的那一期
      setResults(checkAgainstPeriods(checkedNumber, winningNumbersList, selectedIndex, scannedData?.date, pendingWin?.periods));
    }
  }, [winningNumbersList, selectedIndex]);

  const saveTypedNumber = (num: string, checks: CheckResult[]) => {
    const best = pickBestResult(checks);
    if (!best) return;
    upsertTypedHistoryItem({
      id: `${Date.now()}`, number: num, timestamp: Date.now(), result: best, latestPeriod: winningNumbersList[0].period,
      source: 'manual', checkedPeriods: checks.flatMap(item => (item.period ? [item.period] : [])),
    });
  };

  /** 連續對獎的紀錄每筆都是一張發票，不像一般模式會把補字、退格合併成同一筆 */
  const recordQuickNumber = (num: string, checks: CheckResult[]): string | null => {
    const best = pickBestResult(checks);
    if (!best) return null;
    const id = `${Date.now()}-${num}`;
    saveHistoryItem({
      id, number: num, timestamp: Date.now(), result: best, latestPeriod: winningNumbersList[0].period,
      source: 'manual', checkedPeriods: checks.flatMap(item => (item.period ? [item.period] : [])),
    });
    return id;
  };

  // 一般模式：手動輸入停頓後自動存入歷史紀錄（掃描結果在掃描時就已存檔）
  useEffect(() => {
    if (quickMode || pendingWin || scannedData || inputNum.length < 3 || !isReady) return;

    const timer = setTimeout(() => {
      saveTypedNumber(inputNum, checkAgainstPeriods(inputNum, winningNumbersList, selectedIndex));
    }, 1000);

    return () => clearTimeout(timer);
  }, [inputNum, winningNumbersList, selectedIndex, scannedData, quickMode, pendingWin]);

  const handleManualCheck = (num: string) => {
    setInputNum(num);
    setScannedData(null); // Clear scanned details on manual input
    setNotice(null);
    if (num.length >= 3 && isReady) {
      setResults(checkAgainstPeriods(num, winningNumbersList, selectedIndex));
      setCheckedNumber(num);
    } else {
      setResults([]);
      setCheckedNumber('');
    }
  };

  const startCloudCheck = (fullNumber: string | null) => {
    setCloudNumber(fullNumber);
    setCloudWon(false);
    setTypedPrefix('');
  };

  const handleInputChange = (raw: string) => {
    const num = toInvoiceDigits(raw);
    const letters = raw.normalize('NFKC').match(/[A-Za-z]/g)?.join('').toUpperCase() ?? '';
    // 貼上「EJ00039256」：英文字軌不顯示在輸入框，但要留下來比對專屬獎
    const pasted = letters && num.length === 8 ? toFullInvoiceNumber(raw) : null;
    // 一個一個打：每次只會多一個英文字，記下最後兩個
    const prefix = letters && !num ? (typedPrefix + letters).slice(-2) : num && typedPrefix.length === 2 ? typedPrefix : '';
    const typed = prefix.length === 2 && num.length === 8 ? prefix + num : null;
    const holding = prefix.length === 2 && num.length < 8;
    if (pasted || typed) startCloudCheck(pasted ?? typed);
    else {
      // 連續對獎打下一張的途中，保留上一張的專屬獎結果
      const startsNewCheck = holding || !quickMode || (pendingWin ? num.length === 8 : num.length >= 3);
      if (startsNewCheck) startCloudCheck(null);
      setTypedPrefix(prefix);
    }

    if (holding) {
      // 知道是完整號碼，不能每 3 碼就拆開對獎
      resetStreak();
      setScannedData(null);
      setNotice(null);
      setResults([]);
      setCheckedNumber('');
      setInputNum(num);
    } else if (quickMode || pendingWin) handleQuickInput(num);
    else handleManualCheck(num);
  };

  const resetStreak = () => {
    clearTimeout(streakTimer.current);
    streak.current = EMPTY_STREAK;
    setFullNumberPrompt(null);
  };

  /**
   * 連續對獎打滿 3 碼就清空，直接打完整 8 碼會被拆開、漏掉中獎。
   * 所以另外記下連續打的數字，滿 8 個時用完整號碼對一次：對中馬上提示，沒中則等停頓時才問，不打擾一直打末 3 碼的人。
   */
  const trackStreak = (num: string) => {
    clearTimeout(streakTimer.current);
    const typedOne = num.length === inputNum.length + 1 && num.startsWith(inputNum);
    if (!typedOne) {
      streak.current = EMPTY_STREAK;
      return;
    }
    const now = Date.now();
    const previous = now - streak.current.at <= STREAK_GAP_MS ? streak.current : EMPTY_STREAK;
    const digits = previous.digits + num.slice(-1);
    const { historyIds } = previous;
    streak.current = { digits, at: now, historyIds };
    if (digits.length !== 8) return;
    const best = pickBestResult(checkAgainstPeriods(digits, winningNumbersList, selectedIndex));
    const win = best?.isMatch && !isExpiredMatch(best) ? best : null;
    if (win) setFullNumberPrompt({ number: digits, historyIds, win });
    else if (!pendingWin) streakTimer.current = setTimeout(() => setFullNumberPrompt({ number: digits, historyIds, win: null }), STREAK_PAUSE_MS);
  };

  /** 確定是同一張發票：刪掉拆開的紀錄，改成一般模式用完整號碼對獎 */
  const acceptFullNumber = () => {
    if (!fullNumberPrompt) return;
    const { number, historyIds } = fullNumberPrompt;
    const history = getHistory();
    historyIds.filter(id => !history.find(item => item.id === id)?.claimedAt).forEach(removeHistoryItem);
    resetStreak();
    setPendingWin(null);
    setQuickMode(false);
    writeLocal(QUICK_MODE_KEY, 'false');
    handleManualCheck(number);
    setNotice({ tone: 'info', text: '已關閉「連續對獎」，可以直接輸入完整 8 碼。只想輸入末 3 碼時，再勾選「連續對獎」。' });
    inputRef.current?.focus();
  };

  /**
   * 連續對獎：輸入末 3 碼就對獎並記錄、清空輸入框。沒對中直接打下一張；
   * 對中（可能更高獎或疑似特別獎）時，等使用者輸入這張發票的完整 8 碼確認，再取代末 3 碼那筆紀錄；
   * 若末 3 碼不一致，可能是其中一次打錯，兩筆都保留，不會弄丟對中的那筆。
   * 輸入途中保留上一張的結果；貼上完整號碼時直接對完整號碼。
   */
  const handleQuickInput = (num: string) => {
    setScannedData(null);
    setNotice(null);
    trackStreak(num);
    const complete = pendingWin ? num.length === 8 : num.length >= 3;
    if (!complete || !isReady) {
      setInputNum(num);
      return;
    }

    const checks = checkAgainstPeriods(num, winningNumbersList, selectedIndex, undefined, pendingWin?.periods);
    setResults(checks);
    setCheckedNumber(num);
    setInputNum('');

    if (pendingWin) {
      if (!num.endsWith(pendingWin.number)) {
        setNotice({ tone: 'warn', text: `完整號碼 ${num} 的末 ${pendingWin.number.length} 碼是 ${num.slice(-pendingWin.number.length)}，和剛才對中的 ${pendingWin.number} 不同，請確認有沒有打錯。${pendingWin.number} 那筆仍保留在「紀錄」。` });
      } else {
        removeHistoryItem(pendingWin.historyId);
      }
      recordQuickNumber(num, checks);
      setPendingWin(null);
      resetStreak();
      return;
    }

    const historyId = recordQuickNumber(num, checks);
    if (historyId) streak.current = { ...streak.current, historyIds: [...streak.current.historyIds, historyId] };
    // 已經在打下一張：沒中的詢問收起來，對中的留到使用者處理
    setFullNumberPrompt(prompt => (prompt?.win ? prompt : null));
    if (num.length === 3 && historyId && needsFullNumber(pickBestResult(checks))) {
      setPendingWin({
        number: num, historyId,
        periods: checks.filter(needsFullNumber).flatMap(item => (item.period ? [item.period] : [])),
      });
    }
  };

  /** 手邊沒有發票可核對：末 3 碼那筆紀錄保留（至少六獎／請輸入 8 碼確認），繼續下一張 */
  const skipPendingWin = () => {
    resetStreak();
    setPendingWin(null);
    setInputNum('');
    inputRef.current?.focus();
  };

  const toggleQuickMode = () => {
    const next = !quickMode;
    setQuickMode(next);
    writeLocal(QUICK_MODE_KEY, String(next));
    startCloudCheck(null);
    resetStreak();
    setInputNum('');
    setPendingWin(null);
    setResults([]);
    setCheckedNumber('');
    setScannedData(null);
    inputRef.current?.focus();
  };

  /** 在輸入框貼上多個號碼時，改用「一次對多張」；只有一個號碼照原本的方式處理 */
  const handlePaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData('text');
    if (text.length > MAX_LIST_LENGTH) {
      e.preventDefault();
      setNotice({ tone: 'warn', text: '貼上的內容太多，沒有對獎。請只貼上發票號碼，或分次貼上。' });
      return;
    }
    if (parseInvoiceList(text).numbers.length < 2) return;
    e.preventDefault();
    setInputNum('');
    setNotice(null);
    startCloudCheck(null);
    setBatch({ text });
  };

  // 按 Enter 後全選號碼，下一張直接輸入即可取代
  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // 位數不夠時還不會對獎，說明還要輸入幾碼
    if (inputNum && pendingWin) {
      setNotice({ tone: 'info', text: `請輸入完整 8 碼，目前是 ${inputNum.length} 碼。` });
      return;
    }
    if (inputNum && inputNum.length < 3) {
      setNotice({ tone: 'info', text: '請至少輸入發票號碼的末 3 碼。' });
      return;
    }
    inputRef.current?.select();
  };

  const clearInput = () => {
    startCloudCheck(null);
    resetStreak();
    setInputNum('');
    setPendingWin(null);
    setCheckedNumber('');
    setResults([]);
    setScannedData(null);
    setNotice(null);
    inputRef.current?.focus();
  };

  /** 掃描成功：依發票日期對獎並存檔，回傳結果給連續掃描清單 */
  const handleScanSuccess = (scanned: InvoiceData): CheckResult | null => {
    startCloudCheck(null);
    setPhotoWithoutQr(false);
    // 不存在的日期（例如 QR Code 內容損壞）當作沒有日期，改為比對最近兩期
    const data = { ...scanned, date: parseInvoiceDate(scanned.date) ? scanned.date : '' };
    const checks = checkAgainstPeriods(data.invoiceNumber, winningNumbersList, selectedIndex, data.date);
    const best = pickBestResult(checks);
    // 連續對獎時輸入框留給下一張；號碼顯示在結果卡片上
    setInputNum(quickMode ? '' : data.invoiceNumber);
    resetStreak();
    setPendingWin(null);
    setCheckedNumber(data.invoiceNumber);
    setScannedData(data);
    setResults(checks);
    setNotice(null);
    if (!best) return null;

    saveHistoryItem({
      id: `${Date.now()}-${data.invoiceNumber}`, number: data.invoiceNumber, timestamp: Date.now(), result: best, latestPeriod: winningNumbersList[0]?.period,
      source: 'scan', invoiceDate: data.date || undefined,
      checkedPeriods: checks.flatMap(item => (item.period ? [item.period] : [])),
    });
    saveInvoiceData({
      ...data,
      period: best.period,
      prize: resultLabel(best),
      prizeAmount: best.isMatch && !best.isPartial ? best.amount : 0,
    });
    return best;
  };

  /** AI 圖片辨識；回傳 null 時 message 說明原因 */
  const recognizeWithAi = async (file: File, isCancelled?: () => boolean): Promise<{ result: CheckResult | null; message?: string }> => {
    if (!hasApiKey) return { result: null, message: '未設定 Gemini API 金鑰，無法使用 AI 圖片辨識。' };
    if (!navigator.onLine) return { result: null, message: '目前離線，AI 圖片辨識需要網路。請改掃描 QR Code 或直接輸入號碼。' };
    try {
      const base64Data = await compressImage(file, 1024, 0.8);
      const data = await analyzeInvoice(base64Data);
      if (isCancelled?.()) return { result: null };
      if (data?.invoiceNumber) return { result: handleScanSuccess(data) };
      return { result: null, message: 'AI 圖片辨識沒有找到發票號碼，請直接輸入號碼。' };
    } catch (err) {
      console.error(err);
      return { result: null, message: err instanceof UnreadableImageError ? err.message : aiErrorMessage(err) };
    }
  };

  const handleFallbackToAi = async (file: File, isCancelled: () => boolean) => {
    setIsScanning(true);
    const { message } = await recognizeWithAi(file, isCancelled);
    if (message && !isCancelled()) setNotice({ tone: 'warn', text: message });
    setIsScanning(false);
    return message ?? null;
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!isReady) {
      setNotice({ tone: 'info', text: '請先等待中獎號碼載入。' });
      return;
    }

    setIsScanning(true);
    startCloudCheck(null);
    setResults([]);
    setScannedData(null);
    setInputNum('');
    setNotice(null);

    try {
      // 1. 優先辨識電子發票 QR Code
      const qrText = await decodeQRFromImage(file);
      if (qrText) {
        const parsed = parseTaiwanInvoiceQR(qrText);
        if (parsed?.data && parsed.data.invoiceNumber) {
          handleScanSuccess(parsed.data);
          return;
        } else if (parsed?.isRightSide) {
          setNotice({ tone: 'warn', text: '照片中只讀到發票「右側」的明細 QR Code，請改拍「左側」QR Code。' });
          return;
        } else if (!parsed && !hasApiKey) {
          setNotice({ tone: 'warn', text: `${NOT_INVOICE_QR_HINT}也可以直接輸入號碼。` });
          return;
        }
      }

      // 2. 若無 QR Code：沒有金鑰就提示手動輸入
      if (!hasApiKey) {
        setNotice({ tone: 'warn', text: '照片中找不到電子發票 QR Code。請靠近發票「左側」QR Code 重拍，或直接輸入號碼。發票上沒有 QR Code 時，可以在下方啟用 AI 圖片辨識。' });
        setPhotoWithoutQr(true);
        return;
      }

      // 3. 有 Gemini API Key 時進行 AI 備援辨識
      const { message } = await recognizeWithAi(file);
      if (message) setNotice({ tone: 'warn', text: message });
    } catch (err) {
      console.error(err);
      setNotice(err instanceof UnreadableImageError
        ? { tone: 'warn', text: err.message }
        : { tone: 'error', text: '讀取照片失敗，請再試一次，或直接輸入號碼。' });
    } finally {
      setIsScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const saveAiKey = () => {
    if (aiKeyInput.trim() && !isGeminiKeyFormat(aiKeyInput)) {
      setNotice({ tone: 'warn', text: '金鑰格式不對，只會有英文、數字和符號。請從 Google AI Studio 重新複製，再貼上一次。' });
      return;
    }
    setNotice(null);
    setUserGeminiApiKey(aiKeyInput);
    setHasApiKey(hasGeminiApiKey());
    setShowAiSettings(false);
  };

  const getResultColor = (res: CheckResult) => {
    if (isExpiredMatch(res)) return 'bg-gray-100 text-gray-600 border border-gray-200';
    if (res.isPartial) return 'bg-orange-100 text-orange-800 border-2 border-orange-300';
    if (res.periodUnknown) return 'bg-slate-100 text-slate-700 border border-slate-200';
    switch (res.prizeType) {
      case PrizeType.Special:
      case PrizeType.Grand:
      case PrizeType.First:
        return 'bg-red-600 text-white';
      case PrizeType.None:
        return 'bg-gray-100 text-gray-600';
      default:
        return 'bg-yellow-400 text-yellow-900';
    }
  };

  const resultHeadline = (res: CheckResult) => {
    if (isExpiredMatch(res)) return '⌛ 已過領獎期限';
    if (res.isPartial) return '⚠️ 疑似中獎';
    if (res.mayBeHigher) return `🎉 至少中${res.prizeType.split(' ')[0]}！`;
    return '🎉 恭喜中獎！';
  };

  return (
    <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100">
      <h2 className="text-xl font-bold text-gray-800 mb-3 flex items-center">
        <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2 text-indigo-600"><path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
        快速對獎
      </h2>
      {!isReady && (
        <p className="text-sm text-gray-500 bg-gray-50 rounded-lg px-3 py-2 mb-4 flex items-center gap-2" role="status">
          <span className="inline-block w-4 h-4 border-2 border-gray-300 border-t-indigo-500 rounded-full animate-spin" aria-hidden="true" />
          正在載入中獎號碼，載入完成就能對獎…
        </p>
      )}
      {upcoming && (upcomingStatus === 'today' || upcomingStatus === 'drawn') && (
        <p className="text-sm text-indigo-700 bg-indigo-50 rounded-lg px-3 py-2 mb-4">
          {upcomingStatus === 'today' ? (
            `今天（${formatMonthDay(upcoming.drawDate)}）是 ${upcoming.period} 開獎日，號碼通常下午公布；公布後幾小時內，重新開啟網站就會看到新號碼，${upcoming.monthsLabel}的發票到時再對。`
          ) : (
            <>
              {upcoming.period} 已於 {formatMonthDay(upcoming.drawDate)} 開獎，但還沒有這期的獎號。
              {onRefresh && <button type="button" onClick={onRefresh} className="ml-1 py-1.5 underline font-bold hover:opacity-80">更新號碼</button>}
            </>
          )}
        </p>
      )}

      {/* 手機：輸入框、結果、掃描按鈕由上到下；較寬的畫面輸入框和按鈕並排，結果在下一列 */}
      <div className="flex flex-col md:grid md:grid-cols-[minmax(0,1fr)_auto] gap-3 mb-4">
        <form onSubmit={handleManualSubmit} className="relative">
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label="發票號碼"
            value={inputNum}
            onChange={(e) => {
              handleInputChange(e.target.value);
            }}
            onPaste={handlePaste}
            onFocus={(e) => e.currentTarget.select()}
            placeholder={pendingWin ? '輸入完整 8 碼' : quickMode ? '輸入末 3 碼' : '輸入末 3 碼或完整 8 碼'}
            className="w-full text-center text-3xl font-mono tracking-widest py-4 rounded-xl border-2 border-indigo-100 focus:border-indigo-500 focus:ring focus:ring-indigo-200 transition-all outline-none text-gray-700 placeholder:text-xl placeholder:text-gray-500"
            disabled={!isReady || isScanning}
          />
          <div className="absolute right-4 top-1/2 -translate-y-1/2 flex items-center space-x-2">
            {inputNum && (
              <button
                type="button"
                onClick={clearInput}
                className="text-gray-400 hover:text-gray-600 p-2"
                title="清除輸入"
                aria-label="清除輸入"
              >
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            )}
          </div>
        </form>

        {/* 連續對獎的結果與提示。朗讀區域一直存在，內容變動時報讀軟體才會唸；沒有內容時抵消多出來的間距 */}
        <div aria-live="polite" className="empty:-mb-3 md:col-span-2 md:row-start-2">
        {pendingWin ? (
          <div className="p-3 rounded-lg border-2 border-amber-300 bg-amber-50 text-amber-900 text-base flex items-center justify-between gap-3">
            <span>
              末 {pendingWin.number.length} 碼 <span className="font-mono font-bold">{pendingWin.number}</span> 對中了！請輸入這張發票的<span className="font-bold">完整 8 碼</span>確認獎項。
            </span>
            <button type="button" onClick={skipPendingWin} className="shrink-0 py-1.5 underline font-medium">先略過</button>
          </div>
        ) : quickMode && result && checkedNumber ? (
          <div
            className={`px-3 py-2.5 rounded-lg text-base ${result.isMatch && !isExpiredMatch(result) ? 'bg-red-50 text-red-700 font-bold' : 'bg-gray-50 text-gray-600'}`}
          >
            <p>
            {checkedNumber.length === 3 ? '末 3 碼' : '號碼'} <span className="font-mono font-bold">{checkedNumber}</span>：
            {isExpiredMatch(result) ? `只和已過領獎期限的 ${result.period} 相同` : `${cloudNumber ? '一般獎項' : ''}${resultLabel(result)}`}・已記錄
            </p>
            {isPlainMiss && !cloudWon && (
              <p className="mt-0.5 text-sm">
                比對了 {shortPeriods(results.map(item => item.period))}。{keepHint && <span className="font-bold text-amber-800">{keepHint}</span>}
              </p>
            )}
          </div>
        ) : null}
        {typedPrefix.length === 2 && (
          <p className="px-3 py-2.5 rounded-lg text-sm bg-blue-50 text-blue-800">字軌 <span className="font-mono font-bold">{typedPrefix}</span>，請接著輸入 8 碼；雲端發票專屬獎也會一起比對。<button type="button" onClick={clearInput} className="ml-1 py-1.5 underline font-medium">取消</button></p>
        )}
        {cloudNumber && <CloudCheckLine key={cloudNumber} number={cloudNumber} winningNumbersList={winningNumbersList} onWin={() => setCloudWon(true)} />}
        {fullNumberPrompt && (
          <div className={`mt-2 p-3 rounded-lg border text-sm ${fullNumberPrompt.win ? 'bg-amber-50 text-amber-900 border-amber-300' : 'bg-blue-50 text-blue-800 border-blue-200'}`}>
            <p>
              剛才連續輸入的 <span className="font-mono font-bold">{fullNumberPrompt.number}</span> 是同一張發票嗎？
              {fullNumberPrompt.win
                ? <span className="font-bold">用完整號碼對，是「{resultLabel(fullNumberPrompt.win)}」！</span>
                : '「連續對獎」每 3 碼算一張，完整號碼會被拆開。'}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-4">
              <button type="button" onClick={acceptFullNumber} className="py-1.5 font-bold underline">是，用完整 8 碼對獎</button>
              <button type="button" onClick={resetStreak} className="py-1.5 underline">不是，繼續輸入末 3 碼</button>
            </div>
          </div>
        )}
        </div>

        <div className="flex gap-2 md:col-start-2 md:row-start-1">
          {/* Main QR Scanner Button */}
          <button
            onClick={() => setIsScannerOpen(true)}
            disabled={!isReady || isScanning}
            className={`flex-1 md:flex-none min-w-0 flex items-center justify-center px-3 min-[360px]:px-4 md:px-6 py-4 rounded-xl font-bold transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed ${
              isScanning
                ? 'bg-gray-100 text-gray-400 cursor-wait'
                : 'bg-indigo-600 text-white hover:bg-indigo-700 active:scale-95'
            }`}
            title="掃描電子發票 QR Code"
          >
            <span className="flex items-center whitespace-nowrap max-[359px]:text-sm">
              <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2 max-[359px]:hidden"><rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/></svg>
              {isScanning ? '辨識中…' : '掃描 QR Code'}
            </span>
          </button>

          {/* Upload Photo Button */}
          <input
            type="file"
            accept="image/*"
            className="hidden"
            ref={fileInputRef}
            onChange={handleFileUpload}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={!isReady || isScanning}
            className="shrink-0 flex items-center justify-center gap-1.5 px-3 md:px-4 py-4 rounded-xl font-medium bg-gray-100 text-gray-700 hover:bg-gray-200 active:scale-95 transition-all border border-gray-200 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
            title="選擇或拍攝發票照片"
          >
            <svg aria-hidden="true" className="max-[359px]:hidden" xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            <span className="text-sm">上傳照片</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className={`mb-4 p-3 rounded-lg border text-sm flex items-start justify-between gap-3 ${NOTICE_STYLES[notice.tone]}`} role="alert">
          <span className="whitespace-pre-line">{notice.text}</span>
          <button onClick={() => setNotice(null)} className="shrink-0 opacity-70 hover:opacity-100" aria-label="關閉提示">✕</button>
        </div>
      )}

      {/* 詳細結果。連續對獎沒中時，輸入框下方那一行就夠了；朗讀也由那一行負責 */}
      <div aria-live={quickMode ? undefined : 'polite'}>
        {result && !isPlainMiss && (
          <div className={`mb-4 rounded-xl p-6 text-center transition-all duration-300 transform ${getResultColor(result)}`}>
            {result.isMatch ? (
              <div>
                {result.period && (
                  <div className={`inline-block mb-3 px-3 py-1 rounded-full text-sm font-bold ${isBigPrize(result) && !isExpiredMatch(result) ? 'bg-black/20 text-white' : 'bg-black/10'}`}>
                    {result.period} {result.isCurrentPeriod ? '(最新一期)' : ''}
                  </div>
                )}
                <div className={`${result.isPartial || isExpiredMatch(result) ? 'text-2xl max-[359px]:text-xl' : 'text-3xl max-[359px]:text-2xl'} font-bold mb-2`}>{resultHeadline(result)}</div>
                <div className={result.isPartial || isExpiredMatch(result) ? 'text-base' : 'text-xl'}>
                  {result.isPartial || isExpiredMatch(result) ? `對照：${result.prizeType}` : result.prizeType}
                </div>
                {/* 等待輸入完整號碼時，輸入框下方已提示輸入完整 8 碼，不重複「至少 X 獎」的同一句 */}
                {(result.isPartial || result.mayBeHigher) && result.description && !isExpiredMatch(result)
                  && !(result.mayBeHigher && quickMode && pendingWin && checkedNumber === pendingWin.number) && (
                  <div className="mt-2 text-sm font-medium">{result.description}</div>
                )}
                {result.matchedNumber && <div className="mt-4 font-mono font-bold bg-black/10 inline-block max-w-full break-words px-4 py-1 rounded">對照獎號：{result.matchedNumber}</div>}
                {isExpiredMatch(result) ? (
                  <div className="mt-3 text-sm">
                    這期的領獎期限到 {formatShortDate(getClaimWindow(result.period!)!.claimEnd)} 為止，已經不能領獎。
                  </div>
                ) : !result.isPartial && <ClaimInfo result={result} />}
              </div>
            ) : result.periodUnknown ? (
              <div>
                <div className="text-lg font-bold">🕒 無法對獎</div>
                <div className="text-sm mt-1">{result.description}</div>
              </div>
            ) : (
              <div>
                <div className="text-lg font-bold">{cloudNumber ? '一般獎項沒有中' : '😔 沒中獎'}</div>
                <div className="text-sm mt-1">
                  {result.description || (results.length > 1 ? `${results.map(item => item.period).join('、')} 皆未中獎` : "再接再厲，下一張會更好！")}
                </div>
                {upcoming && upcomingNotDrawn && !scannedData && !cloudWon && (
                  <div className="text-sm mt-3 pt-3 border-t border-black/10">
                    {upcoming.monthsLabel}的發票請等 {formatMonthDay(upcoming.drawDate)} 開獎後再對；開獎後網站會自動幫歷史紀錄重新對獎。
                  </div>
                )}
              </div>
            )}

            {/* 其他期別的結果 */}
            {result.isMatch && otherResults.length > 0 && (
              <div className="mt-4 pt-3 border-t border-black/10 text-sm space-y-1">
                {otherResults.map(item => (
                  <div key={item.period} className="flex justify-between">
                    <span>{item.period}</span>
                    <span className="font-medium">{resultLabel(item)}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Scanned Details Info */}
            {scannedData && (
              <div className="mt-4 pt-4 border-t border-black/10 text-left bg-white/10 rounded p-3 text-sm">
                {scannedData.fullNumber && (
                  <div className="flex justify-between items-center mb-1">
                    <span>發票號碼：</span>
                    <span className="font-mono font-medium">{scannedData.fullNumber}</span>
                  </div>
                )}
                <div className="flex justify-between items-center mb-1">
                  <span>消費日期：</span>
                  <span className="font-medium">{scannedData.date || '無紀錄'}</span>
                </div>
                <div className="flex justify-between items-center mb-1">
                  <span>{scannedData.storeName ? '商家：' : '賣方統編：'}</span>
                  <span className="font-medium">{scannedData.storeName || scannedData.sellerId || '無紀錄'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span>消費金額：</span>
                  <span className="font-bold text-lg">{scannedData.amount ? `$${scannedData.amount.toLocaleString()}` : '無紀錄'}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <label className="mb-1 flex items-start gap-2 text-sm text-gray-600 cursor-pointer select-none">
        <input type="checkbox" checked={quickMode} onChange={toggleQuickMode} className="mt-0.5 w-4 h-4 accent-indigo-600" />
        <span>連續對獎（輸入末 3 碼，沒中就直接打下一張；對中時再輸入完整 8 碼確認獎項）</span>
      </label>

      {batch ? (
        <BatchCheck winningNumbersList={winningNumbersList} selectedIndex={selectedIndex} pasted={batch} onClose={() => setBatch(null)} />
      ) : (
        <button type="button" onClick={() => setBatch({ text: '' })} className="block py-2 text-left text-sm text-gray-600 underline hover:text-gray-900">一次貼上多個號碼</button>
      )}

      {/* AI 圖片辨識設定（正式版不內建金鑰，使用者可填自己的）。很少人需要，照片讀不到 QR Code 時才出現 */}
      {!hasBuiltInGeminiApiKey() && (hasApiKey || photoWithoutQr || showAiSettings) && (
        <div className="text-sm text-gray-600">
          <button type="button" onClick={() => setShowAiSettings(!showAiSettings)} className="py-2 text-left underline hover:text-gray-900">
            {hasApiKey ? 'AI 圖片辨識：已啟用（修改金鑰）' : '沒有 QR Code？啟用 AI 圖片辨識（進階）'}
          </button>
          {showAiSettings && (
            <div className="mt-2 p-3 bg-gray-50 rounded-lg border border-gray-200">
              <label htmlFor="gemini-key" className="block font-bold text-gray-700 mb-1">Gemini API 金鑰</label>
              <div className="flex gap-2">
                <input
                  id="gemini-key"
                  type="password"
                  autoComplete="off"
                  value={aiKeyInput}
                  onChange={(e) => setAiKeyInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') saveAiKey(); }}
                  placeholder="AIza..."
                  className="flex-grow p-2 border border-gray-300 rounded-lg text-sm outline-none focus:border-indigo-400"
                />
                <button type="button" onClick={saveAiKey} className="px-3 py-2 bg-indigo-600 text-white rounded-lg font-medium">
                  儲存
                </button>
              </div>
              <p className="mt-1">
                需要一組免費的 Google Gemini API 金鑰，可到 <a href={GEMINI_KEY_HELP_URL} target="_blank" rel="noreferrer" className="underline text-indigo-600">Google AI Studio</a> 申請。
                金鑰只存在這個瀏覽器，辨識時照片會直接傳給 Google。清空後儲存即可移除。
              </p>
            </div>
          )}
        </div>
      )}

      {comparePeriods.length > 0 && (
        <div className="mt-3 pt-4 border-t border-gray-100 space-y-2 text-sm text-gray-600">
          <p>
            輸入號碼會{comparePeriods.length > 1 ? '同時' : ''}比對 {comparePeriods.map(item => (isClaimExpired(item.period) ? `${item.period}（已過領獎期限）` : item.period)).join(' 和 ')}。{getClaimablePeriods(winningNumbersList).length > 1 ? '可在「獎號」切換期別；' : ''}掃描發票會自動選對期別。
          </p>
          {upcoming && upcomingStatus === 'upcoming' && (
            <div>
              下一期 {upcoming.period} 將於 {formatMonthDay(upcoming.drawDate)} 開獎，{upcoming.monthsLabel}的發票到時再對；先對過的會自動重新對獎。
              <CalendarLinks event={drawDayEvent(upcoming.drawDate, siteUrl())} label="每期開獎提醒" />
            </div>
          )}
        </div>
      )}

      {/* Live QR Scanner Modal */}
      <QrScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={handleScanSuccess}
        hasApiKey={hasApiKey}
        onFallbackToAi={handleFallbackToAi}
        onPhotoWithoutQr={() => setPhotoWithoutQr(true)}
      />
    </div>
  );
};

/** 中獎後的領獎說明：預估實拿金額、應備文件、領獎期間與官方說明連結 */
const ClaimInfo: React.FC<{ result: CheckResult }> = ({ result }) => {
  const claim = result.period ? getClaimWindow(result.period) : null;
  const prize = estimateNetPrize(result.amount || 0);
  const taxed = !result.mayBeHigher && prize.net < prize.gross;
  // 開獎後要等到次月 6 日才開始領獎，這之前去領會被退回
  const notClaimableYet = Boolean(claim && new Date() < claim.claimStart);
  return (
    <div className="mt-4 bg-white/90 text-gray-700 rounded-lg p-3 text-left text-sm space-y-1">
      <div className="font-bold text-gray-800">領獎方式</div>
      {claim && notClaimableYet && (
        <p className="font-bold text-amber-700">⏳ {formatShortDate(claim.claimStart)} 起才能領獎，現在還不能去領。</p>
      )}
      {taxed && (
        <p>
          預估實拿 <span className="font-bold">{prize.net.toLocaleString()}</span> 元
          （{[prize.incomeTax && `20% 所得稅 ${prize.incomeTax.toLocaleString()} 元`, prize.stampTax && `0.4% 印花稅 ${prize.stampTax.toLocaleString()} 元`].filter(Boolean).join('、')}）。
          {prize.stampTax > 0 && '設定自動匯款領獎的免印花稅。'}
        </p>
      )}
      <p>・紙本發票、電子發票證明聯：帶著中獎發票與身分證件去領獎。</p>
      <p>・存在手機條碼的雲端發票：財政部會通知中獎，也可以設定自動匯款到帳戶。</p>
      {claim && <p>・領獎期間：{formatShortDate(claim.claimStart)} ～ {formatShortDate(claim.claimEnd)}</p>}
      <div className="pt-2 font-bold text-gray-800">去哪裡領</div>
      {result.mayBeHigher ? <p>・輸入完整 8 碼確認獎項後，會顯示領獎地點。</p> : <ClaimPlaces types={[result.prizeType]} />}
      <a href={OFFICIAL_CLAIM_INFO_URL} target="_blank" rel="noreferrer" className="inline-block py-1.5 text-indigo-600 underline">
        領獎規定請看財政部說明 ↗
      </a>
    </div>
  );
};

export default CheckSection;
