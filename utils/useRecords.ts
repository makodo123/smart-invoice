import { useEffect, useState } from 'react';
import { getHistory, getInvoiceData, STORAGE_CHANGE_EVENT } from './storage';

/** 歷史紀錄與掃描過的發票；任何區塊或瀏覽器的其他分頁改動時都會更新 */
export const useRecords = () => {
  const [records, setRecords] = useState(() => ({ history: getHistory(), invoices: getInvoiceData() }));
  useEffect(() => {
    const reload = () => setRecords({ history: getHistory(), invoices: getInvoiceData() });
    window.addEventListener(STORAGE_CHANGE_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(STORAGE_CHANGE_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);
  return records;
};
