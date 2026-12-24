import React from 'react';
import { TabId } from '../utils/useTab';

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'check', label: '對獎', icon: <><path d="m9 11 3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></> },
  { id: 'numbers', label: '獎號', icon: <><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" /><path d="M7 5H4a1 1 0 0 0-1 1c0 3 2 5 4 5M17 5h3a1 1 0 0 1 1 1c0 3-2 5-4 5" /></> },
  { id: 'gmail', label: 'Gmail', icon: <><rect width="20" height="16" x="2" y="4" rx="2" /><path d="m22 7-10 6L2 7" /></> },
  { id: 'records', label: '紀錄', icon: <><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></> },
];

interface Props {
  tab: TabId;
  onSelect: (tab: TabId) => void;
  /** 還沒領的中獎發票張數，顯示在「紀錄」上 */
  unclaimedCount: number;
}

/** 切換分頁：手機固定在畫面底部，拇指按得到；較寬的畫面放在標題下方 */
const TabBar: React.FC<Props> = ({ tab, onSelect, unclaimedCount }) => (
  <nav
    aria-label="主要功能"
    className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-gray-200 pb-[env(safe-area-inset-bottom)] md:static md:mb-6 md:rounded-2xl md:border md:border-gray-100 md:shadow-lg md:p-1.5"
  >
    <ul className="max-w-3xl mx-auto flex md:gap-1">
      {TABS.map(({ id, label, icon }) => {
        const isCurrent = id === tab;
        const count = id === 'records' ? unclaimedCount : 0;
        return (
          <li key={id} className="flex-1">
            <button
              type="button"
              onClick={() => onSelect(id)}
              aria-current={isCurrent ? 'page' : undefined}
              aria-label={count > 0 ? `${label}，${count} 張中獎發票還沒領` : undefined}
              className={`w-full py-2 flex flex-col md:flex-row items-center justify-center gap-0.5 md:gap-2 text-xs md:text-sm font-bold transition-colors md:rounded-xl md:py-2.5 ${
                isCurrent ? 'text-indigo-700 md:bg-indigo-50' : 'text-gray-600 hover:text-gray-900 md:hover:bg-gray-50'
              }`}
            >
              <span className="relative">
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={isCurrent ? 2.5 : 2} strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
                {count > 0 && (
                  <span className="absolute -top-1.5 left-3.5 min-w-[1.125rem] px-1 rounded-full bg-red-600 text-white text-[10px] leading-[1.125rem] text-center">{count > 99 ? '99+' : count}</span>
                )}
              </span>
              <span className={count > 0 ? 'md:ml-2' : undefined}>{label}</span>
            </button>
          </li>
        );
      })}
    </ul>
  </nav>
);

export default TabBar;
