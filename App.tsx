import React, { useEffect, useState, useRef } from 'react';
import BarcodeModal from './components/BarcodeModal';
import WinningTable from './components/WinningTable';
import CheckSection from './components/CheckSection';
import CloudPrizeSection from './components/CloudPrizeSection';
import HistorySection from './components/HistorySection';
import InstallCard from './components/InstallCard';
import RecordSummary from './components/RecordSummary';
import TabBar from './components/TabBar';
import UnsavedWarning from './components/UnsavedWarning';
import GmailCheckSection from './components/GmailCheckSection';
import { HistoryItem, WinningNumbers } from './types';
import { summarizeUnclaimed } from './utils/claims';
import { isMobile, useInstallMode } from './utils/install';
import { readLocal, removeLocal, writeLocal } from './utils/localStore';
import { getClaimablePeriods } from './utils/period';
import { useRecheck } from './utils/useRecheck';
import { useRecords } from './utils/useRecords';
import { useTab } from './utils/useTab';
import { fetchLatestWinningNumbers, getCachedWinningNumbers, hasGeminiApiKey, CACHE_DURATION, FALLBACK_WINNING_NUMBERS, WinningNumbersSource } from './services/gemini';

/** 使用者按過「先不用」，之後只在頁尾保留連結 */
const INSTALL_DISMISSED_KEY = 'install_card_dismissed';

const formatFetchedAt = (ts: number) =>
  new Date(ts).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

