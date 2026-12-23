import React, { useRef, useState } from 'react';
import { BackupFormatError, buildBackup, MAX_BACKUP_BYTES, parseBackup } from '../utils/backup';
import { fileDate, saveFile } from '../utils/saveFile';
import { getHistory, getInvoiceData, restoreRecords } from '../utils/storage';

interface Props {
  hasRecords: boolean;
  /** 還原後讓外層用目前的獎號重新對獎 */
  onRestored: () => void;
}

/** 備份與還原：紀錄只存在這個瀏覽器，換手機或清除資料前先存成檔案 */
const BackupSection: React.FC<Props> = ({ hasRecords, onRestored }) => {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const download = async () => {
    setMessage(null);
    await saveFile(`invoice-backup_${fileDate()}.json`, buildBackup({ history: getHistory(), invoices: getInvoiceData() }), 'application/json');
  };

  const restore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new BackupFormatError();
      const backup = parseBackup(await file.text());
      const { added, existing, dropped } = restoreRecords(backup.history, backup.invoices);
      setMessage({
        ok: true,
        text: [
          added > 0 ? `已還原 ${added} 筆紀錄。` : '沒有需要還原的新紀錄。',
          existing > 0 && `${existing} 筆原本就有，沒有重複加入。`,
          dropped > 0 && `紀錄已滿，有 ${dropped} 筆放不下。`,
          backup.invalid > 0 && `${backup.invalid} 筆格式不對，已略過。`,
        ].filter(Boolean).join(''),
      });
      onRestored();
    } catch (error) {
      if (!(error instanceof BackupFormatError)) console.error(error);
      setMessage({ ok: false, text: error instanceof BackupFormatError ? error.message : '讀取檔案失敗，請再試一次。' });
    } finally {
      input.value = ''; // 可以再選同一個檔案
    }
  };

  const buttonClass = 'px-3 py-2 rounded-lg border border-gray-300 bg-white text-gray-700 font-medium hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed';
  return (
    <details className="mt-6 text-xs text-gray-600">
      <summary className="cursor-pointer py-1 text-gray-500 hover:text-gray-700 underline">備份與還原紀錄（換手機時用）</summary>
      <div className="mt-2 p-3 bg-gray-50 rounded-lg space-y-3">
        <p>歷史紀錄只存在這個瀏覽器，換手機或清除瀏覽資料就會消失。請先下載備份檔，再到新手機還原。</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={download} disabled={!hasRecords} className={buttonClass}>下載備份檔</button>
          <button type="button" onClick={() => fileRef.current?.click()} className={buttonClass}>從備份檔還原</button>
          <input ref={fileRef} type="file" accept=".json,application/json" onChange={restore} className="hidden" aria-label="選擇備份檔" />
        </div>
        <p role="status" aria-live="polite" className={`font-medium ${message?.ok === false ? 'text-red-700' : 'text-green-800'}`}>{message?.text}</p>
        <p className="text-gray-500">還原時會加入缺少的紀錄，不會刪除現有的。備份檔含有發票號碼與消費紀錄，請自行保管；不含 Gemini 金鑰。</p>
      </div>
    </details>
  );
};

export default BackupSection;
