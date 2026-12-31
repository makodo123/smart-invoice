import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export const TAB_IDS = ['check', 'numbers', 'gmail', 'records'] as const;
export type TabId = (typeof TAB_IDS)[number];

/** 桌面圖示的捷徑（見 public/manifest.webmanifest）：開啟「對獎」並直接打開掃描或手機條碼視窗 */
const SCAN_HASH = '#scan';
const BARCODE_HASH = '#barcode';

const readTab = (): TabId => TAB_IDS.find(id => window.location.hash === `#${id}`) ?? 'check';

/**
 * 目前的分頁，記在網址的 # 後面，重新整理後停在同一頁。
 * 從「對獎」切到其他分頁時才新增一筆瀏覽紀錄：在手機按返回鍵會回到「對獎」，再按一次就離開，不必逐頁退回。
 */
export const useTab = () => {
  const [tab, setTab] = useState(readTab);
  /** 每次從捷徑開啟就加 1 */
  const [scanRequest, setScanRequest] = useState(0);
  const [barcodeRequest, setBarcodeRequest] = useState(0);
  const current = useRef(tab);
  const scrollTops = useRef<Partial<Record<TabId, number>>>({});

  const show = (next: TabId) => {
    if (next === current.current) return;
    scrollTops.current[current.current] = window.scrollY;
    current.current = next;
    setTab(next);
  };

  // 各分頁分別記住捲動位置
  useLayoutEffect(() => {
    window.scrollTo(0, scrollTops.current[tab] ?? 0);
  }, [tab]);

  useEffect(() => {
    const takeShortcut = () => {
      const { hash } = window.location;
      if (hash !== SCAN_HASH && hash !== BARCODE_HASH) return;
      // 拿掉網址上的 #scan，重新整理時才不會又打開相機
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      (hash === SCAN_HASH ? setScanRequest : setBarcodeRequest)(count => count + 1);
    };
    const onNavigate = () => {
      show(readTab());
      takeShortcut(); // 網站已開著時按捷徑，只會改變網址的 # 部分
    };
    takeShortcut();
    window.addEventListener('popstate', onNavigate);
    window.addEventListener('hashchange', onNavigate);
    return () => {
      window.removeEventListener('popstate', onNavigate);
      window.removeEventListener('hashchange', onNavigate);
    };
  }, []);

  const selectTab = (next: TabId) => {
    if (next === current.current) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const { history, location } = window;
    const url = next === 'check' ? location.pathname + location.search : `#${next}`;
    if (current.current === 'check') history.pushState({ fromCheck: true }, '', url);
    else if (next === 'check' && history.state?.fromCheck) {
      history.back(); // 由 popstate 切換
      return;
    } else history.replaceState(history.state, '', url);
    show(next);
  };

  return { tab, selectTab, scanRequest, barcodeRequest };
};
