import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export const TAB_IDS = ['check', 'numbers', 'gmail', 'records'] as const;
export type TabId = (typeof TAB_IDS)[number];

const readTab = (): TabId => TAB_IDS.find(id => window.location.hash === `#${id}`) ?? 'check';

/**
 * 目前的分頁，記在網址的 # 後面，重新整理後停在同一頁。
 * 從「對獎」切到其他分頁時才新增一筆瀏覽紀錄：在手機按返回鍵會回到「對獎」，再按一次就離開，不必逐頁退回。
 */
export const useTab = () => {
  const [tab, setTab] = useState(readTab);
  const current = useRef(tab);
  const scrollTops = useRef<Partial<Record<TabId, number>>>({});

  const show = (next: TabId) => {
    scrollTops.current[current.current] = window.scrollY;
    current.current = next;
    setTab(next);
  };

  // 各分頁分別記住捲動位置
  useLayoutEffect(() => {
    window.scrollTo(0, scrollTops.current[tab] ?? 0);
  }, [tab]);

  useEffect(() => {
    const onPopState = () => show(readTab());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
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

  return { tab, selectTab };
};
