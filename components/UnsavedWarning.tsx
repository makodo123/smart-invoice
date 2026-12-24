import React from 'react';
import { isHistoryUnsaved } from '../utils/storage';

/** 瀏覽器存不進紀錄時的警告，「對獎」與「紀錄」都會顯示 */
const UnsavedWarning: React.FC = () => (isHistoryUnsaved() ? (
  <p className="my-3 text-sm text-amber-800 bg-amber-50 rounded-lg px-3 py-2" role="status">
    瀏覽器無法儲存紀錄（空間不足，或網站資料被封鎖），關閉網頁後新的紀錄就會消失。中獎號碼請先抄下來。
  </p>
) : null);

export default UnsavedWarning;
