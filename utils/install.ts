import { useSyncExternalStore } from 'react';

/** Chrome、Edge 等瀏覽器認為可以安裝時發出的事件（TypeScript 內建型別沒有收錄） */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * installed：已從桌面開啟，或剛安裝完成
 * prompt：可以一鍵安裝
 * line／inApp：在 LINE 或其他 App 的內建瀏覽器中，要先改用一般瀏覽器開啟
 * ios／manual：只能由使用者從瀏覽器選單加入，顯示步驟
 */
export type InstallMode = 'installed' | 'prompt' | 'line' | 'inApp' | 'ios' | 'manual';

let promptEvent: InstallPromptEvent | null = null;
let justInstalled = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

/** 是否從手機桌面開啟 */
export const isStandalone = (): boolean => {
  try {
    return Boolean(window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone);
  } catch {
    return false;
  }
};

/** 安裝事件可能在畫面出現前就發出，所以要在程式一開始就監聽（見 index.tsx） */
export const listenForInstall = () => {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // 不顯示瀏覽器自己的提示，改由網站的按鈕觸發
    promptEvent = event as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    promptEvent = null;
    justInstalled = true;
    notify();
  });
};

export const detectInstallMode = (userAgent: string = navigator.userAgent, touchPoints: number = navigator.maxTouchPoints ?? 0): InstallMode => {
  if (justInstalled || isStandalone()) return 'installed';
  if (promptEvent) return 'prompt';
  if (/\bLine\//i.test(userAgent)) return 'line';
  if (/FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|; wv\)/i.test(userAgent)) return 'inApp';
  // iPadOS 的瀏覽器會自稱 Macintosh，用觸控分辨
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return 'ios';
  return 'manual';
};

export const isMobile = (userAgent: string = navigator.userAgent, touchPoints: number = navigator.maxTouchPoints ?? 0): boolean =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);

export const useInstallMode = (): InstallMode => useSyncExternalStore(
  (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  () => detectInstallMode(),
);

/** 顯示瀏覽器的安裝視窗；每個事件只能用一次，使用者取消後改為顯示手動步驟 */
export const promptInstall = async (): Promise<void> => {
  const event = promptEvent;
  if (!event) return;
  try {
    await event.prompt();
    await event.userChoice;
  } catch (error) {
    console.warn('Unable to show the install prompt', error);
  } finally {
    if (promptEvent === event) promptEvent = null;
    notify();
  }
};
