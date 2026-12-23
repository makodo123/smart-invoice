import React from 'react';

/**
 * 網站被其他網頁嵌入（iframe）時只顯示連結，不顯示功能，避免惡意網頁把按鈕疊在別的畫面下誘導誤點。
 * GitHub Pages 不能設定 X-Frame-Options／frame-ancestors，所以在程式中判斷。
 */
const FramedNotice: React.FC = () => (
  <div className="min-h-screen flex items-center justify-center p-6 text-center">
    <div>
      <p className="text-sm text-gray-600 mb-3">為了安全，這個網站不能在其他網頁中使用。</p>
      <a href={import.meta.env.BASE_URL} target="_blank" rel="noopener noreferrer" className="text-indigo-600 underline font-medium">
        在新分頁開啟「統一發票智慧對獎」
      </a>
    </div>
  </div>
);

export default FramedNotice;
