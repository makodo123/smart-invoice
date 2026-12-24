import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import FramedNotice from './components/FramedNotice';
import { listenForInstall } from './utils/install';
import './index.css';

listenForInstall();

// 字型由程式載入，連不到 Google Fonts 時不會擋住畫面（先用系統字型顯示）
const fontLink = document.createElement('link');
fontLink.rel = 'stylesheet';
fontLink.href = 'https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@300;400;500;700&display=swap';
document.head.append(fontLink);

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

// 開發時允許嵌入（例如編輯器的預覽視窗）
const isFramed = import.meta.env.PROD && window.self !== window.top;

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      {isFramed ? <FramedNotice /> : <App />}
    </ErrorBoundary>
  </React.StrictMode>
);

// 正式版註冊 Service Worker，讓網站可以離線開啟（開發時不註冊，避免快取到舊程式）
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .catch((error) => console.warn('Service worker registration failed', error));
  });
}
