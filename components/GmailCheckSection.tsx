import React, { useState, useEffect, useRef } from 'react';
import { WinningNumbers, CheckResult, PrizeType } from '../types';
import { awaitingDrawOf, checkInvoice, pickBestResult, resultLabel } from '../utils/checkLogic';
import { saveWins } from '../utils/storage';
import {
  initTokenClient, requestAccessToken, revokeAccessToken, fetchInvoiceEmails, fetchMessageDetails, MAX_INVOICES_PER_MESSAGE, GmailMessage, GmailAuthError,
  GoogleLoginUnavailableError, GMAIL_SCOPE_MISSING_MESSAGE, LoginFailure,
} from '../services/gmail';
import { CloudPrizeLists, loadCloudPrizeLists } from '../services/cloudPrizes';
import { checkFiveHundred, CloudInvoice } from '../services/cloudFiveHundred';
import { checkCloudPrize, CloudPrizeList, cloudWin, FIVE_HUNDRED_AMOUNT, isCloudPrize, periodOfPrefix } from '../utils/cloudPrizes';
import { readLocal, writeLocal } from '../utils/localStore';
import { useOnline } from '../utils/useOnline';
import { findCandidatePeriodIndexes, findPeriodIndexForDate, getComparePeriods, getScanRange, isClaimExpired, parseInvoiceDate, SCAN_GRACE_DAYS } from '../utils/period';

interface Props {
  winningNumbersList: WinningNumbers[];
  selectedIndex: number;
}

const CONFIGURED_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || '';
/**
 * 「開發者設定」（Client ID 輸入與 redirect_uri_mismatch 排除說明）是給網站管理者的。
 * 正式版已內建 Client ID 時不顯示；本機開發或尚未設定 ID 時才顯示。
 */
const SHOW_DEV_SETTINGS = import.meta.env.DEV || !CONFIGURED_CLIENT_ID;
const MAX_SCAN_MESSAGES = 200;

const LOGIN_FAILURE_MESSAGES: Record<LoginFailure, string> = {
  cancelled: '已取消 Gmail 授權。想自動對獎時，再按一次「連結 Gmail 並自動對獎」。',
  popup_blocked: '登入視窗被瀏覽器擋住了。請允許這個網站開啟彈出式視窗，再按一次「連結 Gmail 並自動對獎」。',
  scope_not_granted: GMAIL_SCOPE_MISSING_MESSAGE,
  unknown: 'Google 登入沒有完成，請再按一次「連結 Gmail 並自動對獎」。',
};
const SCAN_CONCURRENCY = 5;
/** 畫面上最多列出幾筆；一次畫太多列會讓網頁沒有回應 */
const MAX_LISTED = 300;

interface ScanEntry {
  msg: GmailMessage;
  check: CheckResult;
  emailTs: number;
  /** 發票 8 碼；信中讀不到發票號碼時沒有 */
  number?: string;
  /** 已比對過雲端發票專屬獎 */
  cloudChecked?: boolean;
}

/** 每封信輪流各取一張，存入數量有上限時，一封塞滿假號碼的信不會把其他信的中獎發票擠掉 */
const oneFromEachMail = (entries: ScanEntry[]): ScanEntry[] => {
  const seen = new Map<string, number>();
  return entries
    .filter(entry => entry.check.isMatch)
    .map(entry => {
      const turn = seen.get(entry.msg.id) ?? 0;
      seen.set(entry.msg.id, turn + 1);
      return { entry, turn };
    })
    .sort((a, b) => a.turn - b.turn)
    .map(({ entry }) => entry);
};

interface Scan {
  readonly stopped: boolean;
  /** 中止進行中的下載與 PDF 解析 */
  signal: AbortSignal;
  stop: () => void;
  /** 按下停止時完成，讓掃描不必等還沒回應的請求 */
  whenStopped: Promise<null>;
}

const createScan = (): Scan => {
  const controller = new AbortController();
  const { signal } = controller;
  return {
    signal,
    get stopped() { return signal.aborted; },
    stop: () => controller.abort(),
    whenStopped: new Promise<null>(resolve => { signal.addEventListener('abort', () => resolve(null)); }),
  };
};

