import React, { useState } from 'react';
import { InstallMode, promptInstall } from '../utils/install';
import { siteUrl } from '../utils/siteUrl';

interface Props {
  mode: Exclude<InstallMode, 'installed'>;
  /** iPhone 桌面版和 Safari 的資料分開存放，有紀錄時要提醒先備份 */
  hasRecords: boolean;
  onOpenRecords: () => void;
  onDismiss: () => void;
}

const STEPS: Record<'ios' | 'manual' | 'inApp', React.ReactNode[]> = {
  ios: [
    <>按瀏覽器的<b>分享</b>按鈕（方框加向上箭頭；找不到時先按「⋯」）。</>,
    <>往下找到<b>加入主畫面</b>。</>,
    <>確認「以網頁 App 開啟」是開啟的，再按<b>加入</b>。</>,
  ],
  manual: [
    <>打開瀏覽器選單（「⋮」或「⋯」）。</>,
    <>選<b>加到主畫面</b>或<b>安裝應用程式</b>。</>,
    <>按<b>安裝</b>或<b>新增</b>。</>,
  ],
  inApp: [
    <>按畫面角落的選單（「⋮」或「⋯」）。</>,
    <>選<b>用瀏覽器開啟</b>。</>,
    <>在 Safari 或 Chrome 開啟後，再安裝一次。</>,
  ],
};

const BUTTON_CLASS = 'inline-block px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-xl transition-colors';

/** 「安裝到手機桌面」：能一鍵安裝就直接安裝，否則依瀏覽器顯示步驟 */
const InstallCard: React.FC<Props> = ({ mode, hasRecords, onOpenRecords, onDismiss }) => {
  const [showSteps, setShowSteps] = useState(false);
  return (
    <section id="install-card" className="mt-6 bg-white rounded-2xl shadow-lg p-5 border border-gray-100" aria-label="安裝到手機桌面">
      <div className="flex items-start gap-3">
        <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" width="48" height="48" className="rounded-xl shrink-0" />
        <div className="flex-grow">
          <h2 className="font-bold text-gray-800">安裝到手機桌面</h2>
          <p className="text-sm text-gray-600 mt-0.5">像 App 一樣點圖示就能開，沒有網路也能對獎。</p>
        </div>
      </div>

      {mode === 'line' && <p className="mt-3 text-sm text-gray-700">LINE 裡面不能安裝，也不能登入 Gmail，請先改用手機的瀏覽器開啟。</p>}
      {mode === 'inApp' && <p className="mt-3 text-sm text-gray-700">你正在其他 App 裡瀏覽，這裡不能安裝，也不能登入 Gmail，請先改用手機的瀏覽器開啟。</p>}

      {showSteps && mode !== 'prompt' && mode !== 'line' && (
        <ol className="mt-3 space-y-1.5 text-sm text-gray-700 list-decimal list-inside bg-gray-50 rounded-xl p-3">
          {STEPS[mode].map((step, index) => <li key={index}>{step}</li>)}
        </ol>
      )}
      {showSteps && mode === 'ios' && hasRecords && (
        <p className="mt-3 text-sm text-amber-800 bg-amber-50 rounded-xl p-3">
          iPhone 桌面版和 Safari 的紀錄是分開的。請先到
          <button type="button" onClick={onOpenRecords} className="underline font-bold mx-0.5">紀錄</button>
          下載備份檔，安裝後再從桌面版還原。
        </p>
      )}

      <div className="mt-4 flex items-center gap-4">
        {mode === 'prompt' ? (
          <button type="button" onClick={() => promptInstall()} className={BUTTON_CLASS}>安裝</button>
        ) : mode === 'line' ? (
          // LINE 看到這個參數會改用手機的預設瀏覽器開啟
          <a href={`${siteUrl()}?openExternalBrowser=1`} className={BUTTON_CLASS}>用瀏覽器開啟</a>
        ) : (
          <button type="button" onClick={() => setShowSteps(!showSteps)} aria-expanded={showSteps} className={BUTTON_CLASS}>
            {showSteps ? '收起步驟' : '看安裝步驟'}
          </button>
        )}
        <button type="button" onClick={onDismiss} className="py-2 text-sm text-gray-600 underline hover:text-gray-900">先不用</button>
      </div>
    </section>
  );
};

export default InstallCard;