const App: React.FC = () => {
  // 先顯示上次下載的獎號，連線更新完成後再替換，避免開啟時要等資料來源回應才能對獎
  const [winningNumbersList, setWinningNumbersList] = useState<WinningNumbers[]>(() => getCachedWinningNumbers()?.data ?? []);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<{ source: Exclude<WinningNumbersSource, 'live'>; fetchedAt: number | null } | null>(null);
  const { tab, selectTab, scanRequest, barcodeRequest } = useTab();
  const [showBarcode, setShowBarcode] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<{ item: HistoryItem } | null>(null);
  const installMode = useInstallMode();
  const [showInstallCard, setShowInstallCard] = useState(() => isMobile() && !readLocal(INSTALL_DISMISSED_KEY));
  const { history, invoices } = useRecords();
  const { notice: recheckNotice, recheck, dismiss: dismissRecheck } = useRecheck(winningNumbersList);
  const hasFetched = useRef(false);
  const inFlight = useRef(false);
  const lastLoadedAt = useRef(0);
  // 使用者自己切到較舊的期別時才保留選擇；否則開獎後要跟著換到最新一期
  const pickedOlderPeriod = useRef(false);
  const selectionRef = useRef({ list: winningNumbersList, index: selectedIndex });
  selectionRef.current = { list: winningNumbersList, index: selectedIndex };

  const loadData = async (force: boolean = false) => {
    // 同時只進行一次更新，避免較慢的舊回應蓋掉新的
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const { data, source, fetchedAt } = await fetchLatestWinningNumbers(force);
      lastLoadedAt.current = Date.now();
      // 更新後保留使用者自己選取的期別（若新資料仍包含該期）；沒選過就顯示最新一期
      const selectedPeriod = pickedOlderPeriod.current && selectionRef.current.list[selectionRef.current.index]?.period;
      const keepIndex = selectedPeriod ? data.findIndex((item) => item.period === selectedPeriod) : -1;
      setWinningNumbersList(data);
      setSelectedIndex(keepIndex >= 0 ? keepIndex : 0);
      setOfflineNotice(source === 'live' ? null : { source, fetchedAt });
      if (force && source === 'live') {
        setSuccessMessage(`已更新至最新資料（最新一期：${data[0].period}）。`);
      }
    } catch (err) {
      console.error(err);
      setError('無法更新號碼，請稍後再試。');
      setWinningNumbersList((prev) => (prev.length > 0 ? prev : FALLBACK_WINNING_NUMBERS));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  // 事件監聽只註冊一次，透過 ref 讀到最新的狀態
  const autoRefresh = useRef({ loadData, offline: false });
  autoRefresh.current = { loadData, offline: offlineNotice !== null };

  // 加到主畫面後，網站可能在背景停留好幾天：切回來時獎號已超過 1 小時沒更新就重新抓；恢復連線時也自動重試
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && lastLoadedAt.current > 0 && Date.now() - lastLoadedAt.current >= CACHE_DURATION) {
        autoRefresh.current.loadData();
      }
    };
    const onOnline = () => {
      if (autoRefresh.current.offline) autoRefresh.current.loadData();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  useEffect(() => {
    // Prevent double fetch in React Strict Mode (dev environment)
    if (hasFetched.current) return;
    hasFetched.current = true;
    
    // Initial load without forcing (uses cache if available)
    loadData(false);
  }, []);

  // 從桌面圖示的「手機條碼」捷徑開啟
  useEffect(() => {
    if (barcodeRequest > 0) setShowBarcode(true);
  }, [barcodeRequest]);

  const selectPeriod = (index: number) => {
    pickedOlderPeriod.current = index > 0;
    setSelectedIndex(index);
  };

  const openInstallCard = () => {
    removeLocal(INSTALL_DISMISSED_KEY);
    setShowInstallCard(true);
    selectTab('check');
    // 等分頁切換並記好捲動位置後，再捲到卡片
    setTimeout(() => document.getElementById('install-card')?.scrollIntoView({ block: 'center' }), 50);
  };

  // 已過領獎期限的期別不列出；完整清單仍傳給對獎區塊，掃描到舊發票時才能說明已過期
  const claimableList = getClaimablePeriods(winningNumbersList);
  const visibleIndex = Math.min(selectedIndex, Math.max(claimableList.length - 1, 0));
  const currentWinningNumbers = claimableList[visibleIndex] ?? null;
  const periods = claimableList.map(w => w.period);

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-50 via-white to-purple-50 p-4 pb-24 md:p-8">
      <main className="max-w-3xl mx-auto">
        <header className="flex items-center gap-1 mb-4 md:mb-8 md:pt-4">
          <span className="w-[44px] shrink-0" />
          <div className="flex-1 min-w-0 text-center">
          <h1 className="text-2xl md:text-4xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-purple-600 md:mb-2">
            統一發票智慧對獎
          </h1>
          {/* 手機不顯示副標題，讓輸入框靠上；底部的分頁列已說明有哪些功能 */}
          <p className="hidden md:block text-gray-500 font-medium">輸入號碼 • 掃描 QR Code • Gmail 自動對獎</p>
          </div>
          <button type="button" onClick={() => setShowBarcode(true)} aria-label="手機條碼" title="手機條碼" className="w-[44px] shrink-0 py-1 flex flex-col items-center text-indigo-700 hover:text-indigo-600">
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 5v14M7 5v14M10 5v14M14 5v14M17 5v14M21 5v14" /></svg>
            <span className="text-[11px] font-bold">條碼</span>
          </button>
        </header>

        <TabBar tab={tab} onSelect={selectTab} unclaimedCount={summarizeUnclaimed(history)?.count ?? 0} />

        {recheckNotice && (
          <div className={`mb-6 p-4 rounded-xl border text-sm flex items-start justify-between gap-3 ${recheckNotice.hasWinners ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-blue-50 text-blue-800 border-blue-200'}`} role="alert">
            <span>
              {recheckNotice.text}
              {tab !== 'records' && <button type="button" onClick={() => selectTab('records')} className="ml-1 underline font-bold">看紀錄</button>}
            </span>
            <button onClick={dismissRecheck} className="shrink-0 opacity-70 hover:opacity-100" aria-label="關閉提示">✕</button>
          </div>
        )}

        {successMessage && (
          <div className="bg-green-50 border-l-4 border-green-500 p-4 mb-6 rounded-r shadow-sm flex items-center justify-between transition-all">
            <div className="flex items-center">
              <div className="flex-shrink-0">
                <svg className="h-5 w-5 text-green-500" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
              </div>
              <div className="ml-3">
                <p className="text-sm text-green-800 font-bold">更新成功</p>
                <p className="text-sm text-green-700 mt-0.5">{successMessage}</p>
              </div>
            </div>
            <button
              onClick={() => setSuccessMessage(null)}
              className="text-green-600 hover:text-green-800 text-sm font-semibold ml-4 p-1"
              title="關閉"
              aria-label="關閉"
            >
              ✕
            </button>
          </div>
        )}

        {offlineNotice && !loading && (
          <div className="bg-amber-50 border-l-4 border-amber-500 p-4 mb-6 rounded-r shadow-sm" role="status">
            <p className="text-sm text-amber-800 font-bold">目前為離線資料，最新一期可能尚未收錄</p>
            <p className="text-sm text-amber-700 mt-1">
              {offlineNotice.source === 'cache'
                ? `無法連線至開獎資料來源，目前顯示${offlineNotice.fetchedAt ? ` ${formatFetchedAt(offlineNotice.fetchedAt)} ` : '先前'}下載的獎號`
                : '無法連線至開獎資料來源，目前顯示程式內建獎號'}
              （收錄至 {winningNumbersList[0]?.period}）。對獎前請先核對期別。
            </p>
            <button onClick={() => loadData(true)} className="mt-2 text-sm text-amber-800 underline hover:text-amber-600 font-medium">
              重試連線
            </button>
          </div>
        )}

        {error && (
          <div className="bg-red-50 border-l-4 border-red-500 p-4 mb-6 rounded-r shadow-sm flex items-start justify-between transition-all">
            <div className="flex items-start">
              <div className="flex-shrink-0 pt-0.5">
                <svg className="h-5 w-5 text-red-400" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                </svg>
              </div>
              <div className="ml-3">
                <p className="text-sm text-red-700 font-bold">更新失敗</p>
                <p className="text-sm text-red-600 mt-1">{error}</p>
                <button onClick={() => loadData(true)} className="mt-2 text-sm text-red-700 underline hover:text-red-600 font-medium">
                  重試連線
                </button>
              </div>
            </div>
            <button
              onClick={() => setError(null)}
              className="text-red-500 hover:text-red-700 text-sm font-semibold ml-4 p-1"
              title="關閉"
              aria-label="關閉"
            >
              ✕
            </button>
          </div>
        )}


        {/* 切換分頁時只隱藏、不移除：輸入到一半的號碼、進行中的 Gmail 掃描都會保留 */}
        <div hidden={tab !== 'check'}>
          <CheckSection winningNumbersList={winningNumbersList} selectedIndex={visibleIndex} onRefresh={() => loadData(true)} scanRequest={scanRequest} confirmRequest={confirmRequest} />
          <UnsavedWarning />
          <RecordSummary history={history} onOpen={() => selectTab('records')} />
          <CloudPrizeSection winningNumbersList={winningNumbersList} />
          {installMode !== 'installed' && showInstallCard && (
            <InstallCard
              mode={installMode}
              hasRecords={history.length > 0}
              onOpenRecords={() => selectTab('records')}
              onDismiss={() => {
                writeLocal(INSTALL_DISMISSED_KEY, 'true');
                setShowInstallCard(false);
              }}
            />
          )}
        </div>

        <div hidden={tab !== 'numbers'}>
          <WinningTable 
            data={currentWinningNumbers} 
            periods={periods}
            selectedIndex={visibleIndex}
            onSelectPeriod={selectPeriod}
            loading={loading} 
            onRefresh={() => loadData(true)}
          />
        </div>

        <div hidden={tab !== 'gmail'}>
          <GmailCheckSection winningNumbersList={winningNumbersList} selectedIndex={visibleIndex} />
        </div>

        <div hidden={tab !== 'records'}>
          <HistorySection history={history} invoices={invoices} onRestored={recheck} onConfirm={(item) => { selectTab('check'); setConfirmRequest({ item }); }} />
        </div>

        <BarcodeModal isOpen={showBarcode} onClose={() => setShowBarcode(false)} />

        <footer className="text-center mt-8 md:mt-12 text-gray-500 text-sm">
          <p>資料來源：財政部電子發票整合服務平台</p>
          <p className="mt-1 text-xs">中獎與否請以財政部公告為準</p>
          <p className="mt-3 text-xs">沒有網路時也能用上次下載的獎號對獎。</p>
          {installMode !== 'installed' && !(showInstallCard && tab === 'check') && (
            <button type="button" onClick={openInstallCard} className="mt-1 py-2 text-sm text-indigo-700 underline">安裝到手機桌面</button>
          )}
          {hasGeminiApiKey() && <p className="mt-1 text-xs">圖片辨識技術由 Google Gemini 提供</p>}
        </footer>
      </main>
    </div>
  );
};

export default App;