const GmailCheckSection: React.FC<Props> = ({ winningNumbersList, selectedIndex }) => {
  const [clientId, setClientId] = useState('');
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState('');
  const [scannedCount, setScannedCount] = useState(0);
  const [results, setResults] = useState<{msg: GmailMessage, check: CheckResult}[]>([]);
  const [scannedLog, setScannedLog] = useState<{msg: GmailMessage, check: CheckResult}[]>([]);
  const [queryOverride, setQueryOverride] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  
  // UI States
  const [needsConfig, setNeedsConfig] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [notConfigured, setNotConfigured] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // 本次掃描實際使用的收信日期範圍；掃描後切換期別，明細標題仍要顯示當時的範圍
  const [scannedRange, setScannedRange] = useState('');
  const online = useOnline();
  // 目前這次掃描；stopped 為 true 時在讀完手上這批信後停止
  const currentScan = useRef<Scan | null>(null);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  // A public OAuth client ID may be configured in .env.local. A manual value
  // remains available for local experimentation without committing credentials.
  useEffect(() => {
    const savedId = readLocal('google_client_id');
    const finalId = CONFIGURED_CLIENT_ID || savedId || '';
    
    if (finalId) {
      // 登入元件在按下「連結 Gmail」時才初始化（那時 Google 的 script 通常已載入完成）
      setClientId(finalId);
    } else {
      // 一般使用者不需要看到 Client ID 設定；開發者可展開「開發者設定」
      setNotConfigured(true);
    }
  }, []);

  const handleLoginClick = () => {
    if (!clientId) {
      setNotConfigured(true);
      return;
    }
    setNotice(null);

    // Save for future
    if (clientId !== CONFIGURED_CLIENT_ID) {
      writeLocal('google_client_id', clientId);
    }

    try {
      initTokenClient(
        clientId,
        () => {
          setNotice(null);
          setIsLoggedIn(true);
          startScanningRef.current(); // 授權後自動開始掃描（用最新的獎號與期別）
        },
        (reason) => setNotice(LOGIN_FAILURE_MESSAGES[reason]),
      );
      requestAccessToken();
      setNeedsConfig(false);
      setShowHelp(false);
    } catch (e) {
      if (e instanceof GoogleLoginUnavailableError) {
        setNotice('無法載入 Google 登入元件。請確認網路連線，或暫時關閉擋廣告／防追蹤外掛，重新整理網頁後再試。');
        return;
      }
      console.error(e);
      if (SHOW_DEV_SETTINGS) {
        setNotice('Google 登入初始化失敗，請確認 Client ID 格式正確，或參考設定教學。');
        setNeedsConfig(true);
        setShowHelp(true);
      } else {
        setNotice('Google 登入啟動失敗，請重新整理網頁後再試。');
      }
    }
  };

  const stopScanning = () => {
    currentScan.current?.stop();
  };

  const handleDisconnect = async () => {
    stopScanning();
    try {
      await revokeAccessToken();
      setNotice('已中斷 Gmail 授權。找到的中獎發票仍保留在歷史紀錄。');
    } catch (error) {
      console.error('Failed to revoke Gmail access', error);
      setNotice('這個網站已登出 Gmail，但無法通知 Google 取消授權。要完全取消，請到 Google 帳戶的「第三方應用程式和服務」移除。');
    } finally {
      setIsLoggedIn(false);
    }
  };

  /**
   * 判斷一封信的發票要比對哪一期：
   * 1. 信件或附件中有「發票日期」→ 用發票日期決定期別
   * 2. 只有收信日期 → 交界處（次月前 3 天）前後兩期都比對
   * 3. 發票日期屬於尚未開獎的期別 → 標示所屬期別與開獎日
   * 4. 都對不到 → 標示「期別不明」，不當作未中獎
   */
  const checkInvoiceForMessage = (parsedNumber: string, invoiceDate: string | undefined, emailTs: number, periods: WinningNumbers[]): CheckResult => {
    const date = parseInvoiceDate(invoiceDate);
    if (date) {
      const index = findPeriodIndexForDate(date, winningNumbersList);
      if (index >= 0) return checkInvoice(parsedNumber, winningNumbersList[index], index === 0);
      const awaitingDraw = awaitingDrawOf(date, winningNumbersList);
      return {
        isMatch: false, prizeType: PrizeType.None, amount: 0, periodUnknown: true, awaitingDraw,
        description: awaitingDraw
          ? `發票日期 ${invoiceDate}，屬於 ${awaitingDraw.period}，${awaitingDraw.drawDate} 開獎後再掃描一次即可對獎`
          : `發票日期 ${invoiceDate} 不在已開獎期別內`,
      };
    }

    const candidates = findCandidatePeriodIndexes(emailTs, periods).map(index => periods[index]);
    if (candidates.length === 0) {
      return { isMatch: false, prizeType: PrizeType.None, amount: 0, periodUnknown: true, description: '無法判斷發票期別' };
    }
    const best = pickBestResult(candidates.map(winning => checkInvoice(parsedNumber, winning, winningNumbersList.indexOf(winning) === 0)))!;
    if (candidates.length > 1) {
      return { ...best, description: `收信日在期別交界，已比對 ${candidates.map(item => item.period).join('、')}，請核對發票日期` };
    }
    return best;
  };

  /** 有發票日期時所屬的期別；期別不在獎號資料中時是 undefined */
  const periodOfInvoice = (date: Date): string | undefined =>
    winningNumbersList[findPeriodIndexForDate(date, winningNumbersList)]?.period;

  /** 雲端發票另外比對專屬獎，取獎金較高的（一張發票只能領一個獎）；有發票日期時只比對該期 */
  const checkWithCloudPrize = (fullNumber: string, regular: CheckResult, invoiceDate: string | undefined, lists: CloudPrizeList[]): CheckResult => {
    const date = parseInvoiceDate(invoiceDate);
    const cloud = checkCloudPrize(fullNumber, date ? lists.filter(list => list.period === periodOfInvoice(date)) : lists);
    return cloud ? pickBestResult([regular, cloud])! : regular;
  };

  const scanPeriods = getComparePeriods(winningNumbersList, selectedIndex);

  const startScanning = async () => {
    if (scanPeriods.length === 0) {
      setNotice("中獎號碼還在載入，請稍後再按一次。");
      return;
    }
    if (currentScan.current) return;
    const scan = createScan();
    currentScan.current = scan;
    setNotice(null);

    setIsScanning(true);
    setResults([]);
    setScannedLog([]);
    setScannedCount(0);

    const range = getScanRange(scanPeriods);
    let rangeLabel = "自動偵測日期";
    let defaultQuery = '{發票 invoice}';

    if (range) {
        // Search terms are intentionally broader than a user-created label.
        defaultQuery += ` after:${range.apiQueryAfter} before:${range.apiQueryBefore}`;
        rangeLabel = range.label;
    }
    setScannedRange(range?.label ?? '');
    const labelQuery = labelFilter.trim()
      ? `label:"${labelFilter.trim().replace(/"/g, '')}"`
      : '';
    const query = [queryOverride.trim() || defaultQuery, labelQuery].filter(Boolean).join(' ');

    setScanProgress(`正在搜尋「${rangeLabel}」的發票（最多 ${MAX_SCAN_MESSAGES} 封）…`);

    // 掃描中斷（授權過期、按下停止）時，已找到的中獎發票仍要存進歷史紀錄
    const entries = new Map<string, ScanEntry>();
    try {
      // 專屬獎清單和信件同時下載，不互相等待：清單下載好之後才補上專屬獎的結果
      let cloud: CloudPrizeLists | null = null;
      const cloudRequest = loadCloudPrizeLists(scanPeriods.map(item => item.period)).then(loaded => { cloud = loaded; return loaded; });
      const applyCloudPrizes = (lists: CloudPrizeList[]) => {
        for (const entry of entries.values()) {
          if (entry.cloudChecked || !entry.msg.fullNumber) continue;
          entry.check = checkWithCloudPrize(entry.msg.fullNumber, entry.check, entry.msg.invoiceDate, lists);
          entry.cloudChecked = true;
        }
      };
      const messages = await Promise.race([fetchInvoiceEmails(query, MAX_SCAN_MESSAGES, scan.signal), scan.whenStopped]);
      if (!messages) {
        setScanProgress('已停止掃描。');
        return;
      }
      
      if (messages.length === 0) {
        setScanProgress(`在區間 ${rangeLabel} 找不到符合的信件。若有填「進階搜尋設定」，請檢查標籤與搜尋條件。`);
        return;
      }

      setScanProgress(`找到 ${messages.length} 封相關信件，開始讀取發票…`);
      
      let processed = 0;
      let validDateCount = 0;
      let attachmentErrors = 0;
      let protectedCount = 0;
      let oversizedCount = 0;
      const invoicesFound = () => [...entries.values()].filter(entry => entry.number);
      const winningEntries = () => [...entries.values()].filter(entry => entry.check.isMatch);

      for (let index = 0; index < messages.length && !scan.stopped; index += SCAN_CONCURRENCY) {
        const batch = messages.slice(index, index + SCAN_CONCURRENCY);
        const detailsList = await Promise.race([
          Promise.allSettled(batch.map(message => fetchMessageDetails(message.id, scan.signal))),
          scan.whenStopped,
        ]);
        if (!detailsList) break;

        for (const detailResult of detailsList) {
          processed++;
          if (detailResult.status === 'rejected') {
            if (detailResult.reason instanceof GmailAuthError) throw detailResult.reason;
            attachmentErrors++;
            console.warn('Unable to scan a Gmail message', detailResult.reason);
            continue;
          }
          const details = detailResult.value;

          // Gmail's date filter has small boundary variations, so enforce the
          // selected invoice period once more before displaying any message.
          const emailTs = parseInt(details.internalDate, 10);
          if (range && (emailTs < range.minTimestamp || emailTs > range.maxTimestamp)) continue;

          validDateCount++;
          attachmentErrors += details.attachmentErrors || 0;
          protectedCount += details.protectedAttachments || 0;
          if (details.tooManyInvoices) oversizedCount++;
          const invoices = details.invoices || [];
          if (invoices.length === 0) {
            entries.set(`message:${details.id}`, {
              msg: { ...details, fullNumber: '未解析' }, check: { isMatch: false, prizeType: PrizeType.None, amount: 0 }, emailTs,
            });
          }

          for (const invoice of invoices) {
            // 同一張發票可能出現在多封信（通知信、開立信），只列一次、只算一張。
            // 以寫明發票日期的信為準；都沒寫時用最早收到的信，後來的通知信可能已經跨到下一期
            const known = entries.get(invoice.fullNumber);
            if (known && (known.msg.invoiceDate || (!details.invoiceDate && known.emailTs <= emailTs))) continue;
            entries.set(invoice.fullNumber, {
              msg: { ...details, ...invoice },
              check: checkInvoiceForMessage(invoice.parsedNumber, details.invoiceDate, emailTs, scanPeriods),
              emailTs,
              number: invoice.parsedNumber,
            });
          }
        }

        if (cloud) applyCloudPrizes((cloud as CloudPrizeLists).lists);
        setResults(winningEntries());
        setScannedLog([...entries.values()]);
        setScannedCount(validDateCount);
        setScanProgress(`正在處理 (${processed}/${messages.length})，找到 ${invoicesFound().length} 張發票…`);
      }

      if (!cloud && !scan.stopped) {
        setScanProgress('信件讀完了，正在下載雲端發票專屬獎的清單…');
        await Promise.race([cloudRequest, scan.whenStopped]);
      }
      const cloudOutcome = cloud as CloudPrizeLists | null;
      if (cloudOutcome) {
        applyCloudPrizes(cloudOutcome.lists);
        setResults(winningEntries());
        setScannedLog([...entries.values()]);
      }

      // 五百元獎依字軌下載，等信件都讀完、知道有哪些字軌後才一次比對；已中更高獎項的不必再比
      const fiveHundred: CloudInvoice[] = !cloudOutcome || scan.stopped ? [] : [...entries.values()].flatMap(({ msg, check }) => {
        const fullNumber = msg.fullNumber ?? '';
        const date = parseInvoiceDate(msg.invoiceDate);
        const period = periodOfPrefix(fullNumber, cloudOutcome.lists);
        if (!period || (date && periodOfInvoice(date) !== period)) return [];
        return check.isMatch && (check.amount ?? 0) >= FIVE_HUNDRED_AMOUNT ? [] : [{ fullNumber, period }];
      });
      let fiveHundredNote = '';
      if (fiveHundred.length > 0) {
        setScanProgress('正在比對雲端發票五百元獎…');
        const statuses = await Promise.race([checkFiveHundred(fiveHundred, scan.signal), scan.whenStopped]);
        for (const { fullNumber, period } of fiveHundred) {
          const entry = entries.get(fullNumber);
          if (entry && statuses?.get(fullNumber) === 'win') entry.check = cloudWin(PrizeType.CloudFiveHundred, FIVE_HUNDRED_AMOUNT, period, fullNumber);
        }
        setResults(winningEntries());
        setScannedLog([...entries.values()]);
        const count = (status: string) => fiveHundred.filter(({ fullNumber }) => statuses?.get(fullNumber) === status).length;
        if (!statuses) fiveHundredNote = ' 雲端發票五百元獎還沒比對。';
        else {
          if (count('failed') > 0) fiveHundredNote += ` 有 ${count('failed')} 張的雲端發票五百元獎清單下載失敗，沒有比對，請稍後再掃描一次。`;
          if (count('unpublished') > 0) fiveHundredNote += ` 有 ${count('unpublished')} 張的雲端發票五百元獎清單還沒公布，沒有比對。`;
        }
      }
      const cloudNote = !cloudOutcome ? ' 雲端發票專屬獎還沒比對。' : [
        cloudOutcome.failed.length > 0 && ` ${cloudOutcome.failed.join('、')} 的雲端發票專屬獎清單下載失敗，這次沒有比對，請稍後再掃描一次。`,
        cloudOutcome.unpublished.length > 0 && ` ${cloudOutcome.unpublished.join('、')} 的雲端發票專屬獎清單還沒公布，沒有比對。`,
      ].filter(Boolean).join('');

      const wins = winningEntries();
      const expiredWins = wins.filter(item => item.check.period && isClaimExpired(item.check.period)).length;
      setScanProgress(`${scan.stopped ? `已停止掃描（${processed}/${messages.length}）。` : '掃描完成！'}讀了 ${validDateCount} 封信，找到 ${invoicesFound().length} 張發票，其中 ${wins.length} 張中獎或疑似中獎${expiredWins ? `（${expiredWins} 張已過領獎期限）` : ''}。${cloudNote}${fiveHundredNote}${attachmentErrors ? ` 有 ${attachmentErrors} 封信件或附件讀取失敗。` : ''}${oversizedCount ? ` 有 ${oversizedCount} 封信的發票太多，每封只讀前 ${MAX_INVOICES_PER_MESSAGE} 張。` : ''}${protectedCount ? ` 略過 ${protectedCount} 個有密碼的 PDF（通常是帳單，不是發票）。` : ''}${messages.length === MAX_SCAN_MESSAGES ? ' 已達掃描上限，可能還有沒掃描到的信件。' : ''}`);

    } catch (e) {
      // 掃描途中按「中斷連線」會讓後續請求授權失敗，這是預期的，不顯示「授權已過期」
      if (scan.stopped) {
        setScanProgress('已停止掃描。');
        return;
      }
      console.error(e);
      if (e instanceof GmailAuthError) {
        setIsLoggedIn(false);
        setScanProgress('');
        setNotice(e.kind === 'scope' ? e.message : 'Gmail 授權已過期（約 1 小時），請按「連結 Gmail 並自動對獎」重新授權。');
      } else {
        // fetch 在連不上網路時丟出 TypeError，訊息是英文的「Failed to fetch」
        setScanProgress(e instanceof TypeError || (e instanceof DOMException && e.name === 'TimeoutError')
          ? '無法連線到 Gmail，請確認網路後再掃描一次。'
          : `掃描時發生錯誤：${e instanceof Error ? e.message : '不明原因'}`);
      }
    } finally {
      const unsaved = saveWins(oneFromEachMail([...entries.values()]).flatMap(({ msg, check, emailTs, number }) => (number && check.isMatch ? [{
        id: `${Date.now()}-${Math.random()}`, number, timestamp: emailTs, result: check,
        source: 'gmail' as const, invoiceDate: msg.invoiceDate,
      }] : [])));
      if (unsaved > 0) {
        setNotice(`有 ${unsaved} 張中獎發票沒有存入歷史紀錄。中獎張數多得不尋常，可能是偽造的信件，請核對下方的寄件人。`);
      }
      currentScan.current = null;
      setIsScanning(false);
    }
  };

  // 授權視窗開著時獎號或期別可能已更新，登入後要用最新的
  const startScanningRef = useRef(startScanning);
  startScanningRef.current = startScanning;

  const formatDate = (timestamp: string) => {
    try {
      const date = new Date(parseInt(timestamp));
      return date.toLocaleDateString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      return '';
    }
  };

  const rangeInfo = getScanRange(scanPeriods);

  return (
    <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100 mt-6">
      <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
        <h2 className="text-xl font-bold text-gray-800 flex items-center">
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2 text-red-500"><path d="M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z"/><path d="m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10"/></svg>
          Gmail 自動對獎
        </h2>
        
        {SHOW_DEV_SETTINGS && (
        <button
            onClick={() => { const next = !needsConfig; setNeedsConfig(next); setShowHelp(next); }}
            className={`flex items-center gap-1 text-xs px-2 py-1 rounded-full border transition-colors ${needsConfig ? 'bg-gray-100 text-gray-700 border-gray-300' : 'text-gray-500 border-transparent hover:text-gray-800'}`}
            aria-expanded={needsConfig}
            title="開發者設定（Google OAuth Client ID）"
        >
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.1a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
            <span>開發者設定</span>
        </button>
        )}
      </div>

      {notConfigured && !needsConfig && (
        <p className="mb-4 text-sm text-gray-500 bg-gray-50 border border-gray-200 rounded-lg p-3">
          此網站尚未開放 Gmail 對獎。你仍可使用上方的輸入號碼或掃描 QR Code 對獎。
        </p>
      )}

      {notice && (
        <div className="mb-4 p-3 rounded-lg border text-sm flex items-start justify-between gap-3 bg-amber-50 text-amber-800 border-amber-200" role="alert">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="shrink-0 opacity-70 hover:opacity-100" aria-label="關閉提示">✕</button>
        </div>
      )}

      {/* Troubleshooting Guide */}
      {SHOW_DEV_SETTINGS && showHelp && (
        <div className="bg-blue-50 p-5 rounded-xl mb-6 text-sm text-blue-900 border border-blue-200 animate-fade-in">
            <h3 className="font-bold text-base mb-3 flex items-center">
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                如何解決 400 redirect_uri_mismatch 錯誤？
            </h3>
            <div className="space-y-3 pl-1">
                <p>這個錯誤表示 Google 後台尚未允許你目前的網站網址。請依照以下步驟修復：</p>
                <ol className="list-decimal list-inside space-y-1.5 ml-1 text-blue-800">
                    <li>前往 <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="underline font-bold hover:text-blue-600">Google Cloud Console 憑證頁面</a>。</li>
                    <li>點擊你建立的 <strong>OAuth 2.0 Client ID</strong>。</li>
                    <li>找到 <strong>Authorized JavaScript origins (已授權的 JavaScript 來源)</strong> 區塊。</li>
                    <li>點擊「ADD URI (新增 URI)」並貼上以下網址（不要有斜線結尾）：</li>
                </ol>
                <div className="flex items-center gap-2 my-2 bg-white p-2 rounded border border-blue-200 shadow-sm max-w-md">
                    <code className="font-mono text-blue-600 flex-grow select-all font-bold">
                        {currentOrigin}
                    </code>
                     <button
                        onClick={async () => {
                            try {
                                await navigator.clipboard.writeText(currentOrigin);
                                setCopied(true);
                                setTimeout(() => setCopied(false), 2000);
                            } catch {
                                setNotice('無法自動複製，請手動選取網址。');
                            }
                        }}
                        className="text-xs bg-blue-100 hover:bg-blue-200 text-blue-700 px-3 py-1.5 rounded-md font-medium transition-colors"
                     >
                        {copied ? '已複製' : '複製'}
                    </button>
                </div>
                <p className="text-xs bg-blue-100/50 p-2 rounded text-blue-700">
                    <strong>重要提示：</strong> 設定儲存後，Google 系統通常需要 <strong>5 ~ 10 分鐘</strong> 才會生效。如果剛剛才新增，請稍後再試。
                </p>
            </div>
        </div>
      )}

      {/* Config Panel */}
      {SHOW_DEV_SETTINGS && needsConfig && (
        <div className="bg-orange-50 p-4 rounded-xl mb-4 border border-orange-200 animate-fade-in">
           <h3 className="text-sm font-bold text-orange-800 mb-2">設定 Google Client ID</h3>
           <p className="text-xs text-orange-700 mb-2">請輸入 Web Application 類型的 Client ID。正式版請在 <code>.env.production</code>、本機開發請在 <code>.env.local</code> 設定 <code>VITE_GOOGLE_CLIENT_ID</code>。</p>
           <input 
             type="text" 
             value={clientId}
             onChange={(e) => setClientId(e.target.value)}
             placeholder="例如: 123456789...apps.googleusercontent.com"
             className="w-full p-2.5 border border-orange-300 rounded-lg text-sm mb-2 focus:ring-2 focus:ring-orange-200 outline-none"
           />
           <div className="flex justify-end">
               <button 
                 onClick={() => {
                     setNeedsConfig(false);
                     setShowHelp(false);
                     writeLocal('google_client_id', clientId);
                     if (clientId.trim()) setNotConfigured(false);
                 }}
                 className="text-xs bg-orange-200 hover:bg-orange-300 text-orange-800 px-4 py-1.5 rounded-lg font-medium transition-colors"
               >
                 儲存設定
               </button>
           </div>
        </div>
      )}

      {!notConfigured && (
      <>
      <details className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3">
        <summary className="text-xs font-bold text-gray-600 cursor-pointer select-none">進階搜尋設定（標籤、自訂搜尋條件）</summary>
        <label htmlFor="gmail-label" className="block text-xs font-bold text-gray-700 mb-1">Gmail 標籤（可選）</label>
        <input
          id="gmail-label"
          type="text"
          value={labelFilter}
          onChange={(event) => setLabelFilter(event.target.value)}
          placeholder="例如：電子發票"
          className="w-full bg-white p-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-red-100 focus:border-red-400 outline-none"
        />
        <p className="mt-1 text-xs text-gray-500">填入後只掃描具有此標籤的信件；可與下方搜尋條件同時使用。</p>

        <label htmlFor="gmail-query" className="block text-xs font-bold text-gray-700 mt-3 mb-1">Gmail 搜尋條件（可選）</label>
        <input
          id="gmail-query"
          type="text"
          value={queryOverride}
          onChange={(event) => setQueryOverride(event.target.value)}
          placeholder="預設：依期別搜尋含「發票／invoice」的信件"
          className="w-full bg-white p-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-red-100 focus:border-red-400 outline-none"
        />
      </details>
      <p className="-mt-2 mb-1 text-xs text-gray-500">只在你按下掃描後讀取最多 {MAX_SCAN_MESSAGES} 封符合條件的信件；內容只在你的瀏覽器中處理，不會傳送到其他伺服器。</p>
      <p className="mb-3 text-xs text-gray-500">會比對特別獎到六獎，以及雲端發票專屬獎（會依字軌下載中獎清單，通常 1～5 MB）。存在手機條碼載具的雲端發票中獎時，財政部會主動通知，也可以設定自動匯款，不一定要自己去領。</p>

      {!online && (
        <p className="mb-3 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3" role="status">
          目前離線，Gmail 對獎需要網路。輸入號碼和掃描 QR Code 仍可使用。
        </p>
      )}

      {!isLoggedIn ? (
         <button
            onClick={handleLoginClick}
            disabled={!online}
            aria-label="連結 Gmail 並自動對獎"
            className="w-full bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 font-bold py-3.5 px-4 rounded-xl flex items-center justify-center transition-all shadow-sm hover:shadow-md active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
         >
            <svg aria-hidden="true" className="w-5 h-5 mr-3" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
            連結 Gmail 並自動對獎
         </button>
      ) : (
         <div>
            <div className="mb-3 flex items-center justify-between gap-3 text-xs text-gray-500">
              <span>已授權唯讀讀取 Gmail。授權只在這次開啟網頁時有效，約 1 小時後需重新連結。</span>
              <button onClick={handleDisconnect} className="shrink-0 text-red-600 hover:text-red-700 underline">中斷連線</button>
            </div>
            {!isScanning && (
               <button
                  onClick={startScanning}
                  disabled={!online}
                  className="w-full bg-red-600 text-white hover:bg-red-700 font-bold py-3.5 px-4 rounded-xl transition-all shadow-md active:scale-[0.99] flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed"
               >
                  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16l5 5"/><path d="M21 21v-5h-5"/></svg>
                  掃描 Gmail 發票
               </button>
            )}

            {isScanning && (
                <div className="text-center py-6 bg-gray-50 rounded-xl border border-gray-100">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-red-600 mx-auto mb-3"></div>
                    <p className="text-sm text-gray-600 font-medium" role="status">{scanProgress}</p>
                    <button type="button" onClick={stopScanning} className="mt-3 px-4 py-2 text-sm text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-100">
                      停止掃描
                    </button>
                </div>
            )}
            
            {!isScanning && rangeInfo && (
                <div className="mt-2 text-center text-xs text-gray-500">
                    搜尋 {rangeInfo.label} 收到的信件（期別結束後多收 {SCAN_GRACE_DAYS} 天，避免漏掉月底開立、隔天才寄到的發票）；信中有發票日期時依發票日期對獎，否則依收信日期判斷期別
                </div>
            )}
            {!isScanning && scanProgress && (
                <p className="mt-2 text-center text-xs text-gray-500" role="status">{scanProgress}</p>
            )}
         </div>
      )}

      </>
      )}

      {/* Winners List (Top Priority) */}
      {results.length > 0 && (
         <div className="mt-6 space-y-3 animate-fade-in">
            <h3 className="font-bold text-gray-700 flex items-center">
                <span className="bg-red-500 w-2 h-5 rounded-full mr-2"></span>
                中獎結果 ({results.length})
            </h3>
            <p className="text-xs text-gray-500">信件可能是偽造的，領獎前請核對寄件人，並確認這張發票真的是你的。</p>
            {results.length > MAX_LISTED && <p className="text-xs text-gray-500">只列出前 {MAX_LISTED} 張。</p>}
            {results.slice(0, MAX_LISTED).map((item, idx) => (
                <div key={idx} className="bg-gradient-to-r from-yellow-50 to-orange-50 border border-orange-200 p-4 rounded-xl flex flex-col sm:flex-row justify-between items-start sm:items-center shadow-sm gap-3">
                    <div className="overflow-hidden w-full">
                        <div className="flex items-center gap-2 mb-1">
                           <span className="text-xs bg-gray-200 text-gray-600 px-2 py-0.5 rounded-md font-medium">
                             {formatDate(item.msg.internalDate)}
                           </span>
                           {item.msg.fullNumber && item.msg.fullNumber !== item.msg.parsedNumber ? (
                               <span className="text-xs text-gray-500 font-mono border border-gray-200 px-1 rounded">
                                   含字軌
                               </span>
                           ) : null}
                        </div>
                        <div className="font-bold text-gray-800 text-xl font-mono tracking-wider flex items-center">
                           {item.msg.fullNumber || item.msg.parsedNumber}
                        </div>
                        <div className="text-xs text-gray-500 truncate max-w-full sm:max-w-[250px] mt-1">{item.msg.subject}</div>
                        {item.msg.from && <div className="text-xs text-gray-500 break-all mt-1">寄件人：{item.msg.from}</div>}
                        {item.check.period && <div className="text-xs text-gray-500 mt-1">對獎期別：{item.check.period}{item.msg.invoiceDate ? `（發票日期 ${item.msg.invoiceDate}）` : ''}</div>}
                        {(item.check.isPartial || isCloudPrize(item.check.prizeType) || item.check.description?.includes('交界')) && <div className="text-xs text-orange-800 mt-1">{item.check.description}</div>}
                    </div>
                    <div className="text-right flex flex-row sm:flex-col items-center sm:items-end justify-between w-full sm:w-auto mt-2 sm:mt-0 border-t sm:border-0 pt-2 sm:pt-0 border-orange-200">
                        {item.check.period && isClaimExpired(item.check.period) ? (
                          <>
                            <span className="bg-gray-200 text-gray-700 text-xs px-2 py-1 rounded-lg font-bold mb-0 sm:mb-1">
                              {item.check.prizeType}・已過領獎期限
                            </span>
                            <div className="text-sm text-gray-500 line-through ml-auto sm:ml-0">
                              ${item.check.amount?.toLocaleString()}
                            </div>
                          </>
                        ) : (
                          <>
                            <span className="bg-red-600 text-white text-xs px-2 py-1 rounded-lg font-bold shadow-sm mb-0 sm:mb-1">
                                {item.check.isPartial ? '疑似中獎，請核對' : item.check.prizeType}
                            </span>
                            {!item.check.isPartial && (
                              <div className="text-sm text-red-600 font-extrabold ml-auto sm:ml-0">
                                 ${item.check.amount?.toLocaleString()}
                              </div>
                            )}
                          </>
                        )}
                    </div>
                </div>
            ))}
         </div>
      )}
      
      {/* Full Scanned Log */}
      {scannedLog.length > 0 && (
        <div className="mt-8 animate-fade-in">
            <h3 className="font-bold text-gray-700 mb-3 flex items-center">
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2 text-gray-500"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
                本次掃描明細（收信日期：{scannedRange}，含期別結束後 {SCAN_GRACE_DAYS} 天寄到的信）
            </h3>
            {scannedLog.length > MAX_LISTED && <p className="text-xs text-gray-500 mb-2">共 {scannedLog.length} 筆，只列出前 {MAX_LISTED} 筆。</p>}
            <div className="bg-gray-50 rounded-xl border border-gray-200 overflow-hidden shadow-sm">
                <div className="max-h-64 overflow-y-auto custom-scrollbar">
                    <table className="min-w-full text-sm text-left">
                        <thead className="bg-gray-100 text-gray-600 font-medium sticky top-0 z-10">
                            <tr>
                                <th className="hidden sm:table-cell px-4 py-2 w-24">日期</th>
                                <th className="px-3 sm:px-4 py-2 sm:w-36">發票號碼</th>
                                <th className="hidden sm:table-cell px-4 py-2">主旨／寄件人</th>
                                <th className="px-3 sm:px-4 py-2 w-24 text-right">結果</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200 bg-white">
                            {scannedLog.slice(0, MAX_LISTED).map((item, idx) => (
                                <tr key={idx} className={`hover:bg-gray-50 transition-colors ${item.check.isMatch ? "bg-red-50 hover:bg-red-100" : ""}`}>
                                    <td className="hidden sm:table-cell px-4 py-3 text-gray-500 whitespace-nowrap text-xs">
                                        {formatDate(item.msg.internalDate)}
                                    </td>
                                    <td className="px-3 sm:px-4 py-3 text-gray-800">
                                        <span className="font-mono font-medium">{item.msg.fullNumber || item.msg.parsedNumber}</span>
                                        {/* 手機畫面窄，其他欄位放在號碼下方，結果才不會被擠到畫面外 */}
                                        <div className="sm:hidden mt-0.5 text-xs text-gray-500 break-all">
                                            {formatDate(item.msg.internalDate)}・{item.msg.subject}
                                            {item.msg.from && <span className="block">{item.msg.from}</span>}
                                        </div>
                                    </td>
                                    <td className="hidden sm:table-cell px-4 py-3 text-gray-500 truncate max-w-[150px] text-xs">
                                        {item.msg.subject}
                                        {item.msg.from && <span className="block truncate" title={item.msg.from}>{item.msg.from}</span>}
                                    </td>
                                    <td className="px-3 sm:px-4 py-3 text-right">
                                        {item.check.isMatch ? (
                                            <span className="text-red-700 font-bold text-xs bg-red-100 px-2 py-1 rounded-full whitespace-nowrap">{resultLabel(item.check)}</span>
                                        ) : (
                                            <span className="text-gray-500 text-xs" title={item.check.description}>{item.msg.parsedNumber ? resultLabel(item.check) : item.msg.attachmentErrors ? '附件讀取失敗' : item.msg.protectedAttachments ? '附件有密碼（非發票）' : '未解析'}</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
            {scannedCount > 0 && results.length === 0 && (
                 <div className="mt-2 text-center text-xs text-gray-500">
                     已讀取 {scannedCount} 封信，沒有中獎的發票
                 </div>
            )}
        </div>
      )}

    </div>
  );
};

export default GmailCheckSection;
