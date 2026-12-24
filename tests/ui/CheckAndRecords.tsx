import React from 'react';
import CheckSection from '../../components/CheckSection';
import HistorySection from '../../components/HistorySection';
import { WinningNumbers } from '../../types';
import { useRecheck } from '../../utils/useRecheck';
import { useRecords } from '../../utils/useRecords';

/** 「對獎」與「紀錄」放在同一個畫面，測試對獎後紀錄的變化；分頁切換見 App.test.tsx */
const CheckAndRecords: React.FC<{ winningNumbersList: WinningNumbers[]; selectedIndex: number; onRefresh?: () => void }> = (props) => {
  const { history, invoices } = useRecords();
  const { notice, recheck } = useRecheck(props.winningNumbersList);
  return (
    <>
      {notice && <p role="alert">{notice.text}</p>}
      <CheckSection {...props} />
      <HistorySection history={history} invoices={invoices} onRestored={recheck} />
    </>
  );
};

export default CheckAndRecords;
